#!/usr/bin/env python3
"""Tool3D-Print validator score for the golhex-3d GLB exports (ROADMAP-#13 DoD).

Runs the REAL Tool3D-Print gates (marcohost33-maker/tool3d-print, pinned commit,
read-only checkout) on the GLBs written by tools/export-print-glbs.mjs:

  mesh_ok          validator/mesh_check.evaluate_mesh (watertight, edge/vertex manifold,
                   winding, volume, exact self-intersection kernel)
  printability_ok  wall thickness, overhang, trapped volume, clearance, bed fit, bridge,
                   composed EXACTLY as validator/_release_export_core.py (pinned commit,
                   lines 413-480) composes them: NOT_RUN of a present mesh counts as FAIL,
                   an undeclared build volume is the only advisory bed_fit term
  release          validator/release_verdict.evaluate_release_gates (strict) over the full
                   Tool3D gate table; gates nothing here measures stay NOT_RUN

for every threshold profile in Tool3D's profiles/threshold_profiles.json.

Frame and scale (declared, not guessed): glTF is +Y up, Tool3D builds along +Z, so
(x, y, z)_gltf -> (x, -z, y), then the part is scaled by --mm-per-unit and lowered onto
the bed (min z = 0). glTF's nominal unit is the metre; a literal 1 unit = 1 m would make
every part metres tall, so the print scale is an explicit owner parameter (default 5 mm
per model unit, i.e. hexagon edge 5 mm). The scale is recorded in the evidence.

Usage (venv with Tool3D's hash-pinned pylock.ci.toml set):
  python -I research/tool3d_print_score.py --tool3d ../tool3d-print [--write]
Without --write the committed evidence is checked (verdicts/reasons exact, numbers rel 1e-6).
Exit codes: 0 reproduced/written, 1 drift, 2 precondition failed (pin, dirty tree, inputs).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import subprocess
import sys
from pathlib import Path
from typing import Any

TOOL3D_REPO = "marcohost33-maker/tool3d-print"
TOOL3D_COMMIT = "1811a7b48ac5a4c58dc0f416a382cda1d0831caf"
SCHEMA = "golhex-tool3d-print-score-v1"
EVIDENCE = Path("evidence/print/tool3d-print-score.json")
INPUTS = ("l1-number-field.glb", "sn-golden-quadric.glb", "sn-torus.glb")
REL_TOL = 1e-6


def fail(message: str) -> None:
    print(f"PRECONDITION: {message}", file=sys.stderr)
    raise SystemExit(2)


def git(tool3d: Path, *args: str) -> str:
    return subprocess.run(["git", "-C", str(tool3d), *args], check=True, capture_output=True, text=True).stdout.strip()


def pinned_tool3d(tool3d: Path) -> dict[str, str]:
    """Fail closed unless the checkout is exactly the pinned commit with a clean tree."""
    head = git(tool3d, "rev-parse", "HEAD")
    if head != TOOL3D_COMMIT:
        fail(f"tool3d-print HEAD {head} != pinned {TOOL3D_COMMIT}")
    if git(tool3d, "status", "--porcelain", "--untracked-files=no"):
        fail("tool3d-print working tree has local modifications")
    return {"repo": TOOL3D_REPO, "commit": head, "validator_tree": git(tool3d, "rev-parse", "HEAD:validator")}


def rounded(value: Any) -> Any:
    """JSON-stable view of a verdict dict: floats to 10 significant digits, NaN/inf as strings."""
    if isinstance(value, float):
        if not math.isfinite(value):
            return str(value)
        return float(f"{value:.10g}")
    if isinstance(value, dict):
        return {str(k): rounded(v) for k, v in sorted(value.items())}
    if isinstance(value, (list, tuple)):
        return [rounded(v) for v in value]
    if hasattr(value, "tolist"):
        return rounded(value.tolist())
    return value


def summary(verdict: Any) -> dict[str, Any]:
    data = verdict.as_dict() if hasattr(verdict, "as_dict") else dict(vars(verdict))
    out: dict[str, Any] = {"verdict": data.get("verdict"), "reasons": sorted(set(data.get("reasons", [])))}
    if "metrics" in data:
        out["metrics"] = rounded(data["metrics"])
    return out


def print_frame(mesh: Any, mm_per_unit: float) -> Any:
    import numpy as np

    rotate = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]], dtype=np.float64)  # +Y up -> +Z up
    part = mesh.copy()
    part.apply_transform(rotate)
    part.apply_scale(mm_per_unit)
    part.apply_translation([0.0, 0.0, -float(part.bounds[0][2])])
    return part


def score_part(modules: dict[str, Any], mesh: Any, profiles: dict[str, Any]) -> dict[str, Any]:
    mc, wt, cl, bf, br, oh, tv, rv, worst = (
        modules["mesh_check"], modules["wall"], modules["clearance"], modules["bed"], modules["bridge"],
        modules["overhang"], modules["trapped"], modules["release_verdict"], modules["worst"],
    )
    mesh_result = mc.evaluate_mesh(mesh)
    result: dict[str, Any] = {
        "mesh_ok": {"verdict": mesh_result.verdict, "mesh_ok": mesh_result.mesh_ok, "reasons": sorted(set(mesh_result.reasons))},
        "extents_mm": rounded([float(v) for v in mesh.extents]),
        "volume_mm3": rounded(float(mesh.volume)),
        "profiles": {},
    }
    for name, profile in sorted(profiles.items()):
        # Composition mirrors validator/_release_export_core.py @ TOOL3D_COMMIT (no spec targets:
        # a GLB carries none, so the profile values bind and layer height is the composer's 0.2 mm).
        layer_height = 0.2
        min_wall = float(profile["min_wall_mm"])
        recommended = profile.get("recommended_wall_mm")
        wall = wt.evaluate_wall_thickness(
            mesh, min_wall_mm=min_wall,
            recommended_wall_mm=max(float(recommended), min_wall) if recommended is not None else None,
        )
        clearance = cl.evaluate_clearance(mesh, min_clearance_mm=float(profile["min_clearance_mm"]))
        bed = bf.evaluate_bed_fit(mesh, profile, layer_height_mm=layer_height)
        span = profile.get("max_bridge_span_mm")
        bridge = br.evaluate_bridge_span(mesh, max_bridge_span_mm=float(span) if span is not None else None,
                                         layer_height_mm=layer_height)
        overhang = oh.evaluate_overhang(
            mesh,
            max_overhang_no_support_deg=float(profile["max_overhang_no_support_deg"]),
            max_overhang_light_support_deg=float(profile["max_overhang_light_support_deg"]),
            max_unsupported_area_ratio=(float(profile["max_unsupported_area_ratio"])
                                        if profile.get("max_unsupported_area_ratio") is not None else None),
            layer_height_mm=layer_height,
        )
        trapped = tv.evaluate_trapped_volume(profile, mesh, spec_min_drain_aperture_mm=None)
        wall_v = "FAIL" if wall.verdict == "NOT_RUN" else wall.verdict
        overhang_v = "FAIL" if overhang.verdict == "NOT_RUN" else overhang.verdict
        trapped_v = "FAIL" if trapped.verdict == "NOT_RUN" else trapped.verdict
        bed_v = bed.verdict
        if bed_v == "WARNING" and set(bed.reasons) == {"PRINT.BUILD_VOLUME.NOT_RUN"}:
            bed_v = "PASS"
        extra = ["FAIL" if v == "NOT_RUN" else v for v in (clearance.verdict, bed_v, bridge.verdict)]
        printability = worst(wall_v, overhang_v, trapped_v, *extra)
        gates = {
            "schema_ok": "NOT_RUN",  # no Tool3D spec exists for a GLB export
            "cad_ok": "NOT_RUN",  # the field generator, not CadQuery/STEP, is the geometry source
            "mesh_ok": mesh_result.verdict,
            "printability_ok": printability,
            "3mf_conformance_ok": "NOT_RUN",
            "manifest_ok": "NOT_RUN",
            "replay_ok": "NOT_RUN",
            "slicer_profile_locked": "NOT_RUN",
            "human_confirmed": "NOT_RUN",
        }
        release = rv.evaluate_release_gates(gates, strict=True)
        result["profiles"][name] = {
            "printability_ok": printability,
            "terms": {
                "wall_thickness": summary(wall), "overhang": summary(overhang), "trapped_volume": summary(trapped),
                "clearance": summary(clearance), "bed_fit": summary(bed), "bridge": summary(bridge),
            },
            "release": {"verdict": release.verdict, "release_ok": release.release_ok,
                        "diagnostic_ok": release.diagnostic_ok, "reasons": list(release.reasons)},
        }
    return result


def drift(expected: Any, actual: Any, path: str = "$") -> list[str]:
    if isinstance(expected, dict) and isinstance(actual, dict):
        out: list[str] = []
        for key in sorted(set(expected) | set(actual)):
            if key not in expected or key not in actual:
                out.append(f"{path}.{key}: present on one side only")
            else:
                out.extend(drift(expected[key], actual[key], f"{path}.{key}"))
        return out
    if isinstance(expected, list) and isinstance(actual, list):
        if len(expected) != len(actual):
            return [f"{path}: length {len(expected)} != {len(actual)}"]
        return [d for i, (e, a) in enumerate(zip(expected, actual)) for d in drift(e, a, f"{path}[{i}]")]
    if isinstance(expected, float) or isinstance(actual, float):
        if isinstance(expected, (int, float)) and isinstance(actual, (int, float)) and not isinstance(expected, bool):
            scale = max(abs(expected), abs(actual), 1e-300)
            return [] if abs(expected - actual) <= REL_TOL * scale else [f"{path}: {expected} != {actual}"]
    return [] if expected == actual else [f"{path}: {expected!r} != {actual!r}"]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--tool3d", type=Path, default=Path("../tool3d-print"))
    parser.add_argument("--glb-dir", type=Path, default=Path("build/print"))
    parser.add_argument("--mm-per-unit", type=float, default=5.0)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    if not (math.isfinite(args.mm_per_unit) and args.mm_per_unit > 0):
        fail("--mm-per-unit must be finite and > 0")
    tool3d = args.tool3d.resolve()
    pin = pinned_tool3d(tool3d)
    sys.path.insert(0, str(tool3d))
    import trimesh  # noqa: E402  (Tool3D's pinned dependency set)
    from validator import (  # noqa: E402
        bed_fit_check, bridge_span_check, clearance_check, mesh_check, overhang_check,
        release_verdict, trapped_volume_check, wall_thickness_check,
    )
    from validator._release_export_core import _worst  # noqa: E402  (the composer's own ordering)

    modules = {
        "mesh_check": mesh_check, "wall": wall_thickness_check, "clearance": clearance_check, "bed": bed_fit_check,
        "bridge": bridge_span_check, "overhang": overhang_check, "trapped": trapped_volume_check,
        "release_verdict": release_verdict, "worst": _worst,
    }
    profiles = json.loads((tool3d / "profiles/threshold_profiles.json").read_text(encoding="utf-8"))["profiles"]
    parts: dict[str, Any] = {}
    for name in INPUTS:
        path = args.glb_dir / name
        if not path.is_file():
            fail(f"{path} missing; run `npm run build && node tools/export-print-glbs.mjs`")
        data = path.read_bytes()
        mesh = trimesh.load(path, file_type="glb", force="mesh")
        part = print_frame(mesh, args.mm_per_unit)
        parts[name] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
                       "faces": int(len(part.faces)), "vertices": int(len(part.vertices)),
                       **score_part(modules, part, profiles)}
    # Negative controls: the gates above must be able to say no on this exact pipeline.
    import numpy as np  # noqa: E402

    reference = print_frame(trimesh.load(args.glb_dir / INPUTS[0], file_type="glb", force="mesh"), args.mm_per_unit)
    open_shell = trimesh.Trimesh(vertices=reference.vertices.copy(), faces=reference.faces[:-1].copy(), process=False)
    open_verdict = mesh_check.evaluate_mesh(open_shell)
    metres = print_frame(trimesh.load(args.glb_dir / INPUTS[0], file_type="glb", force="mesh"), 0.001)
    fdm = profiles["fdm_pla_0p4_nozzle_general"]
    metres_bed = bed_fit_check.evaluate_bed_fit(metres, fdm, layer_height_mm=0.2)
    flipped = reference.copy()
    flipped.faces = np.ascontiguousarray(flipped.faces[:, ::-1])
    flipped_verdict = mesh_check.evaluate_mesh(flipped)
    negative_controls = {
        "open_shell_one_face_removed": {"mesh_ok": open_verdict.verdict, "reasons": sorted(set(open_verdict.reasons))},
        "inverted_winding": {"mesh_ok": flipped_verdict.verdict, "reasons": sorted(set(flipped_verdict.reasons))},
        "scale_misread_0p001_mm_per_unit": {"bed_fit": metres_bed.verdict, "reasons": sorted(set(metres_bed.reasons))},
    }
    if open_verdict.verdict != "FAIL" or flipped_verdict.verdict != "FAIL" or metres_bed.verdict != "FAIL":
        print(f"NEGATIVE CONTROL FAILED: {negative_controls}", file=sys.stderr)
        return 1
    evidence = {
        "schema": SCHEMA,
        "tool3d": pin,
        "environment": {"python": ".".join(map(str, sys.version_info[:3])), "trimesh": trimesh.__version__},
        "frame": {"from": "glTF +Y up", "to": "Tool3D +Z build direction", "rotation": "(x, y, z) -> (x, -z, y)",
                  "mm_per_unit": args.mm_per_unit, "bed": "min z = 0"},
        "parts": parts,
        "negative_controls": negative_controls,
        "claim_boundary": (
            "Tool3D mesh_ok and printability_ok terms measured on the GLB as exported, at the declared scale and "
            "orientation, with Tool3D's general profiles (no machine build volume declared). schema/cad/3MF/manifest/"
            "replay/slicer/human gates are NOT_RUN, so Tool3D's strict release verdict cannot be PASS: this is a "
            "validator SCORE for review, not a manufacturing release."
        ),
    }
    if args.write:
        EVIDENCE.parent.mkdir(parents=True, exist_ok=True)
        EVIDENCE.write_text(json.dumps(evidence, indent=2, sort_keys=False) + "\n", encoding="utf-8")
        print(f"wrote {EVIDENCE}")
        return 0
    committed = json.loads(EVIDENCE.read_text(encoding="utf-8"))
    differences = drift(committed, evidence)
    # The environment line (python patch level) is informative, not part of the claim.
    differences = [d for d in differences if not d.startswith("$.environment")]
    if differences:
        print("DRIFT:\n  " + "\n  ".join(differences[:40]))
        return 1
    print(f"{EVIDENCE}: reproduced against {TOOL3D_REPO}@{TOOL3D_COMMIT[:12]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
