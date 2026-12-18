import test from 'node:test';
import assert from 'node:assert/strict';
import { csvHeaders, csvMapping, parseImport, matchImport, readImportFile } from '../public/importers.js';
import { prepareRows, addRows, simplefinRows } from '../public/import-ui.js';

test('CSV preserves quoted names, newlines, signs, tags, and custom columns', () => {
  const data = '\uFEFFDate,Description,Amount,Something,Tags,Status\r\n' +
    '12/18/26,"Food, ""Inc""","($1,234.01)","one\ntwo","a, b",Cleared\r\n';
  assert.equal(csvHeaders(data)[3], 'Something');
  assert.equal(csvMapping(data).payee, 'Description');
  const { rows, errors } = parseImport(data, 'csv', { memo: 'Something' });
  assert.deepEqual(errors, []);
  assert.deepEqual(rows, [{
    date: '2026-12-18', amount: -123401, payee: 'Food, "Inc"', status: 'C',
    category: '', check: '', tags: ['a', 'b'], memo: 'one\ntwo'
  }]);
});

test('CSV understands separate debits and credits, semicolons and decimal commas', () => {
  const data = ['sep=;', 'Bank statement', 'Date;Name;Money In;Money Out;Check #',
    '28.2.2026;Coffee;;3,90;011', '01/03/2026;Payroll;1.300,80;;', '12/06/26;Reject;3;2;'].join('\n');
  const { rows, errors } = parseImport(data, '.CSV', { dateOrder: 'DMY' });
  assert.deepEqual(rows.map(r => [r.amount, r.date]), [[-390, '2026-02-28'], [130080, '2026-03-01']]);
  assert.equal(rows[0].check, '011');
  assert.match(errors[0], /line 6/);
});

test('CSV catches malformed records without silently accepting partial amounts', () => {
  const data = ['Posted Date,Amount,Type', '2026-12-01,10,DEBIT', '2026-02-29,1,CREDIT',
    '2026-01-28,,CREDIT', '2026-01-28,10abc,CREDIT', '2026-01-28,1,234,CREDIT',
    'Jan 1 2024,0.09,CREDIT', '2026-01-28,"3.00,CREDIT'].join('\n');
  const result = parseImport(data, 'csv');
  assert.deepEqual(result.rows.map(r => r.amount), [-1000, 9]);
  assert.equal(result.errors.length, 5);
  assert.match(parseImport(data, 'csv', { amount: 'not a column' }).errors[0], /Unknown/);
});

test('CSV header preview disambiguates duplicate headings and supports explicit exclusion', () => {
  const data = 'Date\tName\tName\tValue\tDescription\n2024-02-29\tFirst\tSecond\t-.35\tNotes';
  assert.equal(csvHeaders(data)[2], 'Name (2)');
  const result = parseImport(data, 'csv', { payee: 'Name (2)', memo: '' });
  assert.equal(result.rows[0].payee, 'Second');
  assert.equal(result.rows[0].memo, '');
  assert.equal(result.rows[0].amount, -35);
});

test('CSV infers day-first order across a statement and respects headings before counting punctuation', () => {
  const data = 'Date;Name;Amount\n04/03/2026;A,B,C,D;1,80\n19/03/2026;A,B,C,D;2,00';
  const { rows, errors } = parseImport(data, 'csv');
  assert.deepEqual(errors, []);
  assert.deepEqual(rows.map(r => r.date), ['2026-03-04', '2026-03-19']);
  assert.equal(rows[0].payee, 'A,B,C,D');
});

