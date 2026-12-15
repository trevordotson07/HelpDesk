# Changelog

This file describes changes that affect people installing or using HelpDesk. Version numbers use major.minor.patch; beta releases add a prerelease suffix.

## [0.3.0-beta.3] — 2026-12-15

### Guided help and updates

- Added optional role-based workspace tutorials with progress saved per account, replay from the Help center, and a setup walkthrough in the local launcher.
- Added illustrated, offline product guides for requesters, staff and administrators. Publishers can copy guides into organization articles.
- Added administrator GitHub release checks, in-app update notices and optional email alerts. Stable releases are the default and beta notifications are opt-in. Updates remain a manual installation step.

### Reliability and administration

- Added server-side queue filtering and pagination, streaming CSV exports, clearer report period labels and equipment section filters.
- Added a merge preview with source and destination details before confirming a permanent merge. Eligibility and permissions are checked again when merging.
- Added article pagination, feedback and publisher summaries, along with staff-only published articles and local guide screenshots.
- Added mailbox checkpoints, connection testing and a bounded historical scan. Scanned messages remain in the review queue and do not create tickets automatically.
- Improved operations status when a queue cannot be queried, responsive layouts, page loading and keyboard access.

### Validation and AI disclosure

- Added regression coverage for release version ordering, database-backed queues and reports, tutorial permissions, and browser workflows. Local verification passed 199 API tests, a separate PostgreSQL integration run, 11 browser tests, type checks, contrast checks, Go tests and vetting, and isolated Compose backup and restore checks.
- OpenAI Codex assisted with implementation, migrations, tests, screenshots and documentation. The project owner directed the features and reviewed selected earlier builds. These new changes still require the owner's manual review in the installed app.

## [0.3.0-beta.2] — Development snapshot

### Reliability

- Added ticket page sizes and clearer report export scope. Reports block downloads while filters are loading or invalid.
- Added keyboard focus containment in notifications and protected refreshes from stale responses.
- Added scheduled backup status and mailbox review for rejected messages. Mail collection now processes additional batches beyond the first 200 messages.

### Help center and agent queues

- Added a searchable Help center with categories, requester-facing and staff-only articles, agent drafts, administrator publishing, and article suggestions while writing a ticket.
- Added related-ticket links and duplicate merging for open tickets with the same requester and team. The original request, form answers, replies, attachments, and activity history move to the destination ticket; the original number redirects to it.
- Added personal saved-view filters for status, team, assignee, and overdue work, plus a workload suggestion that leaves assignment in the agent's control.
- Excluded merged source tickets from active queues and reports. Ticket retention waits to remove a destination until its merged source records are also eligible.

### Mailbox and server status

- Added optional Gmail app-password IMAP, generic TLS IMAP, and Microsoft 365 Graph mailbox polling, configured from the setup app or environment.
- Incoming messages remain in an administrator review queue. Staff can inspect supported attachments, choose a ticket or create a request, and accept or reject messages; reviewed message content and attachments are then cleared from quarantine.
- Added administrator status for the database, email and Teams delivery queues, mailbox polling, scheduled backups, and latest backup snapshot.

### AI disclosure and review status

- OpenAI Codex assisted with planning, implementation, migrations, interface changes, and documentation for these unreleased additions. The project owner directed the requested behavior. These additions still need owner review in the installed app before release.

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
