from datetime import timedelta
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core import mail
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone

from config.celery import app
from reminders.models import Reminder, ReminderNotification
from reminders.tasks import dispatch_due_reminders

User = get_user_model()
BEAT_ENTRY = "dispatch-due-reminders"


class CeleryBeatRegistrationTests(SimpleTestCase):
    def test_beat_schedule_points_at_a_registered_task(self):
        app.loader.import_default_modules()
        entry = app.conf.beat_schedule[BEAT_ENTRY]
        self.assertEqual(entry["task"], dispatch_due_reminders.name)
        self.assertIn(entry["task"], app.tasks)
        # `shared_task` hands back a proxy, so compare the registered task's
        # identity by name and underlying implementation rather than `is`.
        registered = app.tasks[entry["task"]]
        self.assertEqual(registered.name, entry["task"])
        self.assertIs(registered.run, dispatch_due_reminders.run)

    def test_beat_schedule_matches_settings_and_expires_before_next_tick(self):
        entry = app.conf.beat_schedule[BEAT_ENTRY]
        interval = settings.REMINDER_DISPATCH_INTERVAL_SECONDS
        self.assertEqual(entry["schedule"], interval)
        self.assertGreater(interval, 0)
        self.assertLess(entry["options"]["expires"], interval)
        self.assertGreater(entry["options"]["expires"], 0)

    def test_task_configuration(self):
        self.assertTrue(dispatch_due_reminders.ignore_result)
        self.assertTrue(app.conf.task_acks_late)
        self.assertEqual(app.conf.task_serializer, "json")
        self.assertEqual(app.conf.accept_content, ["json"])


class CeleryHeadlessDispatchTests(TestCase):
    @override_settings(
        CELERY_TASK_ALWAYS_EAGER=True,
        CELERY_TASK_EAGER_PROPAGATES=True,
        EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
        BREVO_API_KEY="",
        RESEND_API_KEY="",
    )
    def test_celery_task_eager_delay_dispatches_headless_without_http(self):
        """Verify Celery `.delay()` dispatches due reminders headlessly and idempotently."""
        user = User.objects.create_user(
            email="celery-headless@example.com", password="Password123!", full_name="Celery User"
        )
        now = timezone.now()
        due = Reminder.objects.create(
            user=user,
            title="Eager celery reminder",
            message="Sent via Celery task",
            remind_at=now - timedelta(minutes=1),
            channel=Reminder.Channel.BOTH,
        )
        future = Reminder.objects.create(
            user=user,
            title="Future celery reminder",
            remind_at=now + timedelta(hours=1),
            channel=Reminder.Channel.IN_APP,
        )

        with patch(
            "reminders.views.ReminderNotificationViewSet.list",
            side_effect=AssertionError("HTTP view must not be called by Celery worker"),
        ):
            first = dispatch_due_reminders.delay().get()
            second = dispatch_due_reminders.delay().get()

        self.assertEqual(first["dispatched"], 1)
        self.assertEqual(first["notifications_created"], 1)
        self.assertEqual(first["emails_sent"], 1)
        self.assertEqual(first["failed"], 0)
        self.assertEqual(second["dispatched"], 0)

        due.refresh_from_db()
        future.refresh_from_db()
        self.assertEqual(due.status, Reminder.Status.SENT)
        self.assertIsNotNone(due.sent_at)
        self.assertIsNotNone(due.notification_sent_at)
        self.assertIsNotNone(due.email_sent_at)
        self.assertEqual(future.status, Reminder.Status.SCHEDULED)
        self.assertEqual(ReminderNotification.objects.filter(reminder=due).count(), 1)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ["celery-headless@example.com"])
        self.assertEqual(mail.outbox[0].subject, "ZenFlow reminder: Eager celery reminder")
