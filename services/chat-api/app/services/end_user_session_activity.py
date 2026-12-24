"""Activity telemetry must not turn an authenticated request into a failed write."""

import logging
from datetime import datetime, timedelta, timezone

from pymongo.errors import ConnectionFailure

from app.services.client_telemetry import current_session_client_fields

logger = logging.getLogger(__name__)
ACTIVITY_INTERVAL = timedelta(minutes=1)


async def record_session_activity(database, session, now):
    client_fields = current_session_client_fields()
    needs_client_backfill = bool(client_fields) and not session.get('client_type')
    last_seen = session.get('last_seen_at')
    if isinstance(last_seen, datetime) and not needs_client_backfill:
        if last_seen.tzinfo is not None:
            last_seen = last_seen.astimezone(timezone.utc).replace(tzinfo=None)
        if now - last_seen < ACTIVITY_INTERVAL:
            return
    update_ops: dict = {'$max': {'last_seen_at': now, 'updated_at': now}}
    if client_fields:
        update_ops['$set'] = client_fields
    try:
        await database['end_user_sessions'].update_one(
            {'_id': session['_id'], 'status': 'active'},
            update_ops,
        )
    except ConnectionFailure:
        logger.warning('Session activity update deferred after a database connection failure',
                       extra={'event': 'auth.session_activity_deferred'}, exc_info=True)
