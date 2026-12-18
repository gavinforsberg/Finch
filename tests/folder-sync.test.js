import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncHandlers } from '../folder-sync.cjs';
import { Vault } from '../storage.cjs';
import { inspectSync, finishSync } from '../public/folder-sync.js';
import { encodeCopy, receiveCopy } from '../public/sync.js';

const password = 'shared test password';
const sample = n => ({
  version: 1, accounts: [{ id: 'bank', name: 'Private account', opening: n }],
  transactions: [], trades: []
});

function setup(t) {
  const tmp = path.resolve(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tmp, 'finch-sync-'));
  const file = path.join(root, 'shared.finchsync');
  t.after(() => {
    if (path.dirname(root) === tmp && /^finch-sync-[a-z0-9]{6}$/i.test(path.basename(root))) {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  });
  function device(name, amount) {
    const folder = path.join(root, name);
    const storage = new Vault(path.join(folder, 'Files'));
    const state = storage.create('Home', '', sample(amount));
    const dialog = {
      showOpenDialog: async () => ({ filePaths: [file] }),
      showSaveDialog: async () => ({ filePath: file })
    };
    const api = syncHandlers({ storage, dialog, root: folder });
    const commit = async (_label, fn) => { fn(); storage.save(state); };
    return {
      folder, api, state, storage, dialog,
      plan: (pw = password) => inspectSync(api, api.syncInfo(), state, pw),
      finish: plan => finishSync(api, plan, state, password, commit)
    };
  }
  return { root, file, device };
}

test('two local vaults exchange edits both ways, backup on pull and detect conflicts', async t => {
  const { file, device } = setup(t);
  const a = device('first', 100), b = device('second', 1);
  await a.api.pickSync('create');
  const initial = await a.plan();
  assert.equal(initial.action, 'push');
  await a.finish(initial);
  assert.equal((await a.plan()).action, 'same');
  assert.ok(!fs.readFileSync(file).includes('Private account'));
  assert.ok(!fs.readFileSync(file).includes(password));
  const info = a.api.syncInfo();
  assert.match(info.localDigest, /^[a-f0-9]{64}$/);
  assert.notEqual(info.remoteDigest, info.localDigest);
  const metaFile = fs.readdirSync(a.folder).find(name => name.endsWith('.json'));
  assert.ok(!fs.readFileSync(path.join(a.folder, metaFile)).includes(password));
  await b.api.pickSync('open');
  await assert.rejects(b.plan('incorrect'), /incorrect/);
  const first = await b.plan();
  assert.equal(first.action, 'first');
  assert.equal(b.state.accounts[0].opening, 1);
  await b.finish(first);
  assert.deepEqual(a.state, b.state);
  assert.equal(b.storage.backups().length, 1);
  b.state.accounts[0].opening = 200;
  b.storage.save(b.state);
  const push = await b.plan();
  assert.equal(push.action, 'push');
  await b.finish(push);
  const pull = await a.plan();
  assert.equal(pull.action, 'pull');
  await a.finish(pull);
  assert.equal(a.state.accounts[0].opening, 200);
  assert.equal(a.storage.backups().length, 1);

  a.state.accounts[0].opening = 300;
  b.state.accounts[0].opening = 500;
  await a.finish(await a.plan());
  const changed = await b.plan();
  assert.equal(changed.action, 'conflict');
  await assert.rejects(b.finish(changed), /conflict/);
  assert.equal(b.state.accounts[0].opening, 500);
  assert.deepEqual(await receiveCopy(new Blob([fs.readFileSync(file)]), password), a.state);
});

test('concurrent edits after review, stale links, missing copies and writer locks fail safely', async t => {
  const { file, device } = setup(t);
  const a = device('A', 100);
  const info = await a.api.pickSync('create');
  const first = await a.plan();
  a.state.accounts[0].opening++;
  await assert.rejects(a.finish(first), /local file changed/);
  assert.equal(fs.existsSync(file), false);
  await a.finish(await a.plan());
  a.state.accounts[0].opening++;
  const plan = await a.plan();
  const other = Buffer.from(await encodeCopy(sample(999), password));
  fs.writeFileSync(file, other);
  assert.throws(() => a.api.writeSync(other, plan.expected, plan.local, plan.linkId), /shared file changed/);
  assert.deepEqual(fs.readFileSync(file), other);
  fs.writeFileSync(file + '.lock', '');
  assert.throws(() => a.api.writeSync(other, null), /busy/);
  fs.unlinkSync(file + '.lock');
  assert.throws(() => a.api.readSync('wrong-link'), /link changed/);
  a.storage.create('Business', '', sample(600));
  assert.equal(a.api.syncInfo(), null);
  assert.throws(() => a.api.readSync(info.linkId), /link changed/);
  a.storage.open('Home');
  assert.equal(a.api.syncInfo().linkId, info.linkId);
  fs.unlinkSync(file);
  await assert.rejects(a.plan(), /missing/);
  assert.throws(() => a.api.writeSync(other, null), /missing/);
});

test('picker refuses to replace existing files and unlink preserves encrypted data', async t => {
  const { file, device } = setup(t);
  const dev = device('B', 1);
  fs.writeFileSync(file, 'Not an encrypted snapshot');
  await assert.rejects(dev.api.pickSync('open'), /supported/);
  await assert.rejects(dev.api.pickSync('create'), /exists/);
  const bytes = Buffer.from(await encodeCopy(sample(500), password));
  fs.writeFileSync(file, bytes);
  await dev.api.pickSync('open');
  const plan = await dev.plan();
  fs.writeFileSync(file, await encodeCopy(sample(600), password));
  await assert.rejects(dev.finish(plan), /shared file changed/);
  assert.deepEqual(dev.state, sample(1));
  const before = fs.readFileSync(file);
  dev.api.unlinkSync();
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(dev.api.syncInfo(), null);
  dev.dialog.showOpenDialog = async () => ({ filePaths: [] });
  assert.equal(await dev.api.pickSync('open'), null);
});
