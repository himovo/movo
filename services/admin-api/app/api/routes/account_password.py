from datetime import datetime, timezone

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, SecretStr

from app.api.deps import get_current_admin_user
from app.core.db import get_db
from app.core.security import hash_password

router = APIRouter()


class ResetPassword(BaseModel):
    newPassword: SecretStr


@router.put("/accounts/{account_id}/password")
async def reset_password(account_id: str, payload: ResetPassword, current_user: dict = Depends(get_current_admin_user)):
    if not current_user.get("is_protected") or not ObjectId.is_valid(account_id):
        raise HTTPException(403, "admin_access_denied")
    target = ObjectId(account_id)
    if str(target) == str(current_user["_id"]):
        raise HTTPException(403, "protected_account")
    password = payload.newPassword.get_secret_value()
    if not 10 <= len(password) <= 128 or not password.strip():
        raise HTTPException(422, "invalid_password")
    digest, salt = hash_password(password)
    now = datetime.now(timezone.utc)
    result = await get_db().admin_accounts.update_one(
        {"_id": target, "main_id": current_user["main_id"], "is_protected": {"$ne": True}},
        {
            "$set": {"password_hash": digest, "password_salt": salt, "password_reset_at": now, "updated_at": now},
            "$inc": {"password_revision": 1},
        },
    )
    if not result.matched_count:
        raise HTTPException(404, "account_unavailable")
    return {"success": True}
