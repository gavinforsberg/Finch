import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cents, balance, reconciled, validateTransaction, upsertTransaction,
  removeTransaction, portfolio, amortization
} from '../public/ledger.js';

const ledger = () => ({
  accounts: [
    { id: 'a', name: 'Checking', opening: 50000, currency: 'USD' },
    { id: 'b', name: 'Card', opening: -4000, currency: 'USD' },
    { id: 'c', name: 'Savings', opening: 0, currency: 'EUR' }
  ],
  transactions: []
});
const expense = { accountId: 'a', date: '2024-02-29', amount: -1500, payee: 'Market' };

test('currency parsing is exact and fails closed for malformed or unsafe amounts', () => {
  assert.equal(cents('($1,234.50)'), -123450);
  assert.equal(cents('-£.01'), -1);
  assert.equal(cents('+12.34000'), 1234);
  assert.equal(cents(0.29), 29);
  assert.equal(cents('90071992547409.91'), Number.MAX_SAFE_INTEGER);
  for (const bad of ['', null, NaN, '1e2', '(+1)', '3,4', '--4', '1.005', '90071992547409.92']) {
    assert.throws(() => cents(bad));
  }
});

test('split rows use signed cents and post once, including payroll deductions', () => {
  const s = ledger();
  const deposit = { ...expense, amount: 1500, splits: [
    { category: 'Wages', amount: 2250 }, { category: 'Withholding', amount: -750 }
  ] };
  upsertTransaction(s, deposit);
  assert.equal(balance(s, 'a'), 51500);
  assert.throws(() => upsertTransaction(s, { ...deposit, amount: 1499 }), /add up/);
  assert.throws(() => validateTransaction(s, { ...deposit, splits: [{ amount: 1500 }] }), /category/);
  assert.throws(() => validateTransaction(s, { ...deposit, transferAccountId: 'b' }), /split/);
  assert.equal(s.transactions.length, 1);
});

test('statement reconciliation does not double-count IDs, future rows or unrelated accounts', () => {
  const s = ledger();
  upsertTransaction(s, { ...expense, id: 'r', status: 'R' });
  upsertTransaction(s, { ...expense, id: 'c', status: 'C', amount: 3750 });
  upsertTransaction(s, { ...expense, id: 'u', amount: -100 });
  upsertTransaction(s, { ...expense, id: 'f', date: '2024-03-01', status: 'R' });
  upsertTransaction(s, { ...expense, id: 'o', accountId: 'b', status: 'R' });
  assert.equal(balance(s, 'a', expense.date), 52150);
  assert.equal(balance(s, 'b'), -5500);
  assert.equal(reconciled(s, 'a', expense.date), 48500);
  assert.equal(reconciled(s, 'a', expense.date, ['r', 'c', 'c', 'f', 'o']), 52250);
});

test('transfers edit from either side and preserve independent statement status', () => {
  const s = ledger();
  const first = upsertTransaction(s, { ...expense, transferAccountId: 'b', status: 'R' });
  assert.equal(balance(s, 'a') + balance(s, 'b'), 46000);
  const second = upsertTransaction(s, { ...expense, id: first.transferId, accountId: 'b',
    amount: 2500, transferAccountId: 'a', status: 'C' });
  assert.equal(balance(s, 'b'), -1500);
  assert.equal(reconciled(s, 'a'), 47500);
  assert.equal(reconciled(s, 'b'), -4000);
  assert.equal(second.transferId, first.id);
  assert.equal(s.transactions.length, 2);
  removeTransaction(s, second.id);
  assert.equal(s.transactions.length, 0);
});

test('FX transfer requires explicitly signed countervalue, invalid edits are atomic', () => {
  const s = ledger();
  const fx = { ...expense, transferAccountId: 'c' };
  const saved = upsertTransaction(s, { ...fx, transferAmount: 1300 });
  const before = structuredClone(s);
  for (const change of [
    { transferAmount: -100 }, { transferAmount: null }, { transferAccountId: 'a' },
    { transferAccountId: 'b' }, { transferAccountId: 'z' }, { date: '2025-02-29' },
    { amount: 0.5 }, { status: '?' }
  ]) assert.throws(() => upsertTransaction(s, { ...saved, ...change }));
  assert.deepEqual(s, before);
  assert.equal(balance(s, 'c'), 1300);
  upsertTransaction(s, { ...expense, id: saved.id });
  assert.equal(balance(s, 'c'), 0);
  assert.equal(s.transactions.length, 1);
});

