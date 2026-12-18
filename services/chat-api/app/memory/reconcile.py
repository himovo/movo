"""Validate source attribution before changing durable state."""
from datetime import datetime, timezone
from .digest import identity, leaves, line
from .learning import eligible


def clean(value, limit):
    if not isinstance(value, str):
        return ""
    value = " ".join(value.split())
    return value if value and len(value) <= limit and eligible("fact " + value) else ""


def apply(items, facts, event, conversation, evidence):
    groups = items
    items = leaves(groups)
    additions, replaced = [], set()
    existing = {line(x) for x in items}
    for fact in facts[:12] if isinstance(facts, list) else []:
        if not isinstance(fact, dict):
            continue
        title = clean(fact.get("headline"), 180)
        quote = clean(fact.get("quote"), 240)
        seq = fact.get("seq", 0)
        source = evidence.get(seq) if type(seq) is int else None
        if not source or not title or not quote or quote not in " ".join(source["user"].split()):
            continue
        idx, action = fact.get("replace"), fact.get("action")
        if action not in ("add", "provisional", "update", "confirm", "conflict"):
            continue
        previous = None
        if action in ("update", "confirm", "conflict"):
            if type(idx) is not int or not 0 <= idx < len(items) or idx in replaced:
                continue
            previous = items[idx]
            if previous["source"] == "manual" or previous.get("at", 0) > source["at"]:
                continue
            if previous.get("event") == event or (previous.get("session") == conversation
                    and previous.get("seq", -1) == seq and previous.get("quote") == quote):
                continue
        elif idx is not None:
            continue
        if title in existing and not (previous and title == line(previous)):
            continue
        kind = fact.get("kind")
        if kind not in ("identity", "preference", "self_assessment", "constraint", "decision", "experience", "goal"):
            continue
        if previous:
            replaced.add(idx)
        existing.add(title)
        count = 1
        if action == "confirm":
            count = previous.get("support", 1) + int(previous.get("session") != conversation)
        uncertain = action == "conflict"
        core = fact.get("core") is True or (count >= 2 and kind == "preference")
        additions.append({
            "id": identity(event, title), "event": event, "source": "automatic",
            "headline": title, "content": clean(fact.get("detail"), 800) or title,
            "episode": clean(fact.get("episode"), 500), "session": conversation,
            "seq": seq, "at": source["at"], "quote": quote, "kind": kind, "support": count,
            "action": action, "uncertain": uncertain, "outcome": source.get("outcome", "uncertain"),
            "core": core and not uncertain and action != "provisional" and kind != "self_assessment",
            "updated": datetime.now(timezone.utc).isoformat(),
        })
    removed = {items[i]["id"] for i in replaced}
    retained = []
    for group in groups:
        members = group.get("sources") or [group]
        if any(x["id"] in removed for x in members):
            retained.extend(x for x in members if x["id"] not in removed)
        else:
            retained.append(group)
    if not additions or len(leaves(retained)) + len(additions) > max(300, len(items)):
        return items, []
    return additions + retained, additions
