from fastapi import FastAPI, HTTPException
from fastapi.exception_handlers import http_exception_handler
from fastapi.middleware.cors import CORSMiddleware
import asyncio
import logging
import os
import sys
import time
import uuid
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.requests import Request

from app.api.error_locale import localize_detail

from app.core.db import close_db, get_db, init_db
from app.core.config import get_settings
from app.infrastructure.observability.config import configure_logging
from app.infrastructure.observability.spans import log_span
from app.infrastructure.request_context import merge_request_context, reset_request_context
from app.infrastructure.runtime_services import action_receipt_store, token_usage_dispatcher
from pymongo.errors import OperationFailure


def _ensure_utf8_stdio() -> None:
    # Some runtime shells default to ASCII and crash when logging Chinese text.
    os.environ.setdefault("PYTHONIOENCODING", "utf-8")
    for stream in (sys.stdout, sys.stderr):
        try:
            if hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


_ensure_utf8_stdio()

settings = get_settings()
configure_logging(settings)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="MOVO Backend",
    description="API for Multi-Agent Platform",
    version="0.1.0"
)


@app.exception_handler(StarletteHTTPException)
async def localized_http_error(request: Request, exc: StarletteHTTPException):
    detail = localize_detail(exc.detail, exc.status_code, request.headers.get("accept-language"))
    if detail == exc.detail:
        return await http_exception_handler(request, exc)
    translated = StarletteHTTPException(status_code=exc.status_code, detail=detail, headers=exc.headers)
    return await http_exception_handler(request, translated)

_receipt_gc_task: asyncio.Task | None = None
_skill_environment_task: asyncio.Task | None = None
_plugin_compatibility_task: asyncio.Task | None = None
_task_cleanup_task: asyncio.Task | None = None

origins = settings.allowed_origins_list()

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.middleware("http")
async def request_logging_middleware(request, call_next):
    http_request_id = request.headers.get("X-Request-ID") or f"http_{uuid.uuid4().hex[:12]}"
    started_at = time.monotonic()
    previous_context = merge_request_context(
        {
            "http_request_id": http_request_id,
            "method": request.method,
            "path": request.url.path,
            "user_agent": (request.headers.get("user-agent") or "")[:512],
            "client_hint": (request.headers.get("x-movo-client") or "")[:64],
        }
    )
    logger.info(
        "http request started",
        extra={
            "event": "http.request_started",
            "http_request_id": http_request_id,
            "method": request.method,
            "path": request.url.path,
            "client_ip": request.client.host if request.client else "",
        },
    )
    try:
        async with log_span("http.request", method=request.method, path=request.url.path):
            response = await call_next(request)
        duration_ms = int((time.monotonic() - started_at) * 1000)
        response.headers["X-Request-ID"] = http_request_id
        logger.info(
            "http request completed",
            extra={
                "event": "http.request_completed",
                "http_request_id": http_request_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": duration_ms,
            },
        )
        return response
    except Exception:
        duration_ms = int((time.monotonic() - started_at) * 1000)
        logger.exception(
            "http request failed",
            extra={
                "event": "http.request_failed",
                "http_request_id": http_request_id,
                "method": request.method,
                "path": request.url.path,
                "duration_ms": duration_ms,
            },
        )
        raise
    finally:
        reset_request_context(previous_context)

from app.api.endpoints import (
    auth,
    context_usage,
    image_edits,
    dsh_chat,
    steering,
    chat_file_preview,
    desktop_release,
    user_questions,
    desktop_question_answers,
    dsh_plugins,
    dsh_plugin_ui,
    dsh_plugin_archives,
    dsh_skill_bundles,
    debug,
    documents,
    dsh_model_gateway,
    dsh_tool_gateway,
    external_tools,
    knowledge_sources,
    knowledge_source_config,
    models,
    projects,
    product,
    quota,
    scheduled_tasks,
    shortcuts,
    sessions,
    site_profiles,
    skills,
    skill_package_install,
    skill_lifecycle,
    skill_updates,
    skill_share_direct,
    skill_shares,
    session_shares,
    session_snapshots,
    session_live,
    sandbox_audit_internal,
    resource_feedback,
    personal_knowledge,
    sso_connectors,
    token_usage,
    videos,
)
from app.dsh_runtime.steering.revalidate import router as steering_claim_router
from app.services.videos import worker as video_worker
from app.scheduled_tasks import scheduled_task_scheduler
from app.governance.suspensions import suspension_service

