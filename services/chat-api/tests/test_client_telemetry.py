from __future__ import annotations

from app.services.client_telemetry import parse_client_telemetry


def test_parse_client_telemetry_distinguishes_web_desktop_mobile_and_bot_os() -> None:
    assert parse_client_telemetry("") == {}

    win_web = parse_client_telemetry(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36"
    )
    assert win_web["client_type"] == "web"
    assert win_web["client_os"] == "Windows"

    mac_desktop = parse_client_telemetry(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) MovoDesktop/1.2.0 Electron/33.2.0 Safari/537.36"
    )
    assert mac_desktop["client_type"] == "desktop"
    assert mac_desktop["client_os"] == "macOS"

    iphone = parse_client_telemetry(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148"
    )
    assert iphone["client_type"] == "mobile_web"
    assert iphone["client_os"] == "iOS"

    android = parse_client_telemetry(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36"
    )
    assert android["client_type"] == "mobile_web"
    assert android["client_os"] == "Android"

    feishu = parse_client_telemetry("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Lark/7.28.0")
    assert feishu["client_type"] == "im_bot"
    assert feishu["client_os"] == "macOS"
