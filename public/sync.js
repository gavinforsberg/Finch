// Portable snapshots are independent of the SQLite file format. The desktop
// bank token is kept by the OS and is never part of an application snapshot.
const utf8 = new TextEncoder();
const decode = new TextDecoder('utf-8', { fatal: true });
const MAGIC = utf8.encode('FINCHSYNC1');
const SALT_SIZE = 16, IV_SIZE = 12, TAG_SIZE = 16;
const HEADER_SIZE = MAGIC.length + SALT_SIZE + IV_SIZE;
const MAX_SIZE = 128 * 1024 * 1024; // Same payload ceiling as the SQLite desktop vault.
const random = n => crypto.getRandomValues(new Uint8Array(n));

function checkState(state) {
  if (state?.version !== 1 || !['accounts', 'transactions', 'trades'].every(k => Array.isArray(state[k]))) {
    throw new Error('This copy has an unsupported or invalid Finch data format.');
  }
  return state;
}

function serialize(state) {
  const data = { ...checkState(state) };
  delete data.simplefinToken;
  delete data.simplefinAccessUrl;
  const bytes = utf8.encode(JSON.stringify(data));
  if (bytes.length > MAX_SIZE) throw new Error('Data file exceeds 128 MiB. Reduce attachment sizes.');
  return bytes;
}

async function passwordKey(password, salt) {
  if (typeof password !== 'string' || !password.trim()) throw new Error('Enter a password for this copy.');
  if (!globalThis.crypto?.subtle) throw new Error('Open Finch over HTTPS or on localhost to use encryption.');
  const source = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, source,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}

async function decrypt(key, iv, data, additionalData) {
  try {
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, data);
  } catch {
    throw new Error('The password is incorrect or this copy is damaged.');
  }
}

// FINCHSYNC1 | salt (16 bytes) | IV (12) | encrypted UTF-8 JSON + GCM tag
export async function encodeCopy(state, password) {
  const plaintext = serialize(state);
  const salt = random(SALT_SIZE), iv = random(IV_SIZE);
  const key = await passwordKey(password, salt);
  const header = new Uint8Array([...MAGIC, ...salt, ...iv]);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, plaintext);
  const bytes = new Uint8Array(header.length + ciphertext.byteLength);
  bytes.set(header);
  bytes.set(new Uint8Array(ciphertext), header.length);
  return bytes;
}

export async function sendCopy(state, password) {
  const bytes = await encodeCopy(state, password);
  const href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = 'Finch-' + new Date().toISOString().slice(0, 10) + '.finchsync';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

export async function receiveCopy(file, password) {
  if (!file) throw new Error('Choose a Finch transfer file.');
  if (file.size > MAX_SIZE + HEADER_SIZE + TAG_SIZE) throw new Error('The transfer exceeds 128 MiB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length <= HEADER_SIZE + TAG_SIZE || !MAGIC.every((v, i) => bytes[i] === v)) {
    throw new Error('Choose a .finchsync transfer file.');
  }
  const header = bytes.subarray(0, HEADER_SIZE);
  const key = await passwordKey(password, header.subarray(MAGIC.length, MAGIC.length + SALT_SIZE));
  const plain = await decrypt(key, header.subarray(-IV_SIZE), bytes.subarray(HEADER_SIZE), header);
  return checkState(JSON.parse(decode.decode(plain)));
}

// Browser-only storage. The index contains names and revision metadata, never
// balances, attachments, or keys. Each data revision has its own random IV.
let dbPromise;
function database() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open('finch-local', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('files', { keyPath: 'name' });
      request.result.createObjectStore('snapshots');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); dbPromise = undefined; };
      resolve(request.result);
    };
  }).catch(err => { dbPromise = undefined; throw err; });
  return dbPromise;
}

async function read(store, key) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const objectStore = db.transaction(store).objectStore(store);
    const req = key === undefined ? objectStore.getAll() : objectStore.get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// Compare revisions in the same transaction that appends the new snapshot.
// Another tab cannot silently overwrite edits to an open file.
async function commit(meta, expected, payload, obsolete = []) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['files', 'snapshots'], 'readwrite');
    const files = tx.objectStore('files'), snapshots = tx.objectStore('snapshots');
    const request = files.get(meta.name);
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('The browser could not save this file.'));
    request.onsuccess = () => {
      if (request.result?.revision !== expected) {
        reject(new Error(expected === undefined ? 'A file with that name already exists.' :
          'This file changed in another tab. Reopen it before saving.'));
        tx.abort();
        return;
      }
      files.put(meta);
      if (payload) snapshots.add(payload, [meta.name, meta.current]);
      for (const version of obsolete) snapshots.delete([meta.name, version]);
    };
  });
}

