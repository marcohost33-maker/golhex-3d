#!/usr/bin/env python3
"""Independent numerical oracle for the golhex-3d no-flux (Neumann) FVM operator.

Issue #23: boundary V&V beyond structural invariants.

This script does NOT import or translate the TypeScript implementation. It
rebuilds the 6+2 hex-prism finite-volume Laplacian directly from the formulas
in docs/FVM_operator.md (c_xy = 2/(9 a^2), c_z = 1/h^2, homogeneous no-flux
faces contribute zero flux) and evaluates it with numpy.linalg.eigh.

Outputs evidence/fvm-neumann-v1.json, which the CI gate
tests/fvm-neumann.test.ts compares against the production operator
(cross-implementation check, R2 tolerance per ADR-001).

Usage (from the repository root):
    python3 -I research/fvm_neumann_oracle.py            # regenerate the evidence
    python3 -I research/fvm_neumann_oracle.py --check    # recompute, compare, exit 1 on drift

Dependencies: Python >= 3.10, numpy. No PRNG is used.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import platform
import sys
from pathlib import Path

import numpy as np

SCHEMA = "golhex-3d-fvm-neumann-evidence-v1"

# Same axial direction set as src/hex/grid.ts (order is irrelevant for the
# operator, only the undirected neighbour set matters).
PLANAR_DIRECTIONS = ((1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1))

# Lame / McCartin: Neumann eigenvalues of the equilateral triangle with side s
# are (m^2 + m n + n^2) * 16 pi^2 / (9 s^2), m, n >= 0.
TRIANGLE_SIDE = 1.0
LAME_UNIT = 16.0 * math.pi ** 2 / (9.0 * TRIANGLE_SIDE ** 2)
LAME_10 = 1.0 * LAME_UNIT  # (m,n) = (1,0) and (0,1): double eigenvalue
LAME_11 = 3.0 * LAME_UNIT  # (m,n) = (1,1): simple eigenvalue
# m^2 + m n + n^2 for the first nine nonzero triangle Neumann modes, with multiplicity.
TRIANGLE_MODE_MULTIPLES = (1, 1, 3, 4, 4, 7, 7, 9, 9)
# First zero of J1' (Neumann disk, angular order 1): lambda = (J1P_1 / R)^2, double.
J1P_1 = 1.8411837813406593


def coefficients(edge_length: float, height: float) -> tuple[float, float]:
    return 2.0 / (9.0 * edge_length ** 2), 1.0 / height ** 2


def operator_matrix(width: int, height_cells: int, depth: int, edge_length: float, height: float) -> np.ndarray:
    """Dense matrix of the no-flux FVM Laplacian, index I = z*W*H + r*W + q."""
    c_xy, c_z = coefficients(edge_length, height)
    n = width * height_cells * depth
    matrix = np.zeros((n, n))

    def index(q: int, r: int, z: int) -> int:
        return z * width * height_cells + r * width + q

    for z in range(depth):
        for r in range(height_cells):
            for q in range(width):
                i = index(q, r, z)
                for dq, dr in PLANAR_DIRECTIONS:
                    qq, rr = q + dq, r + dr
                    if 0 <= qq < width and 0 <= rr < height_cells:
                        matrix[i, index(qq, rr, z)] += c_xy
                        matrix[i, i] -= c_xy
                for dz in (-1, 1):
                    zz = z + dz
                    if 0 <= zz < depth:
                        matrix[i, index(q, r, zz)] += c_z
                        matrix[i, i] -= c_z
    return matrix


def matrix_oracle(shape: dict, geometry: dict, diffusivity: float = 1.0) -> dict:
    w, h, d = shape["width"], shape["height"], shape["depth"]
    a, hz = geometry["edgeLength"], geometry["height"]
    matrix = operator_matrix(w, h, d, a, hz)
    eigenvalues = np.linalg.eigvalsh(matrix)  # ascending
    scale = float(np.abs(eigenvalues).max())
    tolerance = 1e-10 * scale
    c_xy, c_z = coefficients(a, hz)
    dt_max = 1.0 / (diffusivity * (6.0 * c_xy + 2.0 * c_z))
    return {
        "shape": shape,
        "geometry": geometry,
        "cells": w * h * d,
        "symmetryDefectMax": float(np.abs(matrix - matrix.T).max()),
        "rowSumAbsMax": float(np.abs(matrix.sum(axis=1)).max()),
        "nullity": int(np.sum(np.abs(eigenvalues) <= tolerance)),
        "maxEigenvalue": float(eigenvalues[-1]),
        "minEigenvalue": float(eigenvalues[0]),
        "eigenvaluesAscending": [float(v) for v in eigenvalues],
        "explicitEuler": {
            "diffusivity": diffusivity,
            "dtMax": dt_max,
            "minAmplificationFactor": float(1.0 + dt_max * diffusivity * eigenvalues[0]),
            "note": "forward Euler is stable on the boundary-inclusive operator iff min amplification >= -1",
        },
    }


def vertical_neumann_eigenvalues(depth: int, height: float) -> list[float]:
    """Exact eigenvalues of the 1D cell-centred no-flux second difference."""
    return [-(4.0 / height ** 2) * math.sin(math.pi * m / (2.0 * depth)) ** 2 for m in range(depth)]


def kronecker_check(shape: dict, geometry: dict) -> dict:
    w, h, d = shape["width"], shape["height"], shape["depth"]
    a, hz = geometry["edgeLength"], geometry["height"]
    full = np.sort(np.linalg.eigvalsh(operator_matrix(w, h, d, a, hz)))
    lateral = np.linalg.eigvalsh(operator_matrix(w, h, 1, a, hz))
    vertical = np.array(vertical_neumann_eigenvalues(d, hz))
    combined = np.sort((lateral[:, None] + vertical[None, :]).ravel())
    return {
        "shape": shape,
        "geometry": geometry,
        "maxAbsDifference": float(np.abs(full - combined).max()),
    }


def short_diagonal_even_basis(n_side: int) -> tuple[np.ndarray, list[int]]:
    """Orthonormal basis of rhombus fields even under (q,r) -> (N-1-r, N-1-q).

    Returns the basis matrix (columns) and, per column, the representative
    flat lateral index (r*N + q) of the orbit.
    """
    columns: list[np.ndarray] = []
    representatives: list[int] = []
    seen: set[int] = set()
    for r in range(n_side):
        for q in range(n_side):
            i = r * n_side + q
            if i in seen:
                continue
            j = (n_side - 1 - q) * n_side + (n_side - 1 - r)
            vector = np.zeros(n_side * n_side)
            if i == j:
                vector[i] = 1.0
            else:
                vector[i] = vector[j] = 1.0 / math.sqrt(2.0)
            seen.update((i, j))
            columns.append(vector)
            representatives.append(i)
    return np.array(columns).T, representatives


def cell_centres(n_side: int, spacing: float) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Area-equivalent placement: cell (q,r) owns lattice parallelogram [q,q+1]x[r,r+1]."""
    q, r = np.meshgrid(np.arange(n_side), np.arange(n_side))
    q = q.ravel()
    r = r.ravel()
    x = spacing * ((q + 0.5) + (r + 0.5) / 2.0)
    y = spacing * (math.sqrt(3.0) / 2.0) * (r + 0.5)
    return x, y, q, r


