"""Independent exact-rational oracle for src/audit (ENG06 R38-R42).

Uses only the Python standard library: fractions.Fraction is exact, and
float(Fraction) is CPython's correctly rounded int/int division (round half
to even), so it is an implementation-independent reference for
roundRatioToBinary64 / compareExactMass / withinRelativeMassTolerance /
exactCenteredEnergyNumerator. Deterministic: fixed seed, no clock, no I/O
besides stdout.

Regenerate the committed fixture (small, read by tests/fvm-exact-audit.test.ts):
  py -3.12 evidence/fvm-exact/exact_oracle.py > evidence/fvm-exact/exact-oracle-vectors.json
Larger differential corpus (not committed):  ... exact_oracle.py 1500 400
"""
from __future__ import annotations

import hashlib
import json
import math
import random
import sys
from fractions import Fraction

SEED = 20261028
MASS_CASES = 160
ENERGY_CASES = 40
UNIT = Fraction(1, 2 ** 1074)


def digest(n: int | Fraction) -> str:
    """SHA-256 of the exact integer's decimal string (keeps the fixture small)."""
    assert Fraction(n).denominator == 1
    return hashlib.sha256(str(Fraction(n).numerator).encode("ascii")).hexdigest()


def random_double(rng: random.Random) -> float:
    kind = rng.random()
    if kind < 0.08:
        return rng.choice([0.0, -0.0, 5e-324, -5e-324, sys.float_info.max, -sys.float_info.max])
    if kind < 0.20:  # subnormal
        return rng.choice([1.0, -1.0]) * rng.randrange(1, 2 ** 52) * 2.0 ** -1074
    mantissa = rng.random() + 0.5
    exponent = rng.randrange(-1074, 1024)
    try:
        value = math.ldexp(mantissa, exponent)
    except OverflowError:
        value = sys.float_info.max
    return value if rng.random() < 0.7 else -value


def perturb(rng: random.Random, xs: list[float]) -> list[float]:
    out = list(xs)
    for i in range(len(out)):
        r = rng.random()
        if r < 0.3:
            stepped = math.nextafter(out[i], math.inf if rng.random() < 0.5 else -math.inf)
            if math.isfinite(stepped):  # +-MAX_VALUE would step to +-inf
                out[i] = stepped
        elif r < 0.45:
            out[i] = random_double(rng)
    if rng.random() < 0.2 and len(out) > 1:
        rng.shuffle(out)
    return out


def units(x: float) -> int:
    q = Fraction(x) / UNIT
    assert q.denominator == 1
    return q.numerator


def mass_case(rng: random.Random) -> dict:
    n = rng.randrange(1, 7)
    before = [random_double(rng) for _ in range(n)]
    after = perturb(rng, before)
    b = sum(Fraction(x) for x in before)
    a = sum(Fraction(x) for x in after)
    d = a - b
    if d == 0:
        status, ratio = "exact_zero", 0.0
    elif b == 0:
        status, ratio = "undefined_zero_baseline", None
    else:
        try:
            ratio = float(abs(d) / abs(b))
            status = "underflow" if ratio == 0.0 else "finite"
        except OverflowError:
            status, ratio = "overflow", None
    tolerance = rng.choice([0.0, 1e-300, 2.0 ** -52, 1e-12, 0.5, 1.0, 1e300, random_double(rng)])
    tolerance = abs(tolerance)
    within = (d == 0) if b == 0 else abs(d) <= Fraction(tolerance) * abs(b)
    return {
        "before": before, "after": after,
        "beforeUnitsSha256": digest(b / UNIT), "afterUnitsSha256": digest(a / UNIT),
        "deltaUnitsSha256": digest(d / UNIT),
        "relativeDrift": ratio, "relativeDriftStatus": status,
        "tolerance": tolerance, "within": within,
    }


def energy_numerator(xs: list[float]) -> int:
    us = [units(x) for x in xs]
    return len(us) * sum(u * u for u in us) - sum(us) ** 2


def energy_case(rng: random.Random) -> dict:
    n = rng.randrange(1, 9)
    before = [random_double(rng) for _ in range(n)]
    after = perturb(rng, before)
    nb, na = energy_numerator(before), energy_numerator(after)
    # Cross-check against the definition E*n = n*sum (x-mean)^2 with exact Fractions.
    for xs, num in ((before, nb), (after, na)):
        fx = [Fraction(x) for x in xs]
        mean = sum(fx) / len(fx)
        assert len(fx) * sum((x - mean) ** 2 for x in fx) == Fraction(num, 2 ** 2148) / 1
    return {"before": before, "after": after, "beforeNumeratorSha256": digest(nb),
            "afterNumeratorSha256": digest(na), "nonincreasing": na <= nb}


def main() -> None:
    rng = random.Random(SEED)
    mass_cases = int(sys.argv[1]) if len(sys.argv) > 1 else MASS_CASES
    energy_cases = int(sys.argv[2]) if len(sys.argv) > 2 else ENERGY_CASES
    mass = [mass_case(rng) for _ in range(mass_cases)]
    energy = [energy_case(rng) for _ in range(energy_cases)]
    json.dump({"schema": "golhex-3d/eng06-exact-oracle/v1", "seed": SEED,
               "generator": "evidence/fvm-exact/exact_oracle.py",
               "python": sys.version.split()[0], "mass": mass, "energy": energy},
              sys.stdout, indent=None, separators=(",", ":"))
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
