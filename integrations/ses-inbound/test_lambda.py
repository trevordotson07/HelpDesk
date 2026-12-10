import importlib.util
import io
import json
import os
import sys
import types
import unittest
from email.message import EmailMessage
from unittest.mock import patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location('ses_adapter', os.path.join(os.path.dirname(__file__), 'lambda_function.py'))
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)
RAW = b'From: Person <person@example.test>\r\nTo: help@example.test\r\nSubject: Re: HD-42 printer\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nPlease help.\r\n'

def event(dmarc='PASS'):
    return {'Records': [{'eventSource': 'aws:ses', 'ses': {'mail': {'messageId': 'ses-id-123'}, 'receipt': {'dmarcVerdict': {'status': dmarc}, 'virusVerdict': {'status': 'PASS'}, 'spamVerdict': {'status': 'PASS'}}}}]}

class SesAdapterTest(unittest.TestCase):
    def test_reply_and_new_request(self):
        result = adapter.payload_for_message(RAW, 'ses-id-123', 'general_help', {})
        self.assertEqual(result['ticketNumber'], '42')
        self.assertEqual(result['from'], 'person@example.test')
        self.assertNotIn('categoryKey', result)
        new = adapter.payload_for_message(RAW.replace(b'Re: HD-42 printer', b'Printer trouble'), 'id', 'general_help', {'location': 'Office'})
        self.assertEqual(new['customFields'], {'location': 'Office'})
        self.assertEqual(new['categoryKey'], 'general_help')

    def test_rejects_automatic_or_ambiguous_messages(self):
        for raw in [RAW.replace(b'From:', b'Auto-Submitted: auto-replied\r\nFrom:'), RAW.replace(b'HD-42 printer', b'HD-42 and HD-43'), RAW.replace(b'From: Person <person@example.test>', b'From: a@example.test, b@example.test')]:
            with self.assertRaises(adapter.RejectedMessage):
                adapter.payload_for_message(raw, 'id', 'general_help', {})

    def test_attachment_and_unreadable_text_handling(self):
        message = EmailMessage()
        message['From'] = 'person@example.test'
        message['Subject'] = 'Re: HD-42 printer'
        message.set_content('Please see the attached file.')
        message.add_attachment(b'example contents', maintype='text', subtype='plain', filename='details.txt')
        result = adapter.payload_for_message(message.as_bytes(), 'id', 'general_help', {})
        self.assertEqual(result['attachments'], [{'name':'details.txt','contentType':'text/plain','base64':'ZXhhbXBsZSBjb250ZW50cw=='}])
        malformed = RAW.replace(b'charset=utf-8', b'charset=invalid-charset')
        with self.assertRaises(adapter.RejectedMessage):
            adapter.payload_for_message(malformed, 'id', 'general_help', {})

    def test_html_only_mail_becomes_plain_text(self):
        message = EmailMessage()
        message['From'] = 'person@example.test'
        message['Subject'] = 'HD-42 update'
        message.set_content('<html><head><title>Ignore</title></head><body><p>Hello <b>team</b></p><script>ignore this</script><div>Thanks!</div></body></html>', subtype='html')
        result = adapter.payload_for_message(message.as_bytes(), 'id', 'general_help', {})
        self.assertEqual(result['text'], 'Hello team\n\nThanks!')
        self.assertNotIn('<', result['text'])

    def test_rejects_insecure_delivery_url(self):
        env = {'HELPDESK_INBOUND_URL':'http://help.example.test/api/integrations/inbound-email', 'INBOUND_EMAIL_SECRET':'a'*40, 'SES_BUCKET':'test'}
        with patch.dict(os.environ, env), patch.dict(sys.modules, {'boto3': types.SimpleNamespace()}):
            with self.assertRaisesRegex(RuntimeError, 'HTTPS'): adapter.handler(event(), None)

    def test_ses_verdict_and_transient_delivery(self):
        class S3:
            def get_object(self, **kwargs):
                return {'ContentLength': len(RAW), 'Body': io.BytesIO(RAW)}
        class Response:
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self, *args): return b'{}'
        env = {'HELPDESK_INBOUND_URL':'https://help.example.test/api/integrations/inbound-email', 'INBOUND_EMAIL_SECRET':'a'*40, 'SES_BUCKET':'test'}
        calls=[]
        def send(request, timeout):
            calls.append(json.loads(request.data))
            return Response()
        opener = types.SimpleNamespace(open=send)
        with patch.dict(os.environ, env), patch.dict(sys.modules, {'boto3': types.SimpleNamespace(client=lambda _: S3())}), patch.object(adapter, 'build_opener', return_value=opener):
            adapter.handler(event('FAIL'), None)
            self.assertEqual(calls, [])
            adapter.handler(event(), None)
            self.assertEqual(calls[0]['ticketNumber'], '42')
            with patch.object(opener, 'open', side_effect=HTTPError('https://help.example.test', 503, 'unavailable', {}, None)):
                with self.assertRaises(HTTPError): adapter.handler(event(), None)
            with patch.object(opener, 'open', side_effect=HTTPError('https://help.example.test', 403, 'forbidden', {}, None)):
                adapter.handler(event(), None)

if __name__ == '__main__': unittest.main()
