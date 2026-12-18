import { $, account, amount, btn, close, esc, field, modal, notify, option, options, select, table, tr } from './ui.js';
import { cents, upsertTransaction } from './ledger.js';
import { csvHeaders, csvMapping, matchImport, parseImport, readImportFile } from './importers.js';

const columns = {
  date: 'Date', payee: 'Payee', amount: 'Signed amount', direction: 'Debit or credit indicator',
  debit: 'Debit amount', credit: 'Credit amount', category: 'Category', memo: 'Memo',
  check: 'Check number', tags: 'Tags', status: 'Status', bankId: 'Transaction ID'
};
const label = source => /^\d{5,}$/.test(source) ? 'Account ••••' + source.slice(-4) : source;

function notices(errors) {
  if (!errors.length) return '';
  return `<details><summary class="negative">Review ${errors.length} import notices</summary>
    <ul>${errors.map(message => `<li>${esc(message)}</li>`).join('')}</ul></details>`;
}

export function simplefinRows(data) {
  const rows = [], errors = [], labels = new Map();
  if (data.errors?.length) errors.push('Some institutions reported errors. Check SimpleFIN Bridge before relying on this download.');
  let pending = 0;
  for (const a of data.accounts) {
    const sourceAccount = 'simplefin/' + a.id;
    const name = [a.org?.name, a.name, '••••' + String(a.id).slice(-4)].filter(Boolean).join(' · ');
    labels.set(sourceAccount, name);
    for (const tx of a.transactions || []) {
      if (tx.pending || !Number(tx.posted)) { pending++; continue; }
      try {
        rows.push({
          sourceAccount, sourceCurrency: a.currency, date: new Date(Number(tx.posted) * 1000).toISOString().slice(0, 10),
          amount: cents(tx.amount), payee: tx.payee || tx.description || '', memo: tx.memo || '',
          check: '', category: '', tags: [], status: 'C',
          ...(tx.id != null && { bankId: sourceAccount + '/' + tx.id })
        });
      } catch {
        errors.push('Skipped an invalid posting in ' + name + '.');
      }
    }
  }
  if (pending) errors.push('Skipped ' + pending + ' pending transactions.');
  return { rows, errors, labels };
}

const route = (from, to, date, value) => JSON.stringify([from, to, date, value]);

// Fold reciprocal entries from multi-account QIF files before committing.
// upsertTransaction writes both sides with fresh, mutually linked IDs.
export function prepareRows(state, rows, routes, transfers, applyRules) {
  const groups = new Map(), existing = new Map(), linked = new Map();
  for (const tx of state.transactions) {
    if (!existing.has(tx.accountId)) existing.set(tx.accountId, []);
    existing.get(tx.accountId).push(tx);
    if (tx.transferAccountId) linked.set(route(tx.accountId, tx.transferAccountId, tx.date, tx.amount), tx);
  }
  for (const row of rows) {
    const id = routes.get(row.sourceAccount || '');
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(applyRules({ ...row, accountId: id }));
  }
  const result = [], waiting = new Map();
  for (const [id, group] of groups) {
    const source = account(state, id);
    for (const { matchId, matchReason, transferName, ...tx } of matchImport(group, existing.get(id))) {
      const item = { tx, matchId, note: matchReason || '', caution: false };
      const dest = transferName && account(state, transfers.get(transferName));
      if (dest && dest !== source && source.currency === dest.currency && tx.amount !== 0) {
        tx.transferAccountId = dest.id;
        const direct = route(id, dest.id, tx.date, tx.amount);
        const opposite = route(dest.id, id, tx.date, -tx.amount);
        const pair = waiting.get(opposite)?.shift();
        if (pair) {
          pair.counter = tx;
          if (matchId && !pair.matchId) {
            pair.matchId = matchId;
            pair.note = matchReason;
          }
          continue;
        }
        const old = linked.get(direct);
        if (old) {
          item.matchId = old.id;
          item.note = 'Same transfer, amount and date';
        }
        if (!waiting.has(direct)) waiting.set(direct, []);
        waiting.get(direct).push(item);
      } else if (transferName || tx.splits?.some(part => part.transferName)) {
        item.caution = true;
        item.note = [item.note, 'Category only. No linked transfer will be created.'].filter(Boolean).join(' · ');
      } else if (tx.category === 'Opening Balance' && source.opening) {
        item.caution = true;
        item.note = 'This account already has an opening balance.';
      }
      result.push(item);
    }
  }
  return result;
}

