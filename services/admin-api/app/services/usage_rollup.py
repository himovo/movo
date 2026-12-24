"""Read-only model aggregates. No prompt, response or tool arguments leave MongoDB."""
from datetime import datetime
from typing import Any

MAX_QUERY_TIME_MS = 3500
DAY_MS = 86_400_000

KNOWLEDGE_WIKI_STAGES = frozenset({"knowledge_wiki"})
KNOWLEDGE_GRAPH_STAGES = frozenset({"knowledge_graph"})
KNOWLEDGE_INDEX_STAGES = frozenset({"knowledge_embedding", "knowledge_rerank", "knowledge_questions"})
AGENT_AUX_STAGES = frozenset({"memory", "vision", "planning", "compose", "progressive_research"})
PROBE_STAGES = frozenset({"model_connectivity_test", "model_vision_probe", "verification_policy_test"})


def classify_stage_bucket(stage: str, user_request_id: str) -> str:
    clean = str(stage or "").strip()
    if clean in KNOWLEDGE_WIKI_STAGES:
        return "knowledge_wiki"
    if clean in KNOWLEDGE_GRAPH_STAGES:
        return "knowledge_graph"
    if clean in KNOWLEDGE_INDEX_STAGES:
        return "knowledge_index"
    if clean in PROBE_STAGES:
        return "system_probe"
    if clean == "dsh_agent_turn" or str(user_request_id or "").strip():
        return "conversation"
    if clean in AGENT_AUX_STAGES or clean.startswith("browser_"):
        return "agent_reasoning"
    return "background_other"


def classify_model_modality(stage: str, capabilities: list[str] | None = None) -> str:
    caps = {str(item).lower() for item in (capabilities or [])}
    clean = str(stage or "").strip().lower()
    explicit = {
        "knowledge_embedding": "embedding", "embedding": "embedding",
        "knowledge_rerank": "rerank", "rerank": "rerank",
        "image_generation": "image", "vision": "vision", "model_vision_probe": "vision",
    }
    if clean in explicit:
        return explicit[clean]
    for kind in ("chat", "embedding", "rerank", "image_generation", "image", "vision"):
        if kind in caps:
            return "image" if kind == "image_generation" else kind
    return "chat"


def token_pipeline(main_id: str, start: datetime, end: datetime) -> list[dict]:
    prompt = {"$ifNull": ["$prompt_tokens", 0]}
    completion = {"$ifNull": ["$completion_tokens", 0]}
    total = {"$ifNull": ["$total_tokens", 0]}
    usage = "$response_payload.usage."
    cached = {"$ifNull": [
        usage + "prompt_tokens_details.cached_tokens",
        {"$ifNull": [usage + "prompt_cache_hit_tokens", usage + "input_tokens_details.cached_tokens"]},
    ]}
    # MongoDB 4.0 supports aggregation $type but not $isNumber.
    known = {"$and": [
        {"$in": [{"$type": cached}, ["int", "long", "double", "decimal"]]},
        {"$gte": [cached, 0]}, {"$lte": [cached, prompt]},
    ]}
    timed = {"$and": [{"$gt": ["$start_time", 0]}, {"$gte": ["$end_time", "$start_time"]}]}
    return [
        {"$match": {"main_id": main_id, "created_at": {"$gte": start, "$lt": end}}},
        {"$group": {
            "_id": {
                "day": {"$floor": {"$divide": [{"$subtract": ["$created_at", start]}, DAY_MS]}},
                "model_id": "$model_id", "model_name": "$model_name", "stage": "$stage",
                "linked": {"$ne": [{"$ifNull": ["$user_request_id", ""]}, ""]},
                "missing_split": {"$and": [{"$gt": [total, 0]}, {"$eq": [{"$add": [prompt, completion]}, 0]}]},
            },
            "calls": {"$sum": 1},
            "failed_calls": {"$sum": {"$cond": [{"$eq": ["$status", "failed"]}, 1, 0]}},
            "total_tokens": {"$sum": total},
            "prompt_tokens": {"$sum": prompt},
            "completion_tokens": {"$sum": completion},
            "cached_tokens": {"$sum": {"$cond": [known, cached, 0]}},
            "covered_tokens": {"$sum": {"$cond": [known, prompt, 0]}},
            "duration_sum": {"$sum": {"$cond": [timed, {"$subtract": ["$end_time", "$start_time"]}, 0]}},
            "timed_calls": {"$sum": {"$cond": [timed, 1, 0]}},
            "last_called_at": {"$max": "$created_at"},
        }},
    ]


def add_model_row(day: dict[str, Any], row: dict) -> None:
    identity = row["_id"]
    stage = identity.get("stage") or ""
    name = classify_stage_bucket(stage, "linked" if identity.get("linked") else "")
    bucket = day.setdefault("stages", {}).setdefault(name, {})
    for field in ("calls", "failed_calls", "total_tokens", "prompt_tokens", "completion_tokens",
                  "cached_tokens", "covered_tokens", "duration_sum", "timed_calls"):
        value = int(row.get(field) or 0)
        day[field] = day.get(field, 0) + value
        if field in ("calls", "failed_calls", "total_tokens"):
            bucket[field] = bucket.get(field, 0) + value
    day["last_called_at"] = max(day.get("last_called_at", datetime.min), row["last_called_at"])
    day.setdefault("models", []).append({
        **row, "stage_hint": stage, "model_id": identity.get("model_id"), "model_name": identity.get("model_name"),
    })
