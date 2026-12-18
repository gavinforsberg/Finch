import { amortization, balance, cents, upsertTransaction } from './ledger.js'

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function safe(n) {
  check(Number.isSafeInteger(n), 'The result is too large. Try a smaller amount or a shorter term.')
  return n
}

function required(s) {
  const value = String(s ?? '').trim()
  check(value, 'Complete the required fields.')
  return value
}

function sum(list, fn) {
  return list.reduce((n, x) => safe(n + fn(x)), 0)
}

// Rates are percentages. Keep six decimal places and round only at a cent.
function scaledRate(rate) {
  const units = Math.round(rate * 1000000)
  check(units / 1000000 === rate, 'Use a percentage with up to six decimal places.')
  return BigInt(units)
}

function monthlyInterest(principal, units) {
  return safe(Number((BigInt(principal) * units + 600000000n) / 1200000000n))
}

// All calculations use integer cents, rounding monthly interest to the nearest cent.
export function savingsPlan(start, monthly, apr, months, target) {
  check([start, monthly, target].every(n => Number.isSafeInteger(n) && n >= 0),
    'Enter amounts of zero or more.')
  check(Number.isInteger(months) && months > 0 && months <= 1200 && apr >= 0 && apr <= 100,
    'Check your interest rate and time horizon.')
  const units = scaledRate(apr)
  function project(deposit) {
    let total = start
    for (let i = 0; i < months; i++) {
      total = safe(total + monthlyInterest(total, units) + deposit)
    }
    return total
  }
  const total = project(monthly)
  let low = 0, high = Math.ceil(Math.max(0, target - start) / months)
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2)
    if (project(mid) >= target) high = mid
    else low = mid + 1
  }
  return { total, required: low, interest: total - start - monthly * months }
}

export function collegeCost(tuition, growth, yearsUntil, yearsInSchool) {
  check(Number.isSafeInteger(tuition) && tuition >= 0 && growth >= 0 && growth <= 100 &&
    Number.isInteger(yearsUntil) && yearsUntil >= 0 && yearsUntil <= 100 &&
    Number.isInteger(yearsInSchool) && yearsInSchool > 0 && yearsInSchool <= 12,
    'Check the cost, annual increase and years of study.')
  const annual = 100000000n + scaledRate(growth)
  let total = 0
  for (let i = 0; i < yearsInSchool; i++) {
    const horizon = BigInt(yearsUntil + i)
    const cost = BigInt(tuition) * annual ** horizon
    const divisor = 100000000n ** horizon
    total = safe(total + Number((cost + divisor / 2n) / divisor))
  }
  return total
}

export function debtPlan(debts, budget, smallestFirst = false) {
  check(debts.length && debts.every(d => Number.isSafeInteger(d.amount) && d.amount > 0 &&
    Number.isSafeInteger(d.minimum) && d.minimum >= 0 && d.apr >= 0 && d.apr <= 100),
    'Enter a positive balance for each debt, a rate from 0% to 100% and a nonnegative minimum.')
  check(Number.isSafeInteger(budget) && budget > 0, 'Enter a positive monthly budget.')
  const items = debts.map(d => ({ ...d, remaining: d.amount, interest: 0 }))
  const rates = new Map(items.map(item => [item, scaledRate(item.apr)]))
  const principal = sum(items, d => d.amount)
  for (let month = 1; month <= 1200; month++) {
    let left = budget
    const active = items.filter(d => d.remaining)
    active.sort((a, b) => smallestFirst ? a.remaining - b.remaining : b.apr - a.apr)
    for (const d of active) {
      const charge = monthlyInterest(d.remaining, rates.get(d))
      d.interest = safe(d.interest + charge)
      d.remaining = safe(d.remaining + charge)
      const paid = Math.min(d.remaining, d.minimum)
      d.remaining -= paid
      left -= paid
    }
    check(left >= 0, 'The monthly budget needs to cover all minimum payments.')
    for (const d of active) {
      const paid = Math.min(d.remaining, left)
      d.remaining -= paid
      left -= paid
      if (!d.remaining) d.month = month
    }
    if (!items.some(d => d.remaining)) {
      const interest = sum(items, d => d.interest)
      return { items: items.sort((a, b) => a.month - b.month), interest, total: safe(principal + interest), months: month }
    }
  }
  throw new Error('The debts would take more than 100 years to pay off. Try a larger monthly budget.')
}

export function compareLoans(original, replacement, fees) {
  check(Number.isSafeInteger(fees) && fees >= 0, 'Use nonnegative closing costs.')
  let cumulative = -fees
  let breakEven = fees ? null : 0
  for (let i = 0; i < Math.max(original.rows.length, replacement.rows.length); i++) {
    cumulative += (original.rows[i]?.interest ?? 0) - (replacement.rows[i]?.interest ?? 0)
    if (cumulative >= 0 && breakEven === null) breakEven = i + 1
  }
  return { savings: safe(cumulative), breakEven }
}

function table(headings, rows, empty = '') {
  return rows.length ? `<div class="table-wrap"><table><thead><tr>${headings.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<p class="muted x-empty">${empty}</p>`
}

function metrics(values) {
  return `<div class="x-metrics">${values.map(([label, value]) => `<div><span class="muted">${label}</span><strong>${value}</strong></div>`).join('')}</div>`
}

