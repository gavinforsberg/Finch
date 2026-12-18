'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { randomBytes, scryptSync, createCipheriv, createDecipheriv } = require('node:crypto');

const KEEP = 15;
const MAX_BYTES = 128 * 1024 * 1024;
const SCHEMA = 'CREATE TABLE finch (id INTEGER PRIMARY KEY CHECK(id=1), revision BLOB NOT NULL, salt BLOB, nonce BLOB, tag BLOB, payload BLOB NOT NULL) STRICT';
const AAD = Buffer.from('Finch document v1');
const EXT = '.finch';
const BACKUP_NAME = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z\.finch$/;

function check(condition, message = 'Invalid or unsupported Finch file.') {
  if (!condition) throw new Error(message);
}

function safeName(name) {
  check(typeof name === 'string' && /^[\p{L}\p{M}\p{N} _&.()'-]{1,64}$/u.test(name)
    && name.trim() === name && !name.startsWith('.') && !name.endsWith('.')
    && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(name),
  'Use a file name of 1–64 characters without path separators or reserved names.');
  return name;
}

function directory(folder) {
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  check(fs.lstatSync(folder).isDirectory(), 'Expected a local data directory.');
  return folder;
}

function validate(state) {
  check(state?.version === 1 && Array.isArray(state.accounts)
    && Array.isArray(state.transactions) && Array.isArray(state.trades),
  'Missing financial records or unsupported file version.');
  return state;
}

function derive(password, salt) {
  check(typeof password === 'string', 'Invalid password.');
  if (!salt) return null;
  check(password.length > 0, 'Password required.');
  return scryptSync(password, salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
}

// Encrypt before SQLite sees any bytes, including those in rollback journals and backups.
function encode(state, salt, key) {
  const payload = Buffer.from(JSON.stringify(validate(state)));
  check(payload.length <= MAX_BYTES, 'Data file exceeds 128 MiB. Reduce attachment sizes.');
  const revision = randomBytes(16);
  if (!key) return { revision, salt: null, nonce: null, tag: null, payload };
  const nonce = randomBytes(12);
  try {
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.concat([AAD, revision]));
    const encrypted = Buffer.concat([cipher.update(payload), cipher.final()]);
    return { revision, salt, nonce, tag: cipher.getAuthTag(), payload: encrypted };
  } finally {
    payload.fill(0);
  }
}

function decode(row, key) {
  check(!!row.salt === !!key);
  let bytes;
  if (key) {
    let plain;
    try {
      const cipher = createDecipheriv('aes-256-gcm', key, row.nonce, { authTagLength: 16 });
      cipher.setAAD(Buffer.concat([AAD, row.revision]));
      cipher.setAuthTag(row.tag);
      plain = cipher.update(row.payload);
      cipher.final(); // Authenticate before decoding or exposing any document contents.
      bytes = plain;
    } catch {
      plain?.fill(0);
      throw new Error('Incorrect password or damaged data file.');
    }
  } else {
    bytes = Buffer.from(row.payload);
  }
  try {
    return validate(JSON.parse(bytes.toString('utf8')));
  } finally {
    bytes.fill(0);
  }
}

function database(file, write, action) {
  check(path.isAbsolute(file) && fs.lstatSync(file).isFile(), 'Select a regular data file.');
  const db = new DatabaseSync(file, { readOnly: !write, allowExtension: false, timeout: 1500 });
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY');
    // Keep schema, metadata and document bytes on the same SQLite snapshot.
    db.exec(write ? 'PRAGMA synchronous=FULL; BEGIN IMMEDIATE' : 'BEGIN');
    const result = action(db);
    db.exec('COMMIT');
    return result;
  } finally {
    db.close(); // Also rolls back a failed transaction.
  }
}

function readRow(db, metadataOnly = false) {
  // Reject extra schema objects, including triggers and views, on imported databases.
  const objects = db.prepare('SELECT type,sql FROM sqlite_schema LIMIT 2').all();
  check(objects.length === 1 && objects[0].type === 'table' && objects[0].sql === SCHEMA);
  const row = db.prepare(`SELECT revision,salt,nonce,tag,length(payload) AS size
    FROM finch WHERE id=1 AND length(revision)=16 AND
    ((salt IS NULL AND nonce IS NULL AND tag IS NULL) OR
     (length(salt)=16 AND length(nonce)=12 AND length(tag)=16))`).get();
  check(row && row.size > 0 && row.size <= MAX_BYTES);
  if (!metadataOnly) row.payload = db.prepare('SELECT payload FROM finch WHERE id=1').get().payload;
  return row;
}

