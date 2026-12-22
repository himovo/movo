"""Exercise the generated entry points in fresh interpreters, before ssl loads."""

import json
import subprocess
import sys

import pytest

from app.execution_isolation.runner_source import runner_source


@pytest.fixture(params=[False, True], ids=["legacy", "container"])
def execute(request, tmp_path):
    runner = tmp_path / "runner.py"
    runner.write_text(runner_source(container_isolated=request.param))
    plugin = tmp_path / "plugin.py"
    data = tmp_path / "input.json"

    def invoke(source, **context):
        plugin.write_text(source)
        data.write_text(json.dumps({"context": {"work_dir": str(tmp_path), **context}}))
        result = subprocess.run(
            [sys.executable, "-I", runner, plugin, data],
            cwd=tmp_path, capture_output=True, text=True, timeout=20,
        )
        assert result.returncode == 0, result.stderr
        return json.loads(result.stdout)

    return invoke


def test_offline_presentation_round_trip(execute):
    result = execute("""
def run(inputs, context):
    from pptx import Presentation
    import socket, ssl
    assert issubclass(ssl.SSLSocket, socket.socket)
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[0])
    slide.shapes.title.text = "Offline"
    deck.save("sample.pptx")
    return {"title": Presentation("sample.pptx").slides[0].shapes.title.text}
""", allow_network=False)
    assert result == {"title": "Offline"}


def test_default_denies_sockets_before_plugin_import_and_after_ssl_import(execute):
    result = execute("""
import socket

def denied(operation):
    try:
        operation()
    except RuntimeError as error:
        return "network access is disabled" in str(error)
    return False

initial = denied(socket.socket)

def run(inputs, context):
    import ssl
    return {
        "initial": initial,
        "udp": denied(lambda: socket.socket(type=socket.SOCK_DGRAM)),
        "connection": denied(lambda: socket.create_connection(("127.0.0.1", 0))),
    }
""")
    assert result == {"initial": True, "udp": True, "connection": True}


def test_enabled_network_preserves_socket_creation(execute):
    result = execute("""
def run(inputs, context):
    import ssl, socket
    with socket.socket() as sock:
        return {"open": sock.fileno() >= 0}
""", allow_network=True)
    assert result == {"open": True}