function group(html) { return `<div class="grid2">${html}</div>` }
function dollars(n) { return (n / 100).toFixed(2) }
function amount(field, label, key, value, min = 0) {
  return field(label, key, value, 'number', `min="${min}" step="0.01" required`)
}
function numeric(field, label, key, value, max = 1200, min = 1, step = 1) {
  return field(label, key, value, 'number', `min="${min}" max="${max}" step="${step}" required`)
}
function dateInput(field, label, key, value) {
  return field(label, key, value, 'date', 'required')
}
function note(esc, label, name, value = '') {
  return `<label>${label}<textarea name="${name}" rows="3" class="x-note">${esc(value)}</textarea></label>`
}
function button(ctx, label, action, id = '', style = 'btn small') {
  return `<button type="button" class="${style}" data-act="x-${action}" data-id="${ctx.esc(id)}">${ctx.esc(label)}</button>`
}
function header(title, actions = '') {
  return `<div class="row between x-head"><h3>${title}</h3><div class="row">${actions}</div></div>`
}
function tabs(ctx, names, current, set) {
  ctx.on('x-tab', id => { set(id); ctx.render() })
  return `<div class="tabs">${names.map(name => button(ctx, name, 'tab', name, name === current ? 'active' : '')).join('')}</div>`
}

function schedule(ctx, plan, currency = 'USD') {
  const m = n => ctx.money(n, currency)
  return metrics([['Regular payment', m(plan.payment)], ['Total interest', m(plan.interest)], ['Total paid', m(plan.total)]]) +
    `<div class="x-scroll">${table(['Month', 'Payment', 'Principal', 'Interest', 'Balance'], plan.rows.map(r =>
      [r.month, m(r.payment), m(r.principal), m(r.interest), m(r.balance)]))}</div>`
}

export function loanSchedule(ctx, account) {
  if (account.opening >= 0 || !account.months || account.apr == null || account.apr === '') {
    return ctx.modal('Payment schedule', '<p>Set the original loan balance as a negative amount, annual rate and term in your account details.</p>')
  }
  const plan = amortization(-account.opening, Number(account.apr), Number(account.months))
  return ctx.modal('Payment schedule', `<div class="x-area"><h3>${ctx.esc(account.name)}</h3>
    <p class="muted">Original principal of ${ctx.money(-account.opening, account.currency)} at ${Number(account.apr)}% over ${Number(account.months)} months. Excludes taxes, insurance and register activity.</p>
    ${schedule(ctx, plan, account.currency)}</div>`)
}

const tools = ['Loan', 'Refinance', 'Savings', 'College', 'Debt payoff']
let tool = tools[0]

function debtInputs(ctx, d = {}) {
  const { field, uid } = ctx
  const key = uid()
  return `<div class="x-debt x-inputs">
    ${field('Name', 'debt-' + key, d.name ?? '', 'text', 'required')}
    ${amount(field, 'Balance', 'amount-' + key, d.amount == null ? '' : dollars(d.amount), 0.01)}
    ${numeric(field, 'Rate (%)', 'apr-' + key, d.apr ?? 0, 100, 0, 0.001)}
    ${amount(field, 'Minimum', 'min-' + key, d.minimum ?? '')}
    ${button(ctx, 'Remove', 'drop', '', 'link')}</div>`
}

