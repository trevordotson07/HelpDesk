"""Amazon SES receipt-rule adapter for HelpDesk. See README.md before deployment."""
import base64
import json
import logging
import os
import re
from email import policy
from email.parser import BytesParser
from email.utils import getaddresses
from html.parser import HTMLParser
from urllib.error import HTTPError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

LOG = logging.getLogger(__name__)
MAX_MESSAGE_BYTES = 55 * 1024 * 1024
MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
TICKET_NUMBER = re.compile(r'\bHD-([1-9][0-9]{0,18})\b', re.IGNORECASE)

class RejectedMessage(ValueError):
    pass

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None

class PlainTextHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style', 'head'):
            self.hidden += 1
        elif not self.hidden and tag in ('p', 'div', 'br', 'li', 'tr'):
            self.parts.append('\n')

    def handle_endtag(self, tag):
        if tag in ('script', 'style', 'head') and self.hidden:
            self.hidden -= 1
        elif not self.hidden and tag in ('p', 'div', 'li', 'tr'):
            self.parts.append('\n')

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)

def payload_for_message(raw, ses_id, category, custom_fields):
    if len(raw) > MAX_MESSAGE_BYTES:
        raise RejectedMessage('Message exceeds size limit')
    message = BytesParser(policy=policy.default).parsebytes(raw)
    if message.defects:
        raise RejectedMessage('Malformed message')
    senders = getaddresses(message.get_all('From', []))
    if len(senders) != 1 or not re.fullmatch(r'[^\s<>@,]+@[^\s<>@,]+', senders[0][1]):
        raise RejectedMessage('A single From address is required')
    if message.get('Auto-Submitted', 'no').lower() != 'no' or message.get('Precedence', '').lower() in ('bulk', 'junk', 'list'):
        raise RejectedMessage('Automatic messages are not accepted')
    subject = str(message.get('Subject', '')).strip()
    if not subject or len(subject) > 200:
        raise RejectedMessage('Subject is missing or too long')
    matches = set(TICKET_NUMBER.findall(subject))
    if len(matches) > 1:
        raise RejectedMessage('Ambiguous ticket number')
    body = message.get_body(preferencelist=('plain', 'html'))
    if body is None:
        raise RejectedMessage('A readable message body is required')
    try:
        text = body.get_content().strip()
        if body.get_content_type() == 'text/html':
            parser = PlainTextHTML()
            parser.feed(text)
            parser.close()
            text = re.sub(r'\n{3,}', '\n\n', ''.join(parser.parts)).strip()
    except (LookupError, UnicodeError, ValueError) as error:
        raise RejectedMessage('Cannot decode the message body') from error
    if not text:
        raise RejectedMessage('A readable message body is required')
    attachments = []
    for part in message.iter_attachments():
        content = part.get_payload(decode=True)
        if not content or len(content) > MAX_ATTACHMENT_BYTES or len(attachments) >= 5:
            raise RejectedMessage('Invalid or oversized attachment')
        attachments.append({'name': part.get_filename() or 'attachment', 'contentType': part.get_content_type(), 'base64': base64.b64encode(content).decode('ascii')})
    result = {'messageId': ses_id, 'from': senders[0][1].lower(), 'senderVerified': True, 'subject': subject, 'text': text, 'attachments': attachments}
    if matches:
        result['ticketNumber'] = next(iter(matches))
    else:
        result['categoryKey'] = category
        result['customFields'] = custom_fields
    return result

def handler(event, context):
    import boto3
    endpoint = os.environ['HELPDESK_INBOUND_URL']
    parsed = urlparse(endpoint)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment:
        raise RuntimeError('HELPDESK_INBOUND_URL must be an HTTPS URL without credentials or query parameters')
    secret = os.environ['INBOUND_EMAIL_SECRET']
    if len(secret) < 32:
        raise RuntimeError('INBOUND_EMAIL_SECRET must contain at least 32 characters')
    category = os.environ.get('HELPDESK_DEFAULT_CATEGORY', 'general_help')
    fields = json.loads(os.environ.get('HELPDESK_DEFAULT_FIELDS', '{}'))
    if not isinstance(fields, dict):
        raise RuntimeError('HELPDESK_DEFAULT_FIELDS must be a JSON object')
    bucket, prefix = os.environ['SES_BUCKET'], os.environ.get('SES_PREFIX', '')
    client = boto3.client('s3')
    for record in event.get('Records', []):
        try:
            if record.get('eventSource') != 'aws:ses':
                raise RejectedMessage('Not an SES receipt event')
            ses = record['ses']
            receipt = ses['receipt']
            if receipt.get('dmarcVerdict', {}).get('status') != 'PASS' or receipt.get('virusVerdict', {}).get('status') != 'PASS' or receipt.get('spamVerdict', {}).get('status') != 'PASS':
                raise RejectedMessage('Message did not pass sender, virus and spam checks')
            ses_id = ses['mail']['messageId']
            if not isinstance(ses_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,200}', ses_id):
                raise RejectedMessage('Invalid SES message identifier')
            obj = client.get_object(Bucket=bucket, Key=prefix + ses_id)
            if obj.get('ContentLength', 0) > MAX_MESSAGE_BYTES:
                raise RejectedMessage('Message exceeds size limit')
            with obj['Body'] as stream:
                raw = stream.read(MAX_MESSAGE_BYTES + 1)
            payload = payload_for_message(raw, ses_id, category, fields)
            request = Request(endpoint, data=json.dumps(payload).encode(), headers={'Authorization': 'Bearer ' + secret, 'Content-Type': 'application/json'}, method='POST')
            try:
                with build_opener(NoRedirect()).open(request, timeout=20) as response:
                    response.read(1024)
            except HTTPError as error:
                if 400 <= error.code < 500 and error.code not in (401, 429):
                    LOG.warning('HelpDesk rejected an inbound message (HTTP %s)', error.code)
                    continue
                raise
        except RejectedMessage as error:
            LOG.warning('Inbound message rejected: %s', error)
    return {'disposition': 'CONTINUE'}
