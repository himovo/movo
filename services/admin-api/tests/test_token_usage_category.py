from app.services.token_usage_category import category_filter, usage_category


def test_filter_partitions_raw_calls_before_grouping():
    assert category_filter("all") == {}
    assert category_filter("conversation")["$or"] == category_filter("other")["$nor"]
    assert usage_category({"stage": "dsh_agent_turn", "user_request_id": ""}) == "conversation"
    for stage in ("vision", "planning", "compose", "progressive_research"):
        assert usage_category({"stage": stage, "user_request_id": "reply-1"}) == "conversation"
        assert usage_category({"stage": stage, "user_request_id": ""}) == "other"
    assert usage_category({"stage": "memory", "intent": "chat"}) == "other"
    assert usage_category({"stage": "model_connectivity_test", "intent": "chat"}) == "other"
