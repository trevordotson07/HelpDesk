# HelpDesk: Tech Ticketing Platform

[![CI](https://github.com/trevordotson07/HelpDesk/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/trevordotson07/HelpDesk/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/trevordotson07/HelpDesk?include_prereleases)](https://github.com/trevordotson07/HelpDesk/releases)
[![License](https://img.shields.io/github/license/trevordotson07/HelpDesk)](LICENSE)

HelpDesk is a self-hosted ticketing platform for an organization's IT team. The server runs the app; requesters, agents, and administrators use it in a web browser on the local network. A public domain is optional.

## What it does

- Collect IT requests with customizable forms, categories, priorities, and attachments.
- Give support staff shared queues, team routing, assignment, replies, internal notes, and saved responses.
- Manage requester, agent, administrator, and custom-role access.
- Publish a searchable Help center with requester or staff-only articles and article suggestions while people write tickets.
- Link related tickets, merge duplicate open requests, and save personal queue views with status, team, assignee, and overdue filters.
- Let users sign in with local passwords or optionally connect Google, Microsoft, and Apple accounts.
- Customize organization branding, themes, notifications, service targets, schedules, and saved views.
- Track equipment requests, approvals, issued devices, and team reports.
- Optionally connect directory sync, reviewed inbound email, Microsoft Teams notifications, and ticket automations.
- Check database, mail delivery, backup, and mailbox polling status from the administrator settings.
- Follow role-based tutorials and illustrated product guides available inside the app.
- Receive administrator alerts for new GitHub releases, with optional beta and email notifications.
- Keep ticket data and uploaded files on your server with PostgreSQL and persistent Docker volumes.

## Screenshots

The screenshots use fictional sample tickets and accounts.

![HelpDesk administrator overview with ticket volume and team queue](docs/screenshots/overview.jpg)

*Administrator overview*

![HelpDesk ticket queue showing sample equipment requests](docs/screenshots/ticket-queue.jpg)

*All tickets*

## Install

The guided setup app is the recommended way to get started:

1. Download the release package for your operating system and processor from [GitHub Releases](https://github.com/trevordotson07/HelpDesk/releases).
2. Extract the whole package on the computer that will host HelpDesk. Keep the setup launcher in the same folder as `compose.yaml`.
3. Run `helpdesk-setup` on macOS or Linux, or `helpdesk-setup.exe` on Windows.
4. Follow the browser setup to check Docker Compose, choose the address and port your team will use, and start the app.
5. Use the one-time setup token to create the first administrator account.

The setup guide explains how to choose a package, install a container runtime, connect from other computers, and troubleshoot common issues: [read the complete setup guide](docs/SETUP.md).

## Choose how people connect

HelpDesk can stay on a private local network; users do not need a public domain. To allow access over the internet, configure an HTTPS reverse proxy such as Nginx Proxy Manager. Keep HelpDesk's own web port private and follow the [Nginx Proxy Manager guide](docs/NGINX_PROXY_MANAGER.md).

## Documentation

- [Detailed setup guide](docs/SETUP.md)
- [Changelog](CHANGELOG.md)
- [Configure Google, Microsoft, and Apple sign-in](docs/EXTERNAL_SIGN_IN.md)
- [Connect LDAP or Active Directory](docs/DIRECTORY_SYNC.md)
- [Configure inbound email](docs/INBOUND_EMAIL.md)
- [Help center and ticket queue features](docs/FEATURES.md)
- [Configure Microsoft Teams notifications](docs/TEAMS_NOTIFICATIONS.md)
- [Nginx Proxy Manager and HTTPS](docs/NGINX_PROXY_MANAGER.md)
- [Back up and restore tickets and attachments](docs/BACKUP_RESTORE.md)
- [Report a bug or request a feature](https://github.com/trevordotson07/HelpDesk/issues)
- [Security policy](SECURITY.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

Windows deployment has not been tested; development has been done on macOS.

## AI disclosure

HelpDesk was built with extensive assistance from OpenAI Codex. Codex helped plan the architecture, write and revise the React, NestJS, and Go code, create database migrations and tests, and prepare setup and release documentation. The project owner chose the scope and product behavior, supplied UI references, and directed changes through feedback.

The owner manually used the macOS-hosted app and reviewed selected account setup, ticket, attachment, agent, role, settings, equipment, report, and mobile UI flows. They reported issues and reviewed revised screens. This was hands-on product testing, not a line-by-line code review or an independent security audit. Automated checks and the release review were also performed with Codex assistance; some integrations and Windows deployment still require real-world validation.

If HelpDesk is useful to your team, you can [leave a tip on Ko-fi](https://ko-fi.com/trevordotson71575) to support its development.

## License

HelpDesk is licensed under the [GNU Affero General Public License version 3 only](LICENSE). Third-party components may have additional terms; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
