from __future__ import annotations

import asyncio
import pytest
from app.dsh_runtime.desktop_bootstrap import DesktopRuntimeBootstrapService
from app.dsh_runtime.model_gateway.token import ModelGatewayTokenService
from app.dsh_runtime.profile import InMemoryRuntimeProfileStore, ModelProfileCompiler, RuntimeProfilePublisher, RuntimeProfileResolver
from tests.dsh_runtime.test_model_profile_step3 import FakeCatalog


@pytest.mark.parametrize("on_demand", [False, True])
@pytest.mark.parametrize("with_plugin", [False, True])
def test_local_code_placement_and_historical_reuse(monkeypatch, on_demand, with_plugin):
    async def policy():
        return on_demand

    class Plugins:
        async def list_enabled(self, tenant_id, user_id):
            return ({"installation_id": "fixture", "name": "fixture", "version": "1.0.0",
                     "source_scope": "personal", "spec": "fixture@1.0.0"},) if with_plugin else ()

    async def run():
        monkeypatch.setattr("app.dsh_runtime.profile.compiler.uses_on_demand_runtime", policy)
        compiler = ModelProfileCompiler(FakeCatalog(), plugin_catalog=Plugins())
        store = InMemoryRuntimeProfileStore()
        publisher = RuntimeProfilePublisher(compiler, store)
        resolver = RuntimeProfileResolver(store, ModelGatewayTokenService("desktop-placement-test"), gateway_url="http://localhost/model")
        bootstrap = DesktopRuntimeBootstrapService(publisher, resolver)
        scope = dict(tenant_id="tenant-a", user_id="alice", model_instance_id="model-a")
        previous = await bootstrap.prepare(**scope)
        local = await bootstrap.prepare(**scope, local_workspace=True, requested_profile_version=previous.profile_version)
        assert "runtimePlacement" not in local.model_profile
        assert bool(local.model_profile.get("plugins")) == with_plugin
        again = await bootstrap.prepare(**scope, local_workspace=True, requested_profile_version=local.profile_version)
        assert again.profile_version == local.profile_version
        ordinary = await bootstrap.prepare(**scope)
        assert ordinary.profile_version == previous.profile_version
        assert (ordinary.model_profile.get("runtimePlacement") == "enterprise-host") == (on_demand and not with_plugin)
        if on_demand and not with_plugin:
            assert previous.profile_version != local.profile_version
        assert local.model_profile["subjectUserId"] == "alice"

    asyncio.run(run())
