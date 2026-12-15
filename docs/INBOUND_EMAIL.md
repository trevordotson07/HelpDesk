# Inbound email

## Dedicated mailbox (optional)

The setup app can connect a dedicated support mailbox using Gmail app-password IMAP, TLS IMAP, or Microsoft 365 Graph. Open **Incoming mailbox** in the setup app after the first installation, enter the mailbox credentials, save, then select **Start HelpDesk** to apply them. The setup app stores the secrets in the installation's private `.env` file. You can also set the corresponding `INBOUND_*` values in `.env` and restart the API container.

The mailbox worker checks messages every minute and imports recent mail into an administrator review queue under **Settings → Incoming mailbox**. It never creates a ticket automatically. An administrator must independently verify the sender and message before accepting it: the displayed From address can be forged and is not proof that the associated HelpDesk user sent the email. Accepted mail associated with an active HelpDesk account creates a normal-priority **Report an issue** ticket, or replies to a ticket that account can access when the subject contains an `HD-123` number. The administrator can change or clear the destination ticket number before accepting. Messages remain in the queue when an import fails, so the administrator can correct the problem and retry. Reviewed messages have their body and attachments cleared; the worker deduplicates messages and records its last polling result.

For Gmail, use a dedicated account with a Gmail app password and IMAP enabled. For generic IMAP, provide a TLS hostname and port, usually 993. For Microsoft 365, register an application with application `Mail.Read` permission and restrict its mailbox access to the dedicated support mailbox in Microsoft Entra/Exchange. HelpDesk uses the tenant ID, client ID, client secret, and mailbox address to read messages through Graph. Keep access limited to this mailbox because application permissions can otherwise be broad.

Incoming attachments are limited by the server attachment policy and a 10 MB total per message. Oversized and unsupported attachments are omitted. Use the authenticated review screen to inspect supported attachments, the sender, and message body before accepting. Mailbox sender headers can be forged; the review step is required even if the mailbox provider authenticated the connection.

## Trusted gateway

An optional [Amazon SES adapter](../integrations/ses-inbound/README.md) is included for organizations that use SES for incoming mail. It verifies SES authentication verdicts before forwarding messages to HelpDesk.

HelpDesk accepts messages from a trusted mail gateway at `POST /api/integrations/inbound-email`. Set `INBOUND_EMAIL_SECRET` to a random value of at least 32 characters and configure the gateway to send it as a Bearer authorization header. Keep this endpoint behind HTTPS.

Set `SMTP_REPLY_TO` in `.env` to the gateway's incoming email address and restart the stack if replies to outgoing HelpDesk emails should go to that mailbox. This setting changes the reply address on outgoing messages; it does not set up the gateway or verify senders.

The gateway must validate sender authenticity (including SPF/DKIM/DMARC according to your mail policy) before setting `senderVerified: true`. Do not expose the secret to email senders or forward arbitrary sender headers as authenticated identities.

Send JSON with `messageId`, `from`, `senderVerified`, `subject`, `text`, and a configured `categoryKey`. For new tickets, a gateway can supply `customFields` as an object keyed by the category's field keys; the normal category and required-field validation applies. For a public reply, supply either `ticketId` or `ticketNumber` (for example, `"HD-123"`), but not both. The gateway must extract and validate the ticket reference; HelpDesk does not infer one from the subject. Only active existing HelpDesk users can send messages. Replies default to the requester workspace. A gateway may supply `workspace: "agent"` or `workspace: "admin"` for an agent reply; the same workspace membership, team visibility, and reply permissions as the browser apply. Email replies are always public. Message IDs are deduplicated per sender. Closed tickets retain normal reply restrictions.

Attachments can be supplied as an array of `{ "name": "example.pdf", "contentType": "application/pdf", "base64": "..." }` objects. The standard attachment permissions and file type restrictions apply. The route accepts up to five attachments, each bounded by the configured attachment size limit (10 MB by default). Its JSON parser permits their base64 overhead plus 1 MB for message data; other JSON routes retain their 1 MB limit. A gateway integration is required; the app does not poll an IMAP inbox.