def lame_11_mode(x: np.ndarray, y: np.ndarray) -> np.ndarray:
    """Closed-form (1,1) Neumann eigenfunction of the triangle tiling.

    Sum of three plane waves with |k| = 4 pi / (sqrt(3) s) along 90/210/330
    degrees; its mirror lines contain all edges of the rhombus and its short
    diagonal, and -Laplace(phi) = LAME_11 * phi.
    """
    kappa = 4.0 * math.pi / (math.sqrt(3.0) * TRIANGLE_SIDE)
    total = np.zeros_like(x)
    for theta in (math.pi / 2.0, 7.0 * math.pi / 6.0, 11.0 * math.pi / 6.0):
        total += np.cos(kappa * (x * math.cos(theta) + y * math.sin(theta)))
    return total


def lame_11_self_check(samples: int = 41, step: float = 1e-5) -> dict:
    """Checks the closed-form reference instead of trusting it.

    Central differences verify -Laplace(phi) = LAME_11 * phi in the interior and
    a vanishing normal derivative on the four rhombus edges and the short
    diagonal (the mirror line that maps the rhombus sector onto the triangle).
    """
    s = TRIANGLE_SIDE
    e_q = np.array([1.0, 0.0])
    e_r = np.array([0.5, math.sqrt(3.0) / 2.0])
    corners = {"o": np.zeros(2), "q": s * e_q, "r": s * e_r, "qr": s * (e_q + e_r)}
    segments = [("o", "q"), ("o", "r"), ("q", "qr"), ("r", "qr"), ("q", "r")]

    def phi(point: np.ndarray) -> float:
        return float(lame_11_mode(np.array([point[0]]), np.array([point[1]]))[0])

    normal_max = 0.0
    for start, end in segments:
        a, b = corners[start], corners[end]
        tangent = (b - a) / np.linalg.norm(b - a)
        normal = np.array([-tangent[1], tangent[0]])
        for t in np.linspace(0.0, 1.0, samples):
            p = a + t * (b - a)
            derivative = (phi(p + step * normal) - phi(p - step * normal)) / (2.0 * step)
            normal_max = max(normal_max, abs(derivative))

    residual_max = 0.0
    lap_step = 1e-4
    for u in np.linspace(0.1, 0.9, 9):
        for v in np.linspace(0.1, 0.9, 9):
            p = s * (u * e_q + v * e_r)
            lap = (phi(p + [lap_step, 0]) + phi(p - [lap_step, 0]) + phi(p + [0, lap_step])
                   + phi(p - [0, lap_step]) - 4.0 * phi(p)) / lap_step ** 2
            residual_max = max(residual_max, abs(-lap - LAME_11 * phi(p)) / LAME_11)
    return {
        "maxAbsNormalDerivativeOnEdgesAndShortDiagonal": normal_max,
        "maxRelativeHelmholtzResidual": residual_max,
        "note": "central differences; expected O(step^2) and O(lapStep^2) residuals, not exact zero",
    }


