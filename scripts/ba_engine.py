#!/usr/bin/env python3
"""Execute whitelisted dsh_blender_runtime tasks in a fresh Blender process.

Node writes a JSON request containing task entries {id, address, op, args} and
invokes this script under Blender. The script writes a JSON response containing
the raw runtime results and runtime metadata. It never classifies verdicts or
writes project evidence: the Node adapter owns the catalog, receipts and grants.
The scene loaded by Blender is read-only here; this script never saves a file.
"""
from __future__ import annotations

import argparse
import importlib
import json
import os
import platform
import sys
import time
import traceback
from pathlib import Path

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
VENDOR_PY = REPO_ROOT / "vendor" / "python"
SHARED_RUNTIME_ENV = "BLENDER_ANYTHING_ENGINE_RUNTIME"
LOCAL_MODULES = {
    "local.metrics": "ba_local_metrics",
    "local.camera": "ba_camera",
}


def _write_json(path, payload):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(target.name + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as handle:
        json.dump(payload, handle, ensure_ascii=True, separators=(",", ":"), allow_nan=False)
    os.replace(temporary, target)


def _parse_args(argv):
    tail = list(argv[argv.index("--") + 1:] if "--" in argv else argv[1:])
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--request", required=True)
    parser.add_argument("--result", required=True)
    known, _unknown = parser.parse_known_args(tail)
    return Path(known.request).resolve(), Path(known.result).resolve()


def _load_request(path):
    with path.open("r", encoding="utf-8") as handle:
        request = json.load(handle)
    if not isinstance(request, dict):
        raise ValueError("engine request must be a JSON object")
    tasks = request.get("tasks")
    if not isinstance(tasks, list):
        raise ValueError("engine request.tasks must be an array")
    if len(tasks) > 64:
        raise ValueError("engine request has too many tasks (maximum 64)")
    return request


def _boot_runtime():
    runtime_root = _runtime_python_root()
    for candidate in (runtime_root, SCRIPT_DIR):
        text = str(candidate)
        if text not in sys.path:
            sys.path.insert(0, text)
    from dsh_blender_runtime.kernel import offline_bootstrap
    offline_bootstrap.boot(modules=(), runtime_dir=str(runtime_root))
    from dsh_blender_runtime.generated import registry
    from dsh_blender_runtime.kernel import kit
    return kit, registry


def _runtime_python_root():
    raw = os.environ.get(SHARED_RUNTIME_ENV, "").strip()
    if not raw:
        return VENDOR_PY
    candidate = Path(raw).expanduser()
    if not candidate.is_absolute():
        candidate = REPO_ROOT / candidate
    candidate = candidate.resolve()
    if candidate.name == "dsh_blender_runtime" and (candidate / "__init__.py").is_file():
        candidate = candidate.parent
    if not (candidate / "dsh_blender_runtime" / "__init__.py").is_file():
        raise RuntimeError(
            "Shared precision runtime not found at %s. Set %s to a Python root containing dsh_blender_runtime, or unset it to use the bundled runtime."
            % (raw, SHARED_RUNTIME_ENV)
        )
    return candidate


def _runtime_info(kit, registry):
    import bpy

    build_hash = getattr(bpy.app, "build_hash", None)
    if isinstance(build_hash, bytes):
        build_hash = build_hash.decode("utf-8", "replace")
    scene_file = getattr(bpy.data, "filepath", "") or ""
    return {
        "kernelVersion": getattr(kit, "__version__", None),
        "moduleCount": len(getattr(registry, "MODULES", {})),
        "blenderVersion": getattr(bpy.app, "version_string", None),
        "blenderBuild": build_hash,
        "pythonVersion": platform.python_version(),
        "loadedScene": scene_file or None,
    }


def _run_task(kit, task, index):
    started = time.perf_counter()
    task_id = task.get("id") if isinstance(task, dict) else None
    if not isinstance(task_id, str) or not task_id:
        task_id = "task-%d" % index
    entry = {"id": task_id, "executed": False, "durationMs": 0}
    try:
        if not isinstance(task, dict):
            raise ValueError("task must be an object")
        address = task.get("address")
        op = task.get("op")
        args = task.get("args", {})
        if not isinstance(address, str) or not address:
            raise ValueError("task.address must be a non-empty string")
        if not isinstance(op, str) or not op:
            raise ValueError("task.op must be a non-empty string")
        if not isinstance(args, dict):
            raise ValueError("task.args must be an object")
        if address in LOCAL_MODULES:
            module = importlib.import_module(LOCAL_MODULES[address])
            result = module.call(op, args)
        else:
            api = kit.api(address)
            result = api(op, args)
        if isinstance(result, str):
            result = json.loads(result)
        if not isinstance(result, dict):
            raise ValueError("runtime op returned %s instead of an object" % type(result).__name__)
        entry["executed"] = True
        entry["result"] = result
    except Exception as error:
        entry["error"] = "%s: %s" % (type(error).__name__, str(error)[:500])
        entry["errorType"] = type(error).__name__
        entry["traceback"] = traceback.format_exc()[-4000:]
    entry["durationMs"] = int(round((time.perf_counter() - started) * 1000))
    return entry


def execute(request):
    work_dir = request.get("workDir")
    if isinstance(work_dir, str) and work_dir:
        os.environ["DSH_OUTDIR"] = work_dir
    expected_scene = request.get("scenePath")
    kit, registry = _boot_runtime()
    info = _runtime_info(kit, registry)
    if isinstance(expected_scene, str) and expected_scene:
        loaded = info.get("loadedScene")
        if not loaded:
            raise RuntimeError("the requested scene was not loaded by Blender")
        if os.path.normcase(os.path.abspath(loaded)) != os.path.normcase(os.path.abspath(expected_scene)):
            raise RuntimeError("loaded scene %s does not match requested scene %s" % (loaded, expected_scene))
    tasks = request.get("tasks") or []
    outputs = [_run_task(kit, task, index) for index, task in enumerate(tasks)]
    return {
        "schemaVersion": 1,
        "executed": True,
        "engine": info,
        "tasks": outputs,
    }


def main(argv=None):
    started = time.perf_counter()
    result_path = None
    try:
        request_path, result_path = _parse_args(list(sys.argv if argv is None else argv))
    except BaseException as error:
        sys.stderr.write("ba_engine.py: %s\n" % error)
        return 2
    try:
        request = _load_request(request_path)
        payload = execute(request)
    except BaseException as error:
        payload = {
            "schemaVersion": 1,
            "executed": False,
            "stage": "bootstrap" if not isinstance(error, (ValueError, json.JSONDecodeError)) else "request",
            "error": "%s: %s" % (type(error).__name__, str(error)[:800]),
            "traceback": traceback.format_exc()[-4000:],
        }
    payload["durationMs"] = int(round((time.perf_counter() - started) * 1000))
    try:
        _write_json(result_path, payload)
    except BaseException as error:
        sys.stderr.write("ba_engine.py: could not write result: %s\n" % error)
        return 1
    sys.stdout.write("BA_ENGINE_RESULT %s\n" % result_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
