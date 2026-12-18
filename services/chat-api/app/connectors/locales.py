from __future__ import annotations

BOT_LOCALE_MESSAGES: dict[str, dict[str, str]] = {
    "zh": {
        "thinking": "正在思考...",
        "running_tool": "正在执行：{tool}...",
        "open_in_movo": "在 MOVO 中查看完整对话",
        "session_reset": "已开启新对话，请直接发送你的问题。",
        "user_not_provisioned": "当前账号尚未开通 MOVO 访问权限，请联系企业管理员同步通讯录或开启自动建号。",
        "user_disabled": "当前 MOVO 账号已被停用，请联系企业管理员。",
        "member_limit_reached": "企业可用成员席位已满，请联系管理员扩容。",
        "quota_exceeded": "当前账号可用额度不足，请联系管理员调整配额。",
        "session_busy": "上一条问题仍在处理中，请稍候再试，或发送 /new 开启新对话。",
        "turn_failed": "抱歉，本次回答生成失败，请稍后重试。",
        "empty_answer": "已完成处理。",
    },
    "en": {
        "thinking": "Thinking...",
        "running_tool": "Running: {tool}...",
        "open_in_movo": "Open full conversation in MOVO",
        "session_reset": "Started a new conversation. Send your next question anytime.",
        "user_not_provisioned": "Your account does not have MOVO access yet. Ask your administrator to sync the directory or enable auto-provisioning.",
        "user_disabled": "Your MOVO account is disabled. Contact your administrator.",
        "member_limit_reached": "Organization member seat limit reached. Contact your administrator.",
        "quota_exceeded": "Insufficient token quota. Contact your administrator.",
        "session_busy": "Your previous request is still running. Please wait or send /new to start a new conversation.",
        "turn_failed": "Failed to generate a response. Please try again.",
        "empty_answer": "Completed.",
    },
}

SSO_ERROR_MESSAGES: dict[str, dict[str, str]] = {
    "sso_connector_not_found": {
        "zh": "单点登录连接器不存在或未启用",
        "en": "SSO connector was not found or is disabled.",
    },
    "sso_disabled": {
        "zh": "该连接器未开启单点免登",
        "en": "Single sign-on is disabled for this connector.",
    },
    "sso_state_invalid": {
        "zh": "登录授权状态无效或已过期，请重新发起登录",
        "en": "The SSO authorization state is invalid or expired. Please try again.",
    },
    "sso_code_exchange_failed": {
        "zh": "第三方身份授权码校验失败，请重试",
        "en": "Failed to verify the external authorization code. Please try again.",
    },
    "sso_user_not_provisioned": {
        "zh": "当前账号尚未同步至 MOVO，请联系管理员",
        "en": "Your account has not been provisioned in MOVO. Contact your administrator.",
    },
    "sso_user_disabled": {
        "zh": "当前账号已被停用，请联系管理员",
        "en": "Your account has been disabled. Contact your administrator.",
    },
    "sso_member_limit_reached": {
        "zh": "企业成员席位已满，无法自动开通新账号",
        "en": "Organization member limit reached. Cannot provision a new account.",
    },
    "sso_invalid_tenant": {
        "zh": "无效的组织租户配置",
        "en": "Invalid organization tenant configuration.",
    },
    "sso_system_not_bootstrapped": {
        "zh": "系统尚未完成初始化，请先在管理后台完成 Setup",
        "en": "System setup is not complete yet. Finish Setup in the admin console first.",
    },
}


def detect_text_lang(text: str) -> str:
    for ch in text:
        if "\u4e00" <= ch <= "\u9fff":
            return "zh"
    return "zh"


def bot_text(key: str, lang: str = "zh", **kwargs: str) -> str:
    table = BOT_LOCALE_MESSAGES.get(lang) or BOT_LOCALE_MESSAGES["zh"]
    template = table.get(key) or BOT_LOCALE_MESSAGES["en"].get(key) or key
    return template.format(**kwargs) if kwargs else template


def sso_error_text(code: str, accept_language: str | None = None, fallback: str = "") -> str:
    is_en = "en" in str(accept_language or "").lower()
    entry = SSO_ERROR_MESSAGES.get(code)
    if entry:
        return entry["en"] if is_en else entry["zh"]
    return fallback or code