const indexedStore = {
  list: () => read('files'),
  metadata: name => read('files', name),
  snapshot: (name, revision) => read('snapshots', [name, revision]),
  commit
};

function fileContext(name, id) {
  return utf8.encode(JSON.stringify(['finch-local', 1, name, id]));
}

async function pack(meta, key, state) {
  const data = serialize(state);
  if (!key) return { data };
  const iv = random(IV_SIZE), additionalData = fileContext(meta.name, meta.current);
  return { iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, data) };
}

async function unpack(store, meta, key, id) {
  const snapshot = await store.snapshot(meta.name, id);
  if (!snapshot) throw new Error('The requested snapshot is unavailable.');
  const data = key ? await decrypt(key, snapshot.iv, snapshot.data, fileContext(meta.name, id)) : snapshot.data;
  return checkState(JSON.parse(decode.decode(data)));
}

function previous(meta, manual) {
  const time = new Date().toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
  return {
    version: meta.current, manual,
    name: time + (manual ? ' · Backup ' : ' · Auto ') + meta.current
  };
}

export function createBrowserVault(store = indexedStore) {
  let active;
  let epoch = 0;
  function session() {
    if (!active) throw new Error('Open a data file first.');
    return active;
  }
  function start(ticket, meta, key, state) {
    if (ticket !== epoch) throw new Error('The file selection changed.');
    active = { meta, key };
    return state;
  }
  function ensureCurrent(open, meta) {
    if (open !== active || open.meta !== meta) throw new Error('The open file changed. Try again.');
  }
  async function save(state) {
    const open = session();
    const { meta, key } = open;
    const entries = meta.backups.slice();
    if (!entries.some(b => b.version === meta.current)) entries.unshift(previous(meta, false));
    let automatic = 0;
    const obsolete = [];
    const backups = entries.filter(b => {
      if (b.manual || ++automatic <= 12) return true;
      obsolete.push(b.version);
      return false;
    });
    const next = { ...meta, revision: meta.revision + 1, current: meta.current + 1, backups };
    const payload = await pack(next, key, state);
    ensureCurrent(open, meta);
    await store.commit(next, meta.revision, payload, obsolete);
    open.meta = next;
  }
  return {
    async list() {
      return (await store.list()).map(({ name, locked }) => ({ name, locked }));
    },
    async create(name, password = '', state) {
      const ticket = ++epoch;
      name = name.trim();
      if (!name) throw new Error('Enter a file name.');
      const salt = password ? random(SALT_SIZE) : null;
      const key = password ? await passwordKey(password, salt) : null;
      const meta = { name, locked: Boolean(key), salt, revision: 1, current: 1, backups: [] };
      const payload = await pack(meta, key, state);
      if (ticket !== epoch) throw new Error('The file selection changed.');
      await store.commit(meta, undefined, payload);
      return start(ticket, meta, key, state);
    },
    async open(name, password = '') {
      const ticket = ++epoch;
      const meta = await store.metadata(name);
      if (!meta) throw new Error('Data file not found.');
      const key = meta.locked ? await passwordKey(password, meta.salt) : null;
      const state = await unpack(store, meta, key, meta.current);
      return start(ticket, meta, key, state);
    },
    async lock() {
      active = undefined;
      epoch++;
    },
    save,
    async backups() {
      return session().meta.backups.map(b => b.name);
    },
    async backup() {
      const open = session(), { meta } = open;
      const present = meta.backups.find(b => b.version === meta.current);
      if (present) return present.name;
      const backup = previous(meta, true);
      const next = { ...meta, revision: meta.revision + 1, backups: [backup, ...meta.backups] };
      await store.commit(next, meta.revision);
      open.meta = next;
      return backup.name;
    },
    async restore(filename) {
      const open = session(), { meta, key } = open;
      const backup = meta.backups.find(b => b.name === filename);
      if (!backup) throw new Error('Backup not found.');
      const state = await unpack(store, meta, key, backup.version);
      ensureCurrent(open, meta);
      await save(state);
      return state;
    },
    async connected() { return false; },
    async print() { window.print(); }
  };
}

export const browserVault = createBrowserVault();
