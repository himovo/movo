"""Per-user defaults and independent conversation selections."""
from hashlib import sha256
import json

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.api.principal import ApiPrincipal, require_api_principal
from app.core.db import get_db

router = APIRouter(prefix="/models/reasoning-preference")


class Selection(BaseModel):
    model: str = Field(min_length=1, max_length=128)
    session: str = Field(default="", max_length=256)
    level: str = Field(pattern=r"^[a-z]{0,16}$")
    initialize: bool = False


def _scope(principal, model, session):
    if principal.kind != "end_user" or not principal.user_id:
        raise HTTPException(403, "end_user_required")
    key = json.dumps([principal.main_id, principal.user_id, model, session])
    return {"_id": sha256(key.encode()).hexdigest(), "main_id": principal.main_id,
            "user_id": principal.user_id, "model": model, "session": session}


@router.get("")
async def read_selection(model: str = Query(min_length=1, max_length=128),
                         session: str = Query(default="", max_length=256),
                         principal: ApiPrincipal = Depends(require_api_principal)):
    scope = _scope(principal, model, session)
    doc = await get_db()["reasoning_preferences"].find_one(scope, {"level": 1})
    return {"level": doc["level"] if doc else None}


@router.put("")
async def save_selection(payload: Selection, principal: ApiPrincipal = Depends(require_api_principal)):
    scope = _scope(principal, payload.model, payload.session)
    operation = "$setOnInsert" if payload.initialize else "$set"
    await get_db()["reasoning_preferences"].update_one(scope, {operation: {"level": payload.level}}, upsert=True)
    return {"success": True}