function planning(ctx) {
  const { state, field, options, select, esc, money, on, modal } = ctx
  const debt = tool === 'Debt payoff', loan = tool === 'Loan', refi = tool === 'Refinance', college = tool === 'College'
  const rate = (label, key, value) => numeric(field, label, key, value, 100, 0, 0.001)
  let form, assumptions, title
  if (debt) {
    const accounts = state.accounts.filter(a => !a.closed && a.currency === 'USD')
      .map(a => ({ name: a.name, amount: -balance(state, a.id, ctx.today()), apr: a.apr })).filter(a => a.amount > 0)
    title = 'Compare debt payoff strategies'
    assumptions = 'Start with current negative USD balances or add debts below. With fixed monthly minimums, any remaining budget goes to the first debt in your chosen order. Interest accrues monthly with no new charges.'
    form = group(select('Pay first', 'strategy', options(['Highest rate', 'Smallest balance'])) +
      amount(field, 'Total monthly budget', 'budget', '', 0.01)) +
      `<div class="x-debts">${accounts.length ? accounts.map(a => debtInputs(ctx, a)).join('') : debtInputs(ctx)}</div>` +
      button(ctx, 'Add debt', 'addDebt')
    on('x-addDebt', (_, el) => el.previousElementSibling.insertAdjacentHTML('beforeend', debtInputs(ctx)))
  } else if (loan || refi) {
    title = refi ? 'Compare loan terms' : 'Calculate a monthly payment'
    assumptions = 'Fixed rate and monthly payments. Excludes taxes, insurance and other charges.' +
      (refi ? ' Closing costs are paid upfront. Interest break-even is the first month cumulative interest savings cover those costs.' : '')
    form = group(amount(field, refi ? 'Remaining principal' : 'Principal', 'principal', 250000, 0.01) +
      numeric(field, refi ? 'Months remaining' : 'Term in months', 'term', refi ? 240 : 360) +
      rate(refi ? 'Current rate (%)' : 'Annual rate (%)', 'rate', 6) +
      (refi ? rate('New rate (%)', 'newRate', 5) + numeric(field, 'New term in months', 'newTerm', 240) +
        amount(field, 'Closing costs', 'fees', 3500) : amount(field, 'Extra principal per month', 'extra', 0)))
  } else {
    title = college ? 'Estimate college costs' : 'Plan your savings'
    assumptions = 'Interest compounds monthly before each deposit. Taxes and fees are excluded.' +
      (college ? ' The target covers all projected years of study upfront. Savings stop growing when school starts.' : '')
    form = group(amount(field, college ? 'Annual cost today' : 'Goal amount', 'goal', college ? 18000 : 25000) +
      numeric(field, college ? 'Years until enrollment' : 'Years to save', 'years', college ? 10 : 5, 100) +
      (college ? numeric(field, 'Years of study', 'study', 4, 12) + rate('Annual cost increase (%)', 'growth', 3) : '') +
      amount(field, 'Current savings', 'start', 5000) + amount(field, 'Monthly deposit', 'monthly', 250) +
      rate('Annual rate (%)', 'apr', 4))
  }
  on('x-calculate', (_, el) => {
    const area = el.closest('.x-area')
    const form = area.querySelector('form')
    if (!form.reportValidity()) return
    const f = Object.fromEntries(new FormData(form))
    const output = area.querySelector('.x-results')
    try {
      let result = ''
      if (debt) {
        const debts = Object.keys(f).filter(k => k.startsWith('debt-')).map(k => {
          const id = k.slice(5)
          return { name: required(f[k]), amount: cents(f['amount-' + id]), apr: Number(f['apr-' + id]), minimum: cents(f['min-' + id]) }
        })
        const plan = debtPlan(debts, cents(f.budget), f.strategy === 'Smallest balance')
        result = metrics([['Months to payoff', plan.months], ['Total interest', money(plan.interest)], ['Total paid', money(plan.total)]]) +
          table(['Debt', 'Interest', 'Paid off in'], plan.items.map(d => [esc(d.name), money(d.interest), 'Month ' + d.month]))
        if (debts.length > 1) {
          const rows = ['Highest rate', 'Smallest balance'].map(strategy => {
            try {
              const alternate = strategy === f.strategy ? plan : debtPlan(debts, cents(f.budget), strategy === 'Smallest balance')
              return [strategy, alternate.months, money(alternate.interest), money(alternate.total)]
            } catch {
              return [strategy, 'Outside model', '—', '—']
            }
          })
          result += '<h3 class="x-compare">Strategy comparison</h3>' + table(['Pay first', 'Months', 'Interest', 'Total'], rows)
        }
      } else if (loan || refi) {
        const original = amortization(cents(f.principal), Number(f.rate), Number(f.term), loan ? cents(f.extra) : 0)
        if (refi) {
          const next = amortization(cents(f.principal), Number(f.newRate), Number(f.newTerm))
          const resultData = compareLoans(original, next, cents(f.fees))
          result = metrics([['Monthly savings', money(original.payment - next.payment)], ['Net lifetime savings', money(resultData.savings)],
            ['Interest break-even', resultData.breakEven == null ? 'Never' : resultData.breakEven ? 'Month ' + resultData.breakEven : 'Immediate']]) +
            table(['Loan', 'Payment', 'Total interest', 'Months'], [['Current', money(original.payment), money(original.interest), original.rows.length],
              ['New', money(next.payment), money(next.interest), next.rows.length]]) +
            `<details><summary>New payment schedule</summary>${schedule(ctx, next)}</details>`
        } else result = schedule(ctx, original)
      } else {
        const target = college ? collegeCost(cents(f.goal), Number(f.growth), Number(f.years), Number(f.study)) : cents(f.goal)
        const plan = savingsPlan(cents(f.start), cents(f.monthly), Number(f.apr), Number(f.years) * 12, target)
        result = metrics([['Projected savings', money(plan.total)], ['Interest earned', money(plan.interest)], ['Monthly deposit needed', money(plan.required)]]) +
          table(['Target', plan.total < target ? 'Shortfall' : 'Surplus'], [[money(target), money(Math.abs(plan.total - target))]])
      }
      output.innerHTML = result
    } catch (err) {
      output.innerHTML = `<p class="negative" role="alert">${esc(err.message)}</p>`
    }
  })
  return `<section class="x-area">${tabs(ctx, tools, tool, value => { tool = value })}
    <div class="panel x-plan">${header(title)}
    <form class="x-form">${form}<div>${button(ctx, 'Calculate', 'calculate', '', 'btn primary')}</div></form>
    <p class="muted">${assumptions}</p>
    <div class="x-results" aria-live="polite"></div></div></section>`
}

function chosen(list, id) { return list.find(x => x.id === id) }

function store(ctx, data, key, item, message) {
  return ctx.commit(message, () => {
    ctx.state.extras = data
    const index = data[key].findIndex(x => x.id === item.id)
    if (index < 0) data[key].push(item)
    else data[key][index] = item
  })
}