def rms(values: np.ndarray) -> float:
    return float(math.sqrt(float(np.mean(values ** 2)))) if values.size else 0.0


def lateral_refinement(levels: list[int]) -> dict:
    rows = []
    for n_side in levels:
        spacing = TRIANGLE_SIDE / n_side  # lateral centre distance d = sqrt(3) a
        edge_length = spacing / math.sqrt(3.0)
        lateral = operator_matrix(n_side, n_side, 1, edge_length, 1.0)
        basis, _ = short_diagonal_even_basis(n_side)
        reduced = basis.T @ lateral @ basis
        values, vectors = np.linalg.eigh(reduced)
        order = np.argsort(-values)  # least negative first; 0 is the null mode
        values = -values[order]
        vectors = vectors[:, order]

        x, y, q, r = cell_centres(n_side, spacing)
        exact = lame_11_mode(x, y)
        discrete = basis @ vectors[:, 3]
        discrete *= float(exact @ exact) / float(discrete @ exact)  # least-squares scale and sign
        error = discrete - exact
        boundary = (q == 0) | (r == 0) | (q == n_side - 1) | (r == n_side - 1)
        truncation = lateral @ exact + LAME_11 * exact
        ring2 = (q >= 2) & (r >= 2) & (q <= n_side - 3) & (r <= n_side - 3)

        rows.append({
            "n": n_side,
            "sectorEigenvaluesOverLameUnit": [float(v / LAME_UNIT) for v in values[1:10]],
            "lateralSpacing": spacing,
            "edgeLength": edge_length,
            "nullEigenvalue": float(values[0]),
            "lambda10Pair": [float(values[1]), float(values[2])],
            "lambda11": float(values[3]),
            "relErrorLambda10Low": float((values[1] - LAME_10) / LAME_10),
            "relErrorLambda10High": float((values[2] - LAME_10) / LAME_10),
            "relErrorLambda11": float((values[3] - LAME_11) / LAME_11),
            "eigenfunction11Rms": {
                "global": rms(error),
                "interior": rms(error[~boundary]),
                "boundary": rms(error[boundary]),
            },
            "truncation11Max": {
                "boundary": float(np.abs(truncation[boundary]).max()),
                "interiorRing2": float(np.abs(truncation[ring2]).max()) if ring2.any() else None,
            },
        })

    def order(key_fn) -> list[dict]:
        out = []
        for coarse, fine in zip(rows, rows[1:]):
            e_c, e_f = abs(key_fn(coarse)), abs(key_fn(fine))
            out.append({
                "from": coarse["n"],
                "to": fine["n"],
                "observedOrder": math.log(e_c / e_f) / math.log(fine["n"] / coarse["n"]),
            })
        return out

    def richardson_first_order(value_fn, reference: float) -> list[dict]:
        out = []
        for coarse, fine in zip(rows, rows[1:]):
            nc, nf = coarse["n"], fine["n"]
            extrapolated = (nf * value_fn(fine) - nc * value_fn(coarse)) / (nf - nc)
            out.append({"from": nc, "to": nf, "extrapolated": extrapolated,
                        "relError": (extrapolated - reference) / reference})
        return out

    finest = rows[-1]
    leading = [
        finest["n"] * (value - exact) / exact
        for value, exact in zip(finest["sectorEigenvaluesOverLameUnit"], TRIANGLE_MODE_MULTIPLES)
    ]
    split = [
        {"n": row["n"], "relativeSplit": (row["lambda10Pair"][1] - row["lambda10Pair"][0]) / LAME_10}
        for row in rows
    ]
    mode_dependence = {
        "question": "is the O(h) eigenvalue error a pure dilation (effective boundary shift)?",
        "test": "a pure similarity dilation gives the same relative error for every mode",
        "exactMultiplesOfLameUnit": list(TRIANGLE_MODE_MULTIPLES),
        "leadingCoefficientNTimesRelError": {"n": finest["n"], "perMode": leading},
        "leadingCoefficientSpread": max(leading) - min(leading),
        "pairSplit": split,
        "pairSplitObservedOrder": [
            {"from": c["n"], "to": f["n"],
             "observedOrder": math.log(c["relativeSplit"] / f["relativeSplit"]) / math.log(f["n"] / c["n"])}
            for c, f in zip(split, split[1:])
        ],
        "verdict": "REFUTED: coefficients differ per mode and the D3 pair splits at O(h)",
    }

    return {
        "domain": "60-degree rhombus, side 1 (axial N x N lateral grid, area-equivalent cell placement)",
        "sector": "fields even under reflection across the short diagonal == equilateral-triangle Neumann problem",
        "reference": "Lame/McCartin: (m^2+mn+n^2) * 16 pi^2 / (9 s^2)",
        "lame10": LAME_10,
        "lame11": LAME_11,
        "referenceSelfCheck": lame_11_self_check(),
        "rows": rows,
        "observedOrderLambda10Low": order(lambda row: row["relErrorLambda10Low"]),
        "observedOrderLambda11": order(lambda row: row["relErrorLambda11"]),
        "observedOrderEigenfunction11GlobalRms": order(lambda row: row["eigenfunction11Rms"]["global"]),
        "observedOrderEigenfunction11BoundaryRms": order(lambda row: row["eigenfunction11Rms"]["boundary"]),
        "richardsonFirstOrderLambda10Low": richardson_first_order(lambda row: row["lambda10Pair"][0], LAME_10),
        "richardsonFirstOrderLambda11": richardson_first_order(lambda row: row["lambda11"], LAME_11),
        "modeDependence": mode_dependence,
    }


