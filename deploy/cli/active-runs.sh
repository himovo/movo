#!/usr/bin/env bash

# Inspect authoritative running turn claims with the current image before replacing it.
# Session active_run projections can survive a crash after the binding is terminal.
movo_wait_for_active_runs() {
  local container count start=$SECONDS
  container=$("$@" ps --status running -q chat-api) || return 1
  [[ -n "$container" ]] || return 0
  while true; do
    if ! count=$("$@" exec -T chat-api python -c '
from app.core.config import get_settings
from pymongo import MongoClient
settings = get_settings()
with MongoClient(settings.MONGODB_URI, serverSelectionTimeoutMS=5000,
                 connectTimeoutMS=5000, socketTimeoutMS=5000) as client:
    db = client[settings.MONGODB_DB]
    if "agent_kernel_bindings" in db.list_collection_names(filter={"name": "agent_kernel_bindings"}):
        print(db.agent_kernel_bindings.count_documents({
            "current": True,
            "active_turn.claim_state": "running",
            "active_turn.status": "running",
        }, maxTimeMS=4000))
    else:
        print(db.chat_sessions.count_documents({"active_run.status": "running"}, maxTimeMS=4000))
' 2>/dev/null) || [[ ! "$count" =~ ^[0-9]+$ ]]; then
      movo_msg runs_unavailable >&2
      return 1
    fi
    if (( SECONDS - start >= 300 )); then
      movo_msg runs_timeout >&2
      return 1
    fi
    [[ "$count" != 0 ]] || return 0
    movo_msg runs_wait "$count" >&2
    sleep 5 || return 1
  done
}