function deletion(ctx, data, key, label) {
  ctx.on('x-delete-' + key, id => {
    const item = chosen(data[key], id)
    if (key === 'properties' && data.leases.some(l => l.property === id)) {
      return ctx.modal('Property in use', '<p>Remove or reassign the associated leases first.</p>')
    }
    const warning = item.payments?.length ? ' Linked payments will stay in their registers.' : ''
    return ctx.modal('Delete ' + label, `<p>Delete this ${label}?${warning}</p>`,
      () => ctx.commit('Deleted ' + label, () => { data[key] = data[key].filter(x => x.id !== id) }), 'Delete')
  })
  return id => id ? button(ctx, 'Delete ' + label, 'delete-' + key, id, 'link negative') : ''
}

function currencies(ctx, item) {
  const available = [...new Set(['USD', ...ctx.state.accounts.map(a => a.currency || 'USD'), item.currency].filter(Boolean))]
  return ctx.select('Currency', 'currency', ctx.options(item.payments?.length ? [item.currency] : available, item.currency || 'USD'))
}

function choice(ctx, list, selected) {
  return list.map(item => `<option value="${ctx.esc(item.id)}"${item.id === selected ? ' selected' : ''}>${ctx.esc(item.name)}</option>`).join('')
}

function multiCurrency(ctx, entries, value) {
  const totals = new Map()
  for (const e of entries) totals.set(e.currency, safe((totals.get(e.currency) ?? 0) + value(e)))
  if (!totals.size) return ctx.money(0)
  return [...totals].map(([currency, n]) => ctx.money(n, currency) + (totals.size > 1 ? ' ' + ctx.esc(currency) : '')).join(' · ')
}

function status(due, pending, paid, today) {
  if (pending < 0) return '<span class="negative">Overpaid</span>'
  if (!pending) return '<span class="positive">Paid</span>'
  if (due < today) return '<span class="negative">Overdue</span>'
  return paid ? 'Partial' : 'Open'
}

// Resolve amounts from the register so deleted payments reopen the receivable.
export function settlements(state, item, period = '') {
  const sign = item.type === 'Bill' ? -1 : 1
  const rows = [], changed = []
  for (const payment of item.payments ?? []) {
    if (payment.period !== period) continue
    const txn = chosen(state.transactions, payment.id)
    if (!txn) continue
    const account = chosen(state.accounts, txn.accountId)
    const usable = account && !txn.transferId && Math.sign(txn.amount) === sign &&
      (account.currency ?? 'USD') === item.currency
    if (usable) rows.push(txn)
    else changed.push(txn)
  }
  return { rows, changed, paid: sum(rows, r => sign * r.amount) }
}

function settlementDialog(ctx, data, item, period = '') {
  const { state, esc, money, modal, select, field, today, commit } = ctx
  const rental = Boolean(period)
  const bill = item.type === 'Bill'
  const sign = bill ? -1 : 1
  const { rows, paid, changed } = settlements(state, item, period)
  const due = rental ? item.rent : item.total
  const remaining = due - paid
  const m = value => money(value, item.currency)
  const title = rental ? item.name + ' · ' + period : item.party + ' · ' + item.number
  const accounts = state.accounts.filter(a => !a.closed && (a.currency || 'USD') === item.currency)
  const memo = rental ? 'Rent ' + period + ' · ' + chosen(data.properties, item.property).name : item.type + ' ' + item.number
  const scope = rental ? 'Rental' : 'Business'
  const category = rental ? 'Rental income' : bill ? 'Business expenses' : 'Business income'
  const linked = new Set([...data.leases, ...data.documents].flatMap(x => x.payments.map(p => p.id)))
  const eligible = state.transactions.filter(t => !linked.has(t.id) && !t.transferId && t.amount * sign > 0 &&
    t.amount * sign <= remaining && chosen(accounts, t.accountId)).sort((a, b) => b.date.localeCompare(a.date))
  const history = rows.length ? table(['Date', 'Account', 'Amount', ''], rows.map(t => [
    esc(t.date), esc(chosen(state.accounts, t.accountId)?.name ?? ''), m(sign * t.amount),
    button(ctx, 'Unlink', 'unlink', t.id, 'link')])) + '<p class="muted">Unlinking keeps the transaction in its register.</p>' : ''
  const warning = changed.length ? '<p class="negative">These register entries changed type or currency and no longer count toward the balance.</p>' +
    table(['Date', 'Payee', ''], changed.map(t => [esc(t.date), esc(t.payee), button(ctx, 'Unlink', 'unlink', t.id, 'link')])) : ''
  const summary = `<h3>${esc(title)}</h3>` + metrics([['Total', m(due)], ['Paid', m(paid)], ['Remaining', m(remaining)]]) + history + warning
  if (remaining <= 0) return modal('Payment history', summary)
  if (!accounts.length) return modal('Record payment', summary + `<p>Add an open ${esc(item.currency)} account to record this payment.</p>`)
  const initial = accounts.find(a => a.scope === scope)?.id
  const existing = eligible.length ? select('Link an existing payment', 'existing',
    '<option value="">Post a new transaction</option>' + choice(ctx, eligible.map(t => ({
      id: t.id, name: [t.date, t.payee, m(sign * t.amount), chosen(accounts, t.accountId).name].join(' · ')
    })))) + '<p class="muted">If you link a payment, its register details stay unchanged. The fields below apply only to new transactions.</p>' : ''
  return modal(bill ? 'Pay bill' : 'Record payment', summary + existing +
    select('Account', 'accountId', choice(ctx, accounts, initial)) +
    group(dateInput(field, 'Date', 'date', today()) + amount(field, 'Payment', 'payment', dollars(remaining), 0.01)) +
    field('Category', 'category', category, 'text', 'required'),
    f => commit('Recorded payment', () => {
      let txn = chosen(eligible, f.existing)
      if (!txn) {
        const payment = cents(f.payment)
        check(payment > 0 && payment <= remaining, 'Enter a payment no larger than the outstanding balance.')
        txn = upsertTransaction(state, {
          accountId: f.accountId, payee: rental ? item.name : item.party, amount: sign * payment,
          date: f.date, memo, scope, check: '', category: required(f.category), tags: [scope, rental ? chosen(data.properties, item.property).name : item.number]
        })
      }
      item.payments.push({ id: txn.id, period })
    }), 'Record payment')
}