// Matching adds bank identifiers and clears a pending register entry. The
// user's amounts, payees, notes, splits and reconciliation history stay intact.
function canLink(old, tx) {
  return old && old.accountId === tx.accountId && old.amount === tx.amount &&
    (!old.bankId || !tx.bankId || old.bankId === tx.bankId) &&
    ((!old.bankId && tx.bankId) || (!old.status && tx.status));
}

export function addRows(state, selected, links = []) {
  const used = new Set();
  for (const { matchId, tx } of links) {
    const old = state.transactions.find(t => t.id === matchId);
    if (used.has(matchId)) throw new Error('Choose just one match for each register entry.');
    if (!canLink(old, tx)) throw new Error('A proposed match changed. Review the statement again.');
    used.add(matchId);
    if (tx.bankId) old.bankId = tx.bankId;
    if (tx.sourceAccount) old.sourceAccount = tx.sourceAccount;
    if (!old.status && tx.status) old.status = 'C';
  }
  const categories = new Set(state.categories);
  for (const { tx, counter } of selected) {
    const saved = upsertTransaction(state, tx);
    if (counter) {
      const other = state.transactions.at(-1);
      if (other.id !== saved.transferId) throw new Error('Unable to pair this transfer.');
      Object.assign(other, counter, { category: 'Transfer' });
    }
    if (!saved.transferAccountId) {
      for (const part of saved.splits?.length ? saved.splits : [saved]) {
        if (part.category) categories.add(part.category);
      }
    }
  }
  state.categories = [...categories];
}

