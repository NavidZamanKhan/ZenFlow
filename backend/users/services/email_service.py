from __future__ import annotations

import html
import logging
from abc import ABC, abstractmethod

from django.conf import settings
from django.core.mail import send_mail
from django.template.loader import render_to_string

logger = logging.getLogger(__name__)


class BaseEmailService(ABC):
    """
    Abstract base class for email services.
    Swap the concrete implementation (SMTP → Resend) by changing
    the class instantiated in AuthService.
    """

    @abstractmethod
    def send_verification_email(
        self, to_email: str, full_name: str, otp: str
    ) -> None:
        """Send a registration verification email containing the OTP."""

    @abstractmethod
    def send_password_reset_email(
        self, to_email: str, full_name: str, otp: str
    ) -> None:
        """Send a password reset verification email containing the OTP."""

    @abstractmethod
    def send_account_deletion_email(
        self, to_email: str, full_name: str, otp: str
    ) -> None:
        """Send an account deletion confirmation email containing the OTP."""

    @abstractmethod
    def send_password_recovery_email(
        self, to_email: str, full_name: str, reset_url: str
    ) -> None:
        """Send a public password-recovery email containing a one-time reset link."""

    @abstractmethod
    def send_reminder_email(
        self, to_email: str, full_name: str, title: str, message: str, due_label: str
    ) -> None:
        """Send a reminder notification email."""


def _recovery_plain_text(full_name: str, reset_url: str) -> str:
    return (
        f"Hi {full_name},\n\n"
        f"We received a request to reset the password for your ZenFlow account.\n\n"
        f"Reset your password using this link (valid for a limited time):\n{reset_url}\n\n"
        f"If you did not request a password reset, you can safely ignore this email - "
        f"your password will not change.\n\n"
        f"Best regards,\n"
        f"The ZenFlow Team"
    )


def _reminder_plain_text(full_name: str, title: str, message: str, due_label: str) -> str:
    body = f"Hi {full_name},\n\nReminder: {title}\nWhen: {due_label}\n"
    if message:
        body += f"\n{message}\n"
    body += "\nBest regards,\nThe ZenFlow Team"
    return body


class SMTPEmailService(BaseEmailService):
    """Concrete email service using Django's built-in SMTP backend."""

    def send_verification_email(
        self, to_email: str, full_name: str, otp: str
    ) -> None:
        """Send a verification email with the OTP code."""
        subject = "ZenFlow: Verify Your Email"
        plain_message = (
            f"Hi {full_name},\n\n"
            f"Your verification code is: {otp}\n\n"
            f"This code expires in 5 minutes.\n\n"
            f"If you did not create a ZenFlow account, "
            f"you can safely ignore this email.\n\n"
            f"Best regards,\n"
            f"The ZenFlow Team"
        )

        try:
            send_mail(
                subject=subject,
                message=plain_message,
                from_email=settings.DEFAULT_FROM_EMAIL,
                recipient_list=[to_email],
                fail_silently=False,
            )
            logger.info("Verification email sent to %s", to_email)
        except Exception:
            logger.exception("Failed to send verification email to %s", to_email)
            raise

    def send_password_reset_email(
        self, to_email: str, full_name: str, otp: str
    ) -> None:
        """Send a password reset code to the user."""
        subject = "ZenFlow: Password Reset Code"
        plain_message = (
            f"Hi {full_name},\n\n"
            f"Your password reset verification code is: {otp}\n\n"
            f"This code expires in 5 minutes.\n\n"
            f"If you did not request a password reset, please secure your account immediately.\n\n"
            f"Best regards,\n"
            f"The ZenFlow Team"
        )

        try:
            send_mail(
                subject=subject,
                message=plain_message,
                from_email=settings.DEFAULT_FROM_EMAIL,
                recipient_list=[to_email],
                fail_silently=False,
            )
            logger.info("Password reset email sent to %s", to_email)
        except Exception:
            logger.exception("Failed to send password reset email to %s", to_email)
            raise

    def send_account_deletion_email(
        self, to_email: str, full_name: str, otp: str
    ) -> None:
        """Send an account deletion verification code to the user."""
        subject = "ZenFlow: Account Deletion Code"
        plain_message = (
            f"Hi {full_name},\n\n"
            f"Your account deletion verification code is: {otp}\n\n"
            f"This code expires in 5 minutes.\n\n"
            f"Warning: Entering this code will permanently delete your ZenFlow account, "
            f"including all your tasks, expenses, budgets, and calendar data.\n\n"
            f"If you did not request this, please change your password immediately.\n\n"
            f"Best regards,\n"
            f"The ZenFlow Team"
        )

        try:
            send_mail(
                subject=subject,
                message=plain_message,
                from_email=settings.DEFAULT_FROM_EMAIL,
                recipient_list=[to_email],
                fail_silently=False,
            )
            logger.info("Account deletion email sent to %s", to_email)
        except Exception:
            logger.exception("Failed to send account deletion email to %s", to_email)
            raise

    def send_password_recovery_email(
        self, to_email: str, full_name: str, reset_url: str
    ) -> None:
        """Send a password-recovery link to a user who is locked out."""
        subject = "ZenFlow: Reset Your Password"
        try:
            send_mail(
                subject=subject,
                message=_recovery_plain_text(full_name, reset_url),
                from_email=settings.DEFAULT_FROM_EMAIL,
                recipient_list=[to_email],
                fail_silently=False,
            )
            logger.info("Password recovery email sent to %s", to_email)
        except Exception:
            logger.exception("Failed to send password recovery email to %s", to_email)
            raise

    def send_reminder_email(
        self, to_email: str, full_name: str, title: str, message: str, due_label: str
    ) -> None:
        normalized_title = " ".join(title.split())
        subject = f"ZenFlow reminder: {normalized_title}"
        try:
            send_mail(
                subject=subject,
                message=_reminder_plain_text(full_name, title, message, due_label),
                from_email=settings.DEFAULT_FROM_EMAIL,
                recipient_list=[to_email],
                fail_silently=False,
            )
            logger.info("Reminder email sent to %s", to_email)
        except Exception:
            logger.exception("Failed to send reminder email to %s", to_email)
            raise


