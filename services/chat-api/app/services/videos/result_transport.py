"""Fetch external video assets through a pinned address with origin TLS identity."""
import asyncio
import ipaddress
import logging
import os
from contextvars import ContextVar
import socket
import ssl
from contextlib import asynccontextmanager

import certifi
import httpx


_fetching_result = ContextVar("fetching_video_result", default=False)


def _omit_signed_urls(record):
    return not _fetching_result.get()


logging.getLogger("httpx").addFilter(_omit_signed_urls)


@asynccontextmanager
async def result_stream(client, config, source):
    token = _fetching_result.set(True)
    try:
        async with _open_result(client, config, source) as response:
            yield response
    finally:
        _fetching_result.reset(token)


class ResultTLSContext(ssl.SSLContext):
    """HTTP CONNECT uses the tunnel address as SNI, ignoring httpcore's sni_hostname."""

    address: str
    hostname: str

    def wrap_bio(self, incoming, outgoing, server_side=False, server_hostname=None, session=None):
        if server_hostname in (self.address, self.address.encode("ascii")):
            server_hostname = self.hostname
        return super().wrap_bio(incoming, outgoing, server_side, server_hostname, session)


def result_context(address, hostname):
    context = ResultTLSContext(ssl.PROTOCOL_TLS_CLIENT)
    context.address = address
    context.hostname = hostname
    if os.getenv("SSL_CERT_FILE"):
        context.load_verify_locations(cafile=os.environ["SSL_CERT_FILE"])
    elif os.getenv("SSL_CERT_DIR"):
        context.load_verify_locations(capath=os.environ["SSL_CERT_DIR"])
    else:
        context.load_verify_locations(cafile=certifi.where())
    return context


@asynccontextmanager
async def _open_result(client, config, source):
    target = httpx.URL(source)
    base = httpx.URL(config["base_url"])
    if target.scheme not in ("http", "https") or not target.host or target.userinfo:
        raise ValueError("invalid_result")
    if (target.scheme, target.netloc) == (base.scheme, base.netloc):
        headers = {}
        if config["media"]["video"]["protocol"] == "openai":
            headers["Authorization"] = "Bearer " + config["api_key"]
        async with client.stream("GET", target, headers=headers, follow_redirects=False) as response:
            yield response
        return

    if target.scheme != "https":
        raise ValueError("unsafe_result")
    hostname = target.raw_host.decode("ascii")
    records = await asyncio.get_running_loop().getaddrinfo(hostname, target.port or 443, type=socket.SOCK_STREAM)
    addresses = [ipaddress.ip_address(record[4][0]) for record in records]
    if not addresses or any(not addr.is_global or addr.is_multicast for addr in addresses):
        raise ValueError("unsafe_result")
    address = str(addresses[0])
    context = await asyncio.to_thread(result_context, address, hostname)
    # One origin per pool. Never reuse an IP-keyed connection for another hostname.
    async with httpx.AsyncClient(verify=context, timeout=45, follow_redirects=False) as external:
        async with external.stream("GET", target.copy_with(host=address),
                                   headers={"Host": target.netloc.decode("ascii")}) as response:
            yield response
