from datetime import datetime, time, timezone as dt_timezone

from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from rest_framework import permissions, viewsets
from rest_framework.exceptions import ValidationError

from .models import Event
from .serializers import EventSerializer


def _parse_range_bound(raw: str, field_name: str, *, end_of_day: bool = False) -> datetime:
    """Parse an ISO 8601 datetime or YYYY-MM-DD date into a timezone-aware UTC datetime."""
    try:
        dt = parse_datetime(raw)
    except ValueError:
        dt = None
    if dt is not None:
        if timezone.is_naive(dt):
            dt = timezone.make_aware(dt, dt_timezone.utc)
        return dt

    try:
        parsed_date = parse_date(raw)
    except ValueError:
        parsed_date = None
    if parsed_date is not None:
        bound_time = time.max if end_of_day else time.min
        return timezone.make_aware(datetime.combine(parsed_date, bound_time), dt_timezone.utc)

    raise ValidationError({field_name: f"Invalid date or datetime format for '{field_name}'. Use ISO 8601."})


class EventViewSet(viewsets.ModelViewSet):
    """CRUD for the authenticated user's own events only.

    Supports date-range querying so the calendar can fetch one visible
    range at a time instead of the user's entire event history:
    GET /api/events/?start=2026-07-01&end=2026-08-01
    """

    serializer_class = EventSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        queryset = Event.objects.filter(user=self.request.user)
        start_raw = self.request.query_params.get('start')
        end_raw = self.request.query_params.get('end')

        start_dt = _parse_range_bound(start_raw, 'start', end_of_day=False) if start_raw else None
        end_dt = _parse_range_bound(end_raw, 'end', end_of_day=True) if end_raw else None

        if start_dt and end_dt and end_dt < start_dt:
            raise ValidationError({'end': 'end must be on or after start.'})

        if start_dt:
            queryset = queryset.filter(end_datetime__gte=start_dt)
        if end_dt:
            queryset = queryset.filter(start_datetime__lte=end_dt)
        return queryset

    def perform_create(self, serializer):
        serializer.save(user=self.request.user)
