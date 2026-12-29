"""Authenticated control plane for an already running DSH task."""

from contextlib import contextmanager

from fastapi import APIRouter, Header, HTTPException, Path

from app.api.endpoints.dsh_chat import _identity, _require_desktop_preset_capability
from app.core.db import get_db
from app.core.quota_policy import QuotaExceededError, assert_quota_available
from app.dsh_runtime.application import dsh_runtime_application as runtime
from app.dsh_runtime.bindings import KernelBindingRepository
from app.dsh_runtime.errors import DshRuntimeError, SteeringRejected
from app.dsh_runtime.steering.access import Conflict, target
from app.dsh_runtime.steering.contracts import Command, DesktopAdmission, capability as feature, enabled, guard_capabilities
from app.dsh_runtime.steering.gateway import dispatch
from app.dsh_runtime.steering.approval import with_approval
from app.dsh_runtime.steering.resources import LimitExceeded, admit
from app.dsh_runtime.steering.service import execute
from app.governance.topic_admission import TopicAdmissionDenied

router = APIRouter(tags=["task-steering"])
ROOT = "/chat/messages/{message_id}/steering"
ITEM = ROOT + "/{steering_id}"
ID = Path(pattern=r"^[a-zA-Z0-9_-]{1,128}$")


@contextmanager
def guarded(*, settling=False):
    if not settling and not enabled():
        raise HTTPException(404, detail={"code": "steering_disabled"})
    try:
        yield
    except SteeringRejected as exc:
        raise HTTPException(exc.status, detail={"code": exc.code}) from exc
    except TopicAdmissionDenied as exc:
        raise HTTPException(403, detail={"code": "topic_admission_denied"}) from exc
    except PermissionError as exc:
        raise HTTPException(403, detail={"code": "steering_denied"}) from exc
    except LookupError as exc:
        raise HTTPException(404, detail={"code": "session_not_found"}) from exc
    except Conflict as exc:
        raise HTTPException(409, detail={"code": str(exc)}) from exc
    except LimitExceeded as exc:
        raise HTTPException(413, detail={"code": str(exc)}) from exc
    except QuotaExceededError as exc:
        raise HTTPException(402, detail={"code": "quota_exceeded"}) from exc
    except ValueError as exc:
        raise HTTPException(400, detail={"code": "invalid_steering"}) from exc
    except DshRuntimeError as exc:
        raise HTTPException(503, detail={"code": "steering_status_unknown"}) from exc


@router.get(ROOT)
async def capability(message_id: str, session_id: str, request_id: str | None = None,
                     authorization: str | None = Header(default=None)):
    if not request_id and not enabled():
        return {"enabled": False}
    with guarded(settling=bool(request_id)):
        tenant, user, _ = await _identity(authorization)
        binding = await target(get_db(), tenant, user, session_id, message_id,
                               new_input=not request_id, receipt=bool(request_id))
        params = {"run_id": message_id, "generation": message_id}
        if request_id:
            params["request_id"] = request_id
        response = await dispatch(runtime.steering_gateway, binding, "GET", params)
        await with_approval(response, get_db(), binding, user, message_id)
        return {**response, "generation": message_id, "files_enabled": feature("FILES"),
                "approval_enabled": feature("APPROVAL")}


async def submit(method, message_id, command, authorization, steering_id=None):
    with guarded(settling=method == "DELETE"):
        identity = await _identity(authorization)
        return await execute(runtime, get_db(), identity, method, message_id, command, steering_id)


@router.post(ROOT, status_code=202)
async def create(message_id: str, command: Command, authorization: str | None = Header(default=None)):
    return await submit("POST", message_id, command, authorization)


@router.patch(ITEM)
async def update(message_id: str, command: Command, steering_id: str = ID,
                 authorization: str | None = Header(default=None)):
    return await submit("PATCH", message_id, command, authorization, steering_id)


@router.delete(ITEM)
async def remove(message_id: str, command: Command, steering_id: str = ID,
                 authorization: str | None = Header(default=None)):
    return await submit("DELETE", message_id, command, authorization, steering_id)


@router.post("/desktop/dsh/sessions/{kernel_session_id}/turns/steering-admission")
async def desktop_admission(kernel_session_id: str, command: DesktopAdmission,
                            authorization: str | None = Header(default=None)):
    if command.method not in {"GET", "DELETE"} and not feature("DESKTOP"):
        raise HTTPException(403, detail={"code": "desktop_steering_disabled"})
    with guarded(settling=command.method in {"GET", "DELETE"}):
        tenant, user, account = await _identity(authorization)
        db = get_db()
        source = await KernelBindingRepository(db).by_kernel_session(
            kernel_session_id, tenant_id=tenant, user_id=user,
        )
        if not source:
            raise LookupError("binding_missing")
        binding = await target(db, tenant, user, source["conversation_id"], command.message_id,
                               desktop=(kernel_session_id, command.device_id), new_input=command.method != "DELETE")
        await _require_desktop_preset_capability(tenant, user, binding.get("preset_id") or "code")
        data = {"prompt_suffix": "", "references": []}
        if command.method in {"POST", "PATCH"}:
            guard_capabilities(command.has_files, command.approval_action_id)
            await assert_quota_available(tenant, account)
            data = await admit(runtime, command, tenant, user)
        return {"code": 0, "data": data}
