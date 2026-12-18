// Persist safe integer cents. BigInt is used only for intermediate arithmetic.
const END = '9999-12-31';
const SHARE = 1_000_000;

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}

function integer(value) {
  requireValue(Number.isSafeInteger(value), 'Expected a safe whole number of cents or share units.');
  return value;
}

// Scale the decimal text directly. Parsing through a float first can change a cent.
function decimal(text, places) {
  const [whole, fraction = ''] = text.split('.');
  requireValue(!/[1-9]/.test(fraction.slice(places)), `Use at most ${places} decimal places.`);
  return integer(Number(whole + fraction.slice(0, places).padEnd(places, '0')));
}

/** Parse a US-style currency value, including an accounting negative. */
export function cents(input) {
  requireValue(typeof input === 'string' || typeof input === 'number', 'Enter an amount.');
  let text = String(input).trim().replace('−', '-');
  const negative = text.startsWith('(') && text.endsWith(')');
  if (negative) text = text.slice(1, -1).trim();
  const parts = text.match(/^([+-]?)\s*([$€£¥₹]?)\s*([+-]?)\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)$/);
  requireValue(parts && !(parts[1] && parts[3]) && !(negative && (parts[1] || parts[3])), 'Enter a valid amount.');
  const amount = decimal(parts[4].replaceAll(',', ''), 2);
  return amount && (negative || (parts[1] || parts[3]) === '-') ? -amount : amount;
}

function validDate(text) {
  requireValue(typeof text === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(text)
    && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text),
    'Enter a valid date in YYYY-MM-DD format.');
}

function account(state, id) {
  const found = state.accounts.find(a => a.id === id);
  requireValue(found, 'Choose an existing account.');
  return found;
}

function ledgerTotal(state, accountId, through, include) {
  let total = integer(account(state, accountId).opening ?? 0);
  for (const t of state.transactions) {
    if (t.accountId === accountId && t.date <= through && include(t)) {
      total = integer(total + integer(t.amount));
    }
  }
  return total;
}

export function balance(state, accountId, through = END) {
  return ledgerTotal(state, accountId, through, () => true);
}

/** Include previously reconciled entries and selections once, through the statement date. */
export function reconciled(state, accountId, through = END, selectedIds = []) {
  const selected = new Set(selectedIds);
  return ledgerTotal(state, accountId, through, t => t.status === 'R' || selected.has(t.id));
}

export function validateTransaction(state, tx) {
  const source = account(state, tx.accountId);
  validDate(tx.date);
  integer(tx.amount);
  requireValue(['', 'C', 'R'].includes(tx.status ?? ''), 'Invalid cleared status.');
  const splits = tx.splits ?? [];
  requireValue(Array.isArray(splits), 'Invalid splits.');
  if (splits.length) {
    let sum = 0n;
    for (const part of splits) {
      requireValue(typeof part.category === 'string' && part.category.trim(), 'Select a category for every split.');
      sum += BigInt(integer(part.amount));
    }
    requireValue(sum === BigInt(tx.amount), 'Split amounts must add up to the transaction amount.');
  }
  if (tx.transferAccountId) {
    requireValue(!splits.length, 'A transfer cannot also have category splits.');
    const destination = account(state, tx.transferAccountId);
    requireValue(source.id !== destination.id, 'Choose a different account for the transfer.');
    requireValue(tx.amount !== 0, 'A transfer amount cannot be zero.');
    if ((source.currency ?? 'USD') === (destination.currency ?? 'USD')) {
      requireValue(tx.transferAmount == null || tx.transferAmount === -tx.amount,
        'The two sides of the transfer must balance.');
    } else {
      requireValue(Number.isSafeInteger(tx.transferAmount)
        && Math.sign(tx.transferAmount) === -Math.sign(tx.amount),
        'Enter the opposite amount in the destination currency.');
    }
  }
  return true;
}

// Only follow an existing reciprocal link, never an arbitrary id from an edit or import.
function counterpart(state, tx) {
  if (!tx?.transferId) return null;
  const pair = state.transactions.find(t => t.id === tx.transferId);
  requireValue(pair && pair !== tx && pair.transferId === tx.id, 'Broken transfer link.');
  return pair;
}

