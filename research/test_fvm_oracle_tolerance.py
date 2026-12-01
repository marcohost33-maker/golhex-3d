"""Discrimination check for tolerance() in research/fvm_neumann_oracle.py (positive + negative controls).

usage: python -I research/test_fvm_oracle_tolerance.py   (exit 1 if any case is unexpected)
Uses the two drifts from CI run on bc4ea1a (2026-12-01) as the positive case.
"""
import importlib.util
import math
import pathlib
import sys

spec = importlib.util.spec_from_file_location("oracle", str(pathlib.Path(__file__).with_name("fvm_neumann_oracle.py")))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

CI_REL = (-0.0016638654669756273, -0.0016638654729563653)
CI_ORD = (1.1225928770923532, 1.1225928730509183)


def ok(e, a, key):
    return not m.compare({key: e}, {key: a})


cases = [
    ("old rule rejects CI relError drift (control)", not (abs(CI_REL[0] - CI_REL[1]) <= max(1e-12, 1e-9 * abs(CI_REL[0]))), True),
    ("old rule rejects CI order drift (control)", not (abs(CI_ORD[0] - CI_ORD[1]) <= max(1e-12, 1e-9 * abs(CI_ORD[0]))), True),
    ("new: CI relErrorNominalRadius drift accepted", ok(*CI_REL, "relErrorNominalRadius"), True),
    ("new: CI observedOrder drift accepted", ok(*CI_ORD, "observedOrder"), True),
    ("new: relError +1e-7 rejected", ok(CI_REL[0], CI_REL[0] + 1e-7, "relErrorNominalRadius"), False),
    ("new: relError +2e-9 rejected", ok(CI_REL[0], CI_REL[0] + 2e-9, "relErrorAreaEquivalentRadius"), False),
    ("new: relativeSplit +1e-8 rejected", ok(0.0042, 0.0042 + 1e-8, "relativeSplit"), False),
    ("new: observedOrder +1e-4 rejected", ok(CI_ORD[0], CI_ORD[0] + 1e-4, "observedOrder"), False),
    ("new: relError NaN rejected", ok(CI_REL[0], math.nan, "relErrorNominalRadius"), False),
    ("new: order NaN rejected", ok(CI_ORD[0], math.nan, "observedOrder"), False),
    ("unchanged: lambda +1e-8 rel rejected", ok(3.384317283092611, 3.384317283092611 * (1 + 1e-8), "lambda1"), False),
    ("unchanged: lambda in list +1e-8 rel rejected", not m.compare({"lambda1Pair": [3.38, 3.38]}, {"lambda1Pair": [3.38, 3.38 * (1 + 1e-8)]}), False),
    ("nested: relError in list of dicts accepted", not m.compare({"rows": [{"relErrorNominalRadius": CI_REL[0]}]}, {"rows": [{"relErrorNominalRadius": CI_REL[1]}]}), True),
]
bad = 0
for name, got, want in cases:
    flag = "PASS" if got == want else "FAIL"
    bad += got != want
    print(f"{flag}  {name}: got {got}, want {want}")
print(f"{len(cases) - bad}/{len(cases)} as expected")
sys.exit(1 if bad else 0)