def _render_link_email(
    title: str,
    full_name: str,
    description: str,
    button_label: str,
    url: str,
    footnote: str,
) -> str:
    """HTML template for call-to-action emails (e.g. password recovery links)."""
    safe_title = html.escape(title, quote=True)
    safe_name = html.escape(full_name, quote=True)
    safe_description = html.escape(description, quote=True)
    safe_button_label = html.escape(button_label, quote=True)
    safe_url = html.escape(url, quote=True)
    safe_footnote = html.escape(footnote, quote=True)
    return f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{safe_title}</title>
</head>
<body style="margin: 0; padding: 24px 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" align="center" style="max-width: 480px; margin: 0 auto;">
    <tr>
      <td style="padding: 0 12px;">
        <div style="background-color: #0f172a; border: 1px solid #334155; border-radius: 16px; padding: 34px 28px; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);">
          <div style="margin-bottom: 22px;">
            <span style="font-size: 22px; font-weight: 800; letter-spacing: -0.4px; color: #ffffff;">ZenFlow</span>
          </div>
          <p style="margin: 0 0 12px 0; font-size: 16px; font-weight: 600; line-height: 1.5; color: #ffffff;">Hi {safe_name},</p>
          <p style="margin: 0 0 22px 0; font-size: 14px; line-height: 1.6; color: #e2e8f0;">{safe_description}</p>
          <div style="margin: 22px 0; text-align: center;">
            <a href="{safe_url}" style="display: inline-block; padding: 12px 22px; background-color: #3b82f6; color: #ffffff; font-weight: 700; font-size: 14px; text-decoration: none; border-radius: 10px;">{safe_button_label}</a>
          </div>
          <p style="margin: 0 0 8px 0; font-size: 12px; line-height: 1.5; color: #94a3b8; word-break: break-all;">
            Or paste this link into your browser:<br><a href="{safe_url}" style="color: #38bdf8;">{safe_url}</a>
          </p>
          <p style="margin: 16px 0 0 0; font-size: 13px; line-height: 1.5; color: #cbd5e1;">{safe_footnote}</p>
          <hr style="border: none; border-top: 1px solid #334155; margin: 26px 0 16px 0;">
          <p style="margin: 0; font-size: 12px; color: #94a3b8; line-height: 1.5;">ZenFlow &middot; Bring clarity to your day</p>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>"""


def _render_reminder_email(full_name: str, title: str, message: str, due_label: str) -> str:
    safe_name = html.escape(full_name, quote=True)
    safe_title = html.escape(title, quote=True)
    safe_due_label = html.escape(due_label, quote=True)
    if message:
        escaped_message = html.escape(message, quote=True)
        formatted_message = escaped_message.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br>")
        message_html = (
            f'<p style="margin: 0 0 22px 0; font-size: 14px; line-height: 1.6; color: #e2e8f0; white-space: pre-wrap; word-break: break-word;">{formatted_message}</p>'
        )
    else:
        message_html = ""

    return f"""<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Reminder: {safe_title}</title></head>
