import { account, btn, check, date, dollars, esc, field, fmt, lines, money, month, monthName, option, options, select, shift, sum, tabs, today, tr, uid, usd } from './ui.js'
import { balance, cents, upsertTransaction, validateTransaction } from './ledger.js'

const frequencies = ['Once', 'Weekly', 'Biweekly', '15th & last day', 'Monthly', 'Quarterly', 'Semiannual', 'Yearly']
const currentPeriod = () => today().slice(0, 7)
const periodStart = period => period + '-01'
const nextMonth = (period, offset = 1) => month(periodStart(period), offset)
const byDate = (a, b) => a.date.localeCompare(b.date)
const byId = (items, id) => items.find(x => x.id === id)
const firstOpen = state => state.accounts.find(a => !a.closed && a.type === 'Checking') || state.accounts.find(a => !a.closed)
const fullDate = s => fmt(s, {month: 'short', day: 'numeric', year: 'numeric'})
const splitTags = s => (s || '').split(',').map(v => v.trim()).filter(Boolean)

function ensure(condition, message) {
  if (!condition) throw new Error(message)
}
function text(s) {
  const value = (s || '').trim()
  ensure(value, 'Complete the required fields.')
  return value
}
function positive(value) {
  const n = cents(value)
  ensure(n > 0, 'Enter an amount greater than zero.')
  return n
}
function safe(n) {
  ensure(Number.isSafeInteger(n), 'The total is too large to display accurately.')
  return n
}
function amountField(label, name, n, min = '0.01', attrs = '') {
  return field(label, name, dollars(n), 'number', `required step="0.01" min="${min}" ${attrs}`)
}
function categories(state) {
  const names = [...new Set([...state.categories, ...lines(state).map(t => t.category)])].sort()
  return `<datalist id="plan-categories">${names.map(c => option(c, c)).join('')}</datalist>`
}
function categoryField(label, name, value) {
  return field(label, name, value, 'text', 'required list="plan-categories"')
}
function grid(left, right) {
  return `<div class="grid2">${left}${right}</div>`
}
function accountList(state, selected) {
  const list = state.accounts.filter(a => !a.closed || a.id === selected)
  return list.map(a => option(a.id, a.name + ' · ' + a.currency + (a.closed ? ' · Closed' : ''), selected)).join('')
}
function remove(ctx, key, item, label) {
  if (!item.id) return ''
  const action = 'plan-delete-' + key
  ctx.on(action, id => ctx.modal('Delete ' + label,
    '<p>Delete this ' + label + '? Existing transactions will stay in the register.</p>',
    () => ctx.commit('Deleted ' + label, () => {
      ctx.state[key] = ctx.state[key].filter(x => x.id !== id)
    }), 'Delete'))
  return btn(action, 'Delete ' + label, item.id, 'link negative')
}
function save(ctx, key, item, label) {
  return ctx.commit(label, () => {
    const state = ctx.state
    const old = byId(state[key], item.id)
    if (old) state[key][state[key].indexOf(old)] = item
    else state[key].push(item)
    for (const row of [item, ...(item.paycheck?.splits || [])]) {
      if (row.category && !item.transferAccountId && !state.categories.includes(row.category)) state.categories.push(row.category)
    }
  })
}

// Anchor to the intended day, so a January 31 payment returns to the 31st in March.
export function nextDue(bill) {
  const {date: d, freq} = bill
  if (freq === 'Once') return null
  if (freq === 'Weekly' || freq === 'Biweekly') return shift(d, freq === 'Weekly' ? 7 : 14)
  if (freq === '15th & last day') {
    const last = month(d, 1, 0)
    if (date(d).getDate() < 15) return month(d, 0, 15)
    return d < last ? last : month(d, 1, 15)
  }
  const months = {Monthly: 1, Quarterly: 3, Semiannual: 6, Yearly: 12}[freq]
  ensure(months, 'Choose a supported repeat frequency.')
  const day = bill.day || date(d).getDate()
  return month(d, months, Math.min(day, date(month(d, months + 1, 0)).getDate()))
}

export function occurrences(bills, start, end) {
  const result = []
  for (const bill of bills) {
    const day = bill.day || date(bill.date).getDate()
    let d = bill.date
    let count = 0
    while (d && d <= end && (!bill.end || d <= bill.end)) {
      ensure(++count <= 50000, 'Shorten the reminder period.')
      if (d >= start) result.push({...bill, day, date: d})
      d = nextDue({...bill, date: d, day})
    }
  }
  return result.sort(byDate)
}

