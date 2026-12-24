"""Read-only capability, model, knowledge, and sandbox analytics endpoint."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_current_admin_user
from app.core.db import get_db
from app.core.report_capacity import report_slot
from app.services.capability_analytics import load_capability_analytics
from app.services.token_audit import permissions

router = APIRouter()


@router.get("/capabilities", dependencies=[Depends(report_slot)])
async def get_capability_analytics(
    days: int = Query(default=7, ge=1, le=365),
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    access = permissions(current_user)
    main_id = str(current_user.get("main_id") or "default")
    return await load_capability_analytics(
        get_db(),
        main_id,
        days,
        show_cost=bool(access.get("cost", True)),
    )