def vertical_refinement(levels: list[int], length: float = 1.0) -> dict:
    exact = (math.pi / length) ** 2
    rows = []
    for depth in levels:
        h = length / depth
        discrete = -vertical_neumann_eigenvalues(depth, h)[1]
        rows.append({"depth": depth, "height": h, "lambda1": discrete, "relError": (discrete - exact) / exact})
    orders = [
        {"from": c["depth"], "to": f["depth"],
         "observedOrder": math.log(abs(c["relError"]) / abs(f["relError"])) / math.log(f["depth"] / c["depth"])}
        for c, f in zip(rows, rows[1:])
    ]
    return {"length": length, "continuumLambda1": exact, "rows": rows, "observedOrder": orders}


def lateral_symbol_max(samples: int = 721) -> float:
    """Max over the Brillouin zone of 6 - 2(cos t1 + cos t2 + cos(t1 - t2)).

    Grid search that includes t = +-2 pi / 3 exactly (K point). The value 12
    would need all three phases at pi, which t1 - t2 cannot satisfy.
    """
    theta = np.linspace(-math.pi, math.pi, samples)
    t1, t2 = np.meshgrid(theta, theta)
    symbol = 6.0 - 2.0 * (np.cos(t1) + np.cos(t2) + np.cos(t1 - t2))
    return float(symbol.max())


