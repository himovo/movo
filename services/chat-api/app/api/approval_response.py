"""Translate only durable approval outcomes at the MOVO HTTP boundary."""

from fastapi import HTTPException
from fastapi.responses import JSONResponse


def _approval_detail(exc: HTTPException) -> dict:
    detail = exc.detail
    if exc.status_code != 409 or not isinstance(detail, dict) or not detail.get("instanceId"):
        raise exc
    return detail


def chat_approval_response(exc: HTTPException, preference: str | None) -> JSONResponse:
    detail = _approval_detail(exc)
    if preference != "accepted" or detail.get("code") != "automation_pending":
        raise exc
    return JSONResponse(status_code=202, content={"detail": detail})