export function makePaycheck(gross, category, deductions) {
  ensure(Number.isSafeInteger(gross) && gross > 0, 'Enter positive gross pay.')
  const splits = [{category: text(category), amount: gross, memo: 'Gross pay'}]
  let net = gross
  for (const d of deductions) {
    ensure(Number.isSafeInteger(d.amount) && d.amount > 0, 'Deductions must be positive amounts.')
    net = safe(net - d.amount)
    splits.push({category: text(d.category), amount: -d.amount, memo: 'Deduction'})
  }
  ensure(net > 0, 'Deductions must be less than gross pay.')
  return {gross, net, splits}
}

function deductionRow(row = {}) {
  const key = uid()
  return `<div class="p-deduction">
    ${categoryField('Deduction category', 'deduct-' + key, row.category)}
    ${amountField('Deduction', 'value-' + key, row.amount == null ? null : Math.abs(row.amount))}
    ${btn('dropDeduction', 'Remove', '', 'link')}</div>`
}

function transaction(bill, d, amount) {
  return {
    accountId: bill.accountId, payee: bill.payee, category: bill.category, amount,
    memo: bill.memo || '', date: d, tags: bill.tags || [], status: '', check: '',
    reminderId: bill.id, reminderDate: bill.date, scope: bill.scope,
    ...(bill.transferAccountId ? {transferAccountId: bill.transferAccountId} : {}),
    ...(bill.paycheck ? {splits: bill.paycheck.splits.map(r => ({...r}))} : {})
  }
}

export function editBill(ctx, id, kind = '') {
  const { state, on, modal } = ctx
  const b = byId(state.bills, id) ?? {}
  const initial = b.accountId || firstOpen(state)?.id
  if (!initial) return modal('Add an account first', '<p>Create an account before scheduling a transaction.</p>')
  const paycheck = Boolean(b.paycheck || kind === 'paycheck')
  const transfer = Boolean(b.transferAccountId || kind === 'transfer')
  const name = paycheck ? 'paycheck' : transfer ? 'transfer' : 'reminder'
  const title = (b.id ? 'Edit ' : 'New ') + name
  const side = b.amount > 0 ? 'Income' : 'Bill'
  on('addDeduction', (_, el) => el.previousElementSibling.insertAdjacentHTML('beforeend', deductionRow()))
  on('dropDeduction', (_, el) => el.closest('.p-deduction').remove())
  const payment = paycheck
    ? grid(amountField('Gross pay', 'gross', b.paycheck?.gross), categoryField('Income category', 'category', b.category || 'Paycheck')) +
      `<div>${(b.paycheck?.splits.slice(1) ?? []).map(deductionRow).join('')}</div>` +
      btn('addDeduction', 'Add deduction', '', 'btn small') +
      '<p class="muted">Post the net deposit with a positive gross pay split and a negative split for each deduction.</p>'
    : transfer ? grid(select('To account', 'transferAccountId', accountList(state, b.transferAccountId || state.accounts.find(a => !a.closed && a.id !== initial)?.id)),
      amountField('Amount', 'amount', b.amount == null ? null : Math.abs(b.amount)))
      : grid(select('Type', 'kind', options(['Bill', 'Income'], side)),
        amountField('Amount', 'amount', b.amount == null ? null : Math.abs(b.amount))) +
        categoryField('Category', 'category', b.category)
  return modal(title,
    grid(field(paycheck ? 'Employer' : transfer ? 'Description' : 'Payee', 'payee', b.payee, 'text', 'required'),
      select(transfer ? 'From account' : 'Account', 'accountId', accountList(state, initial))) +
    payment +
    grid(field('Next date', 'date', b.date || today(), 'date', 'required'), select('Repeat', 'freq', options(frequencies, b.freq || (paycheck ? 'Biweekly' : 'Monthly')))) +
    grid(field('End date (optional)', 'end', b.end, 'date'), select('Use', 'scope',
      option('', 'Use account setting', b.scope || '') + options(['Personal', 'Business', 'Rental'], b.scope))) +
    grid(field('Memo', 'memo', b.memo), field('Tags, comma separated', 'tags', b.tags?.join(', '))) +
    categories(state) + remove(ctx, 'bills', b, 'reminder'),
    f => {
      ensure(!f.end || f.end >= f.date, 'Choose an end date on or after the next date.')
      const a = account(state, f.accountId)
      ensure(a && !a.closed, 'Choose an open account.')
      const item = {
        id: b.id || uid(), accountId: f.accountId, scope: f.scope || '', payee: text(f.payee), category: transfer ? 'Transfer' : text(f.category),
        memo: f.memo, tags: splitTags(f.tags), date: f.date, freq: f.freq, end: f.end,
        day: f.date === b.date && f.freq === b.freq && b.day ? b.day : date(f.date).getDate()
      }
      if (paycheck) {
        const deductions = Object.keys(f).filter(k => k.startsWith('deduct-')).map(k => ({
          category: f[k], amount: positive(f['value-' + k.slice(7)])
        }))
        item.paycheck = makePaycheck(positive(f.gross), f.category, deductions)
        item.amount = item.paycheck.net
      } else {
        item.amount = positive(f.amount) * (f.kind === 'Income' ? 1 : -1)
        if (transfer) {
          const dest = account(state, f.transferAccountId)
          ensure(dest && !dest.closed && dest.id !== a.id, 'Choose two different open accounts.')
          ensure(a.currency === dest.currency, 'Scheduled transfers need two accounts in the same currency.')
          item.transferAccountId = dest.id
        }
      }
      validateTransaction(state, transaction(item, item.date, item.amount))
      return save(ctx, 'bills', item, 'Saved ' + name)
    })
}