/** Save a complete transaction, preserving the other account's independent cleared status. */
export function upsertTransaction(state, tx) {
  validateTransaction(state, tx);
  const rows = state.transactions;
  const index = tx.id ? rows.findIndex(t => t.id === tx.id) : -1;
  const previous = rows[index];
  const linked = counterpart(state, previous);
  const saved = { ...tx, id: tx.id || crypto.randomUUID(), status: tx.status ?? previous?.status ?? '' };
  let other;
  if (saved.transferAccountId) {
    const old = linked?.accountId === saved.transferAccountId ? linked : null;
    saved.transferId = old?.id ?? crypto.randomUUID();
    saved.transferAmount ??= -saved.amount;
    saved.category = 'Transfer';
    other = {
      ...old, id: saved.transferId, accountId: saved.transferAccountId, date: saved.date,
      amount: saved.transferAmount, payee: saved.payee || account(state, saved.accountId).name,
      category: 'Transfer', memo: saved.memo ?? '', check: old?.check ?? '',
      tags: [...(saved.tags ?? [])], status: old?.status ?? '',
      transferId: saved.id, transferAccountId: saved.accountId, transferAmount: saved.amount
    };
    validateTransaction(state, other);
  } else {
    delete saved.transferId;
    delete saved.transferAccountId;
    delete saved.transferAmount;
  }
  // Validation is complete before either side changes.
  if (index < 0) rows.push(saved);
  else rows[index] = saved;
  if (linked && other) rows[rows.indexOf(linked)] = other;
  else if (linked) rows.splice(rows.indexOf(linked), 1);
  else if (other) rows.push(other);
  return saved;
}

export function removeTransaction(state, id) {
  const tx = state.transactions.find(t => t.id === id);
  if (!tx) return false;
  const linked = counterpart(state, tx);
  state.transactions = state.transactions.filter(t => t !== tx && t !== linked);
  return true;
}

// Round a nonnegative product divided by a positive integer to the nearest unit.
function prorate(amount, part, whole) {
  const denominator = BigInt(whole);
  return integer(Number((BigInt(amount) * BigInt(part) + denominator / 2n) / denominator));
}

function sixPlaces(input) {
  const text = String(input);
  requireValue(/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text), 'Enter a nonnegative decimal number.');
  return decimal(text, 6);
}

function sell(position, trade, units, proceeds, result) {
  let sold = 0, allocated = 0;
  while (sold < units) {
    const lot = position.lots[0];
    requireValue(lot, `Sale exceeds ${position.symbol} shares held on ${trade.date}.`);
    const used = Math.min(units - sold, lot.units);
    const basis = prorate(lot.basis, used, lot.units);
    sold += used;
    // Cumulative rounding conserves every cent of the net sale across lots.
    const cumulative = prorate(proceeds, sold, units);
    const net = cumulative - allocated;
    allocated = cumulative;
    const gain = net - basis;
    const anniversary = (Number(lot.date.slice(0, 4)) + 1).toString().padStart(4, '0') + lot.date.slice(4);
    result.gains.push({
      accountId: trade.accountId, symbol: position.symbol, id: trade.id, lotId: lot.id,
      acquired: lot.date, sold: trade.date, quantity: used / SHARE, basis, proceeds: net, gain,
      term: trade.date > anniversary ? 'long' : 'short'
    });
    result.realized = integer(result.realized + gain);
    lot.units -= used;
    lot.basis -= basis;
    if (!lot.units) position.lots.shift();
  }
}

/**
 * FIFO, per account and symbol. Same-day trades use input order.
 * Prices, fees, dividends and results are in account cents. Quantity is in shares
 * (a multiplier for splits). For FX, request one account at a time and convert totals.
 * Unversioned quotes apply only to current positions. Older views use trade prices.
 */
