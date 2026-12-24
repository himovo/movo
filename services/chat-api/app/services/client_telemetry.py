"""Parse end-user client type and operating system from HTTP request headers."""

from __future__ import annotations

from app.infrastructure.request_context import get_request_context


def parse_client_telemetry(user_agent: str, client_hint: str = "") -> dict[str, str]:
    ua = str(user_agent or "").strip()[:512]
    hint = str(client_hint or "").strip().lower()[:64]
    if not ua and not hint:
        return {}

    low = ua.lower()
    if "ios" in hint or "iphone" in low or "ipad" in low or "ipod" in low:
        client_os = "iOS"
    elif "android" in hint or "android" in low:
        client_os = "Android"
    elif "harmony" in low:
        client_os = "HarmonyOS"
    elif "mac" in hint or "macintosh" in low or "mac os x" in low:
        client_os = "macOS"
    elif "win" in hint or "windows" in low:
        client_os = "Windows"
    elif "linux" in hint or "linux" in low or "x11" in low:
        client_os = "Linux"
    else:
        client_os = ""

    if "desktop" in hint or "electron" in low or "movo-desktop" in low or "tauri" in low:
        client_type = "desktop"
    elif any(bot in low for bot in ("feishu", "lark", "dingtalk", "wxwork", "wecom")):
        client_type = "im_bot"
    elif client_os in {"iOS", "Android", "HarmonyOS"} or "mobile" in low:
        client_type = "mobile_web"
    else:
        client_type = "web"

    result = {"client_type": client_type}
    if client_os:
        result["client_os"] = client_os
    if ua:
        result["user_agent"] = ua
    return result


def current_session_client_fields() -> dict[str, str]:
    ctx = get_request_context()
    return parse_client_telemetry(
        str(ctx.get("user_agent") or ""),
        str(ctx.get("client_hint") or ""),
    )