test('QIF parses bank splits, class tags, check numbers, transfers and opening balances', () => {
  const data = ['!Account', 'NChecking', 'TBank', '^', '!Type:Bank',
    "D 1/ 1'26", 'POpening Balance', 'T1,234.00', 'L[Checking]', '^',
    'D12/31/1999', 'N123', 'CX', 'T-5.00', 'PMarket', 'MMemo', 'SFood:Lunch/Home', 'ESandwich', '$-4', 'STax', '$-1', '^',
    'D09/03/26', 'C*', 'U-25.42', 'L[Credit Card]/Personal', '^'].join('\r\n');
  const { rows, errors } = parseImport(data, 'qif');
  assert.deepEqual(errors, []);
  assert.equal(rows[0].date, '2026-01-01');
  assert.equal(rows[0].transferName, undefined);
  assert.equal(rows[0].amount, 123400);
  assert.equal(rows[1].sourceAccount, 'Checking');
  assert.equal(rows[1].status, 'R');
  assert.deepEqual(rows[1].tags, ['Home']);
  assert.deepEqual(rows[1].splits[0], { category: 'Food:Lunch', amount: -400, memo: 'Sandwich' });
  assert.equal(rows[2].transferName, 'Credit Card');
  assert.equal(rows[2].status, 'C');
  assert.equal(rows[2].amount, -2542);
});

test('QIF rounds percentage splits, rejects unbalanced splits, skips out-of-scope records', () => {
  const data = ['!Type:Bank', 'D1/1/26', 'T-1.01', 'SA', '%50', 'SB', '%50', '^',
    'D1/2/26', 'T-5', 'SA', '$-1', 'SB', '$-2', '^', '!Type:Invst', 'NBuy', '^'].join('\n');
  const { rows, errors } = parseImport(data, 'qif');
  assert.deepEqual(rows[0].splits.map(s => s.amount), [-51, -50]);
  assert.equal(rows.length, 1);
  assert.equal(errors.length, 2);
});

test('OFX 1.x preserves local date, currency, FITID, signs and memo in SGML', () => {
  const data = 'OFXHEADER:100\n<OFX><STMTRS><CURDEF>USD<BANKACCTFROM><ACCTID>1234</BANKACCTFROM>' +
    '<BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<TRNAMT>-22.2100<DTPOSTED>20260101010000.000[+9:JST]' +
    '<FITID>0010<NAME>Fish &amp; Chips<MEMO>Fran&#231;ois<CHECKNUM>019</STMTTRN>' +
    '<STMTTRN><TRNAMT>bad<DTPOSTED>20260101</STMTTRN></BANKTRANLIST></STMTRS></OFX>';
  const { rows, errors } = parseImport(data, 'ofx');
  assert.equal(errors.length, 1);
  assert.deepEqual(rows, [{
    date: '2026-01-01', payee: 'Fish & Chips', amount: -2221, memo: 'François', category: '',
    bankId: '0010', tags: [], check: '019', status: 'C', sourceAccount: '1234', sourceCurrency: 'USD'
  }]);
});

test('QFX parses namespaced XML and CDATA without executing markup or corrections', () => {
  const tx = '<x:DTPOSTED>20240229</x:DTPOSTED><TRNAMT>+20.33</TRNAMT><MEMO><![CDATA[<A> & B]]></MEMO>';
  const data = '<?xml version="1.0"?><OFX><x:STMTTRN>' + tx + '</x:STMTTRN><STMTTRN>' + tx +
    '<CORRECTFITID>123</CORRECTFITID></STMTTRN></OFX>';
  const { rows, errors } = parseImport(data, 'qfx');
  assert.equal(rows[0].memo, '<A> & B');
  assert.equal(rows[0].amount, 2033);
  assert.equal(rows.length, 1);
  assert.match(errors[0], /correction/);
});

test('match suggestions prioritize FITIDs, scope to source, and preserve distinct bank IDs', () => {
  const sample = { payee: 'Baker & Co.', date: '2026-01-02', amount: -1099, sourceAccount: 'A' };
  const old = { ...sample, bankId: '1', id: 'existing' };
  const rows = matchImport([
    { ...sample, payee: 'Different', bankId: '1' },
    { ...sample, bankId: '2' },
    { ...sample, bankId: '2' },
    { ...sample, payee: 'BAKER CO', date: '2026-01-04' },
    { ...sample, bankId: '1', sourceAccount: 'B' },
    { ...sample, date: '2026-01-09' }
  ], [old]);
  assert.deepEqual(rows.map(r => r.matchId), ['existing', undefined, 'row:1', 'existing', undefined, undefined]);
});