<body style="margin: 0; padding: 24px 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" align="center" style="max-width: 480px; margin: 0 auto;">
    <tr><td style="padding: 0 12px;">
      <div style="background-color: #0f172a; border: 1px solid #334155; border-radius: 16px; padding: 34px 28px;">
        <div style="margin-bottom: 22px;"><span style="font-size: 22px; font-weight: 800; color: #ffffff;">ZenFlow</span></div>
        <p style="margin: 0 0 12px 0; font-size: 16px; font-weight: 600; color: #ffffff;">Hi {safe_name},</p>
        <p style="margin: 0 0 6px 0; font-size: 13px; color: #94a3b8;">Reminder</p>
        <p style="margin: 0 0 6px 0; font-size: 18px; font-weight: 700; color: #ffffff;">{safe_title}</p>
        <p style="margin: 0 0 18px 0; font-size: 13px; color: #38bdf8; font-weight: 600;">{safe_due_label}</p>
        {message_html}
        <hr style="border: none; border-top: 1px solid #334155; margin: 26px 0 16px 0;">
        <p style="margin: 0; font-size: 12px; color: #94a3b8;">ZenFlow &middot; Bring clarity to your day</p>
      </div>
    </td></tr>
  </table>
</body>
</html>"""


def _render_otp_email(
    title: str,
    full_name: str,
    otp: str,
    purpose: str,  # "verify" | "reset" | "delete"
    description: str,
    warning: str | None = None,
) -> tuple[str, str]:
    """
    Renders a high-contrast, comfortable, ultra-clean professional email template.
    - Deep obsidian card (#0f172a) with crisp borders (#334155)
    - High-contrast vibrant digits (#ff5252 for deletion, #38bdf8 for verification)
    - Pure white headings and bright readable body text (#e2e8f0)
    """
    is_danger = purpose == "delete"
    code_color = "#ff5252" if is_danger else "#38bdf8"
    code_bg = "rgba(239, 68, 68, 0.15)" if is_danger else "rgba(59, 130, 246, 0.15)"
    code_border = "#ef4444" if is_danger else "#3b82f6"

    safe_title = html.escape(title, quote=True)
    safe_name = html.escape(full_name, quote=True)
    safe_otp = html.escape(otp, quote=True)
    safe_description = html.escape(description, quote=True)

    warning_html = ""
    if warning:
        safe_warning = html.escape(warning, quote=True)
        warning_html = f"""
        <p style="margin: 16px 0 0 0; font-size: 13px; line-height: 1.5; color: #fca5a5; font-weight: 600;">
          ⚠️ <strong>Warning:</strong> {safe_warning}
        </p>
        """

    html_body = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>{safe_title}</title>
</head>
<body style="margin: 0; padding: 24px 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" align="center" style="max-width: 480px; margin: 0 auto;">
    <tr>
      <td style="padding: 0 12px;">
        <!-- High-Contrast Floating Obsidian Card -->
        <div style="background-color: #0f172a; border: 1px solid #334155; border-radius: 16px; padding: 34px 28px; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);">
          
          <!-- Brand Wordmark -->
          <div style="margin-bottom: 22px;">
            <span style="font-size: 22px; font-weight: 800; letter-spacing: -0.4px; color: #ffffff;">ZenFlow</span>
          </div>

          <!-- Greeting & Description -->
          <p style="margin: 0 0 12px 0; font-size: 16px; font-weight: 600; line-height: 1.5; color: #ffffff;">
            Hi {safe_name},
          </p>
          <p style="margin: 0 0 22px 0; font-size: 14px; line-height: 1.6; color: #e2e8f0;">
            {safe_description}
          </p>

          <!-- High-Contrast OTP Box -->
          <div style="margin: 22px 0; padding: 18px 20px; background-color: #020617; background-image: radial-gradient(circle, {code_bg} 0%, transparent 80%); border: 1.5px solid {code_border}; border-radius: 12px; text-align: center;">
            <div style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 34px; font-weight: 800; letter-spacing: 8px; color: {code_color}; user-select: all; -webkit-user-select: all;">
              {safe_otp}
            </div>
          </div>

          <p style="margin: 0 0 8px 0; font-size: 13px; line-height: 1.5; color: #cbd5e1;">
            This code will expire in <strong style="color: #ffffff;">5 minutes</strong>. If you didn't request this code, you can safely ignore this email.
          </p>

          {warning_html}

          <!-- Minimal Footer -->
          <hr style="border: none; border-top: 1px solid #334155; margin: 26px 0 16px 0;">

          <p style="margin: 0; font-size: 12px; color: #94a3b8; line-height: 1.5;">
            ZenFlow &middot; Bring clarity to your day
          </p>
        </div>
      </td>
    </tr>
  </table>
</body>
</html>"""

    plain = f"ZenFlow: {title}\n\nHi {full_name},\n\n{description}\n\nYour Verification Code: {otp}\n\nThis code will expire in 5 minutes.\n"
    if warning:
        plain += f"\nWarning: {warning}\n"
    plain += "\nZenFlow Team"

    return html_body, plain


class ResendEmailService(BaseEmailService):
    """
    HTTP REST API email service using Resend (https://resend.com).
    Bypasses cloud host SMTP port restrictions (ports 25, 465, 587)
    by communicating directly over HTTPS (port 443).
    """

    def __init__(self, api_key: str | None = None, from_email: str | None = None) -> None:
        import requests
        self._requests = requests
        self.api_key = api_key or getattr(settings, "RESEND_API_KEY", "")
        self.from_email = from_email or getattr(
            settings, "RESEND_FROM_EMAIL", "ZenFlow <noreply@zenflow.navidzamankhan.com>"
        )

    def _send(self, to_email: str, subject: str, html_body: str, plain_text: str) -> None:
        if not self.api_key:
            logger.error("RESEND_API_KEY is not configured.")
            raise ValueError("Email service is not configured (missing RESEND_API_KEY).")

        payload = {
            "from": self.from_email,
            "to": [to_email],
            "subject": subject,
            "html": html_body,
            "text": plain_text,
        }

        try:
            response = self._requests.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {self.api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
                timeout=getattr(settings, "EMAIL_TIMEOUT", 10),
            )
            if response.status_code >= 400:
                logger.error("Resend API error [%s]: %s", response.status_code, response.text)
                raise RuntimeError(f"Resend error ({response.status_code}): {response.text}")
            logger.info("Email sent via Resend API to %s", to_email)
        except Exception:
            logger.exception("Failed to send email via Resend to %s", to_email)
            raise

    def send_verification_email(self, to_email: str, full_name: str, otp: str) -> None:
        subject = "ZenFlow: Verify Your Email"
        html, plain = _render_otp_email(
            title="Verify Your Email",
            full_name=full_name,
            otp=otp,
            purpose="verify",
            description="Welcome to ZenFlow! Enter the 6-digit verification code below to activate your account:",
        )
        self._send(to_email, subject, html, plain)

    def send_password_reset_email(self, to_email: str, full_name: str, otp: str) -> None:
        subject = "ZenFlow: Password Reset Code"
        html, plain = _render_otp_email(
            title="Password Reset Code",
            full_name=full_name,
            otp=otp,
            purpose="reset",
            description="We received a request to reset your ZenFlow password. Enter this verification code to proceed:",
        )
        self._send(to_email, subject, html, plain)

    def send_account_deletion_email(self, to_email: str, full_name: str, otp: str) -> None:
        subject = "ZenFlow: Account Deletion Code"
        html, plain = _render_otp_email(
            title="Account Deletion Code",
            full_name=full_name,
            otp=otp,
            purpose="delete",
            description="You requested to permanently delete your ZenFlow account. Enter this verification code to confirm deletion:",
            warning="Entering this code will permanently delete your ZenFlow account and erase all your tasks, expenses, budgets, and events.",
        )
        self._send(to_email, subject, html, plain)

    def send_password_recovery_email(self, to_email: str, full_name: str, reset_url: str) -> None:
        subject = "ZenFlow: Reset Your Password"
        html = _render_link_email(
            title="Reset Your Password",
            full_name=full_name,
            description="We received a request to reset the password for your ZenFlow account. Click the button below to choose a new password.",
            button_label="Reset password",
            url=reset_url,
            footnote="This link is valid for a limited time and can only be used once. If you didn't request a reset, you can safely ignore this email.",
        )
        self._send(to_email, subject, html, _recovery_plain_text(full_name, reset_url))

    def send_reminder_email(
        self, to_email: str, full_name: str, title: str, message: str, due_label: str
    ) -> None:
        normalized_title = " ".join(title.split())
        subject = f"ZenFlow reminder: {normalized_title}"
        html = _render_reminder_email(full_name, title, message, due_label)
        self._send(to_email, subject, html, _reminder_plain_text(full_name, title, message, due_label))


class BrevoEmailService(BaseEmailService):
    """
    HTTP REST API email service using Brevo (https://brevo.com).
    Bypasses cloud SMTP port bans and allows sending to ANY recipient
    email address (300 free emails/day) without requiring custom domain DNS verification.
    """

    def __init__(self, api_key: str | None = None, from_email: str | None = None) -> None:
        import requests
        self._requests = requests
        self.api_key = api_key or getattr(settings, "BREVO_API_KEY", "")
        self.from_email = from_email or getattr(settings, "EMAIL_HOST_USER", "mrnavid55@gmail.com")

    def _send(self, to_email: str, full_name: str, subject: str, html_body: str, plain_text: str) -> None:
        if not self.api_key:
            logger.error("BREVO_API_KEY is not configured.")
            raise ValueError("Email service is not configured (missing BREVO_API_KEY).")

        payload = {
            "sender": {"name": "ZenFlow", "email": self.from_email},
            "to": [{"email": to_email, "name": full_name or "ZenFlow User"}],
            "subject": subject,
            "htmlContent": html_body,
            "textContent": plain_text,
        }

        try:
            response = self._requests.post(
                "https://api.brevo.com/v3/smtp/email",
                headers={
                    "api-key": self.api_key,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
                json=payload,
                timeout=getattr(settings, "EMAIL_TIMEOUT", 10),
            )
            if response.status_code >= 400:
                logger.error("Brevo API error [%s]: %s", response.status_code, response.text)
                raise RuntimeError(f"Brevo error ({response.status_code}): {response.text}")
            logger.info("Email sent via Brevo API to %s", to_email)
        except Exception:
            logger.exception("Failed to send email via Brevo to %s", to_email)
            raise

    def send_verification_email(self, to_email: str, full_name: str, otp: str) -> None:
        subject = "ZenFlow: Verify Your Email"
        html, plain = _render_otp_email(
            title="Verify Your Email",
            full_name=full_name,
            otp=otp,
            purpose="verify",
            description="Welcome to ZenFlow! Enter the 6-digit verification code below to activate your account:",
        )
        self._send(to_email, full_name, subject, html, plain)

    def send_password_reset_email(self, to_email: str, full_name: str, otp: str) -> None:
        subject = "ZenFlow: Password Reset Code"
        html, plain = _render_otp_email(
            title="Password Reset Code",
            full_name=full_name,
            otp=otp,
            purpose="reset",
            description="We received a request to reset your ZenFlow password. Enter this verification code to proceed:",
        )
        self._send(to_email, full_name, subject, html, plain)

    def send_account_deletion_email(self, to_email: str, full_name: str, otp: str) -> None:
        subject = "ZenFlow: Account Deletion Code"
        html, plain = _render_otp_email(
            title="Account Deletion Code",
            full_name=full_name,
            otp=otp,
            purpose="delete",
            description="You requested to permanently delete your ZenFlow account. Enter this verification code to confirm deletion:",
            warning="Entering this code will permanently delete your ZenFlow account and erase all your tasks, expenses, budgets, and events.",
        )
        self._send(to_email, full_name, subject, html, plain)

    def send_password_recovery_email(self, to_email: str, full_name: str, reset_url: str) -> None:
        subject = "ZenFlow: Reset Your Password"
        html = _render_link_email(
            title="Reset Your Password",
            full_name=full_name,
            description="We received a request to reset the password for your ZenFlow account. Click the button below to choose a new password.",
            button_label="Reset password",
            url=reset_url,
            footnote="This link is valid for a limited time and can only be used once. If you didn't request a reset, you can safely ignore this email.",
        )
        self._send(to_email, full_name, subject, html, _recovery_plain_text(full_name, reset_url))

    def send_reminder_email(
        self, to_email: str, full_name: str, title: str, message: str, due_label: str
    ) -> None:
        normalized_title = " ".join(title.split())
        subject = f"ZenFlow reminder: {normalized_title}"
        html = _render_reminder_email(full_name, title, message, due_label)
        self._send(
            to_email, full_name, subject, html, _reminder_plain_text(full_name, title, message, due_label)
        )


def get_email_service() -> BaseEmailService:
    """
    Factory function to return the configured email service.
    1. Prefers Brevo when BREVO_API_KEY is configured (sends to any recipient email without custom domain verification).
    2. Uses Resend when RESEND_API_KEY is configured.
    3. Falls back to Django SMTP.
    """
    if getattr(settings, "BREVO_API_KEY", ""):
        return BrevoEmailService()
    if getattr(settings, "RESEND_API_KEY", ""):
        return ResendEmailService()
    return SMTPEmailService()

