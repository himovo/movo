"""Explicit, authorized admin views, separate from read/poll requests."""

from typing import Literal
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from app.api.deps import get_current_admin_user
from app.core.db import get_db
from app.services.knowledge_graph_store import read_graph
from app.services.usage_store import record_usage, usage_counts

router = APIRouter()


class ViewEvent(BaseModel):
    eventId: UUID


@router.post('/{kind}/{target_id}/views')
async def record_view(kind: Literal['wiki', 'graph'], target_id: str, payload: ViewEvent,
                      user: dict = Depends(get_current_admin_user)) -> dict:
    main_id = str(user.get('main_id') or 'default')
    if len(target_id) > 128:
        raise HTTPException(status_code=422, detail='Invalid knowledge target')
    if kind == 'wiki':
        exists = await get_db().knowledge_wiki_pages.find_one({
            '_id': target_id, 'main_id': main_id, 'status': 'active'}, {'_id': 1})
    else:
        graph = await read_graph(main_id, center=target_id, limit=1)
        exists = any(node['id'] == target_id for node in graph['nodes'])
    if not exists:
        raise HTTPException(status_code=404, detail='Knowledge target not found')
    actor = str(user.get('_id') or user.get('id') or user.get('username') or '')
    await record_usage(main_id, kind, target_id, 'view', f'{actor}:{payload.eventId}')
    counts = await usage_counts(main_id, kind, [target_id])
    return counts.get(target_id, {'questionCount': 0, 'viewCount': 0})


@router.get('/{kind}')
async def get_usage(kind: Literal['wiki', 'graph'], ids: str = Query(max_length=13000),
                    user: dict = Depends(get_current_admin_user)) -> dict:
    targets = list(dict.fromkeys(part for part in ids.split(',') if part))
    if len(targets) > 100 or any(len(target) > 128 for target in targets):
        raise HTTPException(status_code=422, detail='Too many knowledge targets')
    return await usage_counts(str(user.get('main_id') or 'default'), kind, targets)