export function advanceReminder(state, id, entry) {
  const bill = byId(state.bills, id)
  ensure(bill, 'This reminder has already been removed.')
  const d = nextDue(bill)
  if (entry) {
    ensure(!account(state, bill.accountId)?.closed && !account(state, bill.transferAccountId)?.closed, 'Choose an open account before posting.')
    const amount = bill.paycheck ? bill.amount : entry.amount
    ensure(Math.sign(amount) === Math.sign(bill.amount), 'Check the payment amount.')
    upsertTransaction(state, transaction(bill, entry.date, amount))
  }
  if (!d || (bill.end && d > bill.end)) state.bills = state.bills.filter(b => b.id !== id)
  else {
    bill.day ||= date(bill.date).getDate()
    bill.date = d
  }
}

function postDialog(ctx, id) {
  const { state, modal, commit } = ctx
  const b = byId(state.bills, id)
  const a = account(state, b.accountId)
  const details = b.paycheck ? '<p>Gross pay ' + money(b.paycheck.gross, a.currency) +
    ' · Deductions ' + money(b.paycheck.gross - b.amount, a.currency) + '</p>' : ''
  const duplicate = state.transactions.some(t => t.accountId === b.accountId && t.date === b.date && t.amount === b.amount)
  return modal('Post to register', `<h3>${esc(b.payee)}</h3><p>${esc(a.name)} · ${money(b.amount, a.currency)} · ${esc(b.category)}</p>${details}` +
    (duplicate ? '<p class="negative">A matching amount and date are already in this register. Skip this occurrence if you already recorded it.</p>' : '') +
    grid(field('Posting date', 'date', b.date, 'date', 'required'),
      amountField(b.paycheck ? 'Net deposit' : 'Amount', 'amount', Math.abs(b.amount), '0.01', b.paycheck ? 'readonly' : '')),
    f => commit('Posted reminder', () => advanceReminder(state, id, {
      date: f.date, amount: positive(f.amount) * Math.sign(b.amount)
    })), 'Post transaction')
}

// Include future register activity once. Overdue reminders are assumed to post today.
export function forecast(state, start, through, accountId = '') {
  const included = state.accounts.filter(a => accountId ? a.id === accountId : !a.closed && ['Checking', 'Savings', 'Cash'].includes(a.type))
  const ids = new Set(included.map(a => a.id))
  const convert = (id, n) => accountId ? n : usd(state, id, n)
  const opening = safe(sum(included, a => convert(a.id, balance(state, a.id, start))))
  const entries = state.transactions.filter(t => t.date > start && t.date <= through && ids.has(t.accountId) && !ids.has(t.transferAccountId))
    .map(t => ({date: t.date, payee: t.payee, amount: convert(t.accountId, t.amount), source: 'Register'}))
  for (const b of occurrences(state.bills, '', through)) {
    const from = ids.has(b.accountId), to = ids.has(b.transferAccountId)
    if (from === to) continue
    const id = from ? b.accountId : b.transferAccountId
    entries.push({
      date: b.date < start ? start : b.date, payee: b.payee, amount: convert(id, from ? b.amount : -b.amount),
      source: b.date < start ? 'Overdue' : 'Reminder'
    })
  }
  entries.sort(byDate)
  let running = opening, low = opening
  for (const entry of entries) {
    entry.balance = running = safe(running + entry.amount)
    low = Math.min(low, running)
  }
  return {opening, closing: running, low, entries}
}

