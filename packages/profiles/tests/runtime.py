"""Run Profiles through OpenCode 2.5.1 with the same deterministic provider as Core."""
from contextlib import contextmanager
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
from uuid import uuid4

import requests

PACKAGES = Path(__file__).resolve().parents[2]
PROFILES = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else PACKAGES / "profiles"
CORE = PACKAGES / "core"
spec = importlib.util.spec_from_file_location("core_fixture", CORE / "tests/runtime.py")
fixture = importlib.util.module_from_spec(spec)
sys.dont_write_bytecode = True
spec.loader.exec_module(fixture)
DEFAULTS = {
    "jester": ("primary", "gemini/gemini-4-neon#high"),
    "alfred": ("all", "openai/gpt-6.2-astra#medium"),
    "oracle": ("subagent", "openai/gpt-6.2-astra#max"),
    "low-worker": ("subagent", "openai/gpt-6.2-sol#medium"),
    "medium-worker": ("subagent", "openai/gpt-6.2-sol#high"),
    "deep-worker": ("subagent", "kimi-for-coding/k3.1#max"),
    "frontend-worker": ("subagent", "kimi-for-coding/k3.1#max"),
}
SPECIALISTS = list(DEFAULTS)[2:]


@contextmanager
def host(config, project=None):
    with tempfile.TemporaryDirectory(prefix="dokana-m2-") as tmp:
        base = Path(tmp)
        work = base / "workspace"
        work.mkdir()
        cfg = base / "config/opencode"
        cfg.mkdir(parents=True)
        (cfg / "opencode.json").write_text(json.dumps(config))
        if project:
            (work / "opencode.json").write_text(json.dumps(project))
        env = {"HOME": tmp, "PATH": os.environ["PATH"], "OPENCODE_DISABLE_AUTOUPDATE": "1"}
        for name in ("CONFIG", "DATA", "STATE", "CACHE"):
            env[f"XDG_{name}_HOME"] = str(base / name.lower())
        proc = subprocess.Popen(["opencode", "serve", "--hostname", "127.0.0.1", "--port", "0"],
                                cwd=work, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        try:
            url = proc.stdout.readline().split()[-1]
            auth = ("opencode", proc.stdout.readline().split()[-1])

            def api(path, body=None):
                r = requests.request("GET" if body is None else "POST", url + "/api/" + path,
                                     auth=auth, json=body, timeout=15)
                r.raise_for_status()
                if r.content:
                    result = r.json()
                    return result.get("data", result)

            yield api, url, auth
        finally:
            proc.terminate()
            proc.wait(timeout=10)


def registry():
    def ready(api, profiles=False):
        agents = api("agent")
        explore = next((a for a in agents if a["id"] == "explore"), None)
        # The browser plugin appends its denials after the registry first appears.
        if not explore or not any(p["action"] == "browser" for p in explore["permissions"]):
            return None
        if profiles and not any(a["id"] == "jester" for a in agents):
            return None
        return agents

    with host({}) as (api, _, _):
        agents = fixture.until(lambda: ready(api), "native agent registry ready")
        native = next(a for a in agents if a["id"] == "explore")
    with host({"plugins": [str(PROFILES)]}) as (api, _, _):
        agents = fixture.until(lambda: ready(api, profiles=True), "Profiles agent registry ready")
        assert agents[0]["id"] == "build"
        indexed = {a["id"]: a for a in agents}
        assert "explorer" not in indexed
        assert indexed["explore"] == native and "model" not in native
        for name, (mode, model) in DEFAULTS.items():
            role = indexed[name]
            m = role["model"]
            assert (role["mode"], f"{m['providerID']}/{m['id']}#{m['variant']}") == (mode, model)
            assert role["system"] == (PROFILES / "prompts" / f"{name}.md").read_text()
        assert any(s["id"] == "ponytail" for s in api("skill"))
        fixture.until(lambda: any(p.get("id") == "dokana-profiles" for p in api("plugin")), "plugin activation")
        assert not any(p.get("id") == "dokana-core" for p in api("plugin"))
    print("PASS: seven custom roles and native explore; default Build; native skill; no peer auto-load")


def collaboration(api, url, auth):
    events = []

    def stream():
        try:
            with requests.get(url + "/api/event", auth=auth, stream=True) as response:
                for line in response.iter_lines(chunk_size=1):
                    if line.startswith(b"data:"):
                        events.append(json.loads(line[5:]))
        except requests.RequestException:
            pass

    threading.Thread(target=stream, daemon=True).start()
    until = fixture.until
    until(lambda: events, "SSE")

    def begin(sid, name, args):
        token = "call_" + uuid4().hex
        api(f"session/{sid}/prompt", {"text": "M1_CALL " + json.dumps([name, args, token])})
        return token

    def finish(token, success=True):
        event = until(lambda: next((e for e in events if e["type"] in ("session.tool.success", "session.tool.failed")
                                    and e["data"]["id"] == token), None), token)
        assert (event["type"] == "session.tool.success") == success, event["data"]
        return event["data"]

    def call(sid, name, args, success=True):
        token = begin(sid, name, args)
        return finish(token, success)

    def assignment(agent):
        return {"agent": agent, "description": "Fixture assignment", "prompt": "Return one finding"}

    def report(parent, child):
        payload = until(lambda: next((e["data"]["item"]["payload"] for e in events
                        if e["type"] == "session.inbox.enqueued" and e["data"]["sessionID"] == parent
                        and e["data"]["item"]["payload"].get("metadata", {}).get("childID") == child), None),
                        f"native report from {child} to {parent}")
        assert payload["metadata"]["source"] == "subagent" and payload["metadata"]["state"] == "completed"
        assert "\nfixture finished\n" in payload["text"]

    def launch_explore(parent):
        result = call(parent, "subagent", assignment("explore"))["metadata"]
        assert result["status"] == "running"
        child = result["sessionID"]
        report(parent, child)
        reply = next(m for m in api(f"session/{child}/context") if m["type"] == "assistant")
        assert reply["agent"] == "explore" and reply["model"]["id"] == "search"
        assert reply["content"][0]["text"] == "fixture finished"
        return child

    j = api("session", {"agent": "jester", "title": "M2 entry"})["id"]
    a = call(j, "subagent", assignment("alfred"))["metadata"]["sessionID"]
    direct = api("session", {"agent": "alfred", "title": "Direct entry"})["id"]
    launch_explore(direct)
    call(j, "subagent", assignment("explore"), False)
    call(j, "subagent", assignment("oracle"), False)
    call(a, "subagent", assignment("alfred"), False)
    call(a, "subagent", assignment("jester"), False)
    call(a, "subagent", assignment("general"), False)

    children = {"explore": launch_explore(a)}
    for role in SPECIALISTS:
        if role != "deep-worker":
            children[role] = call(a, "subagent", assignment(role))["metadata"]["sessionID"]
            continue
        for decision in ["reject", "once"]:
            token = begin(a, "subagent", assignment(role))
            pending = until(lambda: api(f"session/{a}/permission"), "deep approval")[0]
            assert pending["action"] == "subagent" and pending["resources"] == [role], pending
            assert not any(c["agent"] == role for c in api(f"session?parentID={a}"))
            api(f"session/{a}/permission/{pending['id']}/reply", {"decision": decision})
            settled = finish(token, decision == "once")
            if decision == "once":
                children[role] = settled["metadata"]["sessionID"]
    print("PASS: direct and nested Alfred -> background explore with native reports; five custom specialists; deep reject + approve once")

    def message(src, dst, delivery):
        content = "M2 progress " + uuid4().hex
        data = call(src, "send_message", {"target": dst, "content": content})
        assert json.loads(data["content"][0]["text"])["delivery"] == delivery
        until(lambda: content in str(api(f"session/{dst}/context")), f"{delivery} to {dst}")

    message(j, a, "steer")
    message(children["oracle"], a, "queue")
    message(a, children["explore"], "steer")
    message(children["explore"], a, "queue")
    report(j, a)
    for role, sid in {"jester": j, "alfred": a, **children}.items():
        token = begin(sid, "list_agents", {})
        finish(token)
        offered = fixture.catalogs[token]
        assert {"list_agents", "send_message"} <= offered and "execute" not in offered
        for tool in ("subagent", "stop_agent"):
            assert (tool in offered) == (role in ("alfred", "jester")), (role, tool, offered)
        assert ("question" in offered) == (role in ("jester", "alfred"))
        assert ("opencode_worktree_remove" in offered) == (role == "alfred" or role.endswith("-worker"))
        if role in children:
            call(sid, "subagent", assignment("low-worker"), False)
            call(sid, "stop_agent", {"target": a}, False)
    call(j, "execute", {"code": "return 1"}, False)
    call(j, "shell", {"command": "true"}, False)
    call(children["oracle"], "shell", {"command": "true"}, False)
    call(children["explore"], "shell", {"command": "true"}, False)
    call(children["explore"], "skill", {"id": "ponytail"}, False)
    call(children["low-worker"], "skill", {"id": "ponytail"})
    call(children["oracle"], "skill", {"id": "opencode"})
    call(children["oracle"], "read", {"path": "opencode.json"}, False)
    print("PASS: real Core receipts, role tool catalogs and rejected calls, disabled Code Mode, skill allow/deny, native completion")


def main():
    assert subprocess.check_output(["opencode", "--version"], text=True).strip() == "opencode v2.5.1"
    registry()
    model = fixture.ThreadingHTTPServer(("127.0.0.1", 0), fixture.Model)
    threading.Thread(target=model.serve_forever, daemon=True).start()
    try:
        config = {"plugins": [str(CORE), str(PROFILES)], "experimental": {"subagent_depth": 2},
                  "model": "m2/mock", "providers": {"m2": {"package": "@opencode/ai/providers/openai-compatible",
                  "settings": {"baseURL": f"http://127.0.0.1:{model.server_port}/v1", "apiKey": "fixture"},
                  "models": {"mock": {}, "search": {}}}}, "agents": {"oracle": {"description": "global default"}}}
        overrides = {role: {"model": "m2/mock"} for role in DEFAULTS}
        config["agents"]["explore"] = {"model": "m2/search", "permissions": [
            {"action": "shell", "resource": "*", "effect": "deny"},
            {"action": "list_agents", "resource": "*", "effect": "allow"},
            {"action": "send_message", "resource": "*", "effect": "allow"}]}
        overrides["oracle"].update({"description": "project override", "system": "Fixture replacement",
                                    "permissions": [{"action": "read", "resource": "*", "effect": "deny"}]})
        with host(config, {"agents": overrides}) as (api, url, auth):
            fixture.until(lambda: any(a["id"] == "alfred" for a in api("agent")), "profiles ready")
            assert api("agent/oracle")["description"] == "project override"
            assert api("agent/oracle")["system"] == "Fixture replacement"
            assert api("agent/alfred")["model"]["providerID"] == "m2"
            assert api("agent/explore")["model"] == {"providerID": "m2", "id": "search"}
            fixture.until(lambda: all(sum(p.get("id") == name for p in api("plugin")) == 1
                                      for name in ("dokana-core", "dokana-profiles")), "both plugins active")
            collaboration(api, url, auth)
    finally:
        model.shutdown()
        model.server_close()


if __name__ == "__main__":
    main()
