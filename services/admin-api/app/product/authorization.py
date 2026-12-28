"""Admin access contract shared by the built-in and product policies."""

from fastapi import HTTPException, Request
from app.product.extensions import get_admin_product_extension

VIEWER = ["skills", "tools", "models", "knowledge/documents", "knowledge/wiki", "knowledge/graph"]


def deny():
    raise HTTPException(403, "admin_access_denied")


def community_admin(user):
    return bool(
        user.get("is_protected")
        or user.get("role_name")
        in {
            "admin",
            "Organization Admin",
            "Platform Admin",
            "\u7ec4\u7ec7\u7ba1\u7406\u5458",
            "\u5e73\u53f0\u7ba1\u7406\u5458",
        }
    )


def profile(user):
    if "_access" in user:
        return user["_access"]
    return {"full": community_admin(user), "permissions": [m + ".view" for m in VIEWER]}


async def authorize(request: Request, user: dict):
    extension = get_admin_product_extension()
    if extension.admin_authorization:
        await extension.admin_authorization(request, user)
    elif extension.edition != "community":
        deny()
    elif not community_admin(user):
        path = request.url.path.removeprefix("/api/").rstrip("/")
        if path.startswith("auth/") or path == "access/me":
            return
        if (
            request.method != "GET"
            or not any(path == p or path.startswith(p + "/") for p in (*VIEWER, "knowledge/directories"))
            or path.endswith(("/content", "/preview"))
        ):
            deny()


def scoped(user, kind, query, key="_id"):
    ids = user.get("_limits", {}).get(kind)
    if ids is None:
        return query
    return {"$and": [query, {key: {"$in": list(ids)}}]}


def visible(user, kind, rows):
    ids = user.get("_limits", {}).get(kind)
    return rows if ids is None else [row for row in rows if row["_id"] in ids]


def require_target(user, kind, identity):
    ids = user.get("_limits", {}).get(kind)
    if ids is not None and str(identity or "") not in {str(x) for x in ids}:
        deny()
