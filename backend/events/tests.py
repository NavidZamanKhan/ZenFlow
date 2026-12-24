from datetime import datetime, timezone

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework import status
from rest_framework.test import APIClient

from .models import Event

User = get_user_model()

EVENTS_URL = "/api/events/"


def _utc(year: int, month: int, day: int, hour: int = 0, minute: int = 0) -> datetime:
    return datetime(year, month, day, hour, minute, tzinfo=timezone.utc)


class EventViewSetTests(TestCase):
    """Tests for /api/events/ CRUD, user isolation, and ?start=&end= range filtering."""

    def setUp(self):
        self.user_a = User.objects.create_user(
            email="events-a@example.com",
            full_name="Events User A",
            password="Password123!",
        )
        self.user_b = User.objects.create_user(
            email="events-b@example.com",
            full_name="Events User B",
            password="Password123!",
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user_a)

    def test_requires_authentication(self):
        unauth = APIClient()
        res = unauth.get(EVENTS_URL)
        self.assertEqual(res.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_user_event_isolation(self):
        Event.objects.create(
            user=self.user_a,
            title="User A Meeting",
            start_datetime=_utc(2026, 7, 10, 9, 0),
            end_datetime=_utc(2026, 7, 10, 10, 0),
        )
        other_event = Event.objects.create(
            user=self.user_b,
            title="User B Private Event",
            start_datetime=_utc(2026, 7, 10, 9, 0),
            end_datetime=_utc(2026, 7, 10, 10, 0),
        )

        res = self.client.get(EVENTS_URL, {"start": "2026-07-01", "end": "2026-07-31"})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual([item["title"] for item in res.data], ["User A Meeting"])

        detail_res = self.client.get(f"{EVENTS_URL}{other_event.id}/")
        self.assertEqual(detail_res.status_code, status.HTTP_404_NOT_FOUND)

    def test_create_update_delete_event(self):
        create_res = self.client.post(
            EVENTS_URL,
            {
                "title": "Project Viva",
                "description": "Final defense",
                "start_datetime": "2026-07-15T10:00:00Z",
                "end_datetime": "2026-07-15T11:30:00Z",
                "all_day": False,
            },
            format="json",
        )
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED)
        event_id = create_res.data["id"]

        patch_res = self.client.patch(
            f"{EVENTS_URL}{event_id}/",
            {"title": "Project Viva (Updated)"},
            format="json",
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_res.data["title"], "Project Viva (Updated)")

        delete_res = self.client.delete(f"{EVENTS_URL}{event_id}/")
        self.assertEqual(delete_res.status_code, status.HTTP_204_NO_CONTENT)
        self.assertFalse(Event.objects.filter(pk=event_id).exists())

    def test_start_date_filtering(self):
        Event.objects.create(
            user=self.user_a,
            title="June Event",
            start_datetime=_utc(2026, 6, 15, 9, 0),
            end_datetime=_utc(2026, 6, 15, 10, 0),
        )
        Event.objects.create(
            user=self.user_a,
            title="July Event",
            start_datetime=_utc(2026, 7, 5, 9, 0),
            end_datetime=_utc(2026, 7, 5, 10, 0),
        )

        res = self.client.get(EVENTS_URL, {"start": "2026-07-01T00:00:00Z"})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual([item["title"] for item in res.data], ["July Event"])

    def test_end_date_filtering(self):
        Event.objects.create(
            user=self.user_a,
            title="July Event",
            start_datetime=_utc(2026, 7, 5, 9, 0),
            end_datetime=_utc(2026, 7, 5, 10, 0),
        )
        Event.objects.create(
            user=self.user_a,
            title="August Event",
            start_datetime=_utc(2026, 8, 5, 9, 0),
            end_datetime=_utc(2026, 8, 5, 10, 0),
        )

        res = self.client.get(EVENTS_URL, {"end": "2026-07-31T23:59:59Z"})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual([item["title"] for item in res.data], ["July Event"])

    def test_overlapping_and_outside_range_events(self):
        # Completely before July
        Event.objects.create(
            user=self.user_a,
            title="Before Range",
            start_datetime=_utc(2026, 6, 20, 9, 0),
            end_datetime=_utc(2026, 6, 25, 17, 0),
        )
        # Starts before July, ends inside July (overlaps start)
        Event.objects.create(
            user=self.user_a,
            title="Overlaps Start",
            start_datetime=_utc(2026, 6, 28, 9, 0),
            end_datetime=_utc(2026, 7, 2, 17, 0),
        )
        # Completely inside July
        Event.objects.create(
            user=self.user_a,
            title="Inside Range",
            start_datetime=_utc(2026, 7, 10, 10, 0),
            end_datetime=_utc(2026, 7, 10, 12, 0),
        )
        # Spans entire July (starts before, ends after)
        Event.objects.create(
            user=self.user_a,
            title="Spans Entire Range",
            start_datetime=_utc(2026, 6, 1, 0, 0),
            end_datetime=_utc(2026, 8, 15, 0, 0),
        )
        # Starts inside July, ends after July (overlaps end)
        Event.objects.create(
            user=self.user_a,
            title="Overlaps End",
            start_datetime=_utc(2026, 7, 30, 9, 0),
            end_datetime=_utc(2026, 8, 3, 17, 0),
        )
        # Completely after July
        Event.objects.create(
            user=self.user_a,
            title="After Range",
            start_datetime=_utc(2026, 8, 10, 9, 0),
            end_datetime=_utc(2026, 8, 12, 17, 0),
        )

        res = self.client.get(EVENTS_URL, {"start": "2026-07-01", "end": "2026-07-31"})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        titles = {item["title"] for item in res.data}
        self.assertEqual(
            titles,
            {"Overlaps Start", "Inside Range", "Spans Entire Range", "Overlaps End"},
        )

    def test_invalid_date_parameters_return_400(self):
        bad_start = self.client.get(EVENTS_URL, {"start": "not-a-date"})
        self.assertEqual(bad_start.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("start", bad_start.data)

        bad_end = self.client.get(EVENTS_URL, {"end": "2026-99-99"})
        self.assertEqual(bad_end.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("end", bad_end.data)

    def test_reversed_date_range_returns_400(self):
        res = self.client.get(
            EVENTS_URL,
            {"start": "2026-08-01T00:00:00Z", "end": "2026-07-01T00:00:00Z"},
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn("end", res.data)

    def test_empty_results_return_200_empty_list(self):
        Event.objects.create(
            user=self.user_a,
            title="January Event",
            start_datetime=_utc(2026, 1, 10, 9, 0),
            end_datetime=_utc(2026, 1, 10, 10, 0),
        )
        res = self.client.get(EVENTS_URL, {"start": "2026-12-01", "end": "2026-12-31"})
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(res.data, [])
