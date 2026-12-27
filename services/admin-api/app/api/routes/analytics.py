from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.core.report_capacity import report_slot
from app.product.authorization import scoped
from app.api.deps import get_current_admin_user
from app.core.db import get_db
from app.repositories.directory_repository import DEPARTMENT_COLLECTION, USER_COLLECTION, USER_ORG_REL_COLLECTION
from app.services.token_usage_analytics_helpers import (
    load_user_request_texts,
)
from app.services.token_usage_category import UsageCategory, category_filter, usage_category
from app.services.token_audit import call_tools, permissions, require, safe_text, visible_summary
from app.services.token_usage_chat_history import load_visible_turn
from app.services.directory_scope import department_user_ids

router = APIRouter()


def _escape_regex(text: str) -> dict[str, str]:
    return {"$regex": re.escape(text), "$options": "i"}


def _resolve_main_scope(current_user: dict[str, Any], requested_main_id: str) -> tuple[dict[str, Any], str]:
    own_main_id = str(current_user.get("main_id") or "default")
    request_main_id = str(requested_main_id or "").strip()

    # Scope token statistics to the signed-in organization.
    if request_main_id and request_main_id != own_main_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权限查看其他企业数据")

    return {"main_id": own_main_id}, own_main_id


def _normalize_utc_datetime(value: Any) -> datetime | None:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _format_utc_datetime(value: Any) -> str | None:
    normalized = _normalize_utc_datetime(value)
    if normalized is None:
        return None
    return normalized.isoformat().replace("+00:00", "Z")