export function invoiceTotal(lines) {
  check(lines.length, 'Add a line item.')
  const total = sum(lines, line => {
    check(Number.isSafeInteger(line.units) && line.units > 0 && Number.isSafeInteger(line.price) && line.price >= 0,
      'Use positive quantities and nonnegative prices.')
    return safe(Number((BigInt(line.units) * BigInt(line.price) + 50n) / 100n))
  })
  return total
}

function invoiceLine(ctx, line = {}) {
  const { field, uid } = ctx
  const key = uid()
  return `<div class="x-line x-inputs">${field('Description', 'line-' + key, line.description || '', 'text', 'required')}
    ${amount(field, 'Quantity', 'qty-' + key, line.units == null ? 1 : line.units / 100, 0.01)}
    ${amount(field, 'Unit price', 'price-' + key, line.price == null ? '' : dollars(line.price))}
    ${button(ctx, 'Remove', 'drop', '', 'link')}</div>`
}

function printDoc(ctx, doc) {
  const { esc, money, state } = ctx
  const m = n => money(n, doc.currency)
  const { paid } = settlements(state, doc)
  const estimate = doc.type === 'Estimate'
  const paragraphs = text => esc(text || '').replaceAll('\n', '<br>')
  const details = `<article class="x-document">
    <p>Issued ${esc(doc.issued)} · ${estimate ? 'Valid through' : 'Due'} ${esc(doc.due)} · ${esc(doc.currency)}</p>
    <div class="x-parties">
      <div><h2>${doc.type === 'Bill' ? 'Billed to' : 'From'}</h2><strong>${esc(doc.issuer)}</strong><p>${paragraphs(doc.returnAddress)}</p></div>
      <div><h2>${estimate ? 'Prepared for' : doc.type === 'Bill' ? 'Vendor' : 'Bill to'}</h2><strong>${esc(doc.party)}</strong><p>${paragraphs(doc.contact)}</p></div>
    </div>` +
    table(['Description', 'Quantity', 'Unit price', 'Amount'], doc.lines.map(l => [
      esc(l.description), l.units / 100, m(l.price), m(invoiceTotal([l]))])) +
    `<div class="x-totals"><h3>Total ${m(doc.total)}</h3>${estimate ? '' : `<p>Paid ${m(paid)}</p><h3>Balance due ${m(doc.total - paid)}</h3>`}</div>
    ${doc.notes ? `<h2>Notes and terms</h2><p>${paragraphs(doc.notes)}</p>` : ''}</article>`
  return ctx.print(doc.type + ' ' + doc.number, details)
}