def spectral_radius_bound() -> dict:
    """rho(-L) <= 9 c_xy + 4 c_z for every no-flux sub-domain.

    Proof: x^T(-L_S)x sums c (x_i - x_j)^2 over the edges inside S. Extending x
    by zero outside S only adds non-negative edge terms, so it is bounded by the
    infinite-lattice quadratic form, whose symbol maximum is 9 c_xy + 4 c_z.
    """
    rows = []
    for (w, h, d, a, hz) in [(4, 3, 3, 1.0, 1.0), (3, 4, 4, 0.7, 1.3), (9, 9, 6, 1.0, 1.0),
                             (12, 10, 2, 0.7, 1.3), (1, 1, 40, 1.0, 1.0)]:
        c_xy, c_z = coefficients(a, hz)
        rho = float(-np.linalg.eigvalsh(operator_matrix(w, h, d, a, hz))[0])
        sharp = 9.0 * c_xy + 4.0 * c_z
        documented = 12.0 * c_xy + 4.0 * c_z  # = 2 (6 c_xy + 2 c_z), implied by dt_max
        rows.append({"shape": {"width": w, "height": h, "depth": d},
                     "geometry": {"edgeLength": a, "height": hz},
                     "spectralRadius": rho, "sharpLatticeBound": sharp,
                     "documentedBound": documented, "ratioToSharp": rho / sharp})
    return {
        "lateralSymbolMaxOverCxy": lateral_symbol_max(),
        "claim": "rho(-L) <= 9 c_xy + 4 c_z on any no-flux sub-domain (zero-extension argument)",
        "sharpExplicitEulerDt": "dt <= 2 / (D (9 c_xy + 4 c_z)); documented dt_max = 1 / (D (6 c_xy + 2 c_z))",
        "ratioSharpToDocumentedAtUnitPrism": (2.0 / (9 * (2 / 9) + 4)) / (1.0 / (6 * (2 / 9) + 2)),
        "rows": rows,
    }