app.include_router(dsh_chat.router, prefix="/api")
app.include_router(steering.router, prefix="/api")
app.include_router(chat_file_preview.router, prefix="/api")
app.include_router(desktop_release.router, prefix="/api")
app.include_router(user_questions.router, prefix="/api")
app.include_router(desktop_question_answers.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(sso_connectors.router, prefix="/api")
app.include_router(debug.router, prefix="/api")
app.include_router(documents.router, prefix="/api")
from app.api.endpoints import conversation_groups, knowledge_references
app.include_router(knowledge_references.router, prefix="/api")
app.include_router(conversation_groups.router, prefix="/api")
app.include_router(knowledge_sources.router, prefix="/api")
app.include_router(knowledge_source_config.router, prefix="/api")
app.include_router(external_tools.router, prefix="/api")
app.include_router(videos.router, prefix="/api")
app.include_router(models.router, prefix="/api")
app.include_router(projects.router, prefix="/api")
app.include_router(product.router, prefix="/api")
app.include_router(sessions.router, prefix="/api")
app.include_router(skills.router, prefix="/api")
app.include_router(skill_package_install.router, prefix="/api")
app.include_router(dsh_plugins.router, prefix="/api")
app.include_router(dsh_plugin_ui.router)
app.include_router(dsh_plugin_archives.router)
app.include_router(skill_lifecycle.router, prefix="/api")
app.include_router(skill_updates.router, prefix="/api")
app.include_router(skill_share_direct.router, prefix="/api")
app.include_router(skill_shares.router, prefix="/api")
app.include_router(session_shares.router, prefix="/api")
app.include_router(session_snapshots.router, prefix="/api")
app.include_router(session_live.router, prefix="/api")
app.include_router(context_usage.router, prefix="/api")
app.include_router(image_edits.router, prefix="/api")
app.include_router(resource_feedback.router, prefix="/api")
app.include_router(personal_knowledge.router, prefix="/api")
app.include_router(site_profiles.router, prefix="/api")
app.include_router(token_usage.router, prefix="/api")
app.include_router(quota.router, prefix="/api")
app.include_router(scheduled_tasks.router, prefix="/api")
app.include_router(shortcuts.router, prefix="/api")
app.include_router(dsh_model_gateway.router)
app.include_router(steering_claim_router)
app.include_router(dsh_tool_gateway.internal_router)
app.include_router(sandbox_audit_internal.router)
app.include_router(dsh_skill_bundles.router)
app.include_router(dsh_tool_gateway.public_router, prefix="/api")

from app.product.extensions import get_product_extension

from app.memory.routes import router as memory_router
from app.memory import jobs as memory_jobs
app.include_router(memory_router, prefix="/api")

product_extension = get_product_extension()
for extension_router in product_extension.routers:
    app.include_router(extension_router, prefix="/api")

if settings.ENABLE_DEMO_ENDPOINTS:
    from app.api.endpoints import (
        mock_manufacturing,
        mock_sales_review,
        mock_store_audit,
        mock_store_diagnosis,
    )

    app.include_router(mock_manufacturing.router, prefix="/api")
    app.include_router(mock_sales_review.router, prefix="/api")
    app.include_router(mock_store_audit.router, prefix="/api")
    app.include_router(mock_store_diagnosis.router, prefix="/api")

async def _ensure_end_user_login_name_index(db) -> None:
    desired_key = {"main_id": 1, "login_name": 1}
    async for index in db.end_users.list_indexes():
        if index.get("key") == desired_key and index.get("unique") is True:
            logger.info(
                "reusing existing end_users login_name unique index",
                extra={
                    "event": "db.index.reused",
                    "collection": "end_users",
                    "index_name": index.get("name", ""),
                },
            )
            return
    try:
        await db.end_users.create_index(
            [("main_id", 1), ("login_name", 1)],
            unique=True,
            name="user_main_login_name_unique",
            partialFilterExpression={"login_name": {"$exists": True, "$type": "string"}},
        )
    except OperationFailure as exc:
        if getattr(exc, "code", None) == 85:
            logger.warning(
                "end_users login_name unique index already exists with different options; reusing it",
                extra={
                    "event": "db.index.reused_conflict",
                    "collection": "end_users",
                    "error": str(exc),
                },
            )
            return
        raise

@app.on_event("startup")
async def startup_event() -> None:
    global _receipt_gc_task, _skill_environment_task, _plugin_compatibility_task, _task_cleanup_task
    init_db()
    db = get_db()
    await db.sandbox_task_audits.create_index("cleanup_pending")
    # Keep session history list query fast: find by user_id and sort by updated_at desc.
    await db.chat_sessions.create_index([("user_id", 1), ("updated_at", -1)])
    await db.chat_sessions.create_index([("user_id", 1), ("updated_at", -1), ("_id", -1)])
    await db.chat_sessions.create_index([("user_id", 1), ("created_at", -1)])
    await db.chat_sessions.create_index([("main_id", 1), ("user_id", 1), ("updated_at", -1)])
    await db.chat_sessions.create_index([("main_id", 1), ("user_id", 1), ("updated_at", -1), ("_id", -1)])
    from app.dsh_runtime.conversation import ConversationRepository
    from app.dsh_runtime.conversation.participants_repository import SessionParticipantsRepository
    # Registers the share-token and per-session seq indexes; aborts startup with
    # a report when pre-existing rows duplicate (main_id, session_id, seq).
    await ConversationRepository(db).ensure_indexes()
    await SessionParticipantsRepository(db).ensure_indexes()
    await db.chat_messages.create_index([("main_id", 1), ("user_id", 1), ("session_id", 1), ("seq", 1)])
    await db.session_history_snapshots.create_index([("main_id", 1), ("token_hash", 1)], unique=True)
    await db.session_history_snapshots.create_index([("main_id", 1), ("owner_user_id", 1), ("session_id", 1)])
    await db.execution_logs.create_index([("main_id", 1), ("session_id", 1), ("message_id", 1)])
    await db.user_skills.create_index([("main_id", 1), ("user_id", 1), ("created_at", -1)])
    await db.user_skills.create_index(
        [("main_id", 1), ("user_id", 1), ("package_slug", 1)],
        unique=True,
        partialFilterExpression={"source_kind": "zip"},
        name="personal_zip_skill_slug",
    )
    await db.skill_packages.create_index([("main_id", 1), ("owner_scope", 1), ("owner_id", 1), ("digest", 1)])
    await db.skill_shares.create_index([("main_id", 1), ("token_hash", 1)], unique=True)
    await db.skill_shares.create_index([("main_id", 1), ("owner_user_id", 1), ("source_skill_id", 1), ("created_at", -1)])
    await db.skill_share_deliveries.create_index(
        [("main_id", 1), ("recipient_user_id", 1), ("status", 1), ("_id", -1)],
        name="skill_share_recipient_inbox",
    )
    await db.skill_share_deliveries.create_index(
        [("main_id", 1), ("sender_user_id", 1), ("source_skill_id", 1), ("recipient_user_id", 1), ("status", 1)],
        name="skill_share_sender_recipient",
    )
    await db.skill_releases.create_index([("main_id", 1), ("skill_id", 1), ("version", 1)], unique=True)
    await db.skill_distributions.create_index(
        [("main_id", 1), ("owner_user_id", 1), ("source_skill_id", 1), ("status", 1)], unique=True,
    )
    await db.skill_distribution_releases.create_index(
        [("main_id", 1), ("distribution_id", 1), ("digest", 1)], unique=True,
    )
    await db.skill_distribution_members.create_index(
        [("main_id", 1), ("distribution_id", 1), ("recipient_user_id", 1)], unique=True,
    )
    await db.skill_update_notifications.create_index(
        [("main_id", 1), ("recipient_user_id", 1), ("status", 1), ("created_at", -1)],
    )
    await db.resource_comments.create_index(
        [("main_id", 1), ("resource_type", 1), ("resource_id", 1), ("status", 1), ("created_at", 1)],
    )
    await db.resource_reactions.create_index(
        [("main_id", 1), ("resource_type", 1), ("resource_id", 1), ("user_id", 1), ("reaction", 1)], unique=True,
    )
    await db.resource_comment_reactions.create_index(
        [("main_id", 1), ("comment_id", 1), ("user_id", 1), ("reaction", 1)], unique=True,
    )
    await db.resource_feedback_notifications.create_index(
        [("main_id", 1), ("recipient_user_id", 1), ("status", 1), ("created_at", -1)],
    )
    await db.knowledge_resources.create_index(
        [("main_id", 1), ("owner_user_id", 1), ("directory_id", 1), ("deleted_at", 1), ("updated_at", -1)],
        name="personal_knowledge_owner_directory",
    )
    await db.personal_knowledge_directories.create_index(
        [("main_id", 1), ("owner_user_id", 1), ("parent_id", 1), ("name", 1)],
        name="personal_knowledge_directory_name",
    )
    await db.resource_grants.create_index(
        [("main_id", 1), ("resource_type", 1), ("resource_id", 1), ("recipient_user_id", 1)],
        unique=True, name="resource_grant_recipient",
    )
    await db.resource_grants.create_index(
        [("main_id", 1), ("resource_type", 1), ("recipient_user_id", 1), ("status", 1), ("updated_at", -1)],
        name="resource_grant_inbox",
    )
    await db.end_users.create_index([("main_id", 1), ("status", 1), ("_id", 1)], name="skill_share_member_page")
    await db.end_users.create_index([("main_id", 1), ("status", 1), ("name", 1)], name="skill_share_member_name")
    await db.end_users.create_index([("main_id", 1), ("status", 1), ("login_name", 1)], name="skill_share_member_login")
    await db.end_users.create_index([("main_id", 1), ("status", 1), ("email", 1)], name="skill_share_member_email")
    await db.end_users.create_index([("main_id", 1), ("status", 1), ("mobile", 1)], name="skill_share_member_mobile")
    await db.site_profiles.create_index([("main_id", 1), ("owner_user_id", 1), ("updated_at", -1)])
    await db.external_tools.create_index([("main_id", 1), ("updated_at", -1)])
    await db.external_tools.create_index([("main_id", 1), ("status", 1), ("type", 1)])
    await db.external_tools.create_index([("main_id", 1), ("scope", 1), ("owner_user_id", 1), ("updated_at", -1)])
    await db.project_memories.create_index([("main_id", 1), ("user_id", 1), ("project_id", 1), ("key", 1)])
    await db.desktop_projects.create_index([("main_id", 1), ("user_id", 1), ("workspace_id", 1)], unique=True)
    await db.desktop_projects.create_index([("main_id", 1), ("user_id", 1), ("updated_at", -1)])
    await db.token_usage_logs.create_index([("main_id", 1), ("user_id", 1), ("created_at", -1)])
    await db.token_usage_logs.create_index([("session_id", 1), ("created_at", -1)])
    await db.token_usage_logs.create_index([("trace_id", 1), ("created_at", -1)])
    await db.token_usage_logs.create_index([("user_request_id", 1), ("created_at", -1)])
    await db.token_usage_logs.create_index("request_id", unique=True)
    await db.token_usage_logs.create_index("settlement_due", sparse=True)
    await _ensure_end_user_login_name_index(db)
    await db.end_users.create_index(
        [("main_id", 1), ("password_login", 1)], unique=True,
        partialFilterExpression={"password_login": {"$type": "string"}},
        name="tenant_password_login_unique",
    )
    await db.end_user_sessions.create_index([("token_id", 1)], unique=True)
    await db.end_user_sessions.create_index([("main_id", 1), ("user_id", 1), ("status", 1), ("expires_at", -1)])
    await db.end_user_sessions.create_index([("expires_at", 1)], expireAfterSeconds=0)
    await db.end_user_login_challenges.create_index([("challenge_token", 1)], unique=True)
    await db.end_user_login_challenges.create_index([("expires_at", 1)], expireAfterSeconds=0)
    from app.connectors.store import ensure_runtime_connector_indexes
    from app.connectors.bot_supervisor import connector_bot_supervisor
    await ensure_runtime_connector_indexes()
    from app.dsh_runtime.application import dsh_runtime_application
    await dsh_runtime_application.start()
    await action_receipt_store.ensure_indexes()
    await suspension_service.store.ensure_indexes()
    await action_receipt_store.recover_stale_running()
    await action_receipt_store.reconcile_abandoned()
    await token_usage_dispatcher.start()
    await scheduled_task_scheduler.start()
    connector_bot_supervisor.start()
    for callback in product_extension.startup:
        result = callback()
        if asyncio.iscoroutine(result):
            await result
    await memory_jobs.start(db)
    app.state.video_workers = await video_worker.start(db)
    async def _receipt_gc_loop() -> None:
        while True:
            try:
                await action_receipt_store.recover_stale_running()
                await action_receipt_store.reconcile_abandoned()
            except Exception:
                pass
            await asyncio.sleep(60)
    _receipt_gc_task = asyncio.create_task(_receipt_gc_loop())
    from app.services.skill_packages.reconcile import monitor_installed_environments
    _skill_environment_task = asyncio.create_task(monitor_installed_environments())
    from app.dsh_runtime.plugin_management.revalidation import monitor_plugin_compatibility
    _plugin_compatibility_task = asyncio.create_task(monitor_plugin_compatibility())
    from app.execution_isolation.task_cleanup_monitor import monitor_task_cleanups
    _task_cleanup_task = asyncio.create_task(monitor_task_cleanups())
    settings = get_settings()
    logger.info(
        "application startup complete",
        extra={
            "event": "app.startup",
            "debug": settings.DEBUG,
            "use_azure": settings.USE_AZURE,
            "azure_deployment": settings.AZURE_DEPLOYMENT_NAME,
            "pipeline_mode": settings.PIPELINE_MODE,
        },
    )


@app.on_event("shutdown")
async def shutdown_event() -> None:
    from app.services.mcp_session_pool import close_mcp_pool
    workers = getattr(app.state, "video_workers", [])
    for worker in workers:
        worker.cancel()
    await asyncio.gather(*workers, return_exceptions=True)
    await memory_jobs.stop()
    await close_mcp_pool()
    global _receipt_gc_task, _skill_environment_task, _plugin_compatibility_task, _task_cleanup_task
    for callback in reversed(product_extension.shutdown):
        result = callback()
        if asyncio.iscoroutine(result):
            await result
    if _receipt_gc_task is not None:
        _receipt_gc_task.cancel()
        _receipt_gc_task = None
    if _skill_environment_task is not None:
        _skill_environment_task.cancel()
        _skill_environment_task = None
    if _plugin_compatibility_task is not None:
        _plugin_compatibility_task.cancel()
        _plugin_compatibility_task = None
    if _task_cleanup_task is not None:
        _task_cleanup_task.cancel()
        _task_cleanup_task = None
    await scheduled_task_scheduler.stop()
    from app.connectors.bot_supervisor import connector_bot_supervisor
    await connector_bot_supervisor.stop()
    await token_usage_dispatcher.stop()
    from app.dsh_runtime.application import dsh_runtime_application
    await dsh_runtime_application.stop()
    close_db()

@app.get("/health")
async def health_check():
    """Health check endpoint to verify backend status."""
    from app.dsh_runtime.application import dsh_runtime_application
    dsh_healthy = await dsh_runtime_application.probe_host()
    return {
        "status": "ok",
        "version": "0.1.0",
        "service": "MOVO Backend",
        "agent_kernel": "dsh",
        "dsh_host": "healthy" if dsh_healthy else "degraded",
    }


@app.get("/ready")
async def readiness_check():
    """Readiness requires the out-of-process DSH kernel used by every chat turn."""
    from app.dsh_runtime.application import dsh_runtime_application
    if not await dsh_runtime_application.probe_host():
        raise HTTPException(status_code=503, detail="DSH Runtime Host is unavailable")
    return {
        "status": "ready",
        "service": "MOVO Backend",
        "agent_kernel": "dsh",
        "dsh_host": "healthy",
    }

@app.get("/")
async def root():
    return {"message": "Welcome to MOVO Agent Platform API"}
