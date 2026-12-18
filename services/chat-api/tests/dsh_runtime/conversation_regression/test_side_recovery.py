import asyncio

from app.dsh_runtime.contracts import CreateSessionRequest, SessionSpec
from .harness import ConversationHarness, event_text


def test_recovered_side_reaches_host_without_parent(tmp_path):
    asyncio.run(run_recovered_side(ConversationHarness(tmp_path)))


async def run_recovered_side(harness):
    await harness.start()
    try:
        session = await harness.gateway.create_session(CreateSessionRequest(
            runtime_id=harness.runtime_id,
            session_spec=SessionSpec(
                conversation_id="recovered-child", tenant_id="tenant-regression",
                user_id="user-regression", profile_version="profile-conversation-regression-v1",
                side=True, recover_side=True, seed_runtime_id=harness.runtime_id,
                seed_session_id="dsh-missing-parent",
            ),
        ))
        harness.cursors[session.session_id] = 0
        events = await harness.turn(session.session_id, "side-turn", "REGRESSION_SCENARIO:direct_answer\nAnswer directly.")
        assert "SCENARIO_OK:direct_answer" in event_text(events)
    finally:
        await harness.stop()
