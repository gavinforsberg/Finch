import test from 'node:test'
import assert from 'node:assert/strict'
import {
  compareLoans, collegeCost, debtPlan, extras, invoiceTotal, loanSchedule,
  rentDue, savingsPlan, settlements
} from '../public/extras.js'
import { amortization, balance, removeTransaction } from '../public/ledger.js'

test('monthly savings round to cents and deposits start earning the following month', () => {
  assert.deepEqual(savingsPlan(10000, 500, 12, 2, 11206), {total: 11206, required: 500, interest: 206})
  assert.equal(savingsPlan(0, 0, 0, 3, 10000).required, 3334)
  assert.equal(savingsPlan(10000, 1000, 0, 1, 9000).required, 0)
  assert.equal(savingsPlan(60000, 0, 0.29, 1, 0).interest, 15)
  assert.throws(() => savingsPlan(0, -500, 1, 2, 5000))
})

test('college inflation applied separately for each future school year', () => {
  assert.equal(collegeCost(10000, 10, 2, 2), 12100 + 13310)
  assert.equal(collegeCost(12345, 0, 1, 4), 12345 * 4)
  assert.equal(collegeCost(100, 0.5, 1, 1), 101)
})

test('refinance compares cumulative interest to upfront costs', () => {
  const existing = amortization(100000, 12, 12)
  const alternate = amortization(100000, 0, 12)
  assert.deepEqual(compareLoans(existing, alternate, 1001), {savings: existing.interest - 1001, breakEven: 2})
  assert.equal(compareLoans(existing, existing, 1).breakEven, null)
  assert.equal(compareLoans(existing, alternate, 0).breakEven, 0)
})

test('debt planner pays minimums, rolls excess into next debt, and rejects unaffordable minimums', () => {
  const debts = [
    {name: 'Large', amount: 10000, minimum: 500, apr: 12},
    {name: 'Small', amount: 1000, minimum: 250, apr: 0}
  ]
  const avalanche = debtPlan(debts, 6000)
  const snowball = debtPlan(debts, 6000, true)
  assert.equal(avalanche.interest, 100 + 44)
  assert.equal(avalanche.total, 11144)
  assert.equal(snowball.interest, 100 + 51)
  assert.equal(snowball.items[0].month, 1)
  assert.equal(snowball.months, 2)
  assert.throws(() => debtPlan(debts, 749), /minimum/)
  assert.equal(debts[0].amount, 10000)
})

test('rent due day handles short months, starts, ends, and inactive leases', () => {
  const lease = {start: '2023-01-04', day: 31, end: '2024-03-05'}
  assert.equal(rentDue(lease, '2023-02'), '2023-02-28')
  assert.equal(rentDue(lease, '2024-02'), '2024-02-29')
  assert.equal(rentDue(lease, '2024-03'), '2024-03-05')
  assert.equal(rentDue(lease, '2024-04'), null)
  assert.equal(rentDue({...lease, day: 1}, '2023-01'), '2023-01-04')
  assert.equal(rentDue(lease, '2022-12'), null)
})

test('invoice rounds each fractional line to cents and rejects overflow', () => {
  assert.equal(invoiceTotal([{units: 150, price: 999}, {units: 150, price: 999}]), 2998)
  assert.throws(() => invoiceTotal([{units: 200, price: Number.MAX_SAFE_INTEGER}]))
  assert.throws(() => invoiceTotal([]))
})

// Exercise the UI's registered callbacks with the same context contract as app.js.
function harness() {
  let i = 0
  const handlers = {}
  const ctx = {
    state: {
      accounts: [{id: 'a', name: 'Checking', currency: 'USD', opening: 0}],
      transactions: []
    },
    today: () => '2026-12-18',
    esc: x => String(x ?? '').replaceAll('<', '&lt;'),
    money: n => (n / 100).toFixed(2),
    uid: () => 'k' + ++i,
    field: () => '', select: () => '', options: () => '',
    modal(title, html, fn) { this.save = fn; this.output = html },
    print(title, html) { this.output = title + html },
    on: (action, handler) => { handlers[action] = handler },
    commit: (_, fn) => { fn(); ctx.render() },
    render: () => { ctx.html = extras(ctx.page, ctx) },
    click: (action, id = '') => handlers['x-' + action](id)
  }
  ctx.modal = ctx.modal.bind(ctx)
  ctx.page = 'Business'
  ctx.render()
  return ctx
}