export function budgetRows(state, period) {
  const end = shift(nextMonth(period), -1)
  const actual = lines(state, '', end)
  return state.budgets.filter(b => b.start <= period).map(b => {
    const matches = actual.filter(t => t.category === b.category && t.date >= periodStart(b.start))
    const spent = -sum(matches.filter(t => t.date >= periodStart(period)), t => t.amount) || 0
    const elapsed = (Number(period.slice(0, 4)) - Number(b.start.slice(0, 4))) * 12 +
      Number(period.slice(5)) - Number(b.start.slice(5))
    const prior = sum(matches.filter(t => t.date < periodStart(period)), t => t.amount)
    const carry = b.rollover ? safe(elapsed * b.amount + prior) : 0
    const available = safe(b.amount + carry)
    return {...b, carry, spent, available, left: safe(available - spent)}
  })
}

function stats(items) {
  return `<div class="p-stats">${items.map(([label, value, color]) =>
    `<div><span class="muted">${label}</span><strong class="${color || ''}">${value}</strong></div>`).join('')}</div>`
}
function header(title, buttons) {
  return `<div class="row between p-header"><h3>${title}</h3><div class="row">${buttons}</div></div>`
}
function currency(n, cur) {
  return `<span class="p-num ${n > 0 ? 'positive' : ''}">${n > 0 ? '+' : ''}${money(n, cur)}</span>`
}
function table(headers, rows, empty) {
  return rows.length ? `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>` : `<p class="p-empty muted">${empty}</p>`
}
function meter(value, total) {
  const width = total > 0 ? Math.max(0, Math.min(100, 100 * value / total)) : value > 0 ? 100 : 0
  return `<div class="p-meter" aria-hidden="true"><span style="width:${width}%"></span></div>`
}
function monthHeader(ctx, key, period) {
  ctx.on('planMonth', id => {
    ctx.view[key] = id === 'now' ? currentPeriod() : nextMonth(period, Number(id)).slice(0, 7)
    ctx.render()
  })
  return header(monthName(periodStart(period)), btn('planMonth', 'Previous', '-1', 'btn small', 'left') +
    btn('planMonth', 'This month', 'now', 'btn small') + btn('planMonth', 'Next', '1', 'btn small'))
}

function reminderActions(b) {
  return `<div class="row">${btn('postBill', 'Post', b.id, 'btn small')}${btn('skipBill', 'Skip', b.id, 'link')}</div>`
}
function upcoming(ctx) {
  const {state} = ctx
  const list = [...state.bills].sort(byDate)
  const now = today()
  const soon = shift(now, 29)
  const next30 = occurrences(list, now, soon).filter(b => !b.transferAccountId)
  const total = arr => money(sum(arr, b => Math.abs(usd(state, b.accountId, b.amount))))
  const rows = list.map(b => {
    const a = account(state, b.accountId)
    const category = b.transferAccountId ? 'To ' + account(state, b.transferAccountId)?.name : b.category
    const due = b.date < now ? 'Overdue' : b.date === now ? 'Today' : fullDate(b.date)
    return tr(`<span class="${b.date < now ? 'negative' : ''}">${due}</span>` +
      (b.date < now ? `<small class="muted">${fullDate(b.date)}</small>` : ''),
      btn('editBill', b.payee, b.id, 'link') + `<small class="muted">${esc(category)}</small>`,
      esc(a?.name), esc(b.freq), currency(b.amount, a?.currency), reminderActions(b))
  })
  return `<div class="panel">
    ${stats([['Bills · next 30 days', total(next30.filter(b => b.amount < 0))],
      ['Income · next 30 days', total(next30.filter(b => b.amount > 0)), 'positive'],
      ['Overdue reminders', list.filter(b => b.date < now).length]])}
    ${table(['Next date', 'Payee', 'Account', 'Repeat', 'Amount', 'Actions'], rows,
      'Create a reminder for a regular bill, deposit or one-time expense.')}
    <p class="muted p-note">Select a payee to edit the schedule. Post adds a register entry. Skip advances one date without recording a transaction. No money is sent.</p></div>`
}

