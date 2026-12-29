"""Only publish recognized failures, never provider bodies or native stack traces."""


import re


_CONNECTION_FAILURE = re.compile(
    r"\b(?:ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ENOTFOUND|"
    r"socket hang up|connection refused|connection reset by peer)\b", re.I,
)


def public_failure_message(message: str) -> str:
    return "SERVICE_CONNECTION_FAILED" if _CONNECTION_FAILURE.search(message) else message


def terminal_failure(reason):
    if not isinstance(reason, dict) or reason.get("kind") != "error":
        return {}
    error = reason.get("error") or reason.get("failure")
    if not isinstance(error, dict):
        return {}
    code = str(error.get("code") or "").upper()
    message = str(error.get("message") or "")
    if code in {"TRANSPORT", "TIMEOUT"}:
        return {"code": code, "message": "SERVICE_CONNECTION_FAILED", "retryable": True}
    if code == "MODEL_SWITCH_COMPACTION_FAILED":
        return {"code": code, "message": "Model switch could not prepare history", "retryable": False}
    if "insufficient_quota" in message.lower() or code == "INSUFFICIENT_QUOTA":
        return {"code": "INSUFFICIENT_QUOTA", "message": "Provider quota exhausted", "retryable": False}
    return {}
