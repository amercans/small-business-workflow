# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.3.0] - Unreleased

### Added

- Jobs: period presets, single month and date range selection, search within the selected period, and grouping by service or client.
- Jobs by month view and a client-by-month summary with subtotals for parent clients.
- Monthly contracts: a repeating job whose dates cover several months counts once in every month, including the first and last, without creating copies.
- Service subcategories with optional base prices, and an effort of 1× to 3× that suggests a price for new one-off billable jobs.
- Parent clients for grouping related clients.

### Changed

- Job statistics, the summary and the Excel and Word exports use the same filtered jobs as the list. Exports include the month, parent client, subcategory and a client-by-month table.
- “Job type” is now called “Service” in the interface.
- A new repeating job becomes a monthly contract when its start and end are in different months. Existing repeating jobs don't change.
- Overlapping repeats of the same job are refused.

### Fixed

- Marking an invoice as paid no longer overwrites a change made in another window.
- Reports, email approval pages and undated jobs use the configured time zone instead of UTC, so records created around midnight fall on the right day and month.

### Upgrade

- Back up the database, then apply migration `0004_jobs_contracts_services.sql` before deploying this version. It only adds a table, columns and indexes. See the [upgrade steps](README.md#upgrading-an-existing-installation).

## [0.2.0](https://github.com/amercans/small-business-workflow/releases/tag/v0.2.0) - 2026-12-16

### Added

- Batch PDF review with local field suggestions, firm aliases, duplicate detection and monthly invoice tracking.
- Optional shared incoming invoice access for uploaders and optional copies of accounting emails.
- Job line items, recurring jobs, client defaults, month selection, cross-month search, sorting, inline prices and Excel and Word exports.
- Payment receipt confirmation for requesters with approved expenses or advances.

### Upgrade

- Apply the two new D1 migrations before deploying this version. Both invoice sharing options default to off.

## [0.1.0] - 2026-11-24

### Added

- Leave, expense, advance, purchase and travel requests with role-based approval and email approval links.
- Team leave calendar, yearly leave statements and pluggable public holiday calendars (Turkey included).
- Equipment and software inventory with assignment and handover confirmation.
- Incoming and outgoing invoices, agreements, jobs, monthly overview and reports with Excel export.
- Optional accounting emails with a monthly invoice bundle.
- Email and password authentication: first user becomes admin, admin approval or invite links for new users, password reset by email or admin link, rate limiting and CSRF protection.
- English and Turkish interface, per-user language, localized emails, dates, numbers and money.
- Workplace policy, privacy notice and acknowledgement templates (GDPR-style English, KVKK-style Turkish).
