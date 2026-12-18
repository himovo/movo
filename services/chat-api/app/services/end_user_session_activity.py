"""Activity telemetry must not turn an authenticated request into a failed write."""

import logging
from datetime import datetime, timedelta, timezone

from pymongo.errors import ConnectionFailure

logger = logging.getLogger(__name__)
ACTIVITY_INTERVAL = timedelta(minutes=1)


async def record_session_activity(database, session, now):
    last_seen = session.get('last_seen_at')
    if isinstance(last_seen, datetime):
        if last_seen.tzinfo is not None:
            last_seen = last_seen.astimezone(timezone.utc).replace(tzinfo=None)
        if now - last_seen < ACTIVITY_INTERVAL:
            return
    try:
        await database['end_user_sessions'].update_one(
            {'_id': session['_id'], 'status': 'active'},
            {'$max': {'last_seen_at': now, 'updated_at': now}},
        )
    except ConnectionFailure:
        logger.warning('Session activity update deferred after a database connection failure',
                       extra={'event': 'auth.session_activity_deferred'}, exc_info=True)