function calendar(ctx) {
  const { state, view, modal, on } = ctx
  const period = view.billPeriod || currentPeriod()
  const start = periodStart(period)
  const end = shift(nextMonth(period), -1)
  const events = occurrences(state.bills, start, end)
  const cells = []
  const now = today()
  on('calendarDay', id => {
    const rows = events.filter(b => b.date === id).map(b => tr(btn('editBill', b.payee, b.id, 'link'),
      currency(b.amount, account(state, b.accountId)?.currency),
      byId(state.bills, b.id).date === id ? reminderActions(b) : '<span class="muted">Future repeat</span>'))
    return modal(fullDate(id), table(['Payee', 'Amount', 'Actions'], rows, 'No reminders.'))
  })
  for (let i = 0; i < date(start).getDay(); i++) cells.push('<div class="p-off"></div>')
  for (let d = start; d <= end; d = shift(d, 1)) {
    const daily = events.filter(b => b.date === d)
    const items = daily.slice(0, 2).map(b => {
      const value = money(b.amount, account(state, b.accountId)?.currency)
      return `<span class="p-event ${b.amount > 0 ? 'p-in' : ''}" title="${esc(b.payee)} · ${value}">
        <span>${esc(b.payee)}</span>${value}</span>`
    }).join('')
    const label = `<span class="p-day">${date(d).getDate()}</span>${items}${daily.length > 2 ? `<small>+${daily.length - 2} more</small>` : ''}`
    const tile = d === now ? 'p-tile p-today' : 'p-tile'
    cells.push(daily.length ? `<button type="button" class="${tile}" data-act="calendarDay" data-id="${d}" aria-label="${fullDate(d)} · ${daily.length} reminders">${label}</button>` :
      `<div class="${tile}">${label}</div>`)
  }
  while (cells.length % 7) cells.push('<div class="p-off"></div>')
  return `<div class="panel">${monthHeader(ctx, 'billPeriod', period)}
    <div class="p-calendar">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(s => `<strong>${s}</strong>`).join('')}${cells.join('')}</div>
    <p class="muted p-note">Upcoming reminders and future repeats. Open a day for payment details.</p></div>`
}

function forecastChart(plan, start, days, cur) {
  const dates = new Map(plan.entries.map(e => [e.date, e.balance]))
  let balance = plan.opening
  const values = [balance]
  for (let n = 0; n < days; n++) {
    const key = shift(start, n)
    if (dates.has(key)) balance = dates.get(key)
    values.push(balance)
  }
  const min = Math.min(...values), max = Math.max(...values)
  const y = n => max === min ? 58 : 106 - 96 * ((n - min) / (max - min))
  const d = values.map((n, i) => (i ? 'H' + i * 800 / days + 'V' : 'M0 ') + y(n)).join(' ')
  const zero = min < 0 && max > 0 ? `<path d="M0 ${y(0)}H800" stroke="#d6594e" stroke-dasharray="4 4"/>` : ''
  return `<figure class="p-forecast">
    <div class="row between muted"><span>${money(max, cur)} high</span><span>${money(min, cur)} low</span></div>
    <svg viewBox="0 0 800 116" role="img" aria-label="Projected end-of-day balances" preserveAspectRatio="none">
      <path d="${d}V116H0Z" fill="#087b67" opacity=".08"/>
      ${zero}
      <path d="${d}" stroke="#087b67" fill="none" stroke-width="2.5" vector-effect="non-scaling-stroke"/>
    </svg>
    <figcaption class="row between muted"><span>${fullDate(start)}</span><span>${fullDate(shift(start, days - 1))}</span></figcaption></figure>`
}
function projection(ctx) {
  const {state, view, on, modal} = ctx
  const id = view.projectionId || ''
  const a = account(state, id)
  const days = view.projectionDays || 90
  const start = today()
  const through = shift(start, days - 1)
  const plan = forecast(state, start, through, id)
  const m = n => money(n, a?.currency)
  on('projectionFilter', () => modal('Forecast settings',
    select('Account', 'accountId', option('', 'Checking, savings and cash · USD', id) + accountList(state, id)) +
    select('Days from today', 'days', options(['30', '60', '90', '180', '365'], String(days))),
    f => {
      view.projectionId = f.accountId
      view.projectionDays = Number(f.days)
      ctx.close()
      ctx.render()
    }, 'Apply'))
  const rows = plan.entries.map(e => tr(fullDate(e.date), esc(e.payee), esc(e.source), currency(e.amount, a?.currency),
    `<span class="p-num ${e.balance < 0 ? 'negative' : ''}">${m(e.balance)}</span>`))
  return `<div class="panel">
    ${header(esc(a?.name || 'Checking, savings and cash') + ' · ' + days + ' days', btn('projectionFilter', 'Settings', '', 'btn small', 'gear'))}
    ${stats([['Current balance', m(plan.opening)], ['Lowest running balance', m(plan.low), plan.low < 0 ? 'negative' : ''],
      ['Projected balance', m(plan.closing)]])}
    ${forecastChart(plan, start, days, a?.currency)}
    <p class="muted p-note">Uses register balances, future entries and pending reminders. Overdue reminders post today in this projection. Skip reminders you have already entered to avoid counting them twice.</p>
    ${table(['Date', 'Payee', 'Source', 'Amount', 'Balance'], rows, 'There is no scheduled activity for this period.')}</div>`
}