const buy = { id: 'one', accountId: 'a', date: '2023-01-01', symbol: 'abc',
  action: 'buy', quantity: 10, price: 1000, fee: 100 };

test('FIFO separates long and short gains, allocates both fees, reports total return', () => {
  const s = { prices: { ABC: 1500 }, trades: [
    { ...buy, id: 'two', date: '2023-08-22', quantity: 5, price: 2000 },
    buy,
    { ...buy, id: 'sale', date: '2024-01-02', action: 'sell', quantity: 12, price: 1500, fee: 120 },
    { ...buy, id: 'div', date: '2024-01-15', action: 'dividend', amount: 300, fee: 0 }
  ] };
  const p = portfolio(s);
  assert.deepEqual(p.gains.map(g => [g.term, g.basis, g.proceeds, g.gain]),
    [['long', 10100, 14900, 4800], ['short', 4040, 2980, -1060]]);
  assert.deepEqual(p.holdings[0].lots, [{ id: 'two', date: '2023-08-22', quantity: 3, basis: 6060 }]);
  assert.equal(p.value, 4500);
  assert.equal(p.unrealized, -1560);
  assert.equal(p.realized, 3740);
  assert.equal(p.dividends, 300);
  assert.equal(p.performance, 2480);
  assert.equal(p.returnPct, 2480 * 100 / 20200);
  assert.equal(portfolio(s, 'a', '2023-08-21').value, 10000);
});

test('fractional sales, stock splits and final lot close conserve each cent of basis', () => {
  const trades = [
    { ...buy, quantity: 0.5, price: 600, fee: 1 },
    { ...buy, action: 'split', quantity: 3, fee: 0 },
    ...Array.from({ length: 3 }, (_, i) => ({ ...buy, id: i, action: 'sell', date: '2024-01-01',
      quantity: 0.5, fee: 1, price: 250 }))
  ];
  const result = portfolio({ trades });
  assert.equal(result.gains.reduce((n, g) => n + g.basis, 0), 301);
  assert.equal(result.realized, 71);
  assert.ok(result.gains.every(g => g.term === 'short'));
  assert.equal(result.holdings.length, 0);
});

test('unrelated accounts cannot consume each other’s shares', () => {
  const other = { ...buy, accountId: 'b', quantity: 20 };
  const sale = { ...buy, action: 'sell', quantity: 11 };
  assert.throws(() => portfolio({ trades: [buy, other, sale] }), /exceeds/);
  assert.equal(portfolio({ trades: [buy, other, sale] }, 'b').basis, 20100);
  assert.throws(() => portfolio({ trades: [{ ...buy, quantity: 0.0000001 }] }));
});

test('a dated quote affects the current holding without changing earlier values', () => {
  const state = { trades: [buy], prices: { ABC: 1350 }, priceDate: '2024-04-02' };
  assert.equal(portfolio(state, 'a', '2024-04-01').value, 10000);
  assert.equal(portfolio(state, 'a', '2024-04-02').value, 13500);
  assert.equal(portfolio(state).basis, 10100);
});

test('amortization handles zero rates, rounding at payoff and early payment', () => {
  const zero = amortization(10000, 0, 3);
  assert.deepEqual(zero.rows.map(r => r.payment), [3333, 3333, 3334]);
  const regular = amortization(30000000, 6, 360);
  assert.equal(regular.payment, 179865);
  assert.equal(regular.rows[0].interest, 150000);
  assert.equal(regular.rows.at(-1).balance, 0);
  assert.equal(regular.rows.reduce((n, r) => n + r.principal, 0), 30000000);
  assert.equal(regular.rows.reduce((n, r) => n + r.payment, 0), regular.total);
  assert.ok(amortization(30000000, 6, 360, 50000).interest < regular.interest);
});
