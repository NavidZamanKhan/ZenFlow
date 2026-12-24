"""
Django deployment security checks for the users / authentication subsystem.
"""

from __future__ import annotations

from django.conf import settings
from django.core.checks import Tags, Warning, register

LOCMEM_CACHE_BACKEND = "django.core.cache.backends.locmem.LocMemCache"
CACHE_THROTTLE_WARNING_ID = "users.W001"


@register(Tags.security, deploy=True)
def check_production_throttle_cache(app_configs, **kwargs):
    """
    Warn on deployment checks (`manage.py check --deploy`) when DEBUG=False
    and CACHES['default'] still uses LocMemCache.

    In multi-worker WSGI/ASGI deployments, LocMemCache keeps throttle counters
    per worker process and drops them on restart, multiplying effective DRF
    auth and password-recovery rate limits by the worker count.
    """
    if settings.DEBUG:
        return []

    default_cache = (getattr(settings, "CACHES", None) or {}).get("default", {})
    backend = default_cache.get("BACKEND", "")
    if backend == LOCMEM_CACHE_BACKEND:
        return [
            Warning(
                "CACHES['default'] is using LocMemCache while DEBUG=False; "
                "DRF authentication and password-recovery throttle counters are "
                "isolated per worker process and lost on restart.",
                hint=(
                    "Set CACHE_URL (or REDIS_URL) to a shared Redis instance so "
                    "auth rate limits are enforced consistently across workers."
                ),
                id=CACHE_THROTTLE_WARNING_ID,
            )
        ]

    return []
