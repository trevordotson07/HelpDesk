# Inbound email

An optional [Amazon SES adapter](../integrations/ses-inbound/README.md) is included for organizations that use SES for incoming mail. It verifies SES authentication verdicts before forwarding messages to HelpDesk.

HelpDesk accepts messages from a trusted mail gateway at `POST /api/integrations/inbound-email`. Set `INBOUND_EMAIL_SECRET` to a random value of at least 32 characters and configure the gateway to send it as a Bearer authorization header. Keep this endpoint behind HTTPS.

Set `SMTP_REPLY_TO` in `.env` to the gateway's incoming email address and restart the stack if replies to outgoing HelpDesk emails should go to that mailbox. This setting changes the reply address on outgoing messages; it does not set up the gateway or verify senders.

The gateway must validate sender authenticity (including SPF/DKIM/DMARC according to your mail policy) before setting `senderVerified: true`. Do not expose the secret to email senders or forward arbitrary sender headers as authenticated identities.

Send JSON with `messageId`, `from`, `senderVerified`, `subject`, `text`, and a configured `categoryKey`. For new tickets, a gateway can supply `customFields` as an object keyed by the category's field keys; the normal category and required-field validation applies. For a public reply, supply either `ticketId` or `ticketNumber` (for example, `"HD-123"`), but not both. The gateway must extract and validate the ticket reference; HelpDesk does not infer one from the subject. Only active existing HelpDesk users can send messages. Replies default to the requester workspace. A gateway may supply `workspace: "agent"` or `workspace: "admin"` for an agent reply; the same workspace membership, team visibility, and reply permissions as the browser apply. Email replies are always public. Message IDs are deduplicated per sender. Closed tickets retain normal reply restrictions.

Attachments can be supplied as an array of `{ "name": "example.pdf", "contentType": "application/pdf", "base64": "..." }` objects. The standard attachment permissions and file type restrictions apply. The route accepts up to five attachments, each bounded by the configured attachment size limit (10 MB by default). Its JSON parser permits their base64 overhead plus 1 MB for message data; other JSON routes retain their 1 MB limit. A gateway integration is required; the app does not poll an IMAP inbox.
