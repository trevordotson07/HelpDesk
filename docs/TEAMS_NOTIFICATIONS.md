# Microsoft Teams notifications

HelpDesk can send ticket alerts to a Microsoft Teams channel through a Teams Workflows webhook. The webhook URL is a secret: keep it in the server's `.env` file, do not paste it into tickets or commit it to Git.

## Create the Teams workflow

1. In Microsoft Teams, open the channel or chat that should receive alerts.
2. Add a workflow that starts with **When a Teams webhook request is received** and posts a message to the selected channel or chat.
3. Copy the generated webhook URL.
4. In HelpDesk's server `.env` file, set `TEAMS_WORKFLOW_WEBHOOK_URL` to that URL.
5. Turn on the event switches you want, then restart HelpDesk.
6. Open **Settings → Teams alerts** and send a test message.

The workflow trigger accepts an HTTPS `POST` with JSON. HelpDesk sends a short `text` message and structured ticket details; configure the workflow to post the `text` value. The ticket title, number, priority, status, team, and HelpDesk link are included. The full ticket description, attachments, and requester email are not sent.

## Event switches

All switches default to `false`.

| Variable | Alert |
| --- | --- |
| `TEAMS_NOTIFY_NEW_TICKETS` | A ticket is created |
| `TEAMS_NOTIFY_ASSIGNMENTS` | A ticket is claimed or its team or assignee changes |
| `TEAMS_NOTIFY_RESOLVED` | A ticket is resolved |
| `TEAMS_NOTIFY_CLOSED` | A resolved or cancelled ticket reaches its auto-close time |

The **Teams alerts** settings card reports whether the server URL is configured, shows enabled events, and can send a test message. The URL itself is never returned to the browser. If delivery fails, the alert is recorded in the server log without logging the URL or response body. Teams delivery is best-effort and does not roll back ticket changes.

If a test message is not received, review the workflow's run history and confirm it accepts an unauthenticated webhook request. Anyone with the URL can trigger the workflow, so rotate the URL in Teams if it is exposed.

Microsoft's current Teams guidance describes using the Workflows app and webhook trigger to receive external JSON requests and post messages or cards: [Create an Incoming Webhook](https://learn.microsoft.com/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook).
