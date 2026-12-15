# HelpDesk features

This guide explains the newer knowledge, queue, and email workflows available to signed-in users. Which actions appear depends on the permissions assigned by the organization.

## Help center

The Help center gives people one place to search instructions before or after they submit a request. Articles can be grouped by category and searched by words in the title or body. When a requester writes a ticket title, HelpDesk can suggest published articles that may answer the question.

Agents with article-drafting permission can create drafts. Administrators with publishing permission can publish or archive articles and manage categories. Published articles can be for all signed-in users or staff only. Draft and staff-only content is not shown to requesters.

Article text supports headings, bullet lists, and links. Links open in a new browser tab. Keep articles focused on steps users can safely follow, and avoid putting passwords, private ticket details, or other secrets in shared content.

## Personal ticket views

Agents and administrators can save personal shortcuts for the ticket queues they use often. A view can filter by status, team, assignee, and overdue service targets. Shared organization views remain available as a starting point, and each person can choose which shared views appear in their sidebar.

Saved views only change the tickets shown to the signed-in user. They do not grant access to tickets or change ticket assignments. Server-side permissions continue to determine which tickets a person can open.

## Related and duplicate tickets

Staff can link two tickets when they are connected but should remain separate. For duplicate open tickets from the same requester and team, staff can merge one into another. The destination keeps the original request, form answers, replies, attachments, and activity history, with the original ticket number preserved in the history. Opening the original number takes staff to the destination ticket.

Merging is a one-way action. It is limited to open tickets with matching requester, team, and ticket access participants. Equipment requests are not eligible. If those conditions are not met, link the tickets instead.

## Incoming email review

Organizations can connect one dedicated support mailbox using Gmail app-password IMAP, a generic TLS IMAP server, or Microsoft 365 Graph. HelpDesk checks the mailbox periodically and puts recent messages into **Admin Workspace → Settings → Incoming mailbox**. It does not turn email into tickets automatically.

An administrator reviews the sender, message, and supported attachments, then accepts or rejects the message. Accepted mail can create a ticket for an active HelpDesk account or add a public reply to a ticket that account can access. Administrators can change or clear a detected ticket number before accepting. A sender address can be forged, so independently verify the person before accepting a message as their account.

Read [the inbound email guide](INBOUND_EMAIL.md) for setup, provider permissions, size limits, and the trusted-gateway option.

## Server operations

Administrators can open **Admin Workspace → Settings → Server operations** to see whether the database is available, mail and Teams deliveries are pending or failed, mailbox polling is succeeding, and the scheduled backup worker has produced a snapshot. The card reports status; it does not replace off-server backups or a restore rehearsal.

## Tutorials and illustrated guides

The first visit to each permitted workspace offers an optional walkthrough. Users can skip it, finish it, or replay it from **Help center → Replay workspace tutorial**. Progress is saved per account and workspace. The setup launcher also has a local **Walk me through setup** guide.

Open **Help center → Product guides** for bundled instructions. These guides work offline after installation. Publishers can copy a guide and its bundled screenshot into a draft organization article, then edit and publish it. The screenshots use fictional accounts and tickets.

To regenerate the bundled screenshots from the source checkout, install the project dependencies and Microsoft Edge, then run `pnpm capture:guides`. The script starts a local development server with mocked data and uses browser screenshots, which exclude the operating system pointer. Set `GUIDE_BROWSER=chromium` to use an installed Playwright Chromium browser instead.

## Release notifications

Open **Admin Workspace → Settings → Updates**. Automatic checks contact the public GitHub releases API every 24 hours when enabled. Stable releases are selected by default. Choose **Stable and beta releases** to include prereleases. The card shows the installed version, the last successful check, errors and a link to the eligible release.

Administrators receive an in-app notice when their in-app notifications are enabled. Optional email alerts require configured SMTP and the recipient's email preference. Manual checks are rate-limited to one per ten minutes. Review the release notes and verify a backup before following the installation upgrade instructions. HelpDesk does not install updates automatically.

## Mailbox catch-up

Use **Settings → Incoming mailbox → Test connection** to check read access. **Scan a past date range** searches up to 30 UTC days and adds at most 500 scanned messages per run to the review queue. Narrow the range if the limit is reached. Previously reviewed messages are deduplicated. The scan does not advance the normal polling checkpoint or change messages in the source mailbox. Verify each sender before accepting a message.
