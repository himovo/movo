import asyncio
from unittest.mock import AsyncMock

import pytest
from app.core import quota_policy


def test_organization_department_and_member_rejections_are_distinct(monkeypatch):
    notices = set()
    for org, dept in [(0, 0), (100, 0), (100, 20)]:
        summary = dict(status='active', spaceType='enterprise', remainingPoints=0,
                       orgRemainingPoints=org, departmentQuota={'remainingTokens':dept})
        monkeypatch.setattr(quota_policy, 'get_quota_summary', AsyncMock(return_value=summary))
        with pytest.raises(quota_policy.QuotaExceededError) as err:
            asyncio.run(quota_policy.assert_quota_available('tenant', {}))
        notices.add(str(err.value))
    assert len(notices) == 3