function documents(ctx, data) {
  const { field, esc, modal, money, on, today, uid } = ctx
  const list = data.documents
  const remove = deletion(ctx, data, 'documents', 'document')
  function edit(type, d = {}, from = null) {
    const estimate = type === 'Estimate'
    const bill = type === 'Bill'
    let index = list.length + 1
    const number = () => type.slice(0, 3).toUpperCase() + '-' + String(index).padStart(4, '0')
    while (list.some(x => x.number === number())) index++
    const defaults = from ?? d
    const lines = defaults.lines ?? [{}]
    const due = new Date(today() + 'T00:00:00Z')
    due.setUTCDate(due.getUTCDate() + 30)
    return modal((d.id ? 'Edit ' : 'New ') + type.toLowerCase(),
      group(field('Reference', 'number', d.number || number(), 'text', 'required') + currencies(ctx, defaults)) +
      group(field('Your business', 'issuer', defaults.issuer ?? list.at(-1)?.issuer ?? '') +
        field('Your contact or address', 'returnAddress', defaults.returnAddress ?? list.at(-1)?.returnAddress ?? '')) +
      group(field(bill ? 'Vendor' : 'Customer', 'party', defaults.party, 'text', 'required') +
        field('Contact or address', 'contact', defaults.contact)) +
      group(dateInput(field, 'Issued', 'issued', d.issued || today()) +
        dateInput(field, estimate ? 'Valid through' : 'Due', 'due', d.due || due.toISOString().slice(0, 10))) +
      `<div class="x-lines">${lines.map(line => invoiceLine(ctx, line)).join('')}</div>` +
      button(ctx, 'Add line item', 'addLine') + note(esc, 'Notes and terms', 'notes', defaults.notes) + remove(d.id),
      f => {
        const number = required(f.number)
        check(!list.some(x => x.number === number && x.id !== d.id), 'This document reference is already in use.')
        check(f.issued <= f.due, 'The due date must be on or after the issue date.')
        const lines = Object.keys(f).filter(k => k.startsWith('line-')).map(k => {
          const key = k.slice(5)
          return { description: required(f[k]), units: cents(f['qty-' + key]), price: cents(f['price-' + key]) }
        })
        const total = invoiceTotal(lines)
        check(total > 0, 'The total must be positive.')
        check(total >= settlements(ctx.state, d).paid, 'The total cannot be less than the amount paid.')
        return store(ctx, data, 'documents', {
          id: d.id || uid(), type, number, currency: f.currency, party: required(f.party), issuer: f.issuer,
          contact: f.contact, returnAddress: f.returnAddress, issued: f.issued, due: f.due, notes: f.notes, lines, total, payments: d.payments ?? [],
          source: from?.id ?? d.source
        }, 'Saved ' + type.toLowerCase())
      })
  }
  on('x-newDoc', type => edit(type))
  on('x-editDoc', id => edit(chosen(list, id).type, chosen(list, id)))
  on('x-invoice', id => edit('Invoice', {}, chosen(list, id)))
  on('x-addLine', (_, el) => el.previousElementSibling.insertAdjacentHTML('beforeend', invoiceLine(ctx)))
  on('x-pay', id => settlementDialog(ctx, data, chosen(list, id)))
  on('x-print', id => printDoc(ctx, chosen(list, id)))
  const docs = [...list].sort((a, b) => b.issued.localeCompare(a.issued)).map(d => {
    const paid = settlements(ctx.state, d).paid
    return { ...d, paid, pending: d.total - paid }
  })
  const rows = docs.map(d => {
    const estimate = d.type === 'Estimate'
    const converted = list.find(x => x.source === d.id)
    const m = n => money(n, d.currency)
    const state = estimate ? (converted ? 'Invoiced' : d.due < today() ? 'Expired' : 'Estimate') : status(d.due, d.pending, d.paid, today())
    const action = estimate ? (converted ? '' : button(ctx, 'Make invoice', 'invoice', d.id)) :
      button(ctx, d.pending > 0 ? (d.type === 'Bill' ? 'Pay' : 'Receive') : 'Payments', 'pay', d.id)
    return [button(ctx, d.number, 'editDoc', d.id, 'link') + `<small class="muted">${esc(d.type)} · ${esc(d.currency)}</small>`, esc(d.party),
      esc(d.due), state, m(d.total), estimate ? '—' : m(d.pending),
      `<div class="row">${action}${button(ctx, 'Print / PDF', 'print', d.id)}</div>`]
  })
  const outstanding = docs.filter(d => d.type !== 'Estimate' && d.pending > 0)
  const total = subset => multiCurrency(ctx, subset, d => d.pending)
  const actions = [button(ctx, 'New bill', 'newDoc', 'Bill', 'btn'), button(ctx, 'New estimate', 'newDoc', 'Estimate', 'btn'),
    button(ctx, 'New invoice', 'newDoc', 'Invoice', 'btn primary')].join('')
  return `<div class="panel">${header('Invoices, estimates and bills', actions)}
    ${metrics([['Accounts receivable', total(outstanding.filter(d => d.type === 'Invoice'))],
      ['Accounts payable', total(outstanding.filter(d => d.type === 'Bill'))],
      ['Overdue documents', outstanding.filter(d => d.due < today()).length]])}
    ${table(['Reference', 'Customer / vendor', 'Due', 'Status', 'Total', 'Outstanding', 'Actions'], rows,
      'Create an estimate or invoice for a customer, or record a bill you owe. Select a reference to edit it.')}</div>`
}

