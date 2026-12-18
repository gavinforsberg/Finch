import { encodeCopy, receiveCopy } from './sync.js';
import { modal, btn, field, esc, close, notify } from './ui.js';

async function digest(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

// Compare the contents as well as the encrypted envelope. Encrypting the same
// document twice produces different salts and ciphertext.
async function fingerprint(state, linkId) {
  const doc = { ...state };
  delete doc.simplefinToken;
  delete doc.simplefinAccessUrl;
  return digest(new TextEncoder().encode(JSON.stringify([linkId, doc])));
}

export async function inspectSync(api, info, state, password) {
  const { linkId } = info;
  const local = await fingerprint(state, linkId);
  const bytes = await api.readSync(linkId);
  if (!bytes) {
    if (info.remoteDigest || info.mode !== 'create') throw new Error('The linked file is missing. Wait for the folder to sync or restore it.');
    return { action: 'push', linkId, local, expected: null };
  }
  const expected = await digest(bytes);
  const remote = await receiveCopy(new Blob([bytes]), password);
  const incoming = await fingerprint(remote, linkId);
  let action;
  if (incoming === local) action = 'same';
  else if (!info.localDigest) action = info.mode === 'open' ? 'first' : 'conflict';
  else if (local === info.localDigest) action = 'pull';
  else if (incoming === info.localDigest) action = 'push';
  else action = 'conflict';
  return { action, expected, linkId, local, incoming, remote };
}

export async function finishSync(api, plan, state, password, commit, active = () => true) {
  const { action, linkId, expected, local, incoming, remote } = plan;
  async function verifyLocal() {
    if (await fingerprint(state, linkId) !== local || !active()) throw new Error('The local file changed. Start sync again.');
  }
  if (action === 'conflict') throw new Error('Both copies changed. Resolve the conflict before syncing.');
  await verifyLocal();
  if (action === 'push') {
    const data = await encodeCopy(state, password);
    await verifyLocal();
    return api.writeSync(data, expected, local, linkId);
  }
  if (action === 'pull' || action === 'first') {
    const current = await api.readSync(linkId);
    if (!current || await digest(current) !== expected) throw new Error('The shared file changed. Start sync again.');
    await verifyLocal();
    // The regular save path validates the state, takes a versioned SQLite
    // backup and records the prior document in Undo before reporting success.
    await commit('Received shared changes', () => {
      for (const key of Object.keys(state)) delete state[key];
      Object.defineProperties(state, Object.getOwnPropertyDescriptors(remote));
    });
  }
  // Never advance the baseline until the new document is safely stored.
  return api.writeSync(null, expected, incoming, linkId);
}

const summary = doc => doc.accounts.length + ' accounts · ' + doc.transactions.length + ' transactions · ' + doc.trades.length + ' trades';
const stillOpen = form => form.isConnected && form.closest('dialog')?.open;
const counts = (state, remote) => `<p><strong>This computer</strong><br>${summary(state)}</p>
  <p><strong>Shared file</strong><br>${summary(remote)}</p>`;

export function installFolderSync(ctx) {
  const api = window.finch;
  if (!api?.syncInfo) return;
  const { state, commit, on } = ctx;
  const disconnect = info => modal('Disconnect this file?', `
    <p>The local data file and the encrypted shared copy will both stay in place.</p>`,
  async () => {
    await api.unlinkSync(info.linkId);
    close();
    notify('Folder disconnected');
  }, 'Disconnect');

  function review(plan, info) {
    if (plan.action === 'conflict') {
      modal('Both copies changed', `
        <p>Finch kept both versions unchanged. Open the shared file as a separate data file to compare the changes manually.</p>
        ${counts(state, plan.remote)}
        <div class="row wrap">${btn('newFile', 'Open as separate copy', 'receive', 'btn primary')}
          ${btn('send', 'Export local copy')}${btn('unlinkFolder', 'Disconnect', '', 'link negative')}</div>
        <small>After combining your changes, disconnect and create a new sync file. Link your other computer to that new file.</small>`);
      return;
    }
    modal(plan.action === 'first' ? 'Use the shared file here?' : 'Receive shared changes?', `
      ${counts(state, plan.remote)}
      <p>Replace all records in this local file with the shared version. Finch saves the current version in Backups first.</p>
      <div class="row wrap">${btn('newFile', 'Open as separate copy', 'receive', 'link')}</div>`,
    async (_, form) => {
      await finishSync(api, plan, state, null, commit, () => stillOpen(form));
      ctx.go?.('Home');
    }, 'Back up and receive');
  }

  function show(info) {
    if (!info) {
      modal('Sync with another computer', `
        <p>Choose a folder already shared between your computers, such as iCloud Drive or OneDrive. Finch writes an encrypted .finchsync file there.</p>
        <div class="row wrap">${btn('pickFolder', 'Create sync file', 'create', 'btn primary', 'plus')}
          ${btn('pickFolder', 'Link existing file', 'open', 'btn', 'folder')}</div>
        <small>Use Sync now on one computer at a time. Wait for your folder to finish updating before switching devices. Bank credentials stay on this device.</small>`);
      return;
    }
    on('unlinkFolder', () => disconnect(info));
    const first = info.mode === 'create' && !info.remoteDigest;
    const last = info.syncedAt ? 'Last synced ' + new Date(info.syncedAt).toLocaleString() : 'Ready for first sync';
    modal('Folder sync', `
      <strong>${esc(last)}</strong><small style="overflow-wrap:anywhere">${esc(info.path)}</small>
      <p>${first ? 'Create an encrypted copy of this file. Keep this password for both computers.' :
        'Wait for your shared folder to finish updating. Finch checks both copies and asks before replacing local records.'}</p>
      ${field('Sync password', 'password', '', 'password', first ? 'required minlength="8" autocomplete="new-password"' : 'required autocomplete="off"')}
      ${first ? field('Confirm password', 'confirm', '', 'password', 'required autocomplete="new-password"') : ''}
      <div class="row between"><small>Passwords are not saved.</small>${btn('unlinkFolder', 'Disconnect', '', 'link negative')}</div>`,
    async ({ password, confirm }, form) => {
      if (first && password !== confirm) throw new Error('Passwords must match.');
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      submit.textContent = 'Checking…';
      try {
        const plan = await inspectSync(api, info, state, password);
        if (!stillOpen(form)) return;
        if (['conflict', 'first', 'pull'].includes(plan.action)) return review(plan, info);
        await finishSync(api, plan, state, password, commit, () => stillOpen(form));
        if (stillOpen(form)) {
          close();
          notify(plan.action === 'push' ? 'Encrypted shared file updated' : 'Both copies are up to date');
        }
      } finally {
        submit.disabled = false;
        submit.textContent = 'Sync now';
      }
    }, 'Sync now');
  }
  on('sync', async () => show(await api.syncInfo()));
  on('pickFolder', async mode => {
    const info = await api.pickSync(mode);
    if (info) show(info);
  });
}
