import { cents } from './ledger.js';

// Quicken and many banks still generate ANSI downloads. Prefer UTF-8 when valid.
export async function readImportFile(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const invalid = message => { throw new Error(message); };

// Parse calendar components without timezone conversion. Bank posting dates
// must not move when a user opens the same file in a different time zone.
function calendarDate(value, order) {
  const raw = String(value ?? '').trim().replace(/’/g, "'");
  const date = raw.replace(/\s*([/.\-'])\s*/g, '$1').replace(/\s+/g, ' ');
  let y, m, d, match;
  if ((match = /^(\d{4})(\d\d)(\d\d)(?:\d{4,6}(?:\.\d+)?(?:\[[^\]]+\])?)?$/.exec(date))) {
    [, y, m, d] = match;
  } else if ((match = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?:[ T]\d{1,2}:.*)?$/.exec(date))) {
    [, y, m, d] = match;
  } else if ((match = /^(\d{1,2})([./-])(\d{1,2})[./'-](\d{1,2}|\d{4})(?:[ T]\d{1,2}:.*)?$/.exec(date))) {
    const dayFirst = order === 'DMY' || (!order && (match[2] === '.' || +match[1] > 12));
    m = match[dayFirst ? 3 : 1];
    d = match[dayFirst ? 1 : 3];
    y = match[4];
  } else if ((match = /^(\d{1,2})[ -]([a-z]+)[ -](\d{2}|\d{4})$/i.exec(date))) {
    [, d, m, y] = match;
  } else if ((match = /^([a-z]+)[ -](\d{1,2}),?[ -](\d{2}|\d{4})$/i.exec(date))) {
    [, m, d, y] = match;
  } else {
    invalid('Missing or unrecognized date' + (raw ? ' “' + raw + '”' : ''));
  }
  if (isNaN(m)) m = months.indexOf(m.slice(0, 3).toLowerCase()) + 1;
  if (y.length <= 2) y = +y + (date.includes("'") || +y < 70 ? 2000 : 1900);
  const stamp = new Date(Date.UTC(+y, +m - 1, +d));
  if (stamp.getUTCFullYear() !== +y || stamp.getUTCMonth() + 1 !== +m || stamp.getUTCDate() !== +d) {
    invalid('Invalid date “' + raw + '”');
  }
  return stamp.toISOString().slice(0, 10);
}

function amount(value) {
  let input = String(value ?? '').trim().replace(/\u2212/g, '-');
  const debit = /(?:dr|-)$/i.test(input) || /^\(.*\)$/.test(input);
  input = input.replace(/(?:dr|cr|-)$/i, '').replace(/^\((.*)\)$/, '$1')
    .replace(/[\s\p{Sc}]/gu, '').replace(/^(?:USD|CAD|EUR|GBP|AUD|JPY)/i, '');
  if (/^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}$/.test(input)) {
    input = input.replace(/\./g, '').replace(',', '.');
  }
  if (!/^[+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/.test(input)) {
    invalid(input ? 'Invalid amount “' + value + '”' : 'Missing amount');
  }
  input = input.replace(/,/g, '');
  const result = cents(input);
  return debit ? -Math.abs(result) : result;
}

function status(value) {
  const key = (value ?? '').trim().toLowerCase();
  if (['x', 'r', 'reconciled', 'reconcile'].includes(key)) return 'R';
  if (['c', '*', 'cleared', 'posted', 'yes', 'y', '1'].includes(key)) return 'C';
  return '';
}

function classify(category) {
  const name = (category ?? '').trim();
  const transfer = /^\[([^\]]+)\]$/.exec(name);
  return transfer ? { category: name, transferName: transfer[1].trim() } : { category: name };
}

const csvAliases = {
  date: ['date', 'posted date', 'posting date', 'post date', 'date posted', 'transaction date', 'trans date', 'txn date', 'booking date', 'value date', 'effective date', 'completed date', 'dtposted'],
  payee: ['payee', 'payee name', 'merchant', 'merchant name', 'name', 'transaction description', 'description', 'transaction details', 'original description', 'details', 'narrative', 'counterparty'],
  amount: ['amount', 'transaction amount', 'amount USD', 'amount CAD', 'amount EUR', 'amount GBP', 'net amount', 'signed amount', 'value', 'trnamt'],
  debit: ['debit', 'debits', 'debit amount', 'withdrawal', 'withdrawals', 'withdrawal amount', 'money out', 'payment', 'payments', 'charge', 'charges', 'outflow', 'paid out'],
  credit: ['credit', 'credits', 'credit amount', 'deposit', 'deposits', 'deposit amount', 'money in', 'inflow', 'paid in'],
  direction: ['direction', 'debit credit', 'credit debit', 'debit credit indicator', 'transaction type', 'trans type', 'type'],
  category: ['category', 'categories', 'transaction category'],
  memo: ['memo', 'notes', 'note', 'comment', 'comments', 'additional information', 'description', 'details'],
  check: ['check', 'check number', 'check no', 'check num', 'chk num', 'cheque', 'cheque number', 'number', 'num'],
  tags: ['tags', 'tag', 'class', 'classes', 'labels'],
  status: ['status', 'cleared', 'clr', 'reconcile status', 'transaction status'],
  bankId: ['fitid', 'bank id', 'transaction id', 'transaction identifier', 'transaction reference number', 'txn id']
};

function csvDialect(text) {
  const explicit = /^sep=(.)\n/i.exec(text);
  if (explicit) return { separator: explicit[1], offset: explicit[0].length };
  // Unquoted decimal commas and punctuation in descriptions are common in
  // tab- or semicolon-delimited files. Recognizable headings take priority.
  for (const header of text.slice(0, 8192).split('\n', 12)) {
    for (const separator of [',', ';', '\t', '|']) {
      if (!header.includes(separator)) continue;
      const guessed = suggestColumns(header.split(separator));
      if (guessed.date && (guessed.amount || guessed.debit || guessed.credit)) return { separator, offset: 0 };
    }
  }
  const counts = [',', ';', '\t', '|'].map(separator => ({ separator, count: 0 }));
  let quoted = false, line = 0;
  for (let i = 0; i < text.length && line < 12; i++) {
    const char = text[i];
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === '\n') line++;
    else if (!quoted) {
      for (const item of counts) if (char === item.separator) item.count++;
    }
  }
  return { separator: counts.sort((a, b) => b.count - a.count)[0].separator, offset: 0 };
}

// Quoted commas, literal double quotes and embedded line breaks are legal in
// bank exports. Keep physical line numbers for actionable import errors.
function readCsv(text, headerOnly = false) {
  text = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const { separator, offset } = csvDialect(text);
  let quoted = false, afterQuote = false, value = '', fields = [], error = '';
  let line = offset ? 2 : 1, start = line;
  const records = [];
  for (let i = offset; i <= text.length; i++) {
    const char = text[i];
    if (quoted && char === '"') {
      if (text[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; afterQuote = true; }
    } else if (!quoted && char === '"' && !value.trim() && !afterQuote) {
      quoted = true;
      value = '';
    } else if (char === undefined || (!quoted && (char === separator || char === '\n'))) {
      fields.push(value.trim());
      value = '';
      afterQuote = false;
      if (char === separator) continue;
      if (quoted) error = 'Unclosed quoted field';
      if (fields.some(Boolean) || error) {
        records.push({ fields, error, line: start });
        if (headerOnly && records.length >= 12) break;
      }
      fields = [];
      error = '';
      start = line + 1;
    } else {
      if (afterQuote && !/\s/.test(char)) error = 'Unexpected text after a quoted field';
      value += char;
    }
    if (char === '\n') line++;
  }
  // Some statements prepend account metadata before the real column headings.
  const headerIndex = records.slice(0, 12).findIndex(({ fields }) => {
    const guessed = suggestColumns(fields);
    return guessed.date && (guessed.amount || guessed.credit || guessed.debit);
  });
  const header = records[Math.max(headerIndex, 0)];
  const seen = new Set();
  const names = (header?.fields ?? []).map((heading, index) => {
    const base = heading || 'Column ' + (index + 1);
    let unique = base;
    for (let n = 2; seen.has(unique); n++) unique = base + ' (' + n + ')';
    seen.add(unique);
    return unique;
  });
  return { names, records: records.slice(Math.max(headerIndex, 0) + 1), error: header?.error };
}

function suggestColumns(names) {
  const labels = names.map(normalize);
  const mapping = {};
  for (const [field, aliases] of Object.entries(csvAliases)) {
    for (const alias of aliases) {
      const index = labels.indexOf(normalize(alias));
      if (index >= 0 && !Object.values(mapping).includes(names[index])) {
        mapping[field] = names[index];
        break;
      }
    }
  }
  return mapping;
}

export const csvHeaders = text => readCsv(text, true).names;
export const csvMapping = text => suggestColumns(csvHeaders(text));

function parseCsv(text, mapping, rows, errors) {
  const { names, records, error } = readCsv(text);
  if (error) invalid('CSV header — ' + error);
  if (!names.length) invalid('No CSV headers found');
  const chosen = { ...suggestColumns(names), ...mapping };
  if ((mapping.debit || mapping.credit) && !Object.hasOwn(mapping, 'amount')) chosen.amount = '';
  const index = {};
  for (const key of Object.keys(csvAliases)) {
    if (!chosen[key]) continue;
    index[key] = names.indexOf(chosen[key]);
    if (index[key] === -1) invalid('Unknown CSV column “' + chosen[key] + '”');
  }
  if (!chosen.date) invalid('Map the transaction date column');
  if (!chosen.amount && !chosen.debit && !chosen.credit) invalid('Map an amount, debit or credit column');
  if (chosen.debit && chosen.debit === chosen.credit && !chosen.amount) invalid('Use different debit and credit columns');
  const dateOrder = mapping.dateOrder || inferOrder(records, index.date);
  for (const { fields, line, error } of records) {
    try {
      if (error) invalid(error);
      if (fields.length > names.length && fields.slice(names.length).some(Boolean)) invalid('Extra columns, check the separator or quotes');
      const get = key => fields[index[key]] ?? '';
      const date = calendarDate(get('date'), dateOrder);
      let value;
      if (chosen.amount) {
        value = amount(get('amount'));
        const direction = normalize(get('direction'));
        if (['debit', 'dr', 'd', 'withdrawal', 'outflow'].includes(direction)) value = -Math.abs(value);
        if (['credit', 'cr', 'c', 'deposit', 'inflow'].includes(direction)) value = Math.abs(value);
      } else {
        if (!get('credit') && !get('debit')) invalid('Missing debit and credit amounts');
        const credit = Math.abs(amount(get('credit') || '0'));
        const debit = Math.abs(amount(get('debit') || '0'));
        if (credit && debit) invalid('Both credit and debit amounts are nonzero');
        value = credit - debit;
      }
      rows.push({
        date, payee: get('payee') || get('memo'), amount: value,
        ...classify(get('category')), memo: get('memo'), check: get('check'),
        tags: get('tags').split(/[,;|]/).map(t => t.trim()).filter(Boolean),
        status: status(get('status')), ...(get('bankId') && { bankId: get('bankId') })
      });
    } catch (err) {
      errors.push('CSV line ' + line + ' — ' + err.message);
    }
  }
}

function inferOrder(records, column) {
  let dmy = false, mdy = false;
  for (const { fields } of records) {
    const parts = /^(\d{1,2})[/-](\d{1,2})[/-]/.exec(fields[column]);
    if (!parts) continue;
    if (+parts[1] > 12 && +parts[1] <= 31 && +parts[2] <= 12) dmy = true;
    if (+parts[2] > 12 && +parts[2] <= 31 && +parts[1] <= 12) mdy = true;
  }
  return dmy && !mdy ? 'DMY' : undefined;
}

function qifCategory(value, tags) {
  const parts = (value || '').match(/^(\[[^\]]*\]|[^/]*)(?:\/(.*))?$/);
  if (parts?.[2]) tags.add(parts[2].trim());
  return classify(parts?.[1] || value);
}

function qifRow(lines, sourceAccount, dateOrder) {
  const fields = {};
  const splits = [];
  const tags = new Set();
  for (const line of lines) {
    const key = line[0], value = line.slice(1).trim();
    if (key === 'S') {
      splits.push({ ...qifCategory(value, tags), memo: '' });
    } else if (['$', '%', 'E'].includes(key)) {
      const split = splits.at(-1);
      if (!split) invalid('Split details are missing the split category');
      if (key === 'E') split.memo = value;
      if (key === '$') split.amount = amount(value);
      if (key === '%') split.percent = amount(value.replace(/%$/, ''));
    } else {
      if (key === 'D' && fields.D) invalid('Multiple dates in one record, check the ^ separators');
      fields[key] = value;
    }
  }
  const date = calendarDate(fields.D, dateOrder);
  const total = amount(fields.T || fields.U);
  const category = qifCategory(fields.L, tags);
  if (fields.P?.toLowerCase() === 'opening balance' && category.transferName &&
      (!sourceAccount || category.transferName === sourceAccount)) {
    delete category.transferName;
    category.category = 'Opening Balance';
  }
  if (splits.length) {
    if (splits.every(s => s.amount === undefined && s.percent !== undefined)) {
      let percent = 0, allocated = 0;
      for (const split of splits) {
        if (split.percent < 0 || split.percent > 10000) invalid('Split percentage is out of range');
        percent += split.percent;
        // Round cumulative allocations to avoid dropping the last penny.
        const through = Math.sign(total) * Number((BigInt(Math.abs(total)) * BigInt(percent) + 5000n) / 10000n);
        split.amount = through - allocated;
        allocated = through;
      }
      if (percent !== 10000) invalid('Split percentages must total 100%');
    }
    for (const split of splits) {
      if (split.amount === undefined) invalid('Missing split amount');
      if (!split.category) split.category = 'Uncategorized';
      delete split.percent;
    }
    if (splits.reduce((sum, split) => sum + BigInt(split.amount), 0n) !== BigInt(total)) {
      invalid('Split amounts do not add up to the transaction total');
    }
    delete category.transferName;
  }
  return {
    date, amount: total, payee: fields.P || '', check: fields.N || '', memo: fields.M || '',
    ...category, status: status(fields.C), tags: [...tags],
    ...(sourceAccount && { sourceAccount }), ...(splits.length && { splits })
  };
}

function parseQif(text, mapping, rows, errors) {
  let section = 'bank', sourceAccount = '', record = [], start = 1;
  const unsupported = new Set();
  function finish() {
    if (record.length === 0) return;
    if (section === 'account') {
      sourceAccount = record.find(line => line.startsWith('N'))?.slice(1).trim() || '';
    } else if (['bank', 'cash', 'ccard', 'otha', 'othl'].includes(section)) {
      try {
        rows.push(qifRow(record, sourceAccount, mapping.dateOrder));
      } catch (err) {
        errors.push('QIF line ' + start + ' — ' + err.message);
      }
    } else if (!['cat', 'class', 'memorized', 'budget', 'security', 'prices', 'payee'].includes(section)) {
      unsupported.add(section);
    }
    record = [];
  }
  const lines = text.split(/\r\n?|\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line === '^' || line.startsWith('!')) {
      finish();
      if (/^!account$/i.test(line)) section = 'account';
      if (/^!type:/i.test(line)) section = normalize(line.slice(6));
    } else {
      if (!record.length) start = i + 1;
      record.push(line);
    }
  }
  finish();
  for (const name of unsupported) errors.push('Skipped unsupported QIF section “' + name + '”');
}

// Read OFX 1.x (SGML with optional leaf end tags) and 2.x (XML) as data.
// External entities and document type declarations are never resolved.
function decodeEntities(text) {
  return text.replace(/&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[\da-f]+);/gi, (match, entity) => {
    const key = entity.toLowerCase();
    if (key[0] !== '#') return { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }[key];
    const point = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
  });
}