export function portfolio(state, accountId, through = END) {
  const result = {
    holdings: [], gains: [], basis: 0, value: 0, realized: 0, unrealized: 0,
    dividends: 0, performance: 0, returnPct: 0, cashFlow: 0
  };
  const positions = new Map();
  const trades = (state.trades ?? []).filter(t =>
    (accountId == null || t.accountId === accountId) && t.date <= through
  ).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  let invested = 0;
  for (const t of trades) {
    validDate(t.date);
    const symbol = String(t.symbol ?? '').trim().toUpperCase();
    requireValue(symbol, 'Enter a security symbol.');
    const key = JSON.stringify([t.accountId, symbol]);
    if (!positions.has(key)) positions.set(key, { accountId: t.accountId, symbol, lots: [] });
    const position = positions.get(key);
    const fee = integer(t.fee ?? 0);
    requireValue(fee >= 0, 'Fees cannot be negative.');
    if (t.action === 'dividend') {
      const net = integer(t.amount) - fee;
      requireValue(net >= 0, 'Dividend cannot be less than fees.');
      result.dividends = integer(result.dividends + net);
      result.cashFlow = integer(result.cashFlow + net);
      continue;
    }
    const units = sixPlaces(t.quantity);
    requireValue(units > 0, 'Quantity must be positive.');
    if (t.action === 'split') {
      requireValue(!fee && position.lots.length, 'Splits require existing shares and no fee.');
      for (const lot of position.lots) {
        lot.units = prorate(lot.units, units, SHARE);
        requireValue(lot.units > 0, 'Split leaves a lot below share precision.');
      }
      position.price = prorate(position.price, SHARE, units);
      continue;
    }
    requireValue(t.action === 'buy' || t.action === 'sell', 'Unknown trade action.');
    requireValue(integer(t.price) >= 0, 'Price cannot be negative.');
    position.price = t.price;
    const gross = prorate(t.price, units, SHARE);
    if (t.action === 'buy') {
      const basis = integer(gross + fee);
      position.lots.push({ id: t.id, date: t.date, units, basis });
      invested = integer(invested + basis);
      result.cashFlow = integer(result.cashFlow - basis);
    } else {
      requireValue(gross >= fee, 'Sale fee exceeds proceeds.');
      sell(position, t, units, gross - fee, result);
      result.cashFlow = integer(result.cashFlow + (gross - fee));
    }
  }
  // The register uses the computer's local calendar day, including after UTC midnight.
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const useQuotes = through >= (state.priceDate ?? today);
  for (const p of positions.values()) {
    if (!p.lots.length) continue;
    const quote = useQuotes && Object.hasOwn(state.prices ?? {}, p.symbol) ? state.prices[p.symbol] : null;
    const price = integer(quote ?? p.price);
    requireValue(price >= 0, 'Quote cannot be negative.');
    const units = p.lots.reduce((n, lot) => integer(n + lot.units), 0);
    const basis = p.lots.reduce((n, lot) => integer(n + lot.basis), 0);
    const value = prorate(units, price, SHARE);
    result.holdings.push({
      accountId: p.accountId, symbol: p.symbol, quantity: units / SHARE,
      price, value, basis, unrealized: value - basis,
      lots: p.lots.map(({ units, ...lot }) => ({ ...lot, quantity: units / SHARE }))
    });
    result.basis = integer(result.basis + basis);
    result.value = integer(result.value + value);
  }
  result.unrealized = result.value - result.basis;
  result.performance = integer(result.cashFlow + result.value);
  // Simple cumulative return on all purchases, not annualized or time-weighted.
  result.returnPct = invested ? 100 * result.performance / invested : 0;
  return result;
}

/** Fixed-rate monthly schedule. Round each month's interest and settle residual cents at maturity. */
export function amortization(principalCents, annualPercent, months, extraCents = 0) {
  requireValue(integer(principalCents) > 0 && integer(extraCents) >= 0,
    'Enter positive principal and nonnegative extra payment.');
  requireValue(Number.isInteger(months) && months > 0 && months <= 1200, 'Enter a term from 1 to 1200 months.');
  const rateUnits = sixPlaces(annualPercent);
  const monthlyDivisor = 1200 * 1_000_000;
  const rate = rateUnits / monthlyDivisor;
  const regular = rate
    ? principalCents * rate / -Math.expm1(-months * Math.log1p(rate))
    : principalCents / months;
  const payment = integer(Math.round(regular) + extraCents);
  let remaining = principalCents, totalInterest = 0;
  const rows = [];
  for (let month = 1; remaining && month <= months; month++) {
    const interest = prorate(remaining, rateUnits, monthlyDivisor);
    const principal = month === months ? remaining : Math.min(remaining, Math.max(0, payment - interest));
    remaining -= principal;
    totalInterest = integer(totalInterest + interest);
    rows.push({ month, payment: integer(principal + interest), principal, interest, balance: remaining });
  }
  return { payment, interest: totalInterest, total: integer(principalCents + totalInterest), rows };
}
