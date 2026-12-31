# Finch

Finch is a personal finance app for Windows, macOS and the mobile web. It uses an account sidebar, a register and a set of reports inspired by Quicken Classic. The desktop edition stores your data in local SQLite files. You can work offline without a Finch account.

[![Latest release](https://img.shields.io/github/v/release/gavinforsberg/Finch)](https://github.com/gavinforsberg/Finch/releases/latest)
[![Build and tests](https://github.com/gavinforsberg/Finch/actions/workflows/test.yml/badge.svg)](https://github.com/gavinforsberg/Finch/actions/workflows/test.yml)
[![License](https://img.shields.io/badge/license-MIT-037c61)](LICENSE)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Web-3167ed)](#install)

## Install

| Finch 0.2.0 | Download | Installation |
| --- | --- | --- |
| Windows 11 x64 | [Setup EXE](https://github.com/gavinforsberg/Finch/releases/download/v0.2.0/Finch-Windows-x64-Setup.exe) | Run the per-user installer. Open Finch from Start. |
| macOS (0.1.0) 13+ Apple silicon and Intel | [Universal ZIP](https://github.com/gavinforsberg/Finch/releases/download/v0.1.0/Finch-Mac-Universal.zip) | Extract in Finder and drag Finch.app into Applications. |
| Phone or tablet | [Installable web app](https://gavinforsberg.github.io/Finch/) | Open in your regular browser. Choose Add to Home Screen or Install App. Reopen once online to finish loading the offline cache. |

**Windows updates** · Choose **Help → Check for Updates** in Finch 0.2.0 or later. The app checks GitHub only on request. Confirm the download, then save your work and exit Finch when prompted. The updater verifies the signed release manifest and the download’s SHA-256 hash before starting Windows Setup. Older versions need a manual download first.

[Release notes](https://github.com/gavinforsberg/Finch/releases/tag/v0.2.0) · [Open the mobile app](https://gavinforsberg.github.io/Finch/)

These are unsigned personal builds. macOS notarization and Windows publisher signing are absent. The operating system may warn or block launch. Compare the file hash with [SHA256SUMS.txt](https://github.com/gavinforsberg/Finch/releases/download/v0.2.0/SHA256SUMS.txt) before installation. [Finch Mobile 0.1.0](https://github.com/gavinforsberg/Finch/releases/download/v0.1.0/Finch-Mobile.zip) is available for self-hosting over HTTPS.

## Overview

<img src="./docs/overview.png" alt="Finch overview with fictional accounts and transactions" width="1000">

## Move your finances into Finch

1. **Start a new file.** The initial Sample file contains fictional data. Click its name above Accounts, choose **New file**, and set a unique password. On a narrow screen, open the menu first. Store the password separately. Finch cannot recover it.
2. **Add accounts.** Use the plus next to Accounts. Set the opening balance immediately before your first imported transaction. Use negative amounts for debt. An opening balance already present in your export should only be counted once.
3. **Bring in history.** Export a QIF from Quicken, or download a CSV, OFX or QFX statement. Choose **Import**, map accounts and CSV fields, then review unchecked duplicates and unmatched transfers. Match a bank posting to keep your original memo and categories. Keep your original exports.
4. **Check the register.** Select an account to see its running balance. Click a payee to edit the entry, split it, add tags or attach a receipt. Create a subcategory using a colon, as in `Utilities:Internet`. For transfers in two currencies enter both amounts. Both sides are saved together.
5. **Reconcile.** Enter the statement date and signed ending balance. Select the posted entries. The difference must reach zero. The opening balance and previously reconciled entries are included once.
6. **Keep a copy.** Open **Settings → Backup & restore**. Export a separate copy outside your computer, then test it by importing under a different name. Keep an independent backup before large imports and upgrades.

Press `/` to search, `Ctrl/Cmd + N` to add an entry or `Ctrl/Cmd + Z` to undo recent edits outside a text field. Undo history belongs to the current open file. A new file is a separate ledger.

## Workflows

- **Accounts and register** cover checking, savings, cash, credit cards, brokerage, IRA, 401k, HSA, mortgages, loans, property and other assets and liabilities. Group accounts or mark them hidden or closed. Historical net worth includes hidden balances. Zero a closed account through its final entries. Opening balances apply before all register entries. You can set manual property values through opening balances and record later changes with dated adjustments.
- **Transactions** include check numbers, tags, memo, signed splits, paired transfers, cleared or reconciled status, attachments, previous payee suggestions, payee rules, bulk edits, sorting, filtering and CSV export. Receipts support PDF, text, PNG, JPEG and WebP up to 8 MiB each.
- **Bills & Income** has a calendar, recurring reminders, paychecks with deductions, scheduled transfers and projected balances. Post or skip a reminder manually. The forecast assumes recorded reminders recur as configured. **Budgets** tracks monthly limits, optional positive or negative rollover, and savings goals. Alerts appear in the app.
- **Investing** tracks purchases, sales, dividends, splits, fees, FIFO lots, realized and unrealized gains. Enter opening cash before booking trades. Trade proceeds and fees affect account value separately from the cash register. Reconciliation covers register entries only. The price defaults to the latest trade until manually updated. Earlier valuations use trade prices, with no historical market feed. Use a single currency per ticker. Simple return divides cumulative gains including dividends by cumulative purchase cost.
- **Reports** supports category, payee and tag spending, income and expenses, cash flow, net worth, period comparisons and saved settings. Export CSV, Excel or use Print / PDF to open the operating system print dialog.
- **More → Taxes** maps categories to selected US tax lines, shows summaries and Schedule C, D and E worksheets, and exports [TXF V042](https://taxdataexchange.org/docs/txf/v042/index.html). Scope each transaction correctly. Foreign accounts are excluded. The export covers selected mapped amounts and confirmed USD brokerage sales with reported basis and no adjustments. Check against your source forms. A single business is consolidated. Use exact property name tags for rental grouping. Corporate reorganizations, wash sales, adjusted basis and tax filing are outside this release. TurboTax compatibility has not been verified.
- **More → Planning** includes fixed-rate amortization, refinancing, savings, education and debt payoff calculators. **Business & rental** supports estimates, invoices, PDF printing, receivables, payables, partial payments, rentals, tenants, rent and manually tracked mileage. **Emergency records** stores contacts and document locations.
- **Settings** provides categories, payee rules, alerts, file management, desktop exchange rates and bank connections. USD is the reporting currency. Amounts have two-decimal precision. Historical conversions use the configured USD rate. Enter rates directly or update them on demand through [Frankfurter](https://frankfurter.dev/).
- **SimpleFIN Bridge** is optional on desktop. Use a password-protected file and a [Bridge setup token](https://bridge.simplefin.org/). The operating system protects the local access credential separately from the financial file. Download the last 30 days of posted transactions on demand, choose accounts and review matches. Removing the link clears local access. Revoke authorization with the provider as needed. File imports work without a provider. QIF investment actions, investment statements and some complex split transfers require manual review or entry.

## Storage, backups and sync

Desktop data is under `%LOCALAPPDATA%\app.finch.finance\Files` or `~/Library/Application Support/app.finch.finance/Files`. Each `.finch` SQLite database contains a revisioned document, capped at 128 MiB including encoded attachments. A password protects the document with scrypt and AES-256-GCM. File names, sizes, timestamps, SQLite structure and local sync paths remain visible. The desktop app retains up to 15 prior snapshots per file including manual backups. Switching passwords requires creating a new protected copy through encrypted transfer. Old copies retain their original protection. A plain file and its backups contain readable financial data.

On mobile, the app runs in the browser and uses IndexedDB with up to 12 automatic previous snapshots. Protected browser files and transfer copies use PBKDF2-SHA256 and AES-GCM. Browser storage may be evicted or erased when you clear site data. Avoid private browsing. The public web host serves code and fictional examples. Financial records stay in browser storage unless you export them. Use the desktop app for long-term storage, keep separate backups, and only open trusted files. CSV, Excel, TXF, attachments and printouts can disclose private data.

- **Desktop to desktop** — choose **Data files → Sync folder**. Create an encrypted `.finchsync` in a folder already shared through a service such as OneDrive or iCloud Drive. On the other computer, create a separate protected file, link the existing shared file and review the first import. Choose **Sync now** on one machine at a time, then wait for folder replication before switching machines. Finch checks for competing edits and stops if both documents changed. Resolve conflicts in separate copies. There is no background merge.
- **Phone or manual transfer** — use **Send encrypted copy** and save the `.finchsync` file somewhere accessible to your other device. Use **Receive copy**, supply a new local name and enter the transfer password. The received copy is independent. Repeat in the other direction to bring changes back. Bank access stays on the original device.

## Development

See [Windows update signing](updates/README.md) before publishing a release.

Use Node.js 24 and npm. Desktop runtime dependencies are bundled in Electron. The renderer is sandboxed and communicates through a narrow preload API. Packaging scripts adapt the approach used in [Savor](https://github.com/gavinforsberg/Savor).

```sh
npm ci
npm test
npm start
```

The unit tests use Node's built-in test runner. `npm run test:desktop` runs the separate end-to-end suite in temporary profiles using Playwright. Set `FINCH_BROWSER` to your Chromium or Edge executable for mobile tests if Edge is outside the standard Windows location. `FINCH_RUNTIME` optionally selects an unpacked Electron executable. To preview the web app, serve the `public` directory on localhost. Static hosting needs HTTPS for Web Crypto and offline support. The GitHub Pages branch contains only the files from `public/`.

### Build downloads

Start with a clean checkout, Node.js 24 and Python 3.11 or newer. Place the three [Electron 45.8.0 runtime ZIPs and SHASUMS256.txt](https://github.com/electron/electron/releases/tag/v45.8.0) in `.cache/` with their original filenames. Download the [NSIS archive](https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z) as `.cache/nsis.7z` and extract to `.cache/nsis/`.

| Command | Input |
| --- | --- |
| `python tools/windows.py` on Windows | `electron-v45.8.0-win32-x64.zip` and NSIS |
| `python tools/universal.py` | `electron-v45.8.0-darwin-arm64.zip` and `electron-v45.8.0-darwin-x64.zip` |
| `python tools/mobile.py` | Renderer source |
| `python tools/checksums.py` | All three outputs |

The scripts stage only allowlisted app files. Outputs go to `dist/`. Keep test profiles, account files, tokens and backups outside source control.

## License

Finch is available under the [MIT License](LICENSE).