function parseOfx(text, rows, errors) {
  const data = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, value) =>
    value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
  let current, account = '', currency = '', number = 0, investment = false, sawInvestments = false;
  function finish() {
    if (!current) return;
    try {
      const date = calendarDate(current.DTPOSTED || current.DTUSER);
      const value = amount(current.TRNAMT);
      if (current.CORRECTFITID || current.CORRECTACTION) invalid('Bank correction requires manual review');
      const memo = current.MEMO || '';
      const payee = current.NAME || current.PAYEE || memo || current.TRNTYPE || '';
      rows.push({
        date, amount: value, payee, memo, check: current.CHECKNUM || '', category: '', tags: [], status: 'C',
        ...(current.FITID && { bankId: current.FITID }),
        ...(account && { sourceAccount: account }),
        ...(currency && { sourceCurrency: currency })
      });
    } catch (err) {
      errors.push('OFX transaction ' + number + ' — ' + err.message);
    }
    current = undefined;
  }
  for (const match of data.matchAll(/<(\/?)(?:[\w.-]+:)?([\w.-]+)\b[^>]*>([^<]*)/g)) {
    const closing = Boolean(match[1]), tag = match[2].toUpperCase();
    if (['STMTRS', 'CCSTMTRS', 'LOANSTMTRS', 'INVSTMTRS'].includes(tag)) {
      finish();
      account = currency = '';
      investment = !closing && tag === 'INVSTMTRS';
      if (investment) sawInvestments = true;
    } else if (tag === 'INVTRANLIST') {
      investment = !closing;
      sawInvestments = true;
    } else if (investment) {
      continue;
    } else if (tag === 'STMTTRN') {
      finish();
      if (!closing) { current = Object.create(null); number++; }
    } else if (closing && tag === 'BANKTRANLIST') {
      finish();
    } else if (!closing) {
      const value = decodeEntities(match[3]).trim();
      if (current) {
        if (!current[tag]) current[tag] = value;
      } else if (tag === 'ACCTID') account = value;
      else if (tag === 'CURDEF') currency = value;
    }
  }
  finish();
  if (sawInvestments) errors.push('Skipped investment statements. Enter securities in the portfolio.');
}

