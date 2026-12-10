# Amazon SES inbound email adapter

This optional adapter lets an Amazon SES receiving rule deliver mail to HelpDesk. It uses an AWS Lambda function and an S3 bucket; AWS charges and regional availability may apply. Your HelpDesk server must be reachable over HTTPS from Lambda. This is separate from HelpDesk's self-hosted application and does not require AWS for other features.

## Before you start

- Configure SMTP in HelpDesk, set `SMTP_REPLY_TO` to the incoming support address, and set a long random `INBOUND_EMAIL_SECRET` in `.env`. Restart the HelpDesk stack. Keep the secret private.
- Set up SES email receiving for a verified domain in a supported region. Configure a receipt rule for your support address with an S3 action **before** a Lambda action. Use a private bucket and an object prefix dedicated to this integration. The S3 action must store the original MIME message without SES client-side message encryption; S3 server-side encryption is supported with appropriate permissions.
- Follow the AWS guides for the [SES Lambda event](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-action-lambda-event.html) and [receipt-rule actions](https://docs.aws.amazon.com/ses/latest/dg/receiving-email-action.html). The SES region, bucket permissions and Lambda permissions must permit this rule to store and read messages.

## Configure Lambda

1. Create a Python Lambda function and upload `lambda_function.py`; set the handler to `lambda_function.handler`. AWS's Python runtime supplies boto3. Give the function enough memory and time to process your largest permitted message; a starting point is 512 MB and 60 seconds.
2. Grant its execution role only `s3:GetObject` for the dedicated bucket prefix, plus normal logging permissions. Add KMS decrypt permission if your S3 encryption requires it. Configure the S3 bucket policy so SES can write there. Restrict who can write or replace objects in that prefix.
3. Allow invocation only by the intended SES receipt rule using its source account and rule ARN. **Do not expose a public Lambda function URL or allow untrusted principals to invoke the function**: the adapter trusts the SES event's authentication verdicts. Restrict who can change the function, its environment, receipt rule, or bucket policy.
4. Set these Lambda environment variables:

   - `SES_BUCKET`: bucket used by the S3 action.
   - `SES_PREFIX`: exact S3 action prefix, including a trailing `/` if used; leave empty when there is no prefix.
   - `HELPDESK_INBOUND_URL`: for example `https://help.example.org/api/integrations/inbound-email`.
   - `INBOUND_EMAIL_SECRET`: exactly the same secret as in HelpDesk's `.env`.
   - `HELPDESK_DEFAULT_CATEGORY`: key of an active HelpDesk form for new emails, such as `general_help`.
   - `HELPDESK_DEFAULT_FIELDS`: optional JSON object with default values for that form's required custom fields, such as `{"location":"Office"}`.

5. Activate the receipt rule and verify the domain's MX records. Send a test from an existing active HelpDesk requester account whose domain passes DMARC. Confirm the ticket and a reply, then check CloudWatch for errors. Restrict access to logs, S3 messages and Lambda configuration; set a suitable S3 retention policy for your organization.

SES must report **PASS** for DMARC, virus and spam checks. Plain text is preferred; HTML-only messages are converted to plain text. Messages without a readable body, automatic mail, ambiguous ticket numbers and messages larger than the configured adapter limits are rejected. A subject containing a single `HD-123` reference is treated as a public reply; other messages create tickets in the configured default category. Replies use the requester workspace and retain normal HelpDesk permissions. The adapter permits up to five attachments of 10 MiB each; HelpDesk's own attachment policy can be stricter.

SES supplies a unique message ID, so retries do not create duplicate tickets. Temporary delivery failures are raised for Lambda retry. Invalid messages or messages that HelpDesk rejects with a non-retryable client error are logged and skipped; an authentication failure is retried because it may indicate a configuration problem. Configure an asynchronous failure destination or dead-letter queue and monitor it for messages requiring attention. The function does not delete S3 objects.

Run the offline adapter checks with `python3 -m unittest discover -s integrations/ses-inbound -p 'test_*.py'`. A real SES account and receiving domain are required for end-to-end verification.