function shiftMonth(period, delta) {
  const date = new Date(period + '-01T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + delta)
  return date.toISOString().slice(0, 7)
}

export function rentDue(lease, period) {
  if (lease.start.slice(0, 7) > period || (lease.end && lease.end.slice(0, 7) < period)) return null
  const finalDay = new Date(shiftMonth(period, 1) + '-01T00:00:00Z')
  finalDay.setUTCDate(0)
  let day = Math.min(lease.day, finalDay.getUTCDate())
  if (lease.start.startsWith(period)) day = Math.max(day, Number(lease.start.slice(-2)))
  if (lease.end?.startsWith(period)) day = Math.min(day, Number(lease.end.slice(-2)))
  return period + '-' + String(day).padStart(2, '0')
}

let rentPeriod = ''
function rentals(ctx, data) {
  const { on, modal, field, today, select, uid, money, esc, state } = ctx
  const { leases, properties } = data
  const period = rentPeriod || today().slice(0, 7)
  const dropProperty = deletion(ctx, data, 'properties', 'property')
  const dropLease = deletion(ctx, data, 'leases', 'lease')
  on('x-month', delta => {
    rentPeriod = delta === 'today' ? '' : shiftMonth(period, Number(delta))
    ctx.render()
  })
  on('x-rent', id => settlementDialog(ctx, data, chosen(leases, id), period))
  on('x-property', id => {
    const p = chosen(properties, id) ?? {}
    return modal(id ? 'Edit property' : 'Add property',
      field('Property name', 'name', p.name, 'text', 'required') +
      field('Street address', 'address', p.address) + note(esc, 'Notes', 'notes', p.notes) + dropProperty(id),
      f => {
        const name = required(f.name)
        check(!properties.some(x => x.id !== id && x.name === name), 'This property name is already in use.')
        return store(ctx, data, 'properties', { ...f, name, id: id || uid() }, 'Saved property')
      })
  })
  on('x-lease', id => {
    const lease = chosen(leases, id) ?? {}
    return modal(id ? 'Edit lease' : 'Add tenant',
      group(select('Property', 'property', choice(ctx, properties, lease.property)) +
        field('Unit', 'unit', lease.unit)) +
      group(field('Tenant', 'name', lease.name, 'text', 'required') + field('Phone or email', 'contact', lease.contact)) +
      group(dateInput(field, 'Lease starts', 'start', lease.start || period + '-01') + field('Lease ends', 'end', lease.end, 'date')) +
      group(amount(field, 'Monthly rent', 'rent', lease.rent ? dollars(lease.rent) : '', 0.01) + currencies(ctx, lease)) +
      numeric(field, 'Due on day of month', 'day', lease.day || 1, 31) +
      '<p class="muted">Each active month is charged in full. The due day stays within the lease and calendar month. For rent changes, end this lease and create a new one next month.</p>' +
      dropLease(id),
      f => {
        const item = { ...f, id: id || uid(), name: required(f.name), day: Number(f.day), rent: cents(f.rent), payments: lease.payments ?? [] }
        check(!item.end || item.end >= item.start, 'The lease must end on or after the start date.')
        check(item.rent > 0, 'Rent must be positive.')
        check(item.payments.every(p => !chosen(state.transactions, p.id) || rentDue(item, p.period)), 'Unlink payments outside the revised lease period first.')
        return store(ctx, data, 'leases', item, 'Saved lease')
      })
  })
  const periodLabel = new Date(period + '-01T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  const controls = button(ctx, 'Previous', 'month', '-1') + button(ctx, 'This month', 'month', 'today') + button(ctx, 'Next', 'month', '1')
  const entries = leases.map(l => {
    const { paid } = settlements(state, l, period)
    return { ...l, due: rentDue(l, period), paid, pending: l.rent - paid }
  }).filter(l => l.due).sort((a, b) => a.due.localeCompare(b.due))
  const propertyName = l => [chosen(properties, l.property)?.name, l.unit].filter(Boolean).join(' · ')
  const rows = entries.map(l => [button(ctx, l.name, 'lease', l.id, 'link'),
    esc(propertyName(l)), l.due, status(l.due, l.pending, l.paid, today()),
    money(l.rent, l.currency), money(l.paid, l.currency), money(l.pending, l.currency),
    button(ctx, l.pending > 0 ? 'Record rent' : 'Payments', 'rent', l.id)])
  const tenantAction = properties.length ? button(ctx, 'Add tenant', 'lease', '', 'btn primary') : ''
  const propertyRows = properties.map(p => [button(ctx, p.name, 'property', p.id, 'link'), esc(p.address), leases.filter(l => l.property === p.id).length])
  const leaseRows = leases.map(l => [button(ctx, l.name, 'lease', l.id, 'link'), esc(propertyName(l)), esc(l.contact),
    esc(l.start), esc(l.end || 'Open'), money(l.rent, l.currency)])
  return `<div class="panel">${header('Rent · ' + periodLabel, controls)}
    ${metrics([['Scheduled rent', multiCurrency(ctx, entries, l => l.rent)],
      ['Collected', multiCurrency(ctx, entries, l => l.paid)],
      ['Outstanding', multiCurrency(ctx, entries, l => Math.max(0, l.pending))]])}
    ${table(['Tenant', 'Property', 'Due', 'Status', 'Rent', 'Paid', 'Outstanding', ''], rows,
      properties.length ? 'No active leases for this month.' : 'Add a property below, then add your first tenant.')}</div>
    <div class="panel">${header('Properties', button(ctx, 'Add property', 'property', '', 'btn'))}
    ${table(['Name', 'Address', 'Leases'], propertyRows, 'No properties yet.')}</div>
    <div class="panel">${header('Tenants and leases', tenantAction)}
    ${table(['Tenant', 'Property', 'Contact', 'Start', 'End', 'Rent'], leaseRows, 'No tenants yet.')}</div>`
}

let mileageYear = 0
function mileage(ctx, data) {
  const { esc, on, modal, field, select, options, today, uid } = ctx
  const remove = deletion(ctx, data, 'mileage', 'trip')
  const year = mileageYear || Number(today().slice(0, 4))
  const miles = n => (n / 100).toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' mi'
  const list = data.mileage.filter(t => t.date.startsWith(String(year) + '-')).sort((a, b) => b.date.localeCompare(a.date))
  on('x-year', n => { mileageYear = year + Number(n); ctx.render() })
  on('x-trip', id => {
    const t = chosen(data.mileage, id) ?? {}
    return modal(id ? 'Edit trip' : 'Log mileage',
      group(dateInput(field, 'Trip date', 'date', t.date || today()) +
        select('Use', 'scope', options(['Business', 'Rental', 'Personal'], t.scope))) +
      group(field('From', 'origin', t.origin, 'text', 'required') + field('To', 'destination', t.destination, 'text', 'required')) +
      field('Purpose', 'purpose', t.purpose, 'text', 'required') +
      group(field('Vehicle', 'vehicle', t.vehicle || data.mileage.at(-1)?.vehicle || '') +
        amount(field, 'Miles driven', 'miles', t.miles ? t.miles / 100 : '', 0.01)) + remove(id),
      f => {
        const miles = cents(f.miles)
        check(miles > 0, 'Enter a positive distance.')
        mileageYear = Number(f.date.slice(0, 4))
        return store(ctx, data, 'mileage', { ...f, id: id || uid(), miles, purpose: required(f.purpose) }, 'Saved trip')
      })
  })
  const rows = list.map(t => [button(ctx, t.date, 'trip', t.id, 'link'), esc(t.scope),
    esc(t.origin) + ' → ' + esc(t.destination), esc(t.purpose), esc(t.vehicle), miles(t.miles)])
  const summary = metrics(['Business', 'Rental', 'Personal'].map(scope => [scope, miles(sum(list.filter(t => t.scope === scope), t => t.miles))]))
  const controls = button(ctx, String(year - 1), 'year', '-1') + button(ctx, String(year + 1), 'year', '1') +
    button(ctx, 'Print / PDF', 'printTrips') + button(ctx, 'Log trip', 'trip', '', 'btn primary')
  const headings = ['Date', 'Use', 'Route', 'Purpose', 'Vehicle', 'Distance']
  on('x-printTrips', () => ctx.print('Mileage · ' + year, table(headings, rows.map((row, i) => [esc(list[i].date), ...row.slice(1)])) +
    `<p>Total distance ${miles(sum(list, t => t.miles))}</p>`))
  return `<div class="panel">${header('Mileage · ' + year, controls)}${summary}
    ${table(headings, rows, 'Log a drive to track distance by purpose.')}</div>`
}

function records(ctx, data) {
  const { esc, on, today, modal, field, options, select, uid } = ctx
  const remove = deletion(ctx, data, 'records', 'record')
  const types = ['Emergency contact', 'Legal document', 'Insurance', 'Financial account', 'Medical', 'Property', 'Other']
  on('x-record', id => {
    const r = chosen(data.records, id) ?? {}
    return modal(id ? 'Edit emergency record' : 'New emergency record',
      select('Record type', 'type', options(types, r.type)) +
      field('Name or title', 'name', r.name, 'text', 'required') +
      group(field('Contact or organization', 'contact', r.contact) + field('Phone or email', 'phone', r.phone)) +
      field('Document location', 'location', r.location) +
      field('Review date', 'review', r.review, 'date') +
      note(esc, 'Instructions', 'notes', r.notes) +
      '<p class="muted">Keep passwords and full account numbers out of these notes.</p>' + remove(id),
      f => store(ctx, data, 'records', { ...f, id: id || uid(), name: required(f.name), updated: today() }, 'Saved emergency record'))
  })
  const entries = [...data.records].sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name))
  const actions = (entries.length ? button(ctx, 'Print / PDF', 'printRecords', '', 'btn') : '') +
    button(ctx, 'Add record', 'record', '', 'btn primary')
  on('x-printRecords', () => modal('Print emergency records',
    '<p>Your printout will include contacts, document locations and private instructions for all records in this file.</p>',
    () => {
      ctx.close()
      return ctx.print('Emergency records', entries.map(r => `<h2>${esc(r.name)}</h2><p>${esc(r.type)} · Updated ${esc(r.updated)}</p>
        <p>${esc([r.contact, r.phone].filter(Boolean).join(' · '))}</p><p>${esc(r.location)}</p>
        <p>${esc(r.notes).replaceAll('\n', '<br>')}</p>`).join(''))
    }, 'Print / PDF'))
  const rows = entries.map(r => [button(ctx, r.name, 'record', r.id, 'link'), esc(r.type),
    esc(r.contact) + `<small class="muted">${esc(r.phone)}</small>`, esc(r.location),
    r.review ? `<span class="${r.review <= today() ? 'negative' : ''}">${esc(r.review)}</span>` : '—', esc(r.updated)])
  return `<section class="x-area"><div class="panel">${header('Emergency records', actions)}
    <p class="muted">Keep contacts, instructions and the locations of important documents in this file. Select a record to read or update it.</p>
    ${table(['Name', 'Type', 'Contact', 'Location', 'Review by', 'Updated'], rows, 'Start with a trusted contact, insurance policy or will.')}</div></section>`
}

let businessTab = 'Documents'
export function extras(page, ctx) {
  const data = ctx.state.extras ?? { documents: [], properties: [], leases: [], mileage: [], records: [] }
  ctx.on('x-drop', (_, el) => el.closest('.x-inputs').remove())
  if (page === 'Planning') return planning(ctx)
  if (page === 'Records') return records(ctx, data)
  ctx.on('x-unlink', id => ctx.commit('Unlinked payment', () => {
    for (const item of [...data.documents, ...data.leases]) {
      item.payments = item.payments.filter(p => p.id !== id)
    }
  }))
  const sections = { Documents: documents, 'Properties & rent': rentals, Mileage: mileage }
  return `<section class="x-area">${tabs(ctx, Object.keys(sections), businessTab, id => { businessTab = id })}
    ${sections[businessTab](ctx, data)}</section>`
}
