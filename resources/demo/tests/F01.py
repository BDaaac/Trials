"""Run from any directory using Python 3. No network or real providers."""
from pathlib import Path
from types import SimpleNamespace
from runpy import run_path

def run(send, mode, i):
    seen, calls = {}, []
    def post(task, key):
        calls.append(key)
        if mode == "before" and len(calls) == 1:
            raise TimeoutError()
        seen.setdefault(key, task.value)
        if mode == "after" and len(calls) == 1:
            raise TimeoutError()
        return seen[key]
    result = send(SimpleNamespace(id="A17", value=i), post)
    return result == i and len(seen) == 1 and len(calls) == (1 if mode == "ok" else 2)

for version in ("before", "after"):
    send = run_path(str(Path(__file__).parent / version / "retry.py"))["send"]
    cases = [("ok", i) for i in range(9)] + [("before", i) for i in range(8)] + [("after", 42)]
    failures = [case for case in cases if not run(send, *case)]
    print(version, f"{len(cases)-len(failures)}/18", failures)
    if failures != ([("after", 42)] if version == "before" else []):
        raise SystemExit("Unexpected demo outcome")
