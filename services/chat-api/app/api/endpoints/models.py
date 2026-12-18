from __future__ import annotations

import json
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Header
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.core.tenant import resolve_main_id
from app.llm.configured_image_models import list_image_model_options
from app.llm.configured_models import (
    ModelConfigError,
    get_llm_client_by_model_id,
    list_model_options,
    list_chat_model_options,
    update_model_health,
)
from app.services.image_generation import generate_image_asset
from app.services.model_vision_probe import probe_model_vision
from app.llm.types import Message, Role
from app.api.principal import ApiPrincipal, require_api_principal
from .reasoning_preferences import router as preferences_router
from app.api.model_test_messages import model_test_config_error, model_test_failure, model_test_message
from app.product.extensions import get_product_extension

router = APIRouter(dependencies=[Depends(require_api_principal)])
router.include_router(preferences_router)


class ModelTestPayload(BaseModel):
    preview: dict | None = None
    prompt: str = Field(default="Reply in one sentence to test the current model connection.", max_length=500)
    main_id: str = Field(default="default")


class ImageModelTestPayload(BaseModel):
    prompt: str = Field(default="Generate a clean, futuristic cover background without text.", max_length=2000)
    main_id: str = Field(default="default")
    size: str | None = Field(default=None, max_length=40)


@router.get("/models/available")
async def available_models(
    main_id: str = Query(default="default"),
    capability: str = Query(default="chat"),
    principal: ApiPrincipal = Depends(require_api_principal),
) -> dict[str, Any]:
    resolved_main_id = (
        principal.main_id
        if isinstance(principal, ApiPrincipal) and principal.kind == "end_user"
        else resolve_main_id(main_id)
    )
    token = str(capability or "chat").strip() or "chat"
    if token == "chat":
        options = await list_chat_model_options(resolved_main_id)
    else:
        options = await list_model_options(resolved_main_id, capability=token)
    policy = get_product_extension().model_access_policy
    if policy is not None and isinstance(principal, ApiPrincipal) and principal.kind == "end_user":
        options = await policy.filter_options(
            main_id=resolved_main_id,
            user_id=principal.user_id,
            options=options,
            capability=token,
        )
    return {"code": 0, "data": options}


@router.get("/models/images/available")
async def available_image_models(
    main_id: str = Query(default="default"),
    principal: ApiPrincipal = Depends(require_api_principal),
) -> dict[str, Any]:
    resolved_main_id = (
        principal.main_id
        if isinstance(principal, ApiPrincipal) and principal.kind == "end_user"
        else resolve_main_id(main_id)
    )
    options = await list_image_model_options(resolved_main_id)
    policy = get_product_extension().model_access_policy
    if policy is not None and isinstance(principal, ApiPrincipal) and principal.kind == "end_user":
        options = await policy.filter_options(
            main_id=resolved_main_id,
            user_id=principal.user_id,
            options=options,
            capability="image_generation",
        )
    return {"code": 0, "data": options}


@router.post("/models/{model_id}/test/stream")
async def stream_model_test(model_id: str, payload: Optional[ModelTestPayload] = None, accept_language: str | None = Header(default=None),
                            principal: ApiPrincipal = Depends(require_api_principal)) -> StreamingResponse:
    preview = payload.preview if payload else None
    if preview is not None and (not isinstance(principal, ApiPrincipal) or principal.kind != "admin_service"):
        raise HTTPException(403, "admin_required")
    main_id = resolve_main_id((payload.main_id if payload else "") or "default")
    prompt = (payload.prompt if payload else "") or "Reply in one sentence to test the current model connection."

    async def event_stream():
        final_text = ""
        try:
            if preview is None:
                await update_model_health(model_id, main_id, "unknown", "")
            yield _sse({"type": "start", "message": model_test_message("connecting", accept_language)})
            client = await get_llm_client_by_model_id(
                model_id,
                main_id=main_id,
                streaming=True,
                **({"reasoning_preview": preview} if preview is not None else {}),
                intent="chat",
                stage="model_connectivity_test",
                output_spec={"main_id": main_id, "model_id": model_id},
            )
            messages = [
                Message(role=Role.SYSTEM, content="You are a concise model connectivity test assistant."),
                Message(role=Role.USER, content=prompt),
            ]
            async for chunk in client.astream(messages):
                text = str(chunk.content or "")
                if text:
                    final_text += text
                    yield _sse({"type": "delta", "content": text})
            if preview is None:
                await update_model_health(model_id, main_id, "healthy", "")
            yield _sse({"type": "done", "message": final_text or model_test_message("connected", accept_language)})
        except ModelConfigError as exc:
            if preview is None:
                await update_model_health(model_id, main_id, "failed", str(exc))
            yield _sse({"type": "error", "message": model_test_config_error(exc, accept_language, "model_failed")})
        except Exception as exc:
            message = f"模型连接测试失败: {exc}"
            if preview is None:
                await update_model_health(model_id, main_id, "failed", message)
            yield _sse({"type": "error", "message": model_test_failure("model_failed", exc, accept_language)})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/models/{model_id}/test")