/** All successful rows have a posting date and a signed integer amount in cents.
 * A bad record is reported separately so the user can review the good rows.
 */
export function parseImport(text, format, mapping = {}) {
  const rows = [], errors = [];
  try {
    text = String(text ?? '').replace(/^\uFEFF/, '');
    switch (String(format).toLowerCase().replace(/^\./, '')) {
      case 'csv': parseCsv(text, mapping, rows, errors); break;
      case 'qif': parseQif(text, mapping, rows, errors); break;
      case 'ofx':
      case 'qfx': parseOfx(text, rows, errors); break;
      default: invalid('Choose a CSV, QIF, OFX or QFX file');
    }
    if (!rows.length && !errors.length) errors.push('No bank transactions found');
  } catch (err) {
    errors.push(err.message);
  }
  return { rows, errors };
}

// Suggestions only. Don't discard rows, and don't merge two distinct bank IDs
// even if the user made identical purchases on the same day.
export function matchImport(rows, existing = []) {
  const byId = new Map(), byDetails = new Map();
  function keyFor(row) {
    const payee = normalize(row.payee || row.memo);
    const check = normalize(row.check);
    return {
      id: String(row.bankId ?? '').trim(), payee, check, account: row.sourceAccount,
      day: Date.parse(row.date) / 86400000, amount: row.amount
    };
  }
  const details = (key, day) => {
    const prefix = key.amount + '/' + day;
    return [key.check && prefix + '/c/' + key.check, key.payee && prefix + '/p/' + key.payee].filter(Boolean);
  };
  function add(index, key, entry) {
    if (!index.has(key)) index.set(key, []);
    index.get(key).push(entry);
  }
  function index(key, id, batch) {
    const entry = { ...key, matchId: id, batch };
    if (key.id) add(byId, key.id, entry);
    for (const label of details(key, key.day)) add(byDetails, label, entry);
  }
  function find(key) {
    const sameAccount = e => !key.account || !e.account || e.account === key.account;
    const exact = key.id && byId.get(key.id)?.find(sameAccount);
    if (exact) return { matchId: exact.matchId, matchReason: 'Same bank ID' };
    for (const difference of [0, -1, 1, -2, 2, -3, 3]) {
      for (const label of details(key, key.day + difference)) {
        const match = byDetails.get(label)?.find(e => {
          // Existing rows already belong to the chosen destination account.
          // SimpleFIN and OFX may assign different identifiers to one posting.
          const differentFeeds = !e.batch && key.id.startsWith('simplefin/') !== e.id.startsWith('simplefin/');
          return (sameAccount(e) || differentFeeds) && (!(key.id && e.id) || differentFeeds) &&
            (!difference || !e.batch) && (!key.check || !e.check || key.check === e.check);
        });
        if (match) {
          const reason = label.includes('/c/') ? 'Same check and amount' : 'Same payee and amount';
          return { matchId: match.matchId, matchReason: reason + (difference ? ' within 3 days' : ' on this date') };
        }
      }
    }
    return {};
  }
  for (const txn of existing) index(keyFor(txn), txn.id, false);
  return rows.map(({ matchId, matchReason, ...row }, i) => {
    const key = keyFor(row);
    const suggestion = find(key);
    index(key, 'row:' + i, true);
    return { ...row, ...suggestion };
  });
}