test('working invoice, partial receipt, register correction, bill and linking flow', () => {
  const c = harness()
  c.click('tab', 'Documents')
  const form = {number: 'N1', party: 'Customer', issuer: 'Shop', issued: '2026-12-08',
    due: '2026-12-20', currency: 'USD', 'line-0': '<books>', 'price-0': '12.50', 'qty-0': '3.5'}
  c.click('newDoc', 'Invoice')
  c.save(form)
  const doc = c.state.extras.documents[0]
  assert.equal(doc.total, 4375)
  c.click('pay', doc.id)
  const pay = {accountId: 'a', payment: '15', category: 'Business income', date: c.today()}
  assert.throws(() => c.save({...pay, payment: '44'}), /outstanding/)
  c.save(pay)
  assert.equal(settlements(c.state, doc).paid, 1500)
  assert.equal(balance(c.state, 'a'), 1500)
  assert.equal(c.state.transactions[0].scope, 'Business')
  c.click('print', doc.id)
  assert.match(c.output, /&lt;books>/)
  assert.match(c.output, /Balance due 28.75/)
  const tx = c.state.transactions[0]
  c.click('unlink', tx.id)
  assert.equal(settlements(c.state, doc).paid, 0)
  c.click('pay', doc.id)
  c.save({existing: tx.id})
  assert.equal(c.state.transactions.length, 1)
  assert.equal(settlements(c.state, doc).paid, 1500)
  removeTransaction(c.state, tx.id)
  assert.equal(settlements(c.state, doc).paid, 0)
  c.click('newDoc', 'Bill')
  c.save({...form, number: 'N2'})
  const bill = c.state.extras.documents[1]
  c.click('pay', bill.id)
  c.save({...pay, category: 'Business expenses', payment: '43.75'})
  assert.equal(balance(c.state, 'a'), -4375)
  assert.equal(settlements(c.state, bill).paid, 4375)
})

test('rent links follow the selected rent month even with early payment', () => {
  const c = harness()
  c.click('tab', 'Properties & rent')
  c.click('property')
  c.save({name: 'Apartment', address: '1 Main St'})
  c.click('lease')
  c.save({name: 'Tenant', property: c.state.extras.properties[0].id, start: '2026-11-01',
    end: '', rent: '800', day: '1', currency: 'USD'})
  const lease = c.state.extras.leases[0]
  c.click('month', '1')
  c.click('rent', lease.id)
  c.save({accountId: 'a', payment: '800', date: c.today(), category: 'Rental income'})
  assert.equal(settlements(c.state, lease, '2027-01').paid, 80000)
  assert.equal(settlements(c.state, lease, '2026-12').paid, 0)
  assert.equal(c.state.transactions[0].scope, 'Rental')
  c.click('tab', 'Documents')
})

test('planning, emergency records and mileage forms operate independently', () => {
  const c = harness()
  c.click('tab', 'Mileage')
  c.click('trip')
  c.save({date: c.today(), purpose: 'Client', miles: '50.25', scope: 'Business'})
  assert.match(c.html, /50.25 mi/)
  c.page = 'Records'
  c.render()
  c.click('record')
  c.save({name: 'Contact', type: 'Emergency contact', notes: 'Call first'})
  assert.match(c.html, /Contact/)
  c.page = 'Planning'
  c.render()
  for (const tab of ['Loan', 'Refinance', 'Savings', 'College', 'Debt payoff']) {
    c.click('tab', tab)
    assert.match(c.html, /Calculate/)
  }
  loanSchedule(c, {opening: -12000, apr: 0, months: 12, name: 'Loan'})
  assert.match(c.output, /10.00/)
})