function bills(ctx) {
  const {on, view, state} = ctx
  const tab = view.remindersTab || 'Upcoming'
  on('remindersTab', id => { view.remindersTab = id; ctx.render() })
  on('editBill', id => editBill(ctx, id))
  on('newPaycheck', () => editBill(ctx, '', 'paycheck'))
  on('newTransfer', () => editBill(ctx, '', 'transfer'))
  on('postBill', id => postDialog(ctx, id))
  on('skipBill', id => {
    const b = byId(state.bills, id)
    return ctx.modal('Skip occurrence', `<p>Skip ${esc(b.payee)} on ${fullDate(b.date)} without a register entry?</p>`,
      () => ctx.commit('Skipped occurrence', () => advanceReminder(state, id)), 'Skip occurrence')
  })
  const actions = btn('newTransfer', 'Transfer') + btn('newPaycheck', 'Paycheck') + btn('editBill', 'New reminder', '', 'btn primary', 'plus')
  return `<div class="row between p-tools">${tabs('remindersTab', ['Upcoming', 'Calendar', 'Cash flow'], tab)}
    <div class="row">${actions}</div></div>${tab === 'Upcoming' ? upcoming(ctx) : tab === 'Calendar' ? calendar(ctx) : projection(ctx)}`
}

function editBudget(ctx, id, period) {
  const { state, modal } = ctx
  const b = byId(state.budgets, id) || {}
  return modal(b.id ? 'Edit budget' : 'New budget',
    categoryField('Expense category', 'category', b.category) + categories(state) +
    grid(amountField('Monthly limit · USD', 'amount', b.amount),
      field('Start month', 'start', b.start || period, 'month', 'required')) +
    check('Carry unused funds and overspending to the next month', 'rollover', b.rollover) +
    '<p class="muted">Changes apply from the start month. A budget covers only the selected category. Add a separate budget for each subcategory.</p>' +
    remove(ctx, 'budgets', b, 'budget'),
    f => {
      const category = text(f.category)
      ensure(!state.budgets.some(x => x.category === category && x.id !== id), 'This category already has a budget.')
      ensure(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(f.start), 'Enter the start month as YYYY-MM.')
      ctx.view.budgetPeriod = period < f.start ? f.start : period
      return save(ctx, 'budgets', {id: id || uid(), category, amount: positive(f.amount), start: f.start, rollover: Boolean(f.rollover)}, 'Saved budget')
    })
}
function limits(ctx) {
  const { state, view, on } = ctx
  const period = view.budgetPeriod || currentPeriod()
  const rows = budgetRows(state, period)
  const future = state.budgets.filter(b => b.start > period)
  const total = safe(sum(rows, b => b.available))
  const spent = safe(sum(rows, b => b.spent))
  const remaining = safe(total - spent)
  on('editBudget', id => editBudget(ctx, id, period))
  const body = rows.map(b => tr(btn('editBudget', b.category, b.id, 'link'), money(b.amount),
    b.rollover ? money(b.carry) : '—', money(b.available), money(b.spent),
    `<div class="p-progress ${b.left < 0 ? 'p-over' : ''}">${meter(b.spent, b.available)}
      <span class="p-num ${b.left < 0 ? 'negative' : ''}">${money(b.left)}</span></div>`))
  return `<div class="panel">${monthHeader(ctx, 'budgetPeriod', period)}
    ${stats([['Available with rollover', money(total)], ['Spent in budgeted categories', money(spent)],
      ['Remaining', money(remaining), remaining < 0 ? 'negative' : 'positive']])}
    ${table(['Category', 'Monthly limit', 'Rollover', 'Available', 'Spent', 'Remaining'], body, 'Add a category to set a monthly spending limit.')}
    ${future.length ? `<p class="muted p-note">Starts later · ${future.map(b => btn('editBudget', b.category + ' (' + b.start + ')', b.id, 'link')).join(' · ')}</p>` : ''}
    <p class="muted p-note">Amounts in USD. Includes register entries for the selected month and category splits, less refunds. Transfers are excluded.</p></div>`
}

