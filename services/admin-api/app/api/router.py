from fastapi import APIRouter

from app.api.routes import analytics, auth, connectors, dashboard, deployment_status, directory, directory_import, directory_scope, dsh_plugins, external_search, invite_history, invite_members, knowledge_directories, knowledge_documents, knowledge_settings, knowledge_source_settings, models, offline_packages, organizations, page_collection, personal_knowledge_internal, position_roles, presentation_settings, sandbox_images, sandbox_settings, setup, shortcut_settings, skill_lifecycle, skill_preparation_records, skills, system, system_audit, tools, traffic_allocations, topic_admission
from app.api.routes import capability_analytics, skill_tags
from app.api.routes import knowledge_rebuild
from app.api.routes import knowledge_wiki
from app.api.routes import knowledge_usage
from app.api.routes import knowledge_graph
from app.api.routes import knowledge_wiki_tree

api_router = APIRouter()
api_router.include_router(knowledge_usage.router, prefix="/knowledge/usage", tags=["knowledge-usage"])
api_router.include_router(system.router, tags=["system"])
api_router.include_router(deployment_status.router, prefix="/deployment", tags=["deployment"])
api_router.include_router(offline_packages.router, prefix="/offline-packages", tags=["offline-packages"])
api_router.include_router(sandbox_images.router, prefix="/sandbox-images", tags=["sandbox-images"])
api_router.include_router(setup.router, prefix="/setup", tags=["setup"])
api_router.include_router(auth.router, prefix="/auth", tags=["auth"])
api_router.include_router(dashboard.router, prefix="/dashboard", tags=["dashboard"])
api_router.include_router(organizations.router, prefix="/organizations", tags=["organizations"])
api_router.include_router(connectors.router, prefix="/connectors", tags=["connectors"])
api_router.include_router(directory.router, prefix="/directory", tags=["directory"])
api_router.include_router(directory_import.router, prefix="/directory", tags=["directory"])
api_router.include_router(directory_scope.router, prefix="/directory", tags=["directory"])
api_router.include_router(invite_history.router, prefix="/directory", tags=["directory"])
api_router.include_router(invite_members.router, prefix="/directory", tags=["directory"])
api_router.include_router(position_roles.router, prefix="/position-roles", tags=["position-roles"])
api_router.include_router(system_audit.router, prefix="/system-audit", tags=["system-audit"])
api_router.include_router(models.router, prefix="/models", tags=["models"])
api_router.include_router(knowledge_directories.router, prefix="/knowledge/directories", tags=["knowledge-directories"])
api_router.include_router(knowledge_documents.router, prefix="/knowledge/documents", tags=["knowledge-documents"])
api_router.include_router(knowledge_rebuild.router, prefix="/knowledge/documents", tags=["knowledge-documents"])
api_router.include_router(knowledge_wiki.router, prefix="/knowledge/wiki", tags=["knowledge-wiki"])
api_router.include_router(knowledge_graph.router, prefix="/knowledge/graph", tags=["knowledge-graph"])
api_router.include_router(knowledge_wiki_tree.router, prefix="/knowledge/wiki/tree", tags=["knowledge-wiki"])
api_router.include_router(knowledge_settings.router, prefix="/settings/knowledge", tags=["knowledge-settings"])
api_router.include_router(knowledge_source_settings.router, prefix="/settings/knowledge", tags=["knowledge-source-settings"])
api_router.include_router(personal_knowledge_internal.router, prefix="/internal/personal-knowledge", tags=["personal-knowledge-internal"])
api_router.include_router(analytics.router, prefix="/analytics", tags=["analytics"])
api_router.include_router(capability_analytics.router, prefix="/analytics", tags=["analytics"])
api_router.include_router(traffic_allocations.router, prefix="/traffic-allocations", tags=["traffic-allocations"])
api_router.include_router(skill_tags.router, prefix="/skills", tags=["skills"])
api_router.include_router(skills.router, prefix="/skills", tags=["skills"])
api_router.include_router(skill_preparation_records.router, prefix="/skills", tags=["skills"])
api_router.include_router(dsh_plugins.router, prefix="/dsh-plugins", tags=["dsh-plugins"])
api_router.include_router(skill_lifecycle.router, prefix="/skills", tags=["skills"])
api_router.include_router(tools.router, prefix="/tools", tags=["tools"])
api_router.include_router(external_search.router, prefix="/settings/external-search", tags=["external-search"])
api_router.include_router(page_collection.router, prefix="/settings/page-collection", tags=["page-collection"])
api_router.include_router(presentation_settings.router, prefix="/settings/presentation", tags=["presentation-settings"])
api_router.include_router(shortcut_settings.router, prefix="/settings/shortcuts", tags=["shortcut-settings"])
api_router.include_router(topic_admission.router, prefix="/settings/topic-admission", tags=["topic-admission"])
api_router.include_router(sandbox_settings.router, prefix="/settings/sandbox", tags=["sandbox-settings"])
