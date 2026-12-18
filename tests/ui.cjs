'use strict';

// Run with node tests/ui.cjs. This exercises the Electron renderer, IPC and a
// disposable SQLite profile. It never opens an existing Finch data file.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');

const root = path.resolve(__dirname, '..');
const cache = path.join(root, '.cache');
const accountName = 'Test checking';
const market = 'Larch Market';
const splitPayee = 'Station Supply';

async function exercise(page) {
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const modal = page.locator('#modal[open]');
  const register = page.locator('.register');
  const field = name => modal.locator('[name="' + name + '"]');
  const row = payee => register.locator('tbody tr').filter({ hasText: payee });
  const action = (name, id) => {
    const filter = id === undefined ? '' : id === '' ? ':is([data-id=""],:not([data-id]))' : '[data-id="' + id + '"]';
    return page.locator('[data-act="' + name + '"]' + filter + ':visible').first();
  };
  const submit = () => modal.locator('button[type=submit]').click();
  async function save() {
    await submit();
    await modal.waitFor({ state: 'hidden' });
  }
  async function expectBalance(expected) {
    await register.locator('strong').filter({ hasText: expected }).first().waitFor();
    assert.equal(await register.locator('strong').first().innerText(), expected);
  }

  await action('go', 'Transactions').waitFor();
  await page.getByText('Chase Checking', { exact: true }).first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => true));
  await page.screenshot({ path: path.join(cache, 'desktop.png'), animations: 'disabled' });

  console.log('Checking account creation and the opening balance');
  if (!(await action('editAccount', '').isVisible()) && await action('manageAccounts').isVisible()) {
    await action('manageAccounts').click();
  }
  await action('editAccount', '').click();
  await field('name').fill(accountName);
  await field('type').selectOption('Checking');
  await field('opening').fill('1000.00');
  await save();
  await action('go', 'Transactions').click();
  await page.locator('#chooseAccount').selectOption({ label: accountName });
  await expectBalance('$1,000.00');

  async function payment(payee, value) {
    await action('editTx', '').click();
    await field('accountId').selectOption({ label: accountName });
    await field('type').selectOption('Payment');
    await field('amount').fill(value);
    await field('payee').fill(payee);
  }
  console.log('Checking payments and register edits');
  await payment(market, '12.34');
  const date = await field('date').inputValue();
  await field('category').fill('Groceries');
  await field('check').fill('0123');
  await save();
  await expectBalance('$987.66');
  await row(market).locator('[data-act="editTx"]').click();
  await field('amount').fill('12.35');
  await field('memo').fill('Verified edit');
  await field('tags').fill('Family, Test');
  await save();
  await expectBalance('$987.65');
  const edited = await row(market).innerText();
  for (const text of ['0123', 'Verified edit', 'Groceries', 'Family', '-$12.35']) assert.ok(edited.includes(text), text);

  console.log('Checking split amounts and undo');
  await payment(splitPayee, '23.45');
  await modal.locator('[data-act="split"]').click();
  await field('partCategory').nth(0).fill('Home');
  await field('partAmount').nth(0).fill('12.00');
  await field('partCategory').nth(1).fill('Other');
  await field('partAmount').nth(1).fill('11.44');
  assert.match(await modal.locator('#remainder').innerText(), /\$0\.01/);
  await field('partAmount').nth(1).fill('11.45');
  assert.match(await modal.locator('#remainder').innerText(), /\$0\.00/);
  await save();
  await expectBalance('$964.20');
  assert.match(await row(splitPayee).innerText(), /Split \(2\)/);
  await action('undo').click();
  await row(splitPayee).waitFor({ state: 'detached' });
  await expectBalance('$987.65');

  // Use custom headings to ensure import succeeds via actual user mappings.
  // One duplicate is in this file, another matches the hand-entered payment.
  const statement = Buffer.from([
    'When,Store,Net,Memo,Transaction ID,Status',
    date + ',North Books,-5.90,Paperback,pay1,C',
    date + ',North Books,-5.90,Paperback,pay1,C',
    date + ',Test payroll,100.00,Deposit,pay2,C',
    date + ',' + market + ',-12.35,From bank,pay3,C'
  ].join('\r\n'));
  async function importPreview() {
    await register.locator('[data-act="import"]').click();
    await field('account').selectOption({ label: accountName });
    await field('file').setInputFiles({ name: 'statement.csv', mimeType: 'text/csv', buffer: statement });
    await submit();
    await field('date').selectOption('When');
    await field('payee').selectOption('Store');
    await field('amount').selectOption('Net');
    await field('status').selectOption('Status');
    await submit();
    await modal.locator('#import-rows').waitFor();
    assert.equal(await modal.locator('#import-rows tbody tr').count(), 4);
  }
  console.log('Checking CSV mapping, matching and duplicate review');
  await importPreview();
  assert.equal(await modal.locator('#selected-count').innerText(), '2 to add · 0 to match');
  await modal.locator('#import-rows tr').filter({ hasText: market }).locator('input[data-link]').check();
  assert.equal(await modal.locator('#selected-count').innerText(), '2 to add · 1 to match');
  await save();
  await expectBalance('$1,081.75');
  assert.equal(await register.locator('tbody tr').count(), 3);
  assert.equal(await row('North Books').count(), 1);
  assert.match(await row(market).innerText(), /Verified edit/);
  assert.equal(await row(market).locator('[data-act="cycle"]').innerText(), 'C');
  await importPreview();
  assert.equal(await modal.locator('#selected-count').innerText(), '0 to add · 0 to match');
  assert.ok(await modal.locator('button[type=submit]').isDisabled());
  await modal.locator('footer [data-act="close"]').click();

  console.log('Checking register search and statement reconciliation');
  await page.locator('#query').fill('paperback');
  assert.equal(await register.locator('tbody tr').count(), 1);
  assert.equal(await row('North Books').count(), 1);
  await page.locator('#query').fill('');
  await register.locator('[data-act="reconcile"]').click();
  await field('ending').fill('1081.75');
  assert.equal(await field('marked').count(), 3);
  for (const input of await field('marked').all()) await input.check();
  assert.match(await modal.locator('#diff').innerText(), /Difference \$0\.00/);
  await save();
  await expectBalance('$1,081.75');
  assert.deepEqual(await register.locator('[data-act="cycle"]').allInnerTexts(), ['R', 'R', 'R']);
  assert.deepEqual(errors, [], 'Unexpected renderer errors');
}

