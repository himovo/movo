"""Idempotent usage events; event aggregation is the counter source of truth."""

import hashlib
import json
from datetime import datetime, timezone
from app.core.db import get_db
from pymongo.errors import DuplicateKeyError

COLLECTION = 'knowledge_usage_events'


async def record_usage(main_id: str, kind: str, target_id: str, channel: str, event_id: str) -> None:
    if not main_id or kind not in {'wiki', 'graph'} or channel not in {'question', 'view'} or not target_id or not event_id:
        raise ValueError('Invalid knowledge usage event')
    identity = hashlib.sha256(json.dumps([main_id, kind, target_id, channel, event_id]).encode()).hexdigest()
    try:
        await get_db()[COLLECTION].update_one({'_id': identity}, {'$setOnInsert': {
            'main_id': main_id, 'kind': kind, 'target_id': target_id, 'channel': channel,
            'created_at': datetime.now(timezone.utc),
        }}, upsert=True)
    except DuplicateKeyError:
        # Concurrent replay may race to insert the same immutable event.
        return


async def usage_counts(main_id: str, kind: str, target_ids: list[str], *, db=None) -> dict:
    if not target_ids:
        return {}
    database = db if db is not None else get_db()
    rows = database[COLLECTION].aggregate([
        {'$match': {'main_id': main_id, 'kind': kind, 'target_id': {'$in': target_ids}}},
        {'$group': {'_id': {'target': '$target_id', 'channel': '$channel'}, 'count': {'$sum': 1}}},
    ])
    output = {}
    async for row in rows:
        entry = output.setdefault(row['_id']['target'], {'questionCount': 0, 'viewCount': 0})
        field = 'questionCount' if row['_id']['channel'] == 'question' else 'viewCount'
        entry[field] = row['count']
    return output


async def enrich_usage(main_id: str, kind: str, nodes: list[dict], *, db=None) -> None:
    counts = await usage_counts(main_id, kind, [node['id'] for node in nodes], db=db)
    for node in nodes:
        node['usage'] = counts.get(node['id'], {'questionCount': 0, 'viewCount': 0})


async def ensure_usage_indexes() -> None:
    await get_db()[COLLECTION].create_index([('main_id', 1), ('kind', 1), ('target_id', 1), ('channel', 1)],
                                           name='knowledge_usage_target')