test('check numbers and batch duplicates are suggestions and never remove a row', () => {
  const sample = { date: '2026-01-02', amount: 100, check: '27' };
  const rows = matchImport([sample, sample, { ...sample, check: '29' }]);
  assert.deepEqual(rows.map(r => r.matchId), [undefined, 'row:0', undefined]);
  assert.equal(sample.matchId, undefined);
});

test('readImportFile handles legacy text', async () => {
  assert.equal(await readImportFile(new Blob([Uint8Array.of(67, 97, 102, 233)])), 'Café');
  assert.equal(await readImportFile(new Blob([Uint8Array.of(255, 254, 65, 0)])), 'A');
});

test('QIF reciprocal transfers import as one linked pair with separate cleared states', () => {
  const data = ['!Account', 'NChecking', '^', '!Type:Bank', 'D1/1/26', 'T-30', 'L[Savings]', 'CX', '^',
    '!Account', 'NSavings', '^', '!Type:Bank', 'D1/1/26', 'T30', 'L[Checking]', 'C*', '^'].join('\n');
  const { rows } = parseImport(data, 'qif');
  const state = { accounts: [{ id: 'a', currency: 'USD' }, { id: 'b', currency: 'USD' }], transactions: [], categories: [] };
  const routes = new Map([['Checking', 'a'], ['Savings', 'b']]);
  const prepared = prepareRows(state, rows, routes, routes, t => t);
  assert.equal(prepared.length, 1);
  addRows(state, prepared);
  assert.equal(state.transactions.length, 2);
  const [from, to] = state.transactions;
  assert.equal(from.transferId, to.id);
  assert.equal(to.transferId, from.id);
  assert.equal(from.amount, -to.amount);
  assert.equal(from.status, 'R');
  assert.equal(to.status, 'C');
  assert.equal(prepareRows(state, rows, routes, routes, t => t)[0].matchId, from.id);
});

test('SimpleFIN normalizer filters pending postings, then applies rules and matches downloaded IDs', () => {
  const posted = Date.UTC(2026, 11, 18) / 1000;
  const { rows, errors } = simplefinRows({ accounts: [{ id: '1234', currency: 'USD', name: 'Checking',
    transactions: [{ id: 'transaction1', posted, amount: '-1.23', description: 'Bakery' },
      { id: 'transaction2', posted: 0, amount: '-1.23', description: 'Bakery' }] }] });
  assert.equal(rows.length, 1);
  assert.match(errors[0], /pending/);
  assert.equal(rows[0].amount, -123);
  assert.equal(rows[0].date, '2026-12-18');
  const routes = new Map([[rows[0].sourceAccount, 'a']]);
  const state = { accounts: [{ id: 'a', currency: 'USD' }], transactions: [], categories: [] };
  const prepared = prepareRows(state, rows, routes, routes, tx => ({ ...tx, category: 'Food' }));
  addRows(state, prepared);
  assert.deepEqual(state.categories, ['Food']);
  assert.equal(prepareRows(state, rows, routes, routes, tx => tx)[0].matchId, state.transactions[0].id);
});

test('matching a bank posting preserves register edits and avoids another copy', () => {
  const old = { id: 'entry', date: '2026-12-15', payee: 'Fuel', accountId: 'a', amount: -500, memo: 'Keep', status: '' };
  const state = { accounts: [{ id: 'a', currency: 'USD' }], transactions: [old], categories: [] };
  const tx = { ...old, date: '2026-12-16', memo: 'New', status: 'C', bankId: 'simplefin/123/456' };
  addRows(state, [], [{ matchId: 'entry', tx }]);
  assert.equal(state.transactions.length, 1);
  assert.equal(old.memo, 'Keep');
  assert.equal(old.date, '2026-12-15');
  assert.equal(old.bankId, tx.bankId);
  assert.equal(old.status, 'C');
  assert.equal(matchImport([{ ...tx, bankId: 'ofx123' }], [old])[0].matchId, old.id);
});