def disk_staircase(levels: list[int]) -> dict:
    """Non-lattice-aligned boundary: hex cells with centre inside the unit disk.

    Oracle-only research (the production operator has no cell mask yet). It
    answers whether a zig-zag no-flux boundary that is NOT a lattice line still
    converges to the smooth-domain Neumann limit, and how to measure it.
    """
    rows = []
    for n in levels:
        spacing = 1.0 / n
        span = 2 * n + 3  # |r| reaches 2n/sqrt(3); a tighter span truncates the disk
        cells: dict[tuple[int, int], int] = {}
        for r in range(-span, span + 1):
            for q in range(-2 * span, 2 * span + 1):
                x = spacing * (q + r / 2.0)
                y = spacing * (math.sqrt(3.0) / 2.0) * r
                if x * x + y * y <= 1.0:
                    cells[(q, r)] = len(cells)
        c_xy = 2.0 / (9.0 * (spacing / math.sqrt(3.0)) ** 2)
        size = len(cells)
        matrix = np.zeros((size, size))
        for (q, r), i in cells.items():
            for dq, dr in PLANAR_DIRECTIONS:
                j = cells.get((q + dq, r + dr))
                if j is not None:
                    matrix[i, j] += c_xy
                    matrix[i, i] -= c_xy
        values = np.sort(-np.linalg.eigvalsh(matrix))
        radius_area = math.sqrt(size * (math.sqrt(3.0) / 2.0) * spacing ** 2 / math.pi)
        nominal = J1P_1 ** 2
        area_equivalent = (J1P_1 / radius_area) ** 2
        rows.append({
            "cellsPerRadius": n,
            "cells": size,
            "lambda1Pair": [float(values[1]), float(values[2])],
            "pairDegeneracyDefect": float(abs(values[2] - values[1]) / values[1]),
            "areaEquivalentRadius": radius_area,
            "relErrorNominalRadius": float((values[1] - nominal) / nominal),
            "relErrorAreaEquivalentRadius": float((values[1] - area_equivalent) / area_equivalent),
        })
    return {
        "domain": "unit disk, cells with centre inside (D6-symmetric staircase)",
        "reference": "Neumann disk: (j'_{1,1} / R)^2, j'_{1,1} = 1.8411837813406593, double",
        "rows": rows,
        "observedOrderAreaEquivalent": [
            {"from": c["cellsPerRadius"], "to": f["cellsPerRadius"],
             "observedOrder": math.log(abs(c["relErrorAreaEquivalentRadius"]) / abs(f["relErrorAreaEquivalentRadius"]))
             / math.log(f["cellsPerRadius"] / c["cellsPerRadius"])}
            for c, f in zip(rows, rows[1:])
        ],
    }


def generator_sha256() -> str:
    return hashlib.sha256(Path(__file__).read_bytes()).hexdigest()


VOLATILE_KEYS = {"python", "numpy"}  # backend identity may differ between regeneration hosts

# Round-off-level diagnostics: their exact value depends on libm/SIMD/BLAS paths
# (finite differences amplify ulp noise by 1/step^2), so --check requires both
# values to stay below a bound instead of comparing them.
NOISE_BOUNDS = {
    "symmetryDefectMax": 1e-13,
    "rowSumAbsMax": 1e-13,
    "maxEigenvalue": 1e-12,
    "nullEigenvalue": 1e-10,
    "maxAbsDifference": 1e-12,
    "pairDegeneracyDefect": 1e-9,
    "maxAbsNormalDerivativeOnEdgesAndShortDiagonal": 1e-8,
    "maxRelativeHelmholtzResidual": 1e-6,
}


# Cancellation-derived values (approx - exact) / exact with exact = O(lambda): their round-off is
# delta_lambda / lambda, so they inherit lambda's 1e-9 RELATIVE tolerance as an ABSOLUTE bound. A
# tolerance relative to the small result (1e-9 * |relError|) sits below LAPACK noise on some CPUs:
# CI on golhex-3d bc4ea1a (2026-12-01) drifted 6e-12 at cellsPerRadius 32, the size of the split of the
# D6-degenerate lambda1 pair; main passed the same numpy 2.5.5 (CPU-dependent LAPACK kernels suspected).
ABS_TOLERANCE_KEYS = {"relativeSplit": 1e-9}
ABS_TOLERANCE_PREFIX = ("relError", 1e-9)
# observedOrder = ln(e_c / e_f) / ln(r) of stored inputs that are themselves compared. Propagating the
# 1e-9 input bound gives at most 9.0e-6 over the committed evidence (worst: verticalRefinement).
ORDER_TOLERANCE = 1e-5


def tolerance(key: str | None, expected: float) -> float:
    """Allowed |expected - actual| for one number, by the reference size of its round-off."""
    base = max(1e-12, 1e-9 * abs(expected))
    if key is None:
        return base
    if key in ABS_TOLERANCE_KEYS:
        return max(base, ABS_TOLERANCE_KEYS[key])
    if key.startswith(ABS_TOLERANCE_PREFIX[0]):
        return max(base, ABS_TOLERANCE_PREFIX[1])
    if key == "observedOrder":
        return max(base, ORDER_TOLERANCE)
    return base


