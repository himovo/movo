import asyncio

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from fastapi import Depends
from app.core.report_capacity import reporting, report_slot


def test_report_saturation_isolated(monkeypatch):
    monkeypatch.setenv("MOVO_REPORT_CONCURRENCY", "1")
    app = FastAPI()
    started = asyncio.Event()
    finished = asyncio.Event()

    @app.get("/report", dependencies=[Depends(report_slot)])
    async def report():
        assert reporting.get()
        started.set()
        await finished.wait()
        return True

    @app.get("/normal")
    async def normal():
        return reporting.get()

    async def run():
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            first = asyncio.create_task(client.get("/report"))
            await asyncio.wait_for(started.wait(), 2)
            try:
                assert (await client.get("/normal")).json() is False
                blocked = await client.get("/report")
                assert blocked.status_code == 503 and blocked.headers["Retry-After"] == "2"
            finally:
                finished.set()
                await first
            assert (await client.get("/report")).status_code == 200
            assert not reporting.get()
    asyncio.run(run())
