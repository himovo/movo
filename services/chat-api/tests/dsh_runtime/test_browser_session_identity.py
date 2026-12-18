"""Native browser identities must round-trip through the visible conversation.

The desktop now owns CDP dispatch. Its counterpart tests are desktop-native-preset
and desktop_native_runtime, including concurrent browser sessions.
"""
import asyncio

import pytest

from app.dsh_runtime.desktop_binding import DesktopCodeBindingService, DesktopSessionIdentity
from tests.dsh_runtime.test_desktop_native_binding import _Bindings, _Conversations, _Profiles


@pytest.fixture
def native():
    conversations = _Conversations()
    service = DesktopCodeBindingService(conversations, _Bindings(), _Profiles(), kernel_version="0.3.0-rc.2")
    identity = DesktopSessionIdentity(
        runtime_id="rt-1", kernel_session_id="dsh-native-probe", dsh_workspace_id="",
        profile_version="rp-a", model_instance_id="model-a", device_id="dev-1",
        source_workspace_id="", preset_id="askai-desktop-native",
    )
    scope = {"tenant_id": "tenant-a", "user_id": "user-a"}
    row = asyncio.run(service.commit(**scope, identity=identity, title="Browser"))
    return service, conversations, identity, scope, row


def test_new_browser_mission_uses_visible_conversation(native):
    _, _, identity, _, row = native
    assert row["conversation_id"] == "conv-native-1"
    assert row["kernel_session_id"] == identity.kernel_session_id
    assert row["conversation_id"] != row["kernel_session_id"]


def test_browser_resume_preserves_bound_session(native):
    service, _, identity, scope, row = native
    restored = asyncio.run(service.resolve(**scope, device_id=identity.device_id, conversation_id=row["conversation_id"]))
    assert restored["kernel_session_id"] == identity.kernel_session_id
    assert asyncio.run(service.commit(**scope, identity=identity, title="Retry")) == row


def test_browser_identity_cannot_fall_back_to_another_device_or_user(native):
    service, _, identity, scope, row = native
    with pytest.raises(ValueError, match="another desktop device"):
        asyncio.run(service.resolve(**scope, device_id="dev-2", conversation_id=row["conversation_id"]))
    assert asyncio.run(service.resolve(tenant_id="tenant-a", user_id="user-b",
                                      device_id=identity.device_id, conversation_id=row["conversation_id"])) is None


def test_browser_turn_is_recorded_under_visible_conversation(native):
    service, conversations, identity, scope, row = native
    receipt = asyncio.run(service.start_turn(**scope, device_id=identity.device_id,
        kernel_session_id=identity.kernel_session_id, text="Read page", message_id="browser-turn"))
    assert receipt["conversation_id"] == row["conversation_id"]
    assert conversations.active["conversation_id"] == row["conversation_id"]
    assert {m["conversation_id"] for m in conversations.messages.values()} == {row["conversation_id"]}
