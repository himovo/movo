import asyncio

import pytest
from fastapi import HTTPException

from app.api.operations_access import get_system_operator


def test_host_operator_is_independent_of_group_and_tenant_protection():
    for admin in (
        {"group_code": "system_admin"},
        {"group_code": "system_admin", "is_protected": True},
        {"is_system_operator": True},
    ):
        with pytest.raises(HTTPException) as error:
            asyncio.run(get_system_operator(admin))
        assert error.value.status_code == 403
    admin = {"is_system_operator": True, "is_protected": True, "group_code": "other"}
    assert asyncio.run(get_system_operator(admin)) == admin
