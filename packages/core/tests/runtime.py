"""Exercise the installed OpenCode server and its actual model/tool loop, in a private HOME."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from uuid import uuid4

import requests


CORE = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else Path(__file__).resolve().parents[1]
events = []
holds = {}
catalogs = {}


class Model(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        delta, finish = {"content": "fixture finished"}, "stop"
        # A native completion notice may share a model step with a test prompt.
        # Consume each unique fixture instruction once, even when it is not the last message.
        for message in req["messages"]:
            if message["role"] != "user":
                continue
            text = message["content"]
            if isinstance(text, list):
                text = "\n".join(p.get("text", "") for p in text)
            for line in text.splitlines():
                if line.startswith("M1_HOLD "):
                    entered, release = holds[line[8:]]
                    if not entered.is_set():
                        entered.set()
                        release.wait(25)
                if line.startswith("M1_CALL "):
                    name, args, token = json.loads(line[8:])
                    if token in catalogs:
                        continue
                    catalogs[token] = {t["function"]["name"] for t in req["tools"]}
                    delta = {"tool_calls": [{
                        "index": 0, "id": token, "type": "function",
                        "function": {"name": name, "arguments": json.dumps(args)},
                    }]}
                    finish = "tool_calls"
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for chunk, reason in [({"role": "assistant", **delta}, None), ({}, finish)]:
                packet = {"id": "fixture", "object": "chat.completion.chunk", "created": 1,
                          "model": "mock", "choices": [{"index": 0, "delta": chunk, "finish_reason": reason}]}
                self.wfile.write(("data: " + json.dumps(packet) + "\n\n").encode())
            self.wfile.write(b"data: [DONE]\n\n")
        except OSError:
            pass  # An interrupted request can disconnect before the fixture releases it.


def until(check, label):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        value = check()
        if value:
            return value
        time.sleep(0.03)
    raise AssertionError(f"Timed out: {label}")


def exercise(url, password, work):
    def request(path, data=None):
        response = requests.request("GET" if data is None else "POST", url + "/api/" + path,
                                    auth=("opencode", password), json=data, timeout=20)
        response.raise_for_status()
        if response.content:
            value = response.json()
            return value.get("data", value)

    def stream():
        try:
            with requests.get(url + "/api/event", auth=("opencode", password), stream=True) as r:
                for line in r.iter_lines(chunk_size=1):
                    if line.startswith(b"data:"):
                        events.append(json.loads(line[5:]))
        except requests.RequestException:
            pass

    threading.Thread(target=stream, daemon=True).start()
    until(lambda: events, "event subscription")

    def create(parent=None, agent="build", rules=()):
        payload = {"agent": agent, "title": agent, "model": {"providerID": "m1", "id": "mock"},
                   "location": {"directory": str(work)}, "permissions": list(rules)}
        if parent:
            payload["parentID"] = parent
        return request("session", payload)["id"]

    def prompt(sid, text):
        return request(f"session/{sid}/prompt", {"text": text})

    def idle(sid):
        request(f"experimental/session/{sid}/wait", {})
        assert sid not in request("session/active")

    def hold(sid):
        token = uuid4().hex
        entered, release = threading.Event(), threading.Event()
        holds[token] = entered, release
        prompt(sid, "M1_HOLD " + token)
        assert entered.wait(15) and sid in request("session/active")
        return release

    def call(sid, name, args, *, error=None):
        token = "call_" + uuid4().hex
        prompt(sid, "M1_CALL " + json.dumps([name, args, token]))
        event = until(lambda: next((e for e in events if e["type"] in ("session.tool.success", "session.tool.failed")
                                   and e["data"]["sessionID"] == sid and e["data"]["id"] == token), None), name)
        data = event["data"]
        if error:
            assert event["type"] == "session.tool.failed" and error in str(data["error"]), data
            return data["error"]["message"]
        assert name in catalogs[token] and event["type"] == "session.tool.success", data
        if name == "subagent":
            return data["metadata"]["sessionID"]
        return json.loads(data["content"][0]["text"])

    def admitted(receipt):
        return until(lambda: next((e["data"]["item"] for e in events
                                   if e["type"] == "session.inbox.enqueued"
                                   and e["data"]["inboxID"] == receipt["inboxID"]), None), "inbox admission")

    def native_report(parent, child, start=0):
        return until(lambda: next((e for e in events[start:] if e["type"] == "session.inbox.enqueued"
                                   and e["data"]["sessionID"] == parent
                                   and e["data"]["item"]["payload"].get("metadata", {}).get("childID") == child),
                                  None), "native completion report")

    root = create()
    assert call(root, "list_agents", {}) == []
    branch = call(root, "subagent", {"agent": "general", "description": "Native child", "prompt": "Finish once"})
    native_report(root, branch)
    idle(root)
    peer, leaf, foreign = create(root, "explore"), create(branch, "explore"), create()
    family = call(branch, "list_agents", {})
    assert {(i["sessionID"], i["relation"]) for i in family} == {(root, "parent"), (leaf, "child")}
    child = next(i for i in family if i["sessionID"] == leaf)
    assert child == {"sessionID": leaf, "agent": "explore", "title": "explore", "relation": "child",
                     "operations": ["send_message", "stop_agent"], "status": "idle"}, child
    print("PASS: independent plugin; build and native general tools; direct relatives and never-run state")

    idle(branch)
    receipt = call(root, "send_message", {"target": branch, "content": "progress-down"})
    item = admitted(receipt)
    assert item["delivery"] == "steer" and item["type"] == "synthetic"
    assert item["payload"]["metadata"]["senderSessionID"] == root
    until(lambda: "progress-down" in str(request(f"session/{branch}/context")), "wake idle child")
    idle(branch)
    native_report(root, branch)
    idle(root)
    start = len(events)
    receipt = call(branch, "send_message", {"target": root, "content": "progress-up"})
    item = admitted(receipt)
    assert item["delivery"] == "queue" and item["payload"]["metadata"]["senderAgent"] == "general"
    until(lambda: "progress-up" in str(request(f"session/{root}/context")), "queued follow-up")
    assert any(e["type"] == "session.execution.started" and e["data"]["sessionID"] == root for e in events[start:])
    print("PASS: steer down, queue up, synthetic provenance, idle wake and native history")

    for name in ["send_message", "stop_agent"]:
        targets = [peer, foreign, root] if name == "stop_agent" else [peer, foreign]
        for target in targets:
            args = {"target": target}
            if name == "send_message":
                args["content"] = "must-not-arrive"
            call(branch, name, args, error="direct")
        args = {"target": leaf}
        if name == "send_message":
            args["content"] = "must-not-arrive"
        call(root, name, args, error="direct")
    assert all("must-not-arrive" not in str(request(f"session/{s}/context")) for s in (peer, foreign, leaf))
    assert not any(e["type"] == "session.execution.started" and e["data"]["sessionID"] in (peer, foreign, leaf)
                   for e in events)
    unknown = "ses_" + uuid4().hex
    def rejected(target):
        return call(branch, "send_message", {"target": target, "content": "no delivery"}, error="direct")
    assert rejected(unknown) == rejected(foreign)
    lower = create(branch, "general")
    call(lower, "send_message", {"target": root, "content": "forbidden-up"}, error="direct")
    call(lower, "stop_agent", {"target": root}, error="direct")
    denied = create(root, "general", [{"action": "send_message", "resource": root, "effect": "deny"}])
    call(denied, "send_message", {"target": root, "content": "blocked-marker"}, error="denied")
    assert "blocked-marker" not in str(request(f"session/{root}/context"))
    print("PASS: sibling, cross-tree, grandchild, upward stop, native target-specific deny")

    # Drain native notifications before asserting the intermediate is idle.
    native_report(branch, lower)
    idle(branch)
    release = hold(leaf)
    assert branch not in request("session/active")
    while_running = call(root, "list_agents", {})
    assert next(i for i in while_running if i["sessionID"] == branch)["status"] == "idle"
    receipt = call(root, "stop_agent", {"target": branch})
    assert receipt["action"] == "stop-request" and admitted(receipt)["delivery"] == "steer"
    assert leaf in request("session/active")
    view = call(branch, "list_agents", {})
    assert next(i for i in view if i["sessionID"] == leaf)["status"] == "running"
    start = len(events)
    outcome = call(branch, "stop_agent", {"target": leaf})
    assert outcome["action"] == "interrupt" and outcome["interrupted"]
    idle(leaf)
    release.set()
    first = native_report(branch, leaf, start)
    native_report(root, branch, events.index(first) + 1)
    after = call(branch, "list_agents", {})
    assert next(i for i in after if i["sessionID"] == leaf)["status"] == "idle"
    assert request(f"session/{leaf}/context")
    print("PASS: idle intermediate with busy descendant; cooperative steer; leaf interrupt; retained history")

    # No calls or other jobs in this fresh tree: only the bottom session receives input.
    top = create()
    middle = create(top, "general")
    bottom = create(middle, "general")
    start = len(events)
    prompt(bottom, "Finish normally")
    report = native_report(middle, bottom, start)
    native_report(top, middle, events.index(report) + 1)
    idle(top)
    print("OBSERVED: a single normal completion woke the middle session; its completion woke the root")


def main():
    version = subprocess.check_output(["opencode", "--version"], text=True).strip()
    assert version == "opencode v2.5.1", version
    model = ThreadingHTTPServer(("127.0.0.1", 0), Model)
    threading.Thread(target=model.serve_forever, daemon=True).start()
    with tempfile.TemporaryDirectory(prefix="dokana-m1-") as tmp:
        base = Path(tmp)
        work = base / "work"
        work.mkdir()
        config = base / "config/opencode"
        config.mkdir(parents=True)
        (config / "opencode.json").write_text(json.dumps({
            "plugins": [str(CORE)], "model": "m1/mock",
            "providers": {"m1": {"package": "@opencode/ai/providers/openai-compatible",
                                  "settings": {"baseURL": f"http://127.0.0.1:{model.server_port}/v1",
                                               "apiKey": "fixture"}, "models": {"mock": {}}}},
        }))
        env = {"PATH": os.environ["PATH"], "HOME": tmp, "OPENCODE_DISABLE_AUTOUPDATE": "1"}
        for key in ["CONFIG", "STATE", "CACHE", "DATA"]:
            env[f"XDG_{key}_HOME"] = str(base / key.lower())
        proc = subprocess.Popen(["opencode", "serve", "--hostname", "127.0.0.1", "--port", "0"],
                                cwd=work, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        try:
            url = proc.stdout.readline().split()[-1]
            password = proc.stdout.readline().split()[-1]
            exercise(url, password, work)
        finally:
            for _, release in holds.values():
                release.set()
            proc.terminate()
            proc.wait(timeout=10)
            model.shutdown()
            model.server_close()


if __name__ == "__main__":
    main()
