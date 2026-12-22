# Small Business Workflow

[![CI](https://github.com/amercans/small-business-workflow/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/amercans/small-business-workflow/actions/workflows/ci.yml)
[![MIT license](https://img.shields.io/badge/license-MIT-39745a)](LICENSE)
[![React 19](https://img.shields.io/badge/React-19-176b87)](#stack)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-e76f00)](#deploying-to-cloudflare)

Manage staff requests, client work and invoices in one self-hosted panel. Employees can request leave or submit expenses. Managers can approve requests, track equipment and see monthly income and costs.

Runs on your own Cloudflare account with Workers, D1 and R2. Available in English and Turkish.

[Try the demo locally](#local-development) · [Deploy to Cloudflare](#deploying-to-cloudflare) · [Release notes](CHANGELOG.md)

[![Monthly overview of income, costs and margin](docs/images/overview.png)](docs/images/overview.png)

*The dashboard and gallery use fictional names, amounts and records.*

## What's new in v0.3.0

**See what each client is worth, month by month.** Pick a month, a preset or any date range. The totals, the summary and the Excel and Word files always cover the same jobs as the list.

[![Clients by month, with a parent client and its subtotals](docs/images/jobs-summary.png)](docs/images/jobs-summary.png)

**Record a monthly contract once.** Give a repeating job a start and an end month. It counts in every month in between, shows its position (“month 3 of 6”) and stops by itself.

[![Editing a six-month contract](docs/images/job-contract.png)](docs/images/job-contract.png)

**Price new work from your own rates.** Add subcategories with a base price to each service, then choose an effort from 1× to 3×. The suggestion only fills in new one-off jobs, and you can always type your own amount.

| Suggested price on a new job | Services and base prices |
| --- | --- |
| [![Suggested price from base price and effort](docs/images/job-pricing.png)](docs/images/job-pricing.png) | [![Service subcategories with base prices](docs/images/services.png)](docs/images/services.png) |

Also new: group jobs by service or client, group related clients under a parent client, and browse jobs by month.

Upgrading from v0.2.0 needs one database migration. [Read the upgrade steps](#upgrading-an-existing-installation) or [see the full changelog](CHANGELOG.md).

## Screenshots

Select an image to open it at full size.

| Client jobs | Jobs by month |
| --- | --- |
| [![Client jobs and prices](docs/images/jobs.png)](docs/images/jobs.png) | [![Jobs grouped by month](docs/images/jobs-monthly.png)](docs/images/jobs-monthly.png) |
| **Invoices** | **Approvals** |
| [![Invoice list](docs/images/invoices.png)](docs/images/invoices.png) | [![Requests awaiting approval](docs/images/approvals.png)](docs/images/approvals.png) |
| **Leave calendar** | **Equipment and software** |
| [![Team leave calendar](docs/images/calendar.png)](docs/images/calendar.png) | [![Equipment and software inventory](docs/images/inventory.png)](docs/images/inventory.png) |

## Features

- **Requests**: annual, excuse, sick and unpaid leave (full day, half day or hours), expense claims with receipts, cash advances and their settlement, purchase requests and business travel.
- **Approval flow**: configurable approval rules per request type and role, automatic approval for chosen roles, one-click approve/reject links in email (single use, 7 days), and an audit log for every decision. Requesters can confirm receipt of payment for their own approved expenses and advances.
- **Leave calendar**: a team calendar that shows who is away without revealing the type of leave, plus public holidays for the configured country.
- **Leave statements**: yearly leave balances that employees review and confirm in the panel.
- **Inventory**: physical equipment and software seats, assignment to people, handover confirmation and returns.
- **Invoices**: incoming and outgoing invoices with configurable VAT rates, TRY/USD/EUR amounts, attachments, approval of incoming invoices and links to equipment, software and jobs.
- **Currencies**: a base currency (TRY, USD or EUR); expenses and invoices can be entered in any of the three and reports are converted to the base currency with daily rates from the Central Bank of the Republic of Türkiye (TRY base) or the European Central Bank (USD or EUR base), with manual rates as a fallback.
- **Agreements**: contracts with renewal reminders.
- **Jobs**: track client work by month, preset or date range, group it by service or client, and compare clients month by month. Management can enter prices inline, set non-billable defaults per client and export the filtered jobs to Excel or Word. When a job has line items, their sum replaces the parent amount. A missing line amount leaves the total incomplete.
- **Reports and overview**: monthly income, costs and margin, leave and expense reports, Excel exports.
- **Accounting email (optional)**: approved requests and invoices can be forwarded to an external accountant, with a monthly invoice bundle.
- **Accounts**: password, email magic-link or both; a fail-closed first-administrator setup; email verification; admin approval or invite links for everyone else; password reset by email or by an admin-generated link.

## Reviewing invoices

Drop up to 20 PDFs (10 MB each, 50 MB combined) into Invoices. Review each document and confirm the fields before saving. The browser can suggest values from embedded text without sending the document to an extraction service. Scans and some font encodings require manual entry. Skipping a file leaves it unsaved.

Management can group names for the same firm, match existing invoices and set an expected monthly billing period to see missing months. Duplicate checks use the invoice direction, number and firm, including known aliases.

By default, employees with upload permission see only their own incoming invoices. Management can give all uploaders access to every incoming invoice and its attachments. A separate option copies the uploader on accounting emails for approved incoming invoices. Both options start off.

## Working with jobs

### Periods and totals

A job counts in the month it ends. A job without an end date counts in the month it was added, and a monthly contract counts in each of its months. Search covers the selected period; if nothing is found, **Search all months** widens it. The search text and filters also apply to the statistics, the summary and the exports.

A date range that starts or ends mid-month includes a contract month only when the last day of that month falls inside the range. In the final month, the contract's end date is used instead.

### Repeating jobs and monthly contracts

Turn on **Repeat monthly** on the original job. The dates decide what happens:

| Dates | Result |
| --- | --- |
| Start and end in different months | A **monthly contract**. One record that counts once in every month, including the first and last, for up to 120 months. The amount is per month. No copies are created. |
| Start and end in the same month, or no end date | A **rolling repeat**. The daily scheduled task creates a separate job for the current and following months until you stop it. Only line items with positive amounts carry forward. |

- To finish a contract early, change its end date. Turning off the repeat makes it one job in its end month.
- Editing or deleting a contract affects all its months, including past ones. If the price changes, end the contract and add a new one from the next month.
- The app refuses a contract that overlaps another repeat of the same job, with the same client, title and unit.
- Stopping a rolling repeat leaves the jobs it already created in place.

### Services and suggested prices

An administrator manages services and their subcategories under **Settings**. A base price is optional and is the price at 1× effort. When a manager adds a one-off billable job without line items, the app suggests base price × effort. A typed amount always wins, and saved jobs keep their amount when a base price or effort changes. If a base price changes while someone is adding a job, the app asks them to check the new suggestion before saving.

Only people who can see job amounts can see or change base prices. An administrator without that access can still rename and archive subcategories.

### Parent clients

Open a job, enter a **Parent client** and save the client preference. Lists, filters and summaries then group the related clients. Parents are one level deep.

## Upgrading an existing installation

1. Back up the deployed database and keep your current configuration:

   ```bash
   npx wrangler d1 export DB --remote --output=backup.sql
   ```

2. Get the new version and run `npm ci`.
3. Apply the pending migrations with `npx wrangler d1 migrations apply DB --remote`, or `npm run db:migrate:local` for local development.
4. Deploy straight afterwards with `npm run deploy`.

Avoid `db:reset` on an existing installation because it deletes local data. `backup.sql` contains personal data, so store it safely and never commit it.

Migration `0004_jobs_contracts_services.sql` adds a table, columns, indexes and an archive-only trigger. After upgrading to v0.3.0:

- Existing jobs keep their amounts, dates and services. No subcategories or base prices are created for you.
- Existing repeating jobs stay rolling repeats, even if their dates cover more than one month. A repeat you create from now on becomes a contract when its dates cover more than one month.
- Reload any panel tabs that were open during the upgrade. Marking an invoice as paid now checks that the invoice hasn't changed since the page was loaded.

## Localization

- English is the default. Each user picks a language from the menu; before sign-in the language comes from a cookie or the browser's `Accept-Language`.
- Dates, numbers and money are formatted with `Intl` for the active language.
- Notification emails are written in each recipient's language.
- Turkey support is built in as a feature, not a requirement: Turkish public holidays (`HOLIDAY_COUNTRY=TR`), Turkish lira as base currency with automatic USD/EUR rates from the Central Bank of the Republic of Türkiye, and a KVKK-style privacy notice template. Other countries can set `HOLIDAY_COUNTRY=NONE`, another `CURRENCY`, and use the GDPR-style English templates.

See [CONTRIBUTING.md](CONTRIBUTING.md#adding-a-language) for adding a language.

## Legal templates

The workplace policy, privacy notice and acknowledgement form are **templates**. They use placeholders such as `{{COMPANY_NAME}}` that are filled from configuration. The app shows a notice next to them, and you should have them reviewed by your own legal counsel before use.

## Stack

TanStack Start (React 19) on Cloudflare Workers, D1 (SQLite) for data, R2 for files, Tailwind CSS 4, Zod, Vitest. No external auth provider is needed.

## Local development

Requirements: Node.js 22.5 or newer.

```bash
npm ci
cp wrangler.example.jsonc wrangler.jsonc
cp .dev.vars.example .dev.vars
npm run db:reset
npm run dev
```

Open http://localhost:3000. To see the records shown in the gallery, select December 2026. `db:reset` creates a local database with fictional demo data; the sign-in details of the demo accounts are printed at the end. To try the first-time setup instead, apply the migrations to an empty database (`npm run db:migrate:local`), keep `ADMIN_EMAIL` in `.dev.vars`, and register with that address at `/register`. In development the verification link is printed in the terminal.

Useful scripts:

| Script | What it does |
| --- | --- |
| `npm run typecheck` | Generates the route tree and runs `tsc` |
| `npm test` | Runs the Vitest suite |
| `npm run build` | Production build |
| `npm run verify` | Type check, tests, build and a build-output check |

## Deploying to Cloudflare

1. Create the database and the file bucket:

   ```bash
   npx wrangler d1 create small-business-workflow
   npx wrangler r2 bucket create small-business-workflow-files
   ```

2. Copy `wrangler.example.jsonc` to `wrangler.jsonc` (it is git-ignored) and fill in the placeholders: the D1 `database_id`, the R2 bucket name, your domain in `routes` and `PANEL_URL`, and two unique integers for the rate-limit `namespace_id`s. Review the `vars` described below.

3. Apply the schema:

   ```bash
   npx wrangler d1 migrations apply DB --remote
   ```

4. If you want email, set `MAIL_MODE` to `resend`, set `MAIL_FROM` to an address on a domain verified with [Resend](https://resend.com), and add the API key as a secret:

   ```bash
   npx wrangler secret put RESEND_API_KEY
   ```

5. Deploy:

   ```bash
   npm run deploy
   ```

6. Create the first administrator. Set `ADMIN_EMAIL` to your address before deploying, then open `https://<your-domain>/register`, register with that address and open the verification link you receive; you choose your password on that page. Alternatively set a one-time setup token with `npx wrangler secret put SETUP_TOKEN` and enter it on the registration form; you are taken straight to a set-password page. Remove the secret afterwards. If neither is set, registration stays closed.

7. Everyone who registers later confirms their email address (and sets a password) through the emailed link and then waits for an administrator's approval, or you can send invite links from **Users**.

## Sign-in modes

| `AUTH_MODE` | How people sign in | Needs email delivery | Notes |
| --- | --- | --- | --- |
| `password` (default) | Email and password | No (recommended for verification and resets) | Password hashing uses noticeable CPU time per sign-in |
| `magic_link` | A single-use link emailed to them, valid for 15 minutes | Yes (`MAIL_MODE=resend`) | No passwords to store or reset; sign-in depends on the mailbox |
| `both` | Either of the above | Yes, for the link option | Users who prefer links can skip the password after registering |

If a mode that needs email is selected without working email delivery, the Worker logs a configuration error at startup and the sign-in page explains that link sign-in is unavailable.

## Cost and password hashing

The app uses Workers, D1, R2, Cron Triggers and the Rate Limiting binding. Passwords are hashed with PBKDF2-SHA256. OWASP currently recommends far more iterations than Workers allows; 100,000 is the Workers maximum and the default. `PASSWORD_ITERATIONS` accepts values from 80,000 to 100,000, and existing hashes are upgraded automatically on the next successful sign-in after you change it. Each password sign-in costs CPU time roughly in proportion to the iteration count, which can exceed the per-request CPU limit of the Workers Free plan; the Workers Paid plan has higher limits. `AUTH_MODE=magic_link` avoids password hashing altogether. Check Cloudflare's current pricing and limits pages for details.

## Configuration

All settings are Worker variables in `wrangler.jsonc` (`vars`), except `RESEND_API_KEY`, which is a secret.

| Variable | Default | Description |
| --- | --- | --- |
| `APP_NAME` | `Business Workflow` | Name shown in the interface and emails |
| `PANEL_URL` | request origin | Public URL used in email links. Falling back to the request's `Host` is only safe when the Worker is reached directly through a Cloudflare Workers custom domain; behind any other proxy, set `PANEL_URL` |
| `DEFAULT_LOCALE` | `en` | Language when nothing else decides it (`en`, `tr`) |
| `CURRENCY` | `TRY` | Base currency for amounts and reports |
| `TIME_ZONE` | `Europe/Istanbul` | Time zone for "today", reminders and timestamps |
| `HOLIDAY_COUNTRY` | `TR` | Public holiday calendar (`TR` or `NONE`) |
| `BOOKS_START_DATE` | empty | Invoices dated before this `YYYY-MM-DD` date are kept for reference but excluded from accounting and reports |
| `ALLOWED_EMAIL_DOMAIN` | empty | If set, only this email domain can register (a convenience filter, not a security control) |
| `ADMIN_EMAIL` | empty | Address allowed to create the first administrator account (after email verification) |
| `SETUP_TOKEN` | secret | Alternative one-time token for creating the first administrator |
| `AUTH_MODE` | `password` | `password`, `magic_link` or `both` |
| `PASSWORD_ITERATIONS` | `100000` | PBKDF2 iterations, 80,000 to 100,000 |
| `COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_REGISTRATION`, `COMPANY_CONTACT_EMAIL` | empty | Fill the legal templates |
| `MAIL_MODE` | `log` | `none`, `log` (write to the Worker log) or `resend` |
| `MAIL_FROM` | empty | Sender address for `resend` |
| `MAIL_ONLY` | empty | Comma-separated allow list; when set, email goes only to these addresses (useful for staging) |
| `ACCOUNTING_TO`, `ACCOUNTING_CC`, `ACCOUNTING_REPLY_TO` | empty | Accounting email recipients; empty `ACCOUNTING_TO` turns the feature off |
| `ACCOUNTING_SALUTATION` | empty | Greeting name used in accounting emails |
| `ACCOUNTING_LOCALE` | `en` | Language of accounting emails |
| `RESEND_API_KEY` | secret | Resend API key |

`CURRENCY` accepts `TRY`, `USD` or `EUR`. VAT rates, approval rules, services and subcategories are edited by an administrator in the panel.

## Roles

| Role | Can do |
| --- | --- |
| Employee | Own requests; optionally upload incoming invoices or edit jobs (per-user flags) |
| Manager | Everything an employee can, plus all requests, inventory, invoices, agreements, jobs and reports |
| Approver | Management access plus approving requests and incoming invoices, and marking payments |
| Owner | Management access; approves the approver's own requests |

The admin flag is separate from the role and allows user management and settings. Who approves which request type for which requester role, and which roles are approved automatically, is set under **Settings**. By default employees' and managers' requests go to an approver, the approver's own requests go to the owner, and the owner's requests are approved automatically. If nobody can approve a request (for example the approver role is empty), it stays pending and a warning is logged until an administrator assigns the role. Details are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Security

See [SECURITY.md](SECURITY.md) for the security model and how to report a vulnerability.

## License

[MIT](LICENSE)
