#!/usr/bin/env python3
"""Access the bundled dsh_blender_runtime from a project build script.

The plugin always runs build.py through ba_blender.py, which calls boot() before
the script starts. Importing this module directly also bootstraps the runtime, so
a script can use either::

    from ba_precision import api
    shapegen = api("geometry.shapegen")
    shapegen("revolve", {"profile": [[40, 0], [40, 80]], "name": "Shade"})

or the equivalent ``from dsh_blender_runtime.kernel import kit`` after this
module has been imported. Only Blender Python and the vendored runtime are used.
"""
from __future__ import annotations

import sys
import os
from pathlib import Path

sys.dont_write_bytecode = True

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
VENDOR_PY = REPO_ROOT / "vendor" / "python"
SHARED_RUNTIME_ENV = "BLENDER_ANYTHING_ENGINE_RUNTIME"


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


def _ensure_import_paths():
    for candidate in (_runtime_python_root(), SCRIPT_DIR):
        text = str(candidate)
        if text not in sys.path:
            sys.path.insert(0, text)


def boot():
    """Boot the vendored runtime once and return its kernel.kit module."""
    _ensure_import_paths()
    kernel = sys.modules.get("dsh_rt_kernel")
    if kernel is None or not callable(getattr(kernel, "api", None)):
        from dsh_blender_runtime.kernel import offline_bootstrap
        offline_bootstrap.boot(modules=(), runtime_dir=str(_runtime_python_root()))
    from dsh_blender_runtime.kernel import kit
    return kit


def api(address):
    """Return a runtime module API, for example api("geometry.shapegen")."""
    return boot().api(str(address))


def call(address, op, args=None):
    """Call one runtime op and return its parsed JSON object."""
    return api(address)(str(op), args or {})


def shapegen(op, args=None):
    """Convenience wrapper around the geometry.shapegen module API."""
    return call("geometry.shapegen", op, args)


def kernel_version():
    return str(getattr(boot(), "__version__", "unknown"))
