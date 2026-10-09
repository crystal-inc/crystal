"""Opt-in official-package qualification, without credentials or inference.

Host frames follow the pinned Codex 0.161.0 code-mode-protocol V1.
Run through package_tests::official_complete_packages_execute_a_nested_tool.
"""
import json
import os
from pathlib import Path
import select
import struct
import subprocess
import sys
import tempfile
import time

cli = Path(sys.argv[1])
with tempfile.TemporaryDirectory(prefix="crystal-codex-smoke-") as home:
    environment = {"HOME": home, "CODEX_HOME": home, "PATH": "/usr/bin:/bin"}
    server = subprocess.Popen(
        [str(cli), "--enable", "multi_agent_v2", "app-server"],
        env=environment, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    )
    try:
        server.stdin.write((json.dumps({"id": 1, "method": "initialize", "params": {
            "clientInfo": {"name": "crystal-package-qualification", "version": "1"},
            "capabilities": {"experimentalApi": True},
        }}) + "\n").encode())
        server.stdin.flush()
        assert select.select([server.stdout], [], [], 15)[0], "app-server initialization timed out"
        response = json.loads(server.stdout.readline())
        assert response["id"] == 1 and "result" in response, response
    finally:
        server.stdin.close()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait()

    host = subprocess.Popen([str(cli.parent / "codex-code-mode-host")], env=environment,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    deadline = time.monotonic() + 15

    def send(value):
        encoded = json.dumps(value).encode()
        host.stdin.write(struct.pack("<I", len(encoded)) + encoded)
        host.stdin.flush()

    def read_exact(size):
        data = b""
        while len(data) < size:
            remaining = deadline - time.monotonic()
            assert remaining > 0 and select.select([host.stdout], [], [], remaining)[0], "host timed out"
            chunk = os.read(host.stdout.fileno(), size - len(data))
            assert chunk, "host exited before completing tool execution"
            data += chunk
        return data

    def receive():
        size = struct.unpack("<I", read_exact(4))[0]
        assert size < 1024 * 1024
        return json.loads(read_exact(size))

    try:
        send({"type": "connection/hello", "supportedVersions": [1],
              "requiredCapabilities": [], "optionalCapabilities": []})
        assert receive()["type"] == "connection/ready"
        send({"type": "operation/request", "id": 1,
              "request": {"method": "session/open", "sessionId": "qualification"}})
        assert receive()["result"]["value"]["type"] == "session/ready"
        send({"type": "operation/request", "id": 2, "request": {
            "method": "session/execute", "sessionId": "qualification", "request": {
                "tool_call_id": "qualification-call", "source": "text(await tools.echo({value: 42}));",
                "yield_time_ms": 1000, "max_output_tokens": 100,
                "enabled_tools": [{"name": "echo", "tool_name": {"name": "echo", "namespace": None},
                                   "description": "qualification fixture", "kind": "function",
                                   "input_schema": None, "output_schema": None}],
            },
        }})
        invoked = False
        while True:
            response = receive()
            if response["type"] == "delegate/request":
                assert response["request"]["type"] == "tool/invoke", response
                assert response["request"]["invocation"]["input"] == {"value": 42}, response
                invoked = True
                send({"type": "delegate/response", "id": response["id"],
                      "result": {"status": "ok", "value": {"type": "tool/result", "result": "tool-ok-42"}}})
            elif response["type"] == "execute/initialResponse":
                assert invoked and "tool-ok-42" in json.dumps(response), response
                assert response["result"]["status"] == "ok", response
                break
        print("app-server initialize + real host nested tool: OK")
    finally:
        host.kill()
        host.wait()

    for relative, args in [("codex-path/rg", ["--version"]),
                           ("codex-resources/zsh/bin/zsh", ["-f", "-c", "print -r -- shell-ok"])]:
        result = subprocess.run([str(cli.parent.parent / relative)] + args,
                                env=environment, capture_output=True, timeout=15, check=True)
        assert result.stdout
    print("packaged rg + zsh: OK")
