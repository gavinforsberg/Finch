import test from 'node:test';
import assert from 'node:assert/strict';
import { createBrowserVault, encodeCopy, receiveCopy } from '../public/sync.js';

const sample = (amount = -12345) => ({
  version: 1,
  accounts: [{ id: 'checking', name: 'Family checking', currency: 'USD', opening: 50000 }],
  transactions: [{ id: 't1', accountId: 'checking', date: '2026-12-10', payee: 'Café Étude', amount }],
  trades: [],
  attachments: [{ name: 'receipt.txt', data: 'Y2FmZQ==' }]
});
const password = 'test passphrase 042';

test('portable snapshots round-trip Unicode, attachments and signed cents with independent randomness', async () => {
  const source = { ...sample(), simplefinToken: 'private', simplefinAccessUrl: 'private' };
  const a = await encodeCopy(source, password);
  const b = await encodeCopy(source, password);
  assert.notDeepEqual(a.subarray(10, 26), b.subarray(10, 26));
  assert.notDeepEqual(a.subarray(26, 38), b.subarray(26, 38));
  assert.ok(!Buffer.from(a).includes('Family checking'));
  assert.deepEqual(await receiveCopy(new Blob([a]), password), sample());
  assert.equal(source.simplefinToken, 'private');
});

test('transfers require a password, reject damaged files and check the data version', async () => {
  await assert.rejects(encodeCopy(sample(), '   '), /password/);
  await assert.rejects(encodeCopy({ ...sample(), version: 2 }, password), /unsupported/);
  await assert.rejects(receiveCopy(new Blob(['invalid']), password), /finchsync/);
  const data = await encodeCopy(sample(), password);
  await assert.rejects(receiveCopy(new Blob([data]), 'different'), /incorrect/);
  data[data.length - 1] ^= 1;
  await assert.rejects(receiveCopy(new Blob([data]), password), /damaged/);
});

// Mirrors the IndexedDB adapter's revision contract while keeping the suite
// runnable in plain Node without a browser or extra npm dependencies.
function memoryStore() {
  const files = new Map();
  const snapshots = new Map();
  const id = (name, version) => JSON.stringify([name, version]);
  return {
    snapshots,
    async list() { return [...files.values()]; },
    async metadata(name) { return files.get(name); },
    async snapshot(name, version) { return snapshots.get(id(name, version)); },
    async commit(meta, expected, payload, obsolete = []) {
      if (files.get(meta.name)?.revision !== expected) throw new Error('Revision conflict');
      files.set(meta.name, structuredClone(meta));
      if (payload) snapshots.set(id(meta.name, meta.current), structuredClone(payload));
      for (const version of obsolete) snapshots.delete(id(meta.name, version));
    }
  };
}

test('browser sessions lock and authenticate each encrypted revision before restoration', async () => {
  const store = memoryStore();
  const vault = createBrowserVault(store);
  await vault.create('Household', password, sample());
  await vault.save(sample(-5));
  assert.deepEqual(await vault.list(), [{ name: 'Household', locked: true }]);
  const [a, b] = [...store.snapshots.values()];
  assert.notDeepEqual(a.iv, b.iv);
  assert.ok(!Buffer.from(b.data).includes('Café Étude'));
  await vault.lock();
  await assert.rejects(vault.save(sample()), /Open/);
  await assert.rejects(vault.open('Household', 'wrong password'), /incorrect/);
  assert.deepEqual(await vault.open('Household', password), sample(-5));
  const [backup] = await vault.backups();
  assert.deepEqual(await vault.restore(backup), sample());
  assert.equal((await vault.backups()).length, 2);
  assert.deepEqual(await vault.open('Household', password), sample());
});

test('automatic backup rotation retains manual versions and restores without losing current work', async () => {
  const store = memoryStore();
  const vault = createBrowserVault(store);
  await vault.create('Home', '', sample());
  const pinned = await vault.backup();
  for (let i = 1; i <= 20; i++) await vault.save(sample(i));
  assert.equal((await vault.backups()).length, 13);
  assert.equal(store.snapshots.size, 14);
  assert.deepEqual(await vault.restore(pinned), sample());
  const [recent] = await vault.backups();
  assert.deepEqual(await vault.restore(recent), sample(20));
  await assert.rejects(vault.restore('missing'), /Backup/);
});

test('stale tabs and repeated file names cannot overwrite data', async () => {
  const store = memoryStore();
  const first = createBrowserVault(store), second = createBrowserVault(store);
  await first.create('Home', '', sample());
  await second.open('Home');
  await first.save(sample(10));
  await assert.rejects(second.save(sample(99)), /conflict/);
  await assert.rejects(second.create('Home', '', sample(100)), /conflict/);
  assert.deepEqual(await second.open('Home'), sample(10));
  await second.create('Business', '', sample(20));
  assert.equal((await second.list()).length, 2);
  assert.equal((await second.backups()).length, 0);
});
