"""Shared startup code embedded in each standalone Python job runner."""


def runner_bootstrap(network_error: str) -> str:
    return rf'''
import importlib.util
import json
import os
import socket
import sys

plugin_path, stdin_path = sys.argv[1], sys.argv[2]
with open(stdin_path, "r", encoding="utf-8") as stream:
    payload = json.load(stream)
context = payload.get("context") or {{}}
if not context.get("allow_network"):
    def _deny_network(*args, **kwargs):
        raise RuntimeError({network_error!r})

    # ssl.SSLSocket subclasses socket.socket, even for offline document tools.
    # Reject construction without changing the class or relying on import order.
    def _guard_socket(event, args):
        if event == "socket.__new__":
            _deny_network()

    sys.addaudithook(_guard_socket)
    # Fail before create_connection performs address resolution.
    socket.create_connection = _deny_network
'''