export function installImports(ctx) {
  const { on, commit, accountOptions, applyRules } = ctx;
  const state = () => typeof ctx.state === 'function' ? ctx.state() : ctx.state;
  const current = () => typeof ctx.activeId === 'function' ? ctx.activeId() : ctx.activeId;

  on('import', id => {
    if (!state().accounts.some(a => !a.closed)) throw new Error('Add an open account before importing transactions.');
    modal('Import transactions', `
      ${select('Import into', 'account', accountOptions(id || current()))}
      ${field('Statement file', 'file', '', 'file', 'accept=".csv,.qif,.ofx,.qfx" required')}
      <p class="muted">Choose a CSV, Quicken QIF, OFX or QFX file. You can review each transaction before saving.</p>`,
    async ({ file, account }, form) => {
      if (!file?.size) throw new Error('Choose a statement file with transactions.');
      const format = file.name.split('.').pop().toLowerCase();
      const text = await readImportFile(file);
      if (!form.isConnected) return;
      if (format === 'csv') {
        const headers = csvHeaders(text), guessed = csvMapping(text);
        if (!headers.length) throw new Error('No CSV column headers found.');
        const body = Object.entries(columns).map(([key, name]) =>
          select(name, key, option('', 'Ignore') + options(headers, guessed[key]))).join('');
        const dateOrder = select('Date format', 'dateOrder', option('', 'Automatic') +
          option('MDY', 'Month / day / year') + option('DMY', 'Day / month / year'));
        modal('Match CSV columns', `<p class="muted">${esc(file.name)} · Choose a signed amount or separate debit and credit columns.</p>
          <div class="grid2">${body}${dateOrder}</div>`, mapping => {
          if (mapping.amount && (mapping.debit || mapping.credit)) {
            throw new Error('Choose either a signed amount or separate debit and credit columns. Set unused fields to Ignore.');
          }
          choose(parseImport(text, format, mapping), account);
        }, 'Review transactions');
      } else choose(parseImport(text, format), account);
    }, 'Continue');
  });

  on('bank', async () => {
    const bank = window.finch;
    if (!bank) {
      modal('Bank connections', `<p>Connect SimpleFIN Bridge in the desktop app. You can also import downloaded bank statements on this device.</p>
        ${btn('import', 'Import statement', '', 'btn primary', 'upload')}`);
      return;
    }
    if (!await bank.connected()) {
      modal('Connect SimpleFIN Bridge', `
        <p>Open a password-protected data file, then paste a one-time setup token from SimpleFIN Bridge.</p>
        ${field('Setup token', 'token', '', 'password', 'required autocomplete="off" spellcheck="false"')}
        <p class="muted">Finch stores access on this computer. You choose when to download transactions.</p>`,
      async ({ token }, form) => {
        await bank.linkBank(token.trim());
        if (form.isConnected) connected(bank);
      }, 'Connect');
    } else connected(bank);
  });

  function connected(bank) {
    modal('SimpleFIN Bridge', `<p class="positive">Connected on this computer</p>
      <p>Download posted transactions from the last 30 days. Choose the accounts to update and review possible matches.</p>
      ${btn('disconnect-bank', 'Disconnect', '', 'link negative')}`,
    async (_, form) => {
      if (!state().accounts.some(a => !a.closed)) throw new Error('Create an open account before downloading transactions.');
      const submit = form.querySelector('[type=submit]');
      submit.disabled = true;
      submit.textContent = 'Downloading…';
      try {
        const data = await bank.getBank();
        if (form.isConnected) choose(simplefinRows(data), '');
      } finally {
        submit.disabled = false;
        submit.textContent = 'Download transactions';
      }
    }, 'Download transactions');
  }
  on('disconnect-bank', () => modal('Disconnect SimpleFIN?', `
    <p>This removes local access for this file and keeps your imported transactions. You can revoke the authorization in SimpleFIN Bridge.</p>`,
  async () => {
    await window.finch.disconnect();
    close();
    notify('Bank connection removed');
  }, 'Disconnect'));

  function choose({ rows, errors, labels }, fallback) {
    if (!rows.length) throw new Error(['No posted transactions available.', ...errors.slice(0, 3)].join(' '));
    const s = state();
    const sources = [...new Set(rows.map(r => r.sourceAccount || ''))];
    const targets = [...new Set(rows.map(r => r.transferName).filter(t => t && !sources.includes(t)))];
    function next(routes, transfers) {
      if (![...routes.values()].some(Boolean)) throw new Error('Choose at least one destination account.');
      for (const row of rows) {
        const dest = account(s, routes.get(row.sourceAccount || ''));
        if (dest && row.sourceCurrency && dest.currency !== row.sourceCurrency) {
          throw new Error('Choose a ' + row.sourceCurrency + ' account for this statement.');
        }
      }
      review(prepareRows(s, rows, routes, transfers, applyRules), errors);
    }
    if (sources.length === 1 && !targets.length && fallback && !sources[0]) {
      return next(new Map([['', fallback]]), new Map());
    }
    const prior = new Map(s.transactions.filter(t => t.sourceAccount).map(t => [t.sourceAccount, t.accountId]));
    function suggestion(name) {
      return prior.get(name) || s.accounts.find(a => !a.closed && a.name.toLowerCase() === name.toLowerCase())?.id;
    }
    const choices = sources.map((source, i) => {
      const name = labels?.get(source) || label(source) || 'Statement';
      const group = rows.filter(r => (r.sourceAccount || '') === source);
      const count = group.length + ' entries' + (group[0]?.sourceCurrency ? ' · ' + group[0].sourceCurrency : '');
      const selected = sources.length === 1 && fallback ? fallback : suggestion(source);
      return select(name + ' · ' + count, 'src' + i, option('', 'Skip account') + accountOptions(selected || ''));
    });
    const other = targets.map((target, i) => select('Transfers to ' + target, 'dest' + i,
      option('', 'Leave unlinked') + accountOptions(suggestion(target) || '')));
    modal('Match accounts', `<p class="muted">Choose a Finch account for each statement. Only selected accounts will be imported.</p>
      ${choices.join('')}${other.join('')}${notices(errors)}`, data => {
      const routes = new Map(sources.map((source, i) => [source, data['src' + i]]));
      const used = [...routes.values()].filter(Boolean);
      if (used.length !== new Set(used).size) throw new Error('Choose a different account for each statement.');
      const transfers = new Map(routes);
      targets.forEach((t, i) => transfers.set(t, data['dest' + i]));
      next(routes, transfers);
    }, 'Review transactions');
  }

  function review(items, errors) {
    const s = state();
    const newEntries = items.filter(x => !x.matchId && !x.caution);
    const selected = new Set(newEntries);
    const links = new Set();
    const matches = items.filter(x => x.matchId);
    const flagged = items.filter(x => x.caution);
    const old = new Map(s.transactions.map(t => [t.id, t]));
    const groups = [
      ['All entries', items], ['New', newEntries], ['Possible duplicates', matches], ['Needs review', flagged]
    ];
    modal('Review transactions', `
      <div class="row between"><strong id="selected-count"></strong>
        <button class="link" id="new-only" type="button">Select new</button>
        <button class="link" id="clear-import" type="button">Clear all</button></div>
      ${matches.length || flagged.length ? `<p class="muted">${matches.length} possible duplicates and ${flagged.length} entries needing review.
      Use Add for another copy. Match updates only the bank reference and cleared status of an existing entry.</p>` : ''}
      ${notices(errors)}
      <div class="row between">
        <select id="import-filter" aria-label="Filter transactions">
          ${groups.map(([name, group], i) => option(i, name + ' (' + group.length + ')')).join('')}
        </select>
        <div class="row">
          <button class="btn small" type="button" id="prev-import">Previous</button>
          <span id="page-import" class="muted"></span>
          <button class="btn small" type="button" id="next-import">Next</button>
        </div>
      </div>
      <div id="import-rows"></div>`,
    async () => {
      if (!selected.size && !links.size) throw new Error('Choose at least one transaction.');
      const entries = items.filter(item => selected.has(item));
      const changed = [...entries, ...links];
      await commit('Import ' + changed.length + ' transactions', () => addRows(s, entries, links));
      if (changed.every(entry => entry.tx.accountId === changed[0].tx.accountId)) ctx.go?.('Transactions', changed[0].tx.accountId);
    }, 'Import selected');

    const dialog = $('#modal');
    dialog.style.width = 'min(820px, 96vw)';
    dialog.addEventListener('close', () => dialog.style.removeProperty('width'), { once: true });
    const size = 40;
    let page = 0;
    function update() {
      $('#selected-count').textContent = selected.size + ' to add · ' + links.size + ' to match';
      $('#modal [type=submit]').disabled = !selected.size && !links.size;
    }
    function draw() {
      const group = groups[+$('#import-filter').value][1];
      const visible = group.slice(page * size, (page + 1) * size);
      const pages = Math.max(1, Math.ceil(group.length / size));
      $('#page-import').textContent = (page + 1) + ' / ' + pages;
      $('#prev-import').disabled = !page;
      $('#next-import').disabled = page + 1 >= pages;
      $('#import-rows').innerHTML = table(['Add', 'Date / account', 'Payee / category', 'Amount'], visible.map((item, i) => {
        const { tx, matchId, note } = item;
        const a = account(s, tx.accountId);
        const linked = account(s, tx.transferAccountId);
        const category = linked ? 'Transfer · ' + linked.name : tx.splits?.length ? 'Split · ' + tx.splits.length : tx.category || 'Uncategorized';
        const other = old.get(matchId);
        const why = other ? note + ' · ' + other.date + ' ' + other.payee : matchId ? note + ' · In this file' : note;
        const link = canLink(other, tx) ?
          `<label class="check"><input type="checkbox" data-idx="${i}" data-link="yes" ${links.has(item) ? 'checked' : ''}>Match existing</label>` : '';
        return tr(
          `<input type="checkbox" data-idx="${i}" aria-label="Add ${esc(tx.payee)} on ${esc(tx.date)}" ${selected.has(item) ? 'checked' : ''}>`,
          esc(tx.date) + `<div class="muted">${esc(a.name)}</div>`,
          `<div style="white-space:normal;overflow-wrap:anywhere">${esc(tx.payee || tx.memo || '—')}
            <div class="muted">${esc(category)}</div>${why ? `<small class="negative">${esc(why)}</small>` : ''}${link}</div>`,
          amount(tx.amount, a.currency)
        );
      }));
      $('#import-rows').onchange = event => {
        const item = visible[+event.target.dataset.idx];
        links.delete(item);
        selected.delete(item);
        if (event.target.checked) {
          (event.target.dataset.link ? links : selected).add(item);
          for (const el of event.target.closest('tr').querySelectorAll('input')) el.checked = el === event.target;
        }
        update();
      };
      update();
    }
    $('#new-only').onclick = () => { links.clear(); selected.clear(); newEntries.forEach(x => selected.add(x)); draw(); };
    $('#clear-import').onclick = () => { links.clear(); selected.clear(); draw(); };
    $('#prev-import').onclick = () => { page--; draw(); };
    $('#next-import').onclick = () => { page++; draw(); };
    $('#import-filter').onchange = () => { page = 0; draw(); };
    draw();
  }
}
