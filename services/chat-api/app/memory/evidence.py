"""Admitted conversation evidence. Never replay tool arguments, files or hidden instructions."""
from datetime import timezone
from bson import ObjectId
from .learning import safe_line


def timestamp(row):
    return row["created_at"].replace(tzinfo=timezone.utc).timestamp()


def safe_text(value):
    if not isinstance(value, str):
        return ""
    return "\n".join(part for part in value.splitlines() if part.strip() and safe_line(part))


def outcome(events):
    allowed = {"failed", "completed", "cancelled", "error", "success", "denied"}
    return sorted({str(e.get("status")) for e in events or [] if isinstance(e, dict)
                   and str(e.get("status")) in allowed})


def scope(binding):
    return {"session_id": ObjectId(binding["conversation_id"]), "main_id": binding["tenant_id"],
            "user_id": binding["user_id"]}


async def history(db, binding, after, through, *, epoch, work=False):
    """Only pair inputs with their finalized assistant, within the consent epoch."""
    query = {**scope(binding), "seq": {"$lte": through}, "runtime_owner": "dsh",
             "role": {"$in": ["user", "assistant"]}}
    projection = {"role": 1, "content": 1, "created_at": 1, "seq": 1,
                  "memory_admission": 1, "execution_events.status": 1, "steerings": 1}
    pending = None
    async for row in db.chat_messages.find(query, projection).sort("seq", 1):
        if row["role"] == "user":
            pending = row
            continue
        receipt = row.get("memory_admission")
        if not pending or not receipt or pending["seq"] + 1 != row["seq"]:
            continue
        branch = "extension" if work else "personal"
        if receipt.get("branches", {}).get(branch) != epoch:
            continue
        # Admission already checked the exact epoch. BSON dates truncate to milliseconds.
        if receipt["model"] != binding["model_instance_id"] or int(timestamp(pending) * 1000) < int(after * 1000):
            continue
        text = "\n".join(filter(None, [
            safe_text(pending["content"]),
            *(safe_text(item.get("text")) for item in row.get("steerings") or []
              if item.get("phase") == "incorporated"),
        ]))
        if not text:
            continue
        yield {"seq": row["seq"], "user": text, "at": timestamp(pending),
               "result": receipt["status"], "tools": outcome(row.get("execution_events")),
               **({} if work else {"assistant": safe_text(row.get("content"))})}


async def batches(rows, limit=16000):
    batch, used = [], 0
    async for row in rows:
        for offset in range(0, max(len(row["user"]), len(row.get("assistant", ""))), limit // 2):
            part = dict(row)
            for k in ("user", "assistant"):
                if k in part:
                    part[k] = part[k][offset:offset + limit // 2]
            size = len(part["user"]) + len(part.get("assistant", ""))
            if used + size > limit:
                yield batch
                batch, used = [], 0
            batch.append(part)
            used += size
    if batch:
        yield batch