function editGoal(ctx, id) {
  const { state, modal } = ctx
  const g = byId(state.goals, id) || {}
  const eligible = state.accounts.filter(a => a.currency === 'USD' && (!a.closed || a.id === g.accountId))
  return modal(g.id ? 'Edit savings goal' : 'New savings goal',
    field('Goal name', 'name', g.name, 'text', 'required') +
    grid(amountField('Target · USD', 'target', g.target), field('Target date', 'due', g.due || month(today(), 12), 'date', 'required')) +
    select('Track progress', 'accountId', option('', 'Update manually', g.accountId) +
      eligible.map(a => option(a.id, 'Use full balance of ' + a.name, g.accountId)).join('')) +
    amountField('Saved so far · manual goals only', 'saved', g.saved ?? 0, '0') +
    '<p class="muted">An account goal uses its current USD register balance. Goals never move money between accounts.</p>' +
    remove(ctx, 'goals', g, 'goal'),
    f => {
      ensure(!f.accountId || !state.goals.some(x => x.id !== id && x.accountId === f.accountId), 'This account already tracks another goal.')
      return save(ctx, 'goals', {
        id: id || uid(), name: text(f.name), due: f.due, target: positive(f.target), saved: cents(f.saved), accountId: f.accountId
      }, 'Saved goal')
    })
}
function savings(ctx) {
  const {state, on} = ctx
  on('editGoal', id => editGoal(ctx, id))
  const now = today()
  const rows = state.goals.map(g => {
    const a = account(state, g.accountId)
    const saved = a ? balance(state, a.id, now) : g.saved
    const left = Math.max(0, g.target - saved)
    const months = Math.max(1, (date(g.due).getFullYear() - date(now).getFullYear()) * 12 + date(g.due).getMonth() - date(now).getMonth())
    const pace = !left ? '<span class="positive">Reached</span>' : g.due <= now ? '<span class="negative">Due now</span>' : money(Math.ceil(left / months)) + '/mo'
    return tr(btn('editGoal', g.name, g.id, 'link') + `<small class="muted">${esc(a?.name || 'Manual')}</small>`,
      fullDate(g.due), money(g.target), `<div class="p-progress">${meter(saved, g.target)}${money(saved)}</div>`, money(left), pace)
  })
  return `<div class="panel">${table(['Goal', 'Target date', 'Target', 'Saved', 'Remaining', 'Pace needed'], rows, 'Set a savings target and track it manually or with a dedicated account.')}
    <p class="muted p-note">Select a goal to update progress. Monthly pace spreads the remaining amount across the months to your target date, without interest.</p></div>`
}

function budgets(ctx) {
  const tab = ctx.view.budgetTab || 'Monthly budget'
  const goals = tab === 'Savings goals'
  ctx.on('budgetTab', id => { ctx.view.budgetTab = id; ctx.render() })
  return `<div class="row between p-tools">${tabs('budgetTab', ['Monthly budget', 'Savings goals'], tab)}
    ${btn(goals ? 'editGoal' : 'editBudget', goals ? 'New goal' : 'New budget', '', 'btn primary', 'plus')}</div>
    ${goals ? savings(ctx) : limits(ctx)}`
}

export function planner(page, ctx) {
  return `<section class="p-area">${page === 'Budgets' ? budgets(ctx) : bills(ctx)}</section>`
}
