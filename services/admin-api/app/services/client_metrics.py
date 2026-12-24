"""Keep conversation execution and login telemetry denominators separate."""
from collections import defaultdict, Counter


CHANNEL_ORDER = ("web", "desktop", "mobile_web", "im_bot", "remote_sandbox")


def _parse_ua_fallback(user_agent: str) -> tuple[str, str]:
    low = str(user_agent or "").strip().lower()
    if not low:
        return "", ""
    if "iphone" in low or "ipad" in low or "ipod" in low:
        os_name = "iOS"
    elif "android" in low:
        os_name = "Android"
    elif "harmony" in low:
        os_name = "HarmonyOS"
    elif "macintosh" in low or "mac os x" in low:
        os_name = "macOS"
    elif "windows" in low:
        os_name = "Windows"
    elif "linux" in low or "x11" in low:
        os_name = "Linux"
    else:
        os_name = ""

    if "electron" in low or "movo-desktop" in low or "tauri" in low:
        c_type = "desktop"
    elif any(k in low for k in ("feishu", "lark", "dingtalk", "wxwork", "wecom")):
        c_type = "im_bot"
    elif os_name in {"iOS", "Android", "HarmonyOS"} or "mobile" in low:
        c_type = "mobile_web"
    else:
        c_type = "web"
    return c_type, os_name


def distribution(items):
    counts = Counter()
    users = defaultdict(set)
    for key, uid in items:
        counts[key] += 1
        if uid:
            users[key].add(uid)
    return [{"key": key, "sessions": count, "users": len(users[key]),
             "sharePct": round(100 * count / len(items), 1)}
            for key, count in counts.most_common()]


def client_metrics(user_runs, bindings, login_sessions, bot_convs, sessions=None):
    owners = defaultdict(set)
    for uid, info in user_runs.items():
        for cid in info["sessions"]:
            owners[str(cid)].add(uid)
    active = set(owners) if sessions is None else set(map(str, sessions))
    locations = {}
    for row in sorted(bindings, key=lambda x: str(x.get("updated_at") or "")):
        cid = str(row.get("conversation_id") or "")
        loc = row.get("execution_location")
        locations[cid] = loc if loc in ("desktop", "remote_sandbox", "server") else "unknown"
    for bot in bot_convs:
        locations[str(bot.get("conversation_id") or "")] = "im_bot"
    channels_list = distribution([(locations.get(cid, "unknown"), None) for cid in sorted(active)])
    people = defaultdict(set)
    for cid in active:
        people[locations.get(cid, "unknown")].update(owners[cid])
    for row in channels_list:
        row["users"] = len(people[row["key"]])
    login_types = []
    # Operating system distribution from active end_user_sessions, with explicit telemetry coverage.
    os_sessions: dict[str, int] = {}
    os_users: dict[str, set[str]] = {}
    recorded_login_sessions = 0
    for s in login_sessions:
        uid = str(s.get("user_id") or "").strip()
        c_type = str(s.get("client_type") or "").strip()
        c_os = str(s.get("client_os") or "").strip()
        if (not c_os or not c_type) and s.get("user_agent"):
            parsed_type, parsed_os = _parse_ua_fallback(str(s.get("user_agent") or ""))
            c_type = c_type or parsed_type
            c_os = c_os or parsed_os
        login_types.append((c_type if c_type in CHANNEL_ORDER else "unknown", uid))
        if c_os:
            recorded_login_sessions += 1
            os_sessions[c_os] = os_sessions.get(c_os, 0) + 1
            if uid:
                os_users.setdefault(c_os, set()).add(uid)

    os_list = [
        {
            "key": key,
            "sessions": os_sessions[key],
            "users": len(os_users.get(key) or ()),
            "sharePct": round((os_sessions[key] / recorded_login_sessions) * 100.0, 1)
            if recorded_login_sessions > 0
            else 0.0,
        }
        for key in sorted(os_sessions)
        if os_sessions.get(key, 0) > 0
    ]
    os_list.sort(key=lambda x: x["sessions"], reverse=True)

    total_login_sessions = len(login_sessions)
    unrecorded_login_sessions = max(0, total_login_sessions - recorded_login_sessions)
    os_coverage = (
        round((recorded_login_sessions / total_login_sessions) * 100.0, 1)
        if total_login_sessions > 0
        else None
    )

    return {
        "totalChannelSessions": len(active),
        "loginChannels": distribution(login_types),
        "channels": channels_list,
        "operatingSystems": os_list,
        "osTelemetry": {
            "totalLoginSessions": total_login_sessions,
            "recordedSessions": recorded_login_sessions,
            "unrecordedSessions": unrecorded_login_sessions,
            "coveragePct": os_coverage,
            "activeUsers": len(user_runs),
            "identifiedActiveUsers": len(set(user_runs).intersection(set().union(*os_users.values()))),
        },
    }