@router.get("/token-usage", dependencies=[Depends(report_slot)])
async def list_token_usage(
    current_user: dict[str, Any] = Depends(get_current_admin_user),
    mainId: str = Query(default=""),
    departmentId: str = Query(default=""),
    userId: str = Query(default=""),
    modelName: str = Query(default=""),
    stage: str = Query(default=""),
    statusText: str = Query(default="", alias="status"),
    q: str = Query(default=""),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=20, ge=1, le=200),
    category: UsageCategory = "all",
    groupBy: str = Query(default="user_request"),
    sessionId: str = Query(default=""),
    userRequestId: str = Query(default=""),
    callId: str = "",
) -> dict[str, Any]:
    access = permissions(current_user)
    grouped = groupBy in {"user_request", "session"}
    if not grouped:
        require(access, "calls")
    db = get_db()
    usage_coll = db.token_usage_logs
    user_coll = db[USER_COLLECTION]
    user_org_rel_coll = db[USER_ORG_REL_COLLECTION]
    dept_coll = db[DEPARTMENT_COLLECTION]

    scope_match, resolved_main_id = _resolve_main_scope(current_user, mainId)

    match: dict[str, Any] = {**scope_match, **category_filter(category)}
    if modelName.strip():
        match["model_name"] = modelName.strip()
    if userId.strip():
        match["user_id"] = userId.strip()
    if stage.strip():
        match["stage"] = stage.strip()
    requested_status = statusText.strip()

    if callId.strip():
        match["request_id"] = callId.strip()
    session_id_val = sessionId.strip()
    if session_id_val:
        match["session_id"] = session_id_val
    user_request_id_val = userRequestId.strip()
    if user_request_id_val:
        match["user_request_id"] = user_request_id_val

    department_id = departmentId.strip()
    if department_id:
        allowed_user_ids = await department_user_ids(db, resolved_main_id, department_id)
        match["user_id"] = {"$in": [userId.strip()] if userId.strip() in allowed_user_ids else []} if userId.strip() else {"$in": allowed_user_ids}

    match = scoped(current_user, "detail", match, "user_id")
    if "detail" in current_user.get("_limits", {}) and current_user["_limits"]["detail"] is not None:
        scope_match = scoped(current_user, "detail", scope_match, "user_id")
    keyword = q.strip()
    if keyword:
        from app.services.token_question_search import question_keys

        regex = _escape_regex(keyword)
        terms = [{key: regex} for key in ("model_name", "stage", "status", "request_id", "trace_id", "user_request_id")]
        if access["content"] and category != "other":
            keys = await question_keys(db, resolved_main_id, regex)
            terms.append({"user_request_id": {"$in": keys}})
        match = {"$and": [match, {"$or": terms}]}

    from app.services.token_report import report
    from app.product.extensions import get_admin_product_extension

    reader = get_admin_product_extension().token_report_reader
    cached = None
    if reader and current_user.get("_limits", {}).get("detail") is None and grouped and match == scope_match and not requested_status:
        cached = await reader(db, resolved_main_id, offset, limit)
    rows, total, summary = cached or await report(
        db, match, grouped, requested_status, resolved_main_id, offset, limit)

    user_ids = list({str(row.get("user_id") or "").strip() for row in rows if str(row.get("user_id") or "").strip()})
    user_oid_map = {uid: ObjectId(uid) for uid in user_ids if ObjectId.is_valid(uid)}
    user_docs = []
    if user_oid_map:
        user_docs = await user_coll.find({"_id": {"$in": list(user_oid_map.values())}}).to_list(length=20000)
    user_map: dict[str, dict[str, Any]] = {str(doc.get("_id")): doc for doc in user_docs}

    rel_rows = await user_org_rel_coll.find({"user_id": {"$in": user_ids}}).to_list(length=50000) if user_ids else []
    rel_map: dict[tuple[str, str], str] = {}
    dept_ids = set[str]()
    for rel in rel_rows:
        rel_user_id = str(rel.get("user_id") or "")
        rel_main_id = str(rel.get("main_id") or "")
        rel_org_id = str(rel.get("org_id") or "")
        if not rel_user_id or not rel_org_id:
            continue
        dept_ids.add(rel_org_id)
        key = (rel_user_id, rel_main_id)
        if key not in rel_map:
            rel_map[key] = rel_org_id

    dept_oid_map = {dept_id: ObjectId(dept_id) for dept_id in dept_ids if ObjectId.is_valid(dept_id)}
    dept_docs = []
    if dept_oid_map:
        dept_docs = await dept_coll.find({"_id": {"$in": list(dept_oid_map.values())}}, {"name": 1}).to_list(length=50000)
    dept_map = {str(doc.get("_id")): str(doc.get("name") or "") for doc in dept_docs}

    request_texts = await load_user_request_texts(rows, resolved_main_id) if grouped and access["content"] else {}
    tools = await call_tools(db, resolved_main_id, rows) if not grouped and access["execution"] else {}

    items: list[dict[str, Any]] = []
    for row in rows:
        row_user_id = str(row.get("user_id") or "")
        row_main_id = str(row.get("main_id") or "")
        user_doc = user_map.get(row_user_id, {})
        user_name = (
            str(user_doc.get("name") or "")
            or str(user_doc.get("login_name") or "")
            or str(user_doc.get("mobile") or "")
            or f"用户 {row_user_id[-6:]}" if row_user_id else "未知用户"
        )
        dept_id = rel_map.get((row_user_id, row_main_id), "")
        dept_name = dept_map.get(dept_id, "未分配部门") if dept_id else "未分配部门"
        created_at = row.get("created_at")
        start_time = int(row.get("start_time") or 0)
        end_time = int(row.get("end_time") or 0)
        duration_ms = max(0, end_time - start_time) if start_time and end_time else 0
        user_request_id = str(row.get("user_request_id") or "").strip()
        title = safe_text(request_texts.get(user_request_id, ""))
        items.append(
            {
                "requestId": str(row.get("request_id") or ""),
                "userRequestId": user_request_id,
                "mainId": row_main_id,
                "mainName": row_main_id or "默认企业",
                "userName": user_name,
                "departmentName": dept_name,
                "modelName": str(row.get("model_name") or ""),
                "stage": str(row.get("stage") or ""),
                "category": usage_category(row),
                "status": str(row.get("status") or ""),
                "requestTitle": title,
                "promptPreview": title,
                "tools": tools.get(row.get("request_id"), []),
                "callKind": row.get("call_kind", "") if not grouped and access["execution"] else "",
                "caption": safe_text(row.get("call_caption"))[:121]
                if not grouped and access["execution"] and access["content"] else "",
                "totalTokens": int(row.get("total_tokens") or 0),
                "promptTokens": int(row.get("prompt_tokens") or 0),
                "completionTokens": int(row.get("completion_tokens") or 0),
                "createdAt": _format_utc_datetime(created_at),
                "durationMs": duration_ms,
                "calls": int(row.get("calls") or 1),
                "sessionId": str(row.get("session_id") or ""),
            }
        )

    enterprises = [resolved_main_id] if total else []
    if not total and (match != scope_match or requested_status):
        if await usage_coll.find_one(scope_match, {"_id": 1}):
            enterprises = [resolved_main_id]
    models = summary.get("_modelOptions")
    if models is not None:
        summary = {k: v for k, v in summary.items() if k != "_modelOptions"}
    else:
        models = sorted(str(item) for item in await usage_coll.distinct("model_name", scope_match)
                        if str(item or "").strip())[:200]
    statuses = ["completed", "user_cancelled", "runtime_error", "network_error"]

    return {
        "summary": visible_summary(summary, access),
        "permissions": access,
        "items": items,
        "offset": offset,
        "limit": limit,
        "total": total,
        "hasMore": offset + len(items) < total,
        "filterOptions": {
            "enterprises": [{"label": item, "value": item} for item in enterprises],
            "departments": [],
            "users": [],
            "models": [{"label": item, "value": item} for item in models],
            "stages": [],
            "statuses": [{"label": item, "value": item} for item in statuses],
        },
    }


@router.get("/token-usage/{request_id}")
async def get_token_usage_detail(
    request_id: str,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    access = permissions(current_user)
    require(access, "calls")
    row = await _authorized_call(request_id, current_user)
    return {"requestId": request_id, "stage": row.get("stage"), "status": row.get("status"),
            "modelName": row.get("model_name"), "totalTokens": row.get("total_tokens")}


async def _authorized_call(request_id: str, current_user: dict) -> dict:
    tenant = str(current_user.get("main_id") or "default")
    row = await get_db().token_usage_logs.find_one(
        scoped(current_user, "detail", {"main_id": tenant, "request_id": request_id}, "user_id"),
        {"request_payload": 0, "response_payload": 0, "prompt": 0},
    )
    if not row:
        raise HTTPException(404, "Request unavailable")
    return row


@router.get("/token-usage/{request_id}/chat-history")
async def get_session_chat_history(
    request_id: str,
    request: Request,
    current_user: dict[str, Any] = Depends(get_current_admin_user),
) -> dict[str, Any]:
    access = permissions(current_user)
    require(access, "content")
    row = await _authorized_call(request_id, current_user)
    data = await load_visible_turn(
        get_db(), row, row["main_id"], language=request.headers.get("accept-language") or "zh",
        allow_estimate=False,
    )
    return {k: data[k] for k in ("messages", "match")}
