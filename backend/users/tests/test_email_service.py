from unittest.mock import MagicMock, patch

from django.core.mail import BadHeaderError
from django.test import TestCase

from users.services.email_service import (
    BrevoEmailService,
    ResendEmailService,
    SMTPEmailService,
    _recovery_plain_text,
    _reminder_plain_text,
    _render_link_email,
    _render_otp_email,
    _render_reminder_email,
)


class ReminderEmailSecurityTests(TestCase):
    """Regression tests for reminder email rendering and subject-line security."""

    def test_reminder_title_html_is_escaped(self):
        """Verify that HTML tags in the reminder title are escaped."""
        raw_title = '<script>alert("xss")</script> & <b>test</b>'
        html = _render_reminder_email(
            full_name="Alice",
            title=raw_title,
            message="Check report",
            due_label="Tomorrow at 9:00 AM",
        )

        self.assertNotIn("<script>", html)
        self.assertNotIn("<b>test</b>", html)
        self.assertIn("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;", html)
        self.assertIn("&amp;", html)
        self.assertIn("&lt;b&gt;test&lt;/b&gt;", html)

    def test_reminder_message_html_is_escaped(self):
        """Verify that HTML tags and attributes in the reminder message are escaped."""
        raw_message = '<img src=x onerror="alert(1)"> Click <a href="https://phish.com">here</a>!'
        html = _render_reminder_email(
            full_name="Alice",
            title="Security Review",
            message=raw_message,
            due_label="Tomorrow at 9:00 AM",
        )

        self.assertNotIn("<img", html)
        self.assertNotIn("<a href=", html)
        self.assertIn("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;", html)
        self.assertIn("&lt;a href=&quot;https://phish.com&quot;&gt;here&lt;/a&gt;!", html)

    def test_recipient_name_html_is_escaped(self):
        """Verify that HTML tags in the recipient name are escaped."""
        raw_name = '<svg onload="alert(1)">Admin'
        html = _render_reminder_email(
            full_name=raw_name,
            title="Clean Title",
            message="Clean Message",
            due_label="Tomorrow",
        )

        self.assertNotIn("<svg", html)
        self.assertIn("&lt;svg onload=&quot;alert(1)&quot;&gt;Admin", html)

    def test_multiline_message_preserves_line_breaks(self):
        """Verify that newlines in multiline messages are converted to <br> for email client rendering."""
        message = "Paragraph 1\nParagraph 2\r\nParagraph 3"
        html = _render_reminder_email(
            full_name="Alice",
            title="Meeting",
            message=message,
            due_label="Tomorrow",
        )

        self.assertIn("Paragraph 1<br>Paragraph 2<br>Paragraph 3", html)
        self.assertIn("white-space: pre-wrap", html)

    def test_due_label_html_is_escaped(self):
        """Verify that HTML tags in the due_label are also escaped."""
        raw_due = '<span style="color:red">Urgent</span>'
        html = _render_reminder_email(
            full_name="Alice",
            title="Task",
            message="Do it",
            due_label=raw_due,
        )

        self.assertNotIn('<span style="color:red">', html)
        self.assertIn("&lt;span style=&quot;color:red&quot;&gt;Urgent&lt;/span&gt;", html)

    def test_empty_message_renders_without_message_paragraph(self):
        """Verify that omitting message renders cleanly without empty message markup."""
        html = _render_reminder_email(
            full_name="Alice",
            title="No Message Reminder",
            message="",
            due_label="Tomorrow",
        )

        self.assertIn("No Message Reminder", html)
        self.assertNotIn('font-size: 14px; line-height: 1.6; color: #e2e8f0;', html)

    @patch("users.services.email_service.send_mail")
    def test_smtp_normalizes_title_and_prevents_header_injection(self, mock_send_mail):
        """Verify that SMTP adapter strips CR/LF from subject line and calls send_mail safely."""
        service = SMTPEmailService()
        title_with_newlines = "Quarterly Review\r\nBcc: evil@attacker.com\nDetails"

        service.send_reminder_email(
            to_email="user@example.com",
            full_name="Alice User",
            title=title_with_newlines,
            message="Please prepare slides.",
            due_label="Monday 10:00 AM",
        )

        mock_send_mail.assert_called_once()
        _, kwargs = mock_send_mail.call_args
        subject = kwargs["subject"]

        self.assertEqual(
            subject, "ZenFlow reminder: Quarterly Review Bcc: evil@attacker.com Details"
        )
        self.assertNotIn("\r", subject)
        self.assertNotIn("\n", subject)
        self.assertEqual(kwargs["recipient_list"], ["user@example.com"])
        self.assertIn("Quarterly Review", kwargs["message"])

    def test_resend_normalizes_title_and_sends_safe_payload(self):
        """Verify that Resend adapter normalizes title in subject and provides safe HTML/plain bodies."""
        service = ResendEmailService(api_key="resend-test-key")
        mock_response = MagicMock(status_code=200, text="ok")

        with patch.object(service._requests, "post", return_value=mock_response) as mock_post:
            title_with_newlines = "Sprint Planning\r\n\tRoom 402"
            service.send_reminder_email(
                to_email="user@example.com",
                full_name="Bob User <script>",
                title=title_with_newlines,
                message="Bring <b>laptop</b> & notebook.\nBring charger.",
                due_label="Friday 2:00 PM",
            )

            mock_post.assert_called_once()
            _, kwargs = mock_post.call_args
            payload = kwargs["json"]

            # Subject is normalized
            self.assertEqual(payload["subject"], "ZenFlow reminder: Sprint Planning Room 402")
            self.assertNotIn("\r", payload["subject"])
            self.assertNotIn("\n", payload["subject"])

            # HTML is escaped and formatted
            html_body = payload["html"]
            self.assertNotIn("<script>", html_body)
            self.assertIn("&lt;script&gt;", html_body)
            self.assertNotIn("<b>laptop</b>", html_body)
            self.assertIn("&lt;b&gt;laptop&lt;/b&gt;", html_body)
            self.assertIn("<br>Bring charger.", html_body)

            # Plain text preserves readable unescaped content
            text_body = payload["text"]
            self.assertIn("Bring <b>laptop</b> & notebook.", text_body)
            self.assertIn("Sprint Planning\r\n\tRoom 402", text_body)

    def test_brevo_normalizes_title_and_sends_safe_payload(self):
        """Verify that Brevo adapter normalizes title in subject and provides safe HTML/plain bodies."""
        service = BrevoEmailService(api_key="brevo-test-key")
        mock_response = MagicMock(status_code=200, text="ok")

        with patch.object(service._requests, "post", return_value=mock_response) as mock_post:
            title_with_newlines = "Tax Filing\n\nDeadline"
            service.send_reminder_email(
                to_email="user@example.com",
                full_name="Carol User",
                title=title_with_newlines,
                message="Submit <form> before midnight.",
                due_label="April 15",
            )

            mock_post.assert_called_once()
            _, kwargs = mock_post.call_args
            payload = kwargs["json"]

            # Subject is normalized
            self.assertEqual(payload["subject"], "ZenFlow reminder: Tax Filing Deadline")
            self.assertNotIn("\r", payload["subject"])
            self.assertNotIn("\n", payload["subject"])

            # HTML content is escaped
            html_content = payload["htmlContent"]
            self.assertNotIn("<form>", html_content)
            self.assertIn("&lt;form&gt;", html_content)

            # Plain text content
            text_content = payload["textContent"]
            self.assertIn("Submit <form> before midnight.", text_content)

    def test_plain_text_helper_preserves_readable_text_without_html_encoding(self):
        """Verify that plain-text body helper formats cleanly without HTML entities."""
        plain = _reminder_plain_text(
            full_name="Alice & Bob",
            title="Review <PR>",
            message="Check line 1\nCheck line 2",
            due_label="Today",
        )
        self.assertIn("Hi Alice & Bob,", plain)
        self.assertIn("Reminder: Review <PR>", plain)
        self.assertIn("Check line 1\nCheck line 2", plain)
        self.assertNotIn("&amp;", plain)
        self.assertNotIn("&lt;", plain)


