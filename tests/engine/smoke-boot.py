"""Headless smoke check for the vendored dsh_blender_runtime offline bootstrap."""
from __future__ import annotations

import json
import sys
import traceback
from pathlib import Path

sys.dont_write_bytecode = True

MARKER = "BA_ENGINE_SMOKE "
REPO_ROOT = Path(__file__).resolve().parents[2]
VENDOR_PY = REPO_ROOT / "vendor" / "python"


def main() -> int:
    checks: dict[str, object] = {}
    try:
        sys.path.insert(0, str(VENDOR_PY))
        from dsh_blender_runtime.kernel import offline_bootstrap

        offline_bootstrap.boot(modules=(), runtime_dir=str(VENDOR_PY))
        from dsh_blender_runtime.generated import registry
        from dsh_blender_runtime.kernel import kit

        checks["boot"] = True
        checks["modules"] = len(registry.MODULES)

        audit = kit.api("workflow.audit")
        mesh = audit("mesh", {"self_intersect": True})
        checks["auditMesh"] = {
            "ok": mesh.get("ok"),
            "error": mesh.get("error"),
            "keys": sorted(mesh.keys())[:16],
        }

        measured = audit("measure", {"neighbors": False})
        checks["auditMeasure"] = {
            "ok": measured.get("ok"),
            "error": measured.get("error"),
            "items": len(measured.get("items") or []),
        }

        imgtools = kit.api("render.imgtools")
        images = imgtools("selftest", {})
        checks["imgtools"] = {"ok": images.get("ok"), "evidence": images.get("evidence")}

        shapesolve = kit.api("geometry.shapesolve")
        help_info = shapesolve("help", {})
        checks["shapesolve"] = {"ops": sorted((help_info.get("ops") or {}).keys()), "version": help_info.get("version")}

        shapegen = kit.api("geometry.shapegen")
        revolved = shapegen("revolve", {
            "profile": [[35, 0], [35, 5], [30, 10], [30, 60], [40, 80]],
            "name": "SmokeShade",
            "segments": 16,
        })
        import bpy

        smoke_object = bpy.data.objects.get("SmokeShade")
        checks["shapegen"] = {
            "ok": revolved.get("ok"),
            "object": revolved.get("object"),
            "exists": smoke_object is not None,
            "dimensions": [round(float(v), 4) for v in smoke_object.dimensions] if smoke_object else None,
        }

        ok = bool(
            checks.get("boot")
            and checks["auditMesh"]["ok"] is True
            and checks["auditMeasure"]["ok"] is True
            and checks["imgtools"]["ok"] is True
            and "solve" in checks["shapesolve"]["ops"]
            and checks["shapegen"]["ok"] is True
            and checks["shapegen"]["exists"] is True
        )
        payload = {"ok": ok, "checks": checks}
    except Exception as error:
        payload = {"ok": False, "checks": checks, "error": f"{type(error).__name__}: {error}", "traceback": traceback.format_exc()}
    print(MARKER + json.dumps(payload, ensure_ascii=True, separators=(",", ":")))
    return 0 if payload.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
