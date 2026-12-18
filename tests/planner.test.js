import test from 'node:test'
import assert from 'node:assert/strict'
import { balance, upsertTransaction } from '../public/ledger.js'
import { advanceReminder, budgetRows, forecast, makePaycheck, nextDue, occurrences, planner } from '../public/planner.js'
import { empty, sample } from '../public/seed.js'
import { today } from '../public/ui.js'

const bill = { id: 'b', payee: 'Vendor', date: '2024-01-31', freq: 'Monthly', amount: -1200, category: 'Housing', accountId: 'a' }
function create() {
  const state = empty()
  state.accounts = [
    {id: 'a', name: 'Checking', type: 'Checking', currency: 'USD', opening: 10000, scope: 'Personal'},
    {id: 'b', name: 'Savings', type: 'Savings', currency: 'USD', opening: 2000, scope: 'Personal'}
  ]
  state.bills = [{...bill}]
  return state
}

test('month-end schedules recover the target day after February, inclusive stop date', () => {
  const dates = occurrences([{...bill, end: '2024-04-30'}], '2024-01-01', '2024-06-30').map(b => b.date)
  assert.deepEqual(dates, ['2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30'])
  assert.equal(nextDue({...bill, freq: 'Quarterly'}), '2024-04-30')
  assert.equal(nextDue({...bill, freq: 'Biweekly'}), '2024-02-14')
  assert.equal(nextDue({...bill, freq: '15th & last day'}), '2024-02-15')
  assert.equal(nextDue({...bill, date: '2024-02-15', freq: '15th & last day'}), '2024-02-29')
})

test('skip advances without a transaction and posting uses actual amount', () => {
  const s = create()
  advanceReminder(s, 'b')
  assert.equal(s.bills[0].date, '2024-02-29')
  assert.equal(s.transactions.length, 0)
  advanceReminder(s, 'b', {date: '2024-02-28', amount: -1250})
  assert.equal(balance(s, 'a'), 8750)
  assert.equal(s.bills[0].date, '2024-03-31')
  assert.equal(s.bills[0].amount, -1200)
  s.bills[0].freq = 'Once'
  advanceReminder(s, 'b')
  assert.equal(s.bills.length, 0)
})

test('paycheck posts gross income and deductions while the net clears as a single deposit', () => {
  const s = create()
  const paycheck = makePaycheck(100000, 'Paycheck', [{category: 'Taxes', amount: 12345}, {category: 'Health', amount: 1000}])
  assert.equal(paycheck.net, 86655)
  assert.throws(() => makePaycheck(1000, 'Paycheck', [{category: 'Taxes', amount: 1000}]), /less than/)
  s.bills[0] = {...bill, paycheck, amount: paycheck.net, category: 'Paycheck'}
  advanceReminder(s, 'b', {date: bill.date})
  assert.equal(balance(s, 'a'), 96655)
  assert.deepEqual(s.transactions[0].splits.map(r => r.amount), [100000, -12345, -1000])
})

test('cash flow includes overdue bills and future transactions without double-counting transfers', () => {
  const s = create()
  s.bills.push({...bill, id: 'transfer', date: '2024-02-10', amount: -500, freq: 'Once', transferAccountId: 'b'})
  upsertTransaction(s, {...bill, date: '2024-02-02', amount: 350})
  upsertTransaction(s, {...bill, id: 't', date: '2024-02-11', amount: -300, transferAccountId: 'b'})
  const overall = forecast(s, '2024-02-01', '2024-02-29')
  assert.equal(overall.opening, 12000)
  assert.equal(overall.closing, 12000 - 1200 + 350 - 1200)
  assert.equal(overall.entries[0].source, 'Overdue')
  const checking = forecast(s, '2024-02-01', '2024-02-29', 'a')
  const savings = forecast(s, '2024-02-01', '2024-02-29', 'b')
  assert.equal(savings.closing, 2800)
  assert.equal(checking.closing + savings.closing, overall.closing)
  advanceReminder(s, 'transfer', {date: '2024-02-10', amount: -500})
  assert.equal(forecast(s, '2024-02-01', '2024-02-29', 'b').closing, savings.closing)
})

test('rollover handles overspending, unspent limits, category splits, refunds and foreign currency', () => {
  const s = create()
  s.budgets = [{category: 'Food', amount: 2000, start: '2023-12', rollover: true}]
  s.accounts[1].currency = 'EUR'
  s.rates.EUR = 1.25
  upsertTransaction(s, {date: '2023-12-01', category: 'Food', amount: -2000, accountId: 'b'})
  upsertTransaction(s, {date: '2024-02-02', category: 'Food', amount: -1000, accountId: 'a',
    splits: [{category: 'Food', amount: -700}, {category: 'Travel', amount: -300}]})
  upsertTransaction(s, {date: '2024-02-05', category: 'Food', amount: 125, accountId: 'a'})
  assert.deepEqual(budgetRows(s, '2023-11'), [])
  assert.equal(budgetRows(s, '2024-01')[0].carry, -500)
  const row = budgetRows(s, '2024-02')[0]
  assert.equal(row.carry, 1500)
  assert.equal(row.spent, 575)
  assert.equal(row.left, 2925)
  s.budgets[0].rollover = false
  assert.equal(budgetRows(s, '2024-02')[0].left, 1425)
})

test('reminders, calendar, forecast, budgets and goal forms share the app contract', () => {
  const handlers = {}
  let submit, output
  const ctx = {
    state: sample(), view: {}, page: 'Bills & Income', close: () => {},
    modal: (name, html, cb) => { submit = cb; output = html },
    render: () => { output = planner(ctx.page, ctx) },
    on: (action, fn) => { handlers[action] = fn },
    commit: (label, fn) => {fn(); ctx.render()}
  }
  ctx.render()
  assert.match(output, /Spotify/)
  handlers.remindersTab('Calendar')
  assert.match(output, /p-calendar/)
  handlers.remindersTab('Cash flow')
  assert.match(output, /Projected balance/)
  handlers.newPaycheck()
  assert.match(output, /Gross pay/)
  submit({payee: 'Studio', accountId: 'checking', category: 'Salary', date: today(), gross: '1000.25', freq: 'Biweekly',
    'deduct-1': 'Federal', 'value-1': '200.25'})
  assert.equal(ctx.state.bills.at(-1).amount, 80000)
  handlers.postBill(ctx.state.bills.at(-1).id)
  submit({date: today(), amount: '800.00'})
  assert.equal(ctx.state.transactions.at(-1).amount, 80000)
  ctx.page = 'Budgets'
  ctx.render()
  handlers.editBudget('')
  submit({category: 'Housing:Rent', amount: '1200', start: today().slice(0, 7), rollover: 'on'})
  assert.match(output, /Housing:Rent/)
  handlers.budgetTab('Savings goals')
  handlers.editGoal('')
  submit({name: 'Trip', due: today(), target: '3000', saved: '400', accountId: ''})
  assert.match(output, /Trip/)
  assert.match(output, /2,600.00/)
})