async function run() {
  const executablePath = process.env.FINCH_RUNTIME || require('electron');
  const tmp = path.resolve(os.tmpdir());
  const profile = fs.mkdtempSync(path.join(tmp, 'finch-ui-'));
  fs.mkdirSync(cache, { recursive: true });
  const env = { ...process.env, FINCH_TEST_PROFILE: profile };
  delete env.ELECTRON_RUN_AS_NODE;
  let app, page;
  try {
    app = await electron.launch({ executablePath, cwd: root, args: ['.'], env });
    page = await app.firstWindow();
    const actual = await app.evaluate(({ app }) => app.getPath('userData'));
    assert.equal(path.resolve(actual), profile, 'Refusing to run outside the disposable profile');
    await exercise(page);
    console.log('Desktop workflow passed.');
  } catch (err) {
    if (page && !page.isClosed()) {
      const detail = await page.locator('#modal .error, #toast').allTextContents().catch(() => []);
      console.error('Last Finch messages', detail);
      await page.screenshot({ path: path.join(cache, 'desktop-failure.png'), timeout: 3000 }).catch(() => {});
    }
    throw err;
  } finally {
    await app?.close();
    if (path.dirname(profile) === tmp && /^finch-ui-[a-z0-9]{6}$/i.test(path.basename(profile))) {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
