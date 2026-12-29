import re
from typing import Any


def duplicate_filename_query(
    main_id: str, original_filename: str, directory_id: str, document_scope: str,
    owner_user_id: str, resource_id: str,
) -> dict[str, Any]:
    duplicate_query: dict[str, Any] = {
        "main_id": main_id,
        "original_filename": {"$regex": f"^{re.escape(original_filename)}$", "$options": "i"},
        "deleted_at": None,
    }
    if document_scope == "personal":
        duplicate_query.update({
            "scope": "personal", "owner_user_id": str(owner_user_id or ""),
            "resource_id": str(resource_id or ""),
        })
    else:
        duplicate_query["$or"] = [{"scope": "organization"}, {"scope": {"$exists": False}}]
        # Legacy root documents can have a missing or null directory.
        duplicate_query["knowledge_base_id"] = directory_id or {"$in": ["", None]}
    return duplicate_query