class AuthEmailHtmlEscapingTests(TestCase):
    """Regression tests ensuring user-controlled fields are HTML-escaped while plain text stays readable."""

    MALICIOUS_NAMES = [
        '<script>alert(1)</script>',
        '<img src=x onerror=alert(1)>',
        '''O'Brien "Admin" & <Team>''',
    ]

    def test_otp_email_escapes_html_and_preserves_plain_text_for_all_purposes(self):
        for purpose in ("verify", "reset", "delete"):
            for malicious_name in self.MALICIOUS_NAMES:
                with self.subTest(purpose=purpose, full_name=malicious_name):
                    html_body, plain_body = _render_otp_email(
                        title=f"Title <{purpose}>",
                        full_name=malicious_name,
                        otp="123456",
                        purpose=purpose,
                        description="Enter your code.",
                        warning='Danger "<b>permanent</b>"' if purpose == "delete" else None,
                    )

                    self.assertNotIn("<script>", html_body)
                    self.assertNotIn("<img ", html_body)
                    self.assertNotIn("<b>permanent</b>", html_body)
                    self.assertNotIn(f"Hi {malicious_name},", html_body)
                    if "<script>" in malicious_name:
                        self.assertIn("&lt;script&gt;alert(1)&lt;/script&gt;", html_body)
                    if "<img" in malicious_name:
                        self.assertIn("&lt;img src=x onerror=alert(1)&gt;", html_body)
                    if '"' in malicious_name:
                        self.assertIn("O&#x27;Brien &quot;Admin&quot; &amp; &lt;Team&gt;", html_body)
                    if purpose == "delete":
                        self.assertIn("&quot;&lt;b&gt;permanent&lt;/b&gt;&quot;", html_body)

                    # Plain text remains readable and unescaped
                    self.assertIn(f"Hi {malicious_name},", plain_body)
                    self.assertNotIn("&lt;", plain_body)
                    self.assertNotIn("&gt;", plain_body)
                    self.assertNotIn("&quot;", plain_body)
                    self.assertNotIn("&#x27;", plain_body)

    def test_link_email_escapes_full_name_and_url_attributes_while_plain_text_stays_clean(self):
        malicious_name = '''<script>alert(1)</script> <img src=x onerror=alert(1)> "O'Connor"'''
        reset_url = 'https://app.example.test/reset-password?uid=abc&token=def" onclick="alert(1)'

        html_body = _render_link_email(
            title='Reset "Password" <Now>',
            full_name=malicious_name,
            description="Click below.",
            button_label="Reset password",
            url=reset_url,
            footnote="Ignore if not you.",
        )
        plain_body = _recovery_plain_text(malicious_name, reset_url)

        self.assertNotIn("<script>", html_body)
        self.assertNotIn("<img ", html_body)
        self.assertNotIn('" onclick="alert(1)"', html_body)
        self.assertIn(
            "&lt;script&gt;alert(1)&lt;/script&gt; &lt;img src=x onerror=alert(1)&gt; &quot;O&#x27;Connor&quot;",
            html_body,
        )
        self.assertIn(
            "https://app.example.test/reset-password?uid=abc&amp;token=def&quot; onclick=&quot;alert(1)",
            html_body,
        )

        self.assertIn(f"Hi {malicious_name},", plain_body)
        self.assertIn(reset_url, plain_body)
        self.assertNotIn("&lt;", plain_body)
        self.assertNotIn("&quot;", plain_body)
        self.assertNotIn("&#x27;", plain_body)

    def test_reminder_email_escapes_quotes_and_tags_while_plain_text_stays_clean(self):
        malicious_name = '''<script>alert(1)</script> 'Quoted' "Name"'''
        html_body = _render_reminder_email(
            full_name=malicious_name,
            title="<img src=x onerror=alert(1)>",
            message='Check "this" & \'that\'',
            due_label="Today",
        )
        plain_body = _reminder_plain_text(
            full_name=malicious_name,
            title="<img src=x onerror=alert(1)>",
            message='Check "this" & \'that\'',
            due_label="Today",
        )

        self.assertNotIn("<script>", html_body)
        self.assertNotIn("<img ", html_body)
        self.assertIn(
            "&lt;script&gt;alert(1)&lt;/script&gt; &#x27;Quoted&#x27; &quot;Name&quot;",
            html_body,
        )
        self.assertIn("&lt;img src=x onerror=alert(1)&gt;", html_body)
        self.assertIn("Check &quot;this&quot; &amp; &#x27;that&#x27;", html_body)

        self.assertIn(f"Hi {malicious_name},", plain_body)
        self.assertIn("Reminder: <img src=x onerror=alert(1)>", plain_body)
        self.assertNotIn("&lt;", plain_body)
        self.assertNotIn("&quot;", plain_body)
        self.assertNotIn("&#x27;", plain_body)

    def test_resend_and_brevo_escape_malicious_full_name_across_all_auth_emails(self):
        malicious_name = '''<script>alert(1)</script><img src=x onerror=alert(1)>"'&'''
        escaped_name = "&lt;script&gt;alert(1)&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt;&quot;&#x27;&amp;"
        mock_response = MagicMock(status_code=200, text="ok")

        resend = ResendEmailService(api_key="resend-test-key")
        brevo = BrevoEmailService(api_key="brevo-test-key")

        scenarios = [
            ("verify", lambda svc: svc.send_verification_email("u@example.com", malicious_name, "654321")),
            ("reset", lambda svc: svc.send_password_reset_email("u@example.com", malicious_name, "654321")),
            ("delete", lambda svc: svc.send_account_deletion_email("u@example.com", malicious_name, "654321")),
            (
                "recovery",
                lambda svc: svc.send_password_recovery_email(
                    "u@example.com",
                    malicious_name,
                    "https://zenflowbd.vercel.app/reset-password?uid=1&token=abc",
                ),
            ),
            (
                "reminder",
                lambda svc: svc.send_reminder_email(
                    "u@example.com", malicious_name, "Standup", "Join room", "9:00 AM"
                ),
            ),
        ]

        for label, invoke in scenarios:
            with self.subTest(provider="resend", email_type=label):
                with patch.object(resend._requests, "post", return_value=mock_response) as mock_post:
                    invoke(resend)
                    payload = mock_post.call_args.kwargs["json"]
                    self.assertNotIn("<script>", payload["html"])
                    self.assertNotIn("<img ", payload["html"])
                    self.assertIn(escaped_name, payload["html"])
                    self.assertIn(malicious_name, payload["text"])
                    self.assertNotIn("&lt;script&gt;", payload["text"])

            with self.subTest(provider="brevo", email_type=label):
                with patch.object(brevo._requests, "post", return_value=mock_response) as mock_post:
                    invoke(brevo)
                    payload = mock_post.call_args.kwargs["json"]
                    self.assertNotIn("<script>", payload["htmlContent"])
                    self.assertNotIn("<img ", payload["htmlContent"])
                    self.assertIn(escaped_name, payload["htmlContent"])
                    self.assertIn(malicious_name, payload["textContent"])
                    self.assertNotIn("&lt;script&gt;", payload["textContent"])
