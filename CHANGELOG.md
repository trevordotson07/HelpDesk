# Changelog

This file describes changes that affect people installing or using HelpDesk. Version numbers use major.minor.patch; beta releases add a prerelease suffix.

## [0.2.0-beta.1] — 2026-12-10

### Sign-in and account management

- Added optional Google, Microsoft Entra ID, and Apple sign-in. Local email and password accounts still work without an external provider.
- Existing users can connect a provider from **My profile** without creating a second HelpDesk account. Users who started with a provider can add a local password, and a sign-in method cannot be removed if it is the account's only remaining method.
- Added administrator-assisted LDAP and Active Directory import with a read-only preview, group-to-role mapping, optional scheduled synchronization, and review of directory email changes. Directory passwords are not used for HelpDesk sign-in.

### Tickets and equipment

- Added an equipment catalog, equipment-specific request forms and options, approval rules, tracked assets, assignments, and request fulfillment steps. Requesters can choose **Other equipment** even when the catalog is empty.
- Equipment approvers can review submitted answers and attachments through limited access to the linked ticket. Declined requests cancel their tickets; confirmed receipt resolves them.
- Added bulk actions for selected staff-visible tickets and improved direct links so ticket URLs can open in an allowed requester, agent, or administrator workspace.
- Added ticket search support and stable URLs for major workspace pages, including restoration after a refresh.

### Reporting and notifications

- Added reports for ticket volume, team workload, service target performance, and ticket details, with date and team filters and CSV export. Date ranges include the full selected end day, reject future end dates, and use consistent resolved-during-period totals.
- Added an in-app notification panel with unread state and direct ticket opening. The panel layout and refresh behavior were revised to reduce visual flashing.
- Added a durable delivery outbox with retries for email and Teams ticket notifications, plus an administrator view of failed deliveries.
- Added optional Microsoft Teams Workflows alerts for selected ticket events and a test-send control.
- Added ticket automation rules for creation, aging requests, and reminders, with optional team routing and priority changes.
- Added an optional inbound email API for a trusted mail gateway, with an Amazon SES adapter. It can create tickets and public replies; HelpDesk does not poll an inbox.

### Setup, backups, and interface

- Added an optional scheduled backup container. It saves the database, attachments, and installation configuration, verifies checksums, and supports a restore rehearsal. Updated the guided setup app and backup/restore documentation.
- Added setup and configuration guides for external sign-in, directory import, inbound email, Teams alerts, and backups.
- Improved mobile layouts for newer pages and summary cards, attachment preview behavior with long filenames, equipment person selectors, report error messages, and custom-role access to permitted administration features.
- Updated the release package so the optional scheduled backup files are included in every platform download.

### Validation and limitation

- CI covers API tests with PostgreSQL, browser journeys, a Compose smoke test, and setup app builds on Linux, macOS, and Windows. The release includes six platform packages and a SHA-256 checksum file.
- Windows deployment has not been tested; development has been done on macOS.

### AI disclosure and manual review

- OpenAI Codex was used extensively for feature planning, implementation across the React UI, NestJS API, Go setup app and deployment files, tests, bug fixes, and this release's documentation. The project owner set the requirements, made product decisions, and provided UI references and feedback.
- The owner manually tested selected flows in the macOS-hosted app, including account setup, tickets and attachments, agent actions, role and workspace limits, settings, equipment, reports, and mobile layouts, then reported issues for revision. This does not mean every release feature was manually retested or that the source received a line-by-line human audit. Automated checks and release review were performed with Codex assistance.

[0.2.0-beta.1]: https://github.com/trevordotson07/HelpDesk/releases/tag/v0.2.0-beta.1