def compare(expected, actual, path: str = "$", key: str | None = None) -> list[str]:
    """Recursive R2 comparison: numbers within tolerance(key) (default 1e-9 relative, 1e-12 floor)."""
    problems: list[str] = []
    if isinstance(expected, dict) and isinstance(actual, dict):
        if set(expected) != set(actual):
            problems.append(f"{path}: keys differ {sorted(set(expected) ^ set(actual))}")
        for child in set(expected) & set(actual):
            if child in VOLATILE_KEYS:
                continue
            if child in NOISE_BOUNDS:
                bound = NOISE_BOUNDS[child]
                for label, value in (("committed", expected[child]), ("recomputed", actual[child])):
                    if not abs(value) <= bound:
                        problems.append(f"{path}.{child}: {label} {value} exceeds noise bound {bound}")
                continue
            problems += compare(expected[child], actual[child], f"{path}.{child}", child)
    elif isinstance(expected, list) and isinstance(actual, list):
        if len(expected) != len(actual):
            problems.append(f"{path}: length {len(expected)} != {len(actual)}")
        for index, (e, a) in enumerate(zip(expected, actual)):
            problems += compare(e, a, f"{path}[{index}]", key)
    elif isinstance(expected, (int, float)) and isinstance(actual, (int, float)) \
            and not isinstance(expected, bool) and not isinstance(actual, bool):
        if not abs(expected - actual) <= tolerance(key, expected):
            problems.append(f"{path}: {expected} != {actual}")
    elif expected != actual:
        problems.append(f"{path}: {expected!r} != {actual!r}")
    return problems


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default="evidence/fvm-neumann-v1.json")
    parser.add_argument("--levels", default="4,8,16,32,64,96")
    parser.add_argument("--check", action="store_true",
                        help="recompute and compare against --out instead of writing it")
    args = parser.parse_args()
    levels = [int(token) for token in args.levels.split(",")]

    evidence = {
        "schema": SCHEMA,
        "issue": "marcohost33-maker/golhex-3d#23",
        "generator": "research/fvm_neumann_oracle.py",
        "generatorSha256": generator_sha256(),
        "provenance": {
            "backend": "CPython + numpy (independent re-implementation, not a TS transpile)",
            "python": platform.python_version(),
            "numpy": np.__version__,
            "lapackRoutine": "numpy.linalg.eigh / eigvalsh",
            "precision": "float64",
            "seed": None,
            "boundaryConvention": "homogeneous no-flux: missing neighbour faces contribute zero flux",
            "reproducibilityLevel": "R2 (tolerance) across implementations; values are not bit-pinned",
        },
        "matrixOracle": [
            matrix_oracle({"width": 4, "height": 3, "depth": 3}, {"edgeLength": 1.0, "height": 1.0}),
            matrix_oracle({"width": 3, "height": 4, "depth": 4}, {"edgeLength": 0.7, "height": 1.3}),
        ],
        "kronecker": [
            kronecker_check({"width": 5, "height": 4, "depth": 4}, {"edgeLength": 1.0, "height": 1.0}),
            kronecker_check({"width": 5, "height": 4, "depth": 4}, {"edgeLength": 0.7, "height": 1.3}),
        ],
        "lateralRefinement": lateral_refinement(levels),
        "verticalRefinement": vertical_refinement([4, 8, 16, 32, 64]),
        "spectralRadius": spectral_radius_bound(),
        "diskStaircase": disk_staircase([8, 16, 24, 32]),
    }

    out = Path(args.out)
    if args.check:
        committed = json.loads(out.read_text(encoding="utf-8"))
        problems = compare(committed, json.loads(json.dumps(evidence)))
        for problem in problems[:50]:
            print(f"DRIFT {problem}")
        print("evidence reproduced" if not problems else f"{len(problems)} drift(s)")
        return 0 if not problems else 1
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(evidence, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    print(f"wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
