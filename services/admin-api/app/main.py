from fastapi import FastAPI
from fastapi.exception_handlers import http_exception_handler
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pathlib import Path
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.requests import Request

from app.api.error_locale import localize_detail

from app.api.router import api_router
from app.core.config import settings
from app.core.db import close_db, init_db
from app.core.product_edition import migrate_bootstrapped_community_organization
from app.repositories.model_repository import ensure_indexes as ensure_model_indexes
from app.repositories.model_group_repository import ensure_indexes as ensure_model_group_indexes
from app.api.routes.skills import ensure_indexes as ensure_skill_indexes
from app.api.routes.skill_lifecycle import ensure_indexes as ensure_skill_lifecycle_indexes
from app.api.routes.tools import ensure_indexes as ensure_tool_indexes
from app.api.routes.external_search import ensure_indexes as ensure_external_search_indexes
from app.api.routes.knowledge_documents import ensure_indexes as ensure_knowledge_document_indexes
from app.api.routes.knowledge_directories import ensure_indexes as ensure_knowledge_directory_indexes
from app.api.routes.knowledge_settings import ensure_indexes as ensure_knowledge_settings_indexes
from app.services.wiki_tree import ensure_indexes as ensure_wiki_tree_indexes
from app.services.wiki_read_state import ensure_indexes as ensure_wiki_read_indexes
from app.api.routes.page_collection import ensure_indexes as ensure_page_collection_indexes
from app.topic_admission.service import ensure_indexes as ensure_topic_admission_indexes
from app.services.admin_bootstrap import bootstrap_admin_user
from app.services.directory_bootstrap import bootstrap_directory
from app.connectors.repository import ensure_connector_indexes
from app.connectors.scheduler import start_connector_sync_scheduler, stop_connector_sync_scheduler
from app.services.organization_tools import repair_role_referenced_personal_tools
from app.system_audit import SystemAuditMiddleware, SystemAuditRepository
from app.product.extensions import get_admin_product_extension


def create_app() -> FastAPI:
    app = FastAPI(
        title="MOVO Admin API",
        version="0.1.0",
        description="Control plane API for MOVO admin backend",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.add_middleware(SystemAuditMiddleware)

    @app.exception_handler(StarletteHTTPException)
    async def localized_http_error(request: Request, exc: StarletteHTTPException):
        detail = localize_detail(exc.detail, exc.status_code, request.headers.get("accept-language"))
        if detail == exc.detail:
            return await http_exception_handler(request, exc)
        translated = StarletteHTTPException(status_code=exc.status_code, detail=detail, headers=exc.headers)
        return await http_exception_handler(request, translated)

    @app.get("/health", tags=["system"])
    async def health() -> dict[str, str]:
        return {"status": "ok", "service": "movo-admin-api"}

    @app.on_event("startup")
    async def on_startup() -> None:
        init_db()
        await bootstrap_admin_user()
        if get_admin_product_extension().edition == "community":
            await migrate_bootstrapped_community_organization()
        await bootstrap_directory()
        await ensure_connector_indexes()
        start_connector_sync_scheduler()
        await SystemAuditRepository().ensure_indexes()
        await ensure_model_indexes()
        await ensure_model_group_indexes()
        await ensure_skill_indexes()
        await ensure_skill_lifecycle_indexes()
        await ensure_tool_indexes()
        await repair_role_referenced_personal_tools()
        await ensure_external_search_indexes()
        await ensure_page_collection_indexes()
        await ensure_topic_admission_indexes()
        await ensure_knowledge_settings_indexes()
        await ensure_knowledge_document_indexes()
        await ensure_wiki_tree_indexes()
        await ensure_wiki_read_indexes()
        from app.services.usage_store import ensure_usage_indexes
        await ensure_usage_indexes()
        await ensure_knowledge_directory_indexes()
        for callback in get_admin_product_extension().startup:
            result = callback()
            if hasattr(result, "__await__"):
                await result


    @app.on_event("shutdown")
    async def on_shutdown() -> None:
        await stop_connector_sync_scheduler()
        for callback in get_admin_product_extension().shutdown:
            result = callback()
            if hasattr(result, "__await__"):
                await result
        close_db()

    app.include_router(api_router, prefix="/api")
    for extension_router in get_admin_product_extension().routers:
        app.include_router(extension_router, prefix="/api")
    static_dir = Path(settings.admin_static_dir).expanduser().resolve()
    static_dir.mkdir(parents=True, exist_ok=True)
    app.mount("/static", StaticFiles(directory=str(static_dir)), name="static")
    return app


app = create_app()