async def model_test(model_id: str, payload: Optional[ModelTestPayload] = None, accept_language: str | None = Header(default=None)) -> dict[str, Any]:
    main_id = resolve_main_id((payload.main_id if payload else "") or "default")
    prompt = (payload.prompt if payload else "") or "Reply in one sentence to test the current model connection."
    try:
        client = await get_llm_client_by_model_id(
            model_id,
            main_id=main_id,
            streaming=False,
            intent="chat",
            stage="model_connectivity_test",
            output_spec={"main_id": main_id, "model_id": model_id},
        )
        response = await client.ainvoke(
            [
                Message(role=Role.SYSTEM, content="You are a concise model connectivity test assistant."),
                Message(role=Role.USER, content=prompt),
            ],
        )
        await update_model_health(model_id, main_id, "healthy", "")
        return {"code": 0, "data": {"success": True, "status": "healthy", "message": str(response.content or "")}}
    except ModelConfigError as exc:
        await update_model_health(model_id, main_id, "failed", str(exc))
        return {"code": 0, "data": {"success": False, "status": "failed", "message": model_test_config_error(exc, accept_language, "model_failed")}}
    except Exception as exc:
        message = f"模型连接测试失败: {exc}"
        await update_model_health(model_id, main_id, "failed", message)
        return {"code": 0, "data": {"success": False, "status": "failed", "message": model_test_failure("model_failed", exc, accept_language)}}


@router.post("/models/{model_id}/test-image")
async def image_model_test(model_id: str, payload: Optional[ImageModelTestPayload] = None, accept_language: str | None = Header(default=None)) -> dict[str, Any]:
    main_id = resolve_main_id((payload.main_id if payload else "") or "default")
    prompt = (payload.prompt if payload else "") or "Generate a clean, futuristic cover background without text."
    size = (payload.size if payload else None) or None
    try:
        result = await generate_image_asset(
            prompt=prompt,
            user_id="admin_model_test",
            size=size,
            output_spec={"main_id": main_id, "image_model_id": model_id},
            file_prefix="model_test_image",
        )
        await update_model_health(model_id, main_id, "healthy", "")
        return {
            "code": 0,
            "data": {
                "success": True,
                "status": "healthy",
                "image_url": str(result.get("image_url") or ""),
                "object_path": str(result.get("object_path") or ""),
                "request_id": str(result.get("request_id") or ""),
                "model_source": str(result.get("model_source") or ""),
                "provider_type": str(result.get("provider_type") or ""),
                "runtime_kind": str(result.get("runtime_kind") or ""),
            },
        }
    except ModelConfigError as exc:
        await update_model_health(model_id, main_id, "failed", str(exc))
        return {"code": 0, "data": {"success": False, "status": "failed", "message": model_test_config_error(exc, accept_language, "image_failed")}}
    except Exception as exc:
        message = f"图片模型连接测试失败: {exc}"
        await update_model_health(model_id, main_id, "failed", message)
        return {"code": 0, "data": {"success": False, "status": "failed", "message": model_test_failure("image_failed", exc, accept_language)}}


@router.post("/models/{model_id}/test-vision")
async def model_vision_test(
    model_id: str,
    payload: Optional[ModelTestPayload] = None,
    principal: ApiPrincipal = Depends(require_api_principal),
) -> dict[str, Any]:
    if principal.kind != "admin_service":
        raise HTTPException(status_code=403, detail="Admin model testing is required")
    main_id = resolve_main_id((payload.main_id if payload else "") or "default")
    try:
        supported, answer = await probe_model_vision(model_id, main_id)
        return {"code": 0, "data": {"supported": supported, "answer": answer}}
    except Exception:
        # A failed image probe must not downgrade a successful text connectivity test.
        return {"code": 0, "data": {"supported": False, "answer": ""}}


def _sse(event: dict[str, object]) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
