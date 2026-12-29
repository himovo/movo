from app.services.knowledge_upload import duplicate_filename_query


def test_organization_duplicates_are_local_to_destination():
    query = duplicate_filename_query("tenant", "a.pdf", "nested", "organization", "", "")
    assert query["knowledge_base_id"] == "nested"
    assert query["main_id"] == "tenant"
    assert query["original_filename"] == {"$regex": r"^a\.pdf$", "$options": "i"}
    assert query["$or"] == [{"scope": "organization"}, {"scope": {"$exists": False}}]


def test_root_matches_legacy_root_only():
    query = duplicate_filename_query("tenant", "a.pdf", "", "organization", "", "")
    assert query["knowledge_base_id"] == {"$in": ["", None]}


def test_personal_duplicates_stay_resource_scoped():
    query = duplicate_filename_query("tenant", "a.pdf", "dir", "personal", "user", "resource")
    assert "knowledge_base_id" not in query
    assert query["owner_user_id"] == "user"
    assert query["resource_id"] == "resource"


def test_concurrent_folder_creation_returns_conflict(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock

    import pytest
    from fastapi import HTTPException
    from pymongo.errors import DuplicateKeyError
    from app.api.routes import knowledge_directories as routes

    collection = AsyncMock()
    collection.find_one.return_value = None
    collection.insert_one.side_effect = DuplicateKeyError("concurrent insert")
    monkeypatch.setattr(routes, "get_db", lambda: {routes.KNOWLEDGE_DIR_COLLECTION: collection})
    with pytest.raises(HTTPException) as error:
        asyncio.run(routes.create_directory(routes.DirectoryCreatePayload(name="Docs"), {"main_id": "tenant"}))
    assert error.value.status_code == 409
