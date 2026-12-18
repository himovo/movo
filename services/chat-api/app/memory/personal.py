from datetime import datetime, timezone
from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError
from .digest import identity, revise, summary


class Personal:
    def __init__(self, db, tenant, user):
        self.db = db
        self.rows = db.personal_memory
        self.scope = {"_id": identity(tenant, user), "main_id": tenant, "user_id": user}

    async def active(self):
        return await self.rows.find_one({**self.scope, "enabled": True}) or {}

    async def read(self):
        return await self.rows.find_one(self.scope) or {
            **self.scope, "enabled": False, "version": 0, "items": [],
        }

    async def commit(self, state):
        version = state["version"]
        state["version"] += 1
        try:
            result = await self.rows.replace_one({**self.scope, "version": version}, state, upsert=version == 0)
        except DuplicateKeyError:
            raise HTTPException(409, "Concurrent memory update")
        if not result.matched_count and not result.upserted_id:
            raise HTTPException(409, "Concurrent memory update")
        return state

    async def change(self, version, action, *, content=""):
        state = await self.read()
        if state["version"] != version:
            raise HTTPException(409, "Memory changed. Refresh and retry.")
        now = datetime.now(timezone.utc).timestamp()
        if action in ("enable", "disable"):
            state["enabled"] = action == "enable"
        elif action == "clear":
            state["items"] = []
            state.pop("learned", None)
            state.pop("organized", None)
        elif action == "summary":
            rows = revise(state["items"], content)
            if not rows or len(rows) > 300 or any(len(x["content"]) > 2400 for x in rows):
                raise HTTPException(422, "Invalid memory summary")
            state["items"] = rows
        else:
            raise HTTPException(422, "Invalid action")
        state["changed_at"] = now
        return await self.commit(state)


def view(state):
    return {"enabled": state["enabled"], "version": state["version"], "summary": summary(state)}