function writeRow(db, { revision, salt, nonce, tag, payload }) {
  db.prepare('INSERT OR REPLACE INTO finch VALUES(1,?,?,?,?,?)').run(revision, salt, nonce, tag, payload);
}

function createFile(file, row) {
  // Reserve the name exclusively, including on case-insensitive file systems.
  try {
    fs.closeSync(fs.openSync(file, 'wx', 0o600));
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('A file with that name already exists.');
    throw error;
  }
  try {
    database(file, true, db => {
      db.exec(SCHEMA);
      writeRow(db, row);
    });
  } catch (error) {
    fs.unlinkSync(file);
    throw error;
  }
}

class Vault {
  #root;
  #name = null;
  #key;
  #salt;
  #revision;

  constructor(folder) {
    this.#root = directory(path.resolve(folder));
  }

  get name() { return this.#name; }
  get locked() { return !!this.#key; } // Whether the current file requires a password on open.

  #file(name = this.name) {
    return path.join(this.#root, safeName(name) + EXT);
  }

  #history() {
    const root = directory(path.join(this.#root, 'backups'));
    return directory(path.join(root, safeName(this.name)));
  }

  list() {
    const files = [];
    for (const entry of fs.readdirSync(this.#root, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(EXT)) continue;
      const name = entry.name.slice(0, -EXT.length);
      try {
        const row = database(this.#file(name), false, db => readRow(db, true));
        files.push({ name, locked: !!row.salt });
      } catch {
        // Unrelated or damaged files must not prevent listing other ledgers.
      }
    }
    return files.sort((a, b) => a.name.localeCompare(b.name));
  }

  lock() {
    this.#key?.fill(0);
    this.#key = this.#name = this.#revision = this.#salt = null;
  }

  #select(name, row, key) {
    this.lock();
    this.#name = name;
    this.#key = key;
    this.#salt = row.salt;
    this.#revision = Buffer.from(row.revision);
  }

  create(name, password = '', state) {
    const file = this.#file(name);
    const salt = password ? randomBytes(16) : null;
    const key = derive(password, salt);
    try {
      const row = encode(state, salt, key);
      createFile(file, row);
      this.#select(name, row, key);
      return state;
    } catch (error) {
      key?.fill(0);
      throw error;
    }
  }

  open(name, password = '') {
    const row = database(this.#file(name), false, readRow);
    const key = derive(password, row.salt);
    try {
      const state = decode(row, key);
      this.#select(name, row, key);
      return state;
    } catch (error) {
      key?.fill(0);
      throw error;
    }
  }

  #current(db) {
    const row = readRow(db);
    check(this.#revision.equals(row.revision), 'This file changed in another window. Reopen it before saving.');
    return row;
  }

  backups() {
    if (!this.name) return [];
    return fs.readdirSync(this.#history(), { withFileTypes: true })
      .filter(entry => entry.isFile() && BACKUP_NAME.test(entry.name))
      .map(entry => entry.name).sort().reverse();
  }

  #snapshot(row) {
    const files = this.backups();
    const date = new Date();
    const name = () => date.toISOString().replaceAll(':', '-') + EXT;
    if (files.length && name() <= files[0]) {
      const last = files[0].slice(0, -EXT.length).replace(/T(\d\d)-(\d\d)-/, 'T$1:$2:');
      date.setTime(Date.parse(last) + 1);
    }
    const folder = this.#history();
    const filename = name();
    createFile(path.join(folder, filename), row);
    for (const old of files.slice(KEEP - 1)) fs.unlinkSync(path.join(folder, old));
    return filename;
  }

  backup() {
    return database(this.#file(), true, db => this.#snapshot(this.#current(db)));
  }

  save(state) {
    const file = this.#file();
    const next = encode(state, this.#salt, this.#key);
    database(file, true, db => {
      // A reserved writer lock keeps the backup and replacement in the same revision.
      this.#snapshot(this.#current(db));
      writeRow(db, next);
    });
    this.#revision = next.revision;
  }

  restore(filename) {
    check(this.backups().includes(filename), 'Select a backup of the open file.');
    const row = database(path.join(this.#history(), filename), false, readRow);
    const state = decode(row, this.#key);
    this.save(state);
    return state;
  }

  exportTo(file) {
    check(path.isAbsolute(file), 'Select an export destination.');
    fs.copyFileSync(this.#file(), file, fs.constants.COPYFILE_EXCL);
  }

  importFrom(file, newName, password = '') {
    safeName(newName);
    const row = database(file, false, readRow);
    const key = derive(password, row.salt);
    let state;
    try {
      state = decode(row, key);
    } finally {
      key?.fill(0);
    }
    // Rebuild in a new local DB. Never copy external schemas or triggers into the vault.
    return this.create(newName, password, state);
  }
}

module.exports = { Vault };
