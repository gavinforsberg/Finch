'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { Vault } = require('../storage.cjs');

function sandbox(t) {
  const temp = path.resolve(os.tmpdir());
  const root = fs.mkdtempSync(path.join(temp, 'finch-test-'));
  t.after(() => {
    if (path.dirname(path.resolve(root)) === temp && path.basename(root).startsWith('finch-test-')) {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  return { root, vault: new Vault(root) };
}

const state = (opening = 0) => ({
  version: 1, accounts: [{ id: 'a', name: 'Private Checking', opening }],
  transactions: [], trades: [], attachments: ['private attachment text']
});

function sql(file, run) {
  const db = new DatabaseSync(file);
  try { return run(db); } finally { db.close(); }
}

test('separate files survive lock and switch, with reversible restore and capped backups', t => {
  const { vault } = sandbox(t);
  vault.create('Home', '', state());
  for (let n = 1; n <= 17; n++) vault.save(state(n));
  const files = vault.backups();
  assert.equal(files.length, 15);
  assert.deepEqual(vault.restore(files[0]), state(16));
  assert.deepEqual(vault.restore(vault.backups()[0]), state(17));
  assert.equal(vault.backup(), vault.backups()[0]);
  vault.create('Work', '', state(99));
  assert.deepEqual(vault.backups(), []);
  assert.throws(() => vault.restore(files[0]));
  vault.lock();
  assert.equal(vault.name, null);
  assert.throws(() => vault.save(state()));
  assert.deepEqual(vault.open('Home'), state(17));
  assert.deepEqual(vault.open('Work'), state(99));
});

test('encrypted saves use fresh nonces, preserve protected snapshots and reject tampering', t => {
  const { vault, root } = sandbox(t);
  const file = path.join(root, 'Books.finch');
  const password = 'unit test password';
  const nonce = () => sql(file, db => db.prepare('SELECT nonce FROM finch').get().nonce);
  vault.create('Books', password, state());
  const first = nonce();
  vault.save(state(100));
  assert.notDeepEqual(nonce(), first);
  const backup = vault.backups()[0];
  vault.lock();
  assert.deepEqual(vault.list(), [{ name: 'Books', locked: true }]);
  for (const db of [file, path.join(root, 'backups', 'Books', backup)]) {
    const raw = fs.readFileSync(db);
    assert.equal(raw.includes('Private Checking'), false);
    assert.equal(raw.includes('private attachment text'), false);
    assert.equal(raw.includes(password), false);
  }
  assert.throws(() => vault.open('Books'), /Password/);
  assert.throws(() => vault.open('Books', 'incorrect'), /Incorrect/);
  assert.deepEqual(vault.open('Books', password), state(100));
  assert.equal(vault.locked, true);
  assert.deepEqual(vault.restore(backup), state());
  vault.lock();
  sql(file, db => db.exec('UPDATE finch SET tag = zeroblob(16)'));
  assert.throws(() => vault.open('Books', password), /damaged/);
  assert.equal(vault.name, null);
});

test('importing an export authenticates first, rebuilds a separate copy and rejects extra schema', t => {
  const { vault, root } = sandbox(t);
  const file = path.join(root, 'copy.db');
  const password = 'books password';
  vault.create('Taxes', password, state(30));
  vault.exportTo(file);
  assert.deepEqual(fs.readFileSync(file), fs.readFileSync(path.join(root, 'Taxes.finch')));
  assert.throws(() => vault.exportTo(file));
  assert.throws(() => vault.importFrom(file, 'Wrong', 'bad'), /Incorrect/);
  assert.equal(vault.name, 'Taxes');
  assert.equal(vault.list().length, 1);
  assert.deepEqual(vault.importFrom(file, 'Other', password), state(30));
  assert.equal(vault.name, 'Other');
  assert.equal(vault.locked, true);
  assert.notDeepEqual(fs.readFileSync(file), fs.readFileSync(path.join(root, 'Other.finch')));
  sql(file, db => db.exec('CREATE VIEW extra AS SELECT id FROM finch'));
  assert.throws(() => vault.importFrom(file, 'Third', password), /unsupported/);
  assert.equal(vault.list().length, 2);
});

test('invalid names, states and accidental overwrite do not affect current file', t => {
  const { vault } = sandbox(t);
  vault.create("Household's Books", '', state());
  for (const name of ['../escape', '..\\escape', '/test', '.hidden', 'trailing.', 'CON', 'lpt1.foo', 'a:b', '']) {
    assert.throws(() => vault.create(name, '', state()));
  }
  assert.throws(() => vault.create(vault.name, '', state(20)), /already exists/);
  assert.throws(() => vault.restore('../file.finch'));
  assert.throws(() => vault.save({ ...state(), version: 2 }), /unsupported/);
  assert.deepEqual(vault.open(vault.name), state());
});

test('stale writers cannot overwrite a newer revision', t => {
  const { vault, root } = sandbox(t);
  vault.create('Home', '', state());
  const other = new Vault(root);
  other.open('Home');
  vault.save(state(55));
  assert.throws(() => other.save(state(99)), /changed/);
  assert.deepEqual(other.open('Home'), state(55));
  other.save(state(200));
  assert.deepEqual(vault.open('Home'), state(200));
});
