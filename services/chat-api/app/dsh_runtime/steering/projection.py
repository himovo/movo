"""Safe V3 projection. Pending text is private to the initiator's live stream."""

from hashlib import sha256
import json

PUBLIC_KEYS = frozenset({
    "steering_id", "phase", "revision", "native_seq", "text", "attachments",
    "references", "replaces", "generation", "run_id", "request_id",
})
PHASES = {"queued", "claimed", "incorporated", "withdrawn", "discarded", "failed", "unknown"}


def transition_key(session, data):
    identity = [session, *(data.get(key) for key in (
        "generation", "run_id", "steering_id", "revision", "phase", "native_seq",
    ))]
    return "steer:" + sha256(json.dumps(identity).encode()).hexdigest()


def project(data, message_id):
    phase = data.get("phase")
    if (data.get("run_id") != message_id or data.get("generation") != message_id
            or not data.get("steering_id") or phase not in PHASES):
        return None
    payload = {key: data[key] for key in PUBLIC_KEYS if key in data}
    payload["attachments"] = [
        {key: item[key] for key in ("filename", "content_type", "size") if key in item}
        for item in data.get("attachments") or [] if isinstance(item, dict)
    ]
    payload["references"] = [label for label in data.get("references") or [] if isinstance(label, str)]
    kind = "item.completed"
    if phase == "queued" and data.get("revision") == 1:
        kind = "item.started"
    elif phase in {"queued", "claimed", "unknown"}:
        kind = "item.updated"
    elif phase == "failed":
        kind = "item.failed"
    return kind, "steering", "steer:" + data["steering_id"], payload


def public_payload(payload, *, private=False):
    if payload.get("phase") == "incorporated" or (
            private and payload.get("phase") in {"queued", "claimed", "discarded", "failed"}):
        cleaned = {key: value for key, value in payload.items()
                   if key in PUBLIC_KEYS and isinstance(value, (str, int))}
        cleaned["attachments"] = [
            {key: value for key, value in item.items()
             if key in {"filename", "content_type", "size"} and isinstance(value, (str, int))}
            for item in payload.get("attachments") or [] if isinstance(item, dict)
        ]
        for key in ("references", "replaces"):
            cleaned[key] = [value for value in payload.get(key) or [] if isinstance(value, str)]
        return cleaned
    return {key: payload[key] for key in ("phase", "revision", "native_seq", "steering_id", "run_id") if key in payload and isinstance(payload[key], (str, int))}


def archive(events):
    """Persist only admitted content. Earlier versions keep their sequence and state."""
    if not any(row.get("item_kind") == "steering" for row in events):
        return events, []
    history, admitted = [], {}
    for row in events:
        if row.get("item_kind") == "steering":
            payload = public_payload(row.get("payload") or {})
            row = {**row, "payload": payload}
            if payload.get("phase") == "incorporated" and payload.get("steering_id"):
                admitted[payload["steering_id"]] = payload
        history.append(row)
    return history, list(admitted.values())


def history_rows(rows):
    """recent_reference returns newest first. Put steering between input and answer."""
    for row in rows:
        yield row
        if row.get("role") == "assistant":
            for item in reversed(row.get("steerings") or []):
                if item.get("phase") == "incorporated":
                    yield {"role": "user", "content": item.get("text")}


def initiator(message, user, binding=None):
    turn = (binding or {}).get("active_turn") or {}
    recorded = (turn.get("turn_metadata") or {}).get("initiator_user_id")
    return bool(user and message.get("user_id") == user and (not recorded or recorded == user))


def snapshot_rows(rows, private=False, drafts=()):
    """Only the most recent unconsumed revision is editable or recoverable."""
    if not any(row.get("item_kind") == "steering" for row in rows):
        return rows
    lookup = {d["steering_id"]: d for d in drafts or () if d.get("steering_id")} if private else {}
    seen = set()
    result = []
    for row in reversed(rows):
        if row.get("item_kind") == "steering":
            payload = row.get("payload") or {}
            key = payload.get("steering_id")
            last = private and bool(key) and key not in seen
            saved = lookup.get(key)
            if last and saved and all(saved.get(k) == payload.get(k) for k in ("run_id", "revision", "phase")):
                payload = saved
            row = {**row, "payload": public_payload(payload, private=last)}
            seen.add(key)
        result.append(row)
    return result[::-1]


def private_drafts(rows):
    return [row["payload"] for row in snapshot_rows(rows, True)
            if row.get("item_kind") == "steering" and row["payload"].get("phase") in
            {"queued", "claimed", "failed", "discarded"} and "text" in row["payload"]]
