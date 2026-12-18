'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const hash = data => createHash('sha256').update(data).digest('hex');
const sha = /^[a-f0-9]{64}$/;
const limit = 128 * 1024 * 1024 + 54;
const conflict = 'The shared file changed. Nothing was overwritten. Wait for your folder to finish syncing and try again.';
const check = (ok, reason) => { if (!ok) throw new Error(reason); };

function checkPath(file) {
  check(typeof file === 'string' && path.isAbsolute(file) && path.extname(file).toLowerCase() === '.finchsync',
    'Choose a .finchsync file.');
}

function encrypted(buffer) {
  check(buffer.length > 54 && buffer.length <= limit && buffer.subarray(0, 10).toString() === 'FINCHSYNC1',
    'This is not a supported encrypted Finch transfer.');
  return buffer;
}

function read(file) {
  checkPath(file);
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return null;
  check(info.isFile() && !info.isSymbolicLink() && info.size <= limit, 'Choose a regular Finch transfer file under 128 MiB.');
  return encrypted(fs.readFileSync(file));
}

function writeTemporary(target, data, publish) {
  const tmp = path.join(path.dirname(target), '.finch-' + randomUUID() + '.tmp');
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    publish(tmp);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const replace = (target, data) => writeTemporary(target, data, tmp => fs.renameSync(tmp, target));

// The selected path only enters through the native picker. A renderer cannot
// supply arbitrary paths or read another local document's sync configuration.
function syncHandlers({ storage, root, dialog, win }) {
  function localKey() {
    check(storage.name, 'Open a Finch file first.');
    return path.join(root, 'sync-' + hash(storage.name));
  }
  function syncInfo() {
    const metadata = localKey() + '.json';
    if (!fs.existsSync(metadata)) return null;
    const info = JSON.parse(fs.readFileSync(metadata, 'utf8'));
    checkPath(info.path);
    check(typeof info.linkId === 'string' && ['create', 'open'].includes(info.mode) &&
      (info.localDigest == null || sha.test(info.localDigest)) &&
      (info.remoteDigest == null || sha.test(info.remoteDigest)), 'Reconnect this sync file.');
    return info;
  }
  function requireLink(linkId) {
    const info = syncInfo();
    check(info && (linkId === undefined || linkId === info.linkId), 'The sync link changed. Open sync again.');
    return info;
  }
  async function pickSync(mode) {
    check(mode === 'create' || mode === 'open', 'Choose Create or Open.');
    const key = localKey();
    check(!syncInfo(), 'Disconnect this file before linking another one.');
    const parent = typeof win === 'function' ? win() : win;
    const filters = [{ name: 'Encrypted Finch sync file', extensions: ['finchsync'] }];
    const file = mode === 'create'
      ? (await dialog.showSaveDialog(parent, { title: 'Create a new sync file', defaultPath: 'Finch.finchsync', filters })).filePath
      : (await dialog.showOpenDialog(parent, { title: 'Link an existing sync file', properties: ['openFile'], filters })).filePaths[0];
    if (!file) return null;
    check(key === localKey() && !syncInfo(), 'The active file changed. Try again.');
    checkPath(file);
    if (mode === 'create') {
      check(!fs.lstatSync(file, { throwIfNoEntry: false }), 'That file already exists. Choose Link existing to open it safely.');
    } else check(read(file), 'The selected file is unavailable.');
    const info = { path: file, mode, linkId: randomUUID(), localDigest: null, remoteDigest: null, syncedAt: null };
    replace(key + '.json', JSON.stringify(info));
    return info;
  }

  function writeSync(bytes, expectedDigest, localDigest, linkId) {
    const key = localKey(), info = requireLink(linkId);
    check(expectedDigest === null || sha.test(expectedDigest), 'A valid shared revision is required.');
    check(localDigest === undefined || sha.test(localDigest), 'A valid local revision is required.');
    check(bytes === null || bytes instanceof Uint8Array, 'Expected encrypted bytes.');
    const next = bytes === null ? null : encrypted(Buffer.from(bytes));
    const file = info.path;
    function current() {
      const data = read(file);
      check((data ? hash(data) : null) === expectedDigest, conflict);
      return data;
    }
    const lock = file + '.lock';
    let fd;
    try {
      fd = fs.openSync(lock, 'wx', 0o600);
    } catch (err) {
      if (err.code === 'EEXIST') throw new Error('The shared file is busy. Wait for the other sync to finish.');
      throw err;
    }
    try {
      const old = current();
      check(old || (next && info.mode === 'create' && !info.remoteDigest),
        'The linked copy is missing. Restore it or create a new link.');
      if (next) {
        // Keep one encrypted recovery copy locally. Publish only complete files
        // on the same filesystem and recheck the revision under the writer lock.
        if (old) replace(key + '.previous', old);
        writeTemporary(file, next, tmp => {
          current();
          if (old) fs.renameSync(tmp, file);
          else {
            // Cloud-backed and removable volumes may disallow hard links.
            // Reserve the name exclusively, then atomically publish our temp
            // file over that empty reservation while holding the writer lock.
            const reservation = fs.openSync(file, 'wx', 0o600);
            let owned;
            try { owned = fs.fstatSync(reservation, { bigint: true }); }
            finally { fs.closeSync(reservation); }
            const stillOurs = () => {
              const seen = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
              return seen && !seen.size && owned.dev === seen.dev && owned.ino === seen.ino;
            };
            try {
              check(stillOurs(), conflict);
              fs.renameSync(tmp, file);
            } catch (error) {
              if (stillOurs()) fs.unlinkSync(file);
              throw error;
            }
          }
        });
      }
      const remoteDigest = hash(next || old);
      check(hash(read(file) || Buffer.alloc(0)) === remoteDigest, conflict);
      const saved = { ...info, remoteDigest, localDigest: localDigest || null, syncedAt: new Date().toISOString() };
      replace(key + '.json', JSON.stringify(saved));
      return saved;
    } finally {
      fs.closeSync(fd);
      fs.unlinkSync(lock);
    }
  }
  return {
    pickSync, syncInfo, writeSync,
    readSync: linkId => read(requireLink(linkId).path),
    unlinkSync(linkId) {
      requireLink(linkId);
      fs.unlinkSync(localKey() + '.json');
    }
  };
}

module.exports = { syncHandlers };
