"""Runway strip detection and georeferencing.

Runway strips are detected from the vector drawing layer: the pavement is the
large, dark, highly elongated filled shape on the chart.  Threshold coordinates
are parsed from the printed table.  The two are matched by searching the
assignment (which printed threshold is which drawn strip end) that minimises
the residual of a single shift-rotation-scale transform over the page.
"""
from __future__ import annotations

import itertools
import math
from dataclasses import dataclass, field

import numpy as np
import pymupdf

from .geo import Similarity, bearing_deg, fit_similarity, gnomonic_distance
from .textutil import Span, parse_displaced, parse_runway_dimensions, parse_variation


@dataclass
class Strip:
    a: tuple[float, float]
    b: tuple[float, float]
    width_pt: float = 0.0
    source: str = "auto"

    @property
    def length_pt(self) -> float:
        return math.hypot(self.b[0] - self.a[0], self.b[1] - self.a[1])

    @property
    def unit(self) -> tuple[float, float]:
        dx, dy = self.b[0] - self.a[0], self.b[1] - self.a[1]
        n = math.hypot(dx, dy) or 1.0
        return (dx / n, dy / n)


@dataclass
class ThresholdPoint:
    end: str
    strip_id: int
    side: int  # 0 -> strip.a, 1 -> strip.b
    lat: float
    lon: float
    page: tuple[float, float]
    heading_deg: float | None = None
    displaced_m: float = 0.0


@dataclass
class Runway:
    ends: list[ThresholdPoint]
    length_m: float
    width_m: float | None = None
    surface: str | None = None
    extra: dict = field(default_factory=dict)

    @property
    def designator(self) -> str:
        a, b = sorted(self.ends, key=lambda t: _designator_number(t.end))
        return f"{a.end}/{b.end}"


def _polygon_edges(g: dict) -> list[tuple[tuple[float, float], tuple[float, float]]]:
    edges: list[tuple[tuple[float, float], tuple[float, float]]] = []
    for it in g["items"]:
        kind = it[0]
        if kind in ("l", "c"):
            # 'l': (p1, p2); 'c': (p1, c1, c2, p4) - straight chord is enough here
            p1, p2 = it[1], it[-1]
            edges.append(((p1.x, p1.y), (p2.x, p2.y)))
        elif kind == "re":
            r = it[1]
            corners = [(r.x0, r.y0), (r.x1, r.y0), (r.x1, r.y1), (r.x0, r.y1)]
            edges += [(corners[i], corners[(i + 1) % 4]) for i in range(4)]
        elif kind == "qu":
            q = it[1]
            corners = [(q.ul.x, q.ul.y), (q.ur.x, q.ur.y), (q.lr.x, q.lr.y), (q.ll.x, q.ll.y)]
            edges += [(corners[i], corners[(i + 1) % 4]) for i in range(4)]
    return edges


def detect_strips(page: pymupdf.Page) -> list[Strip]:
    """Detect dark, elongated pavement fills (runway strips) on one chart page."""
    candidates: list[Strip] = []
    for g in page.get_drawings():
        fill = g.get("fill")
        if not fill or max(fill) > 0.45:
            continue
        r = g["rect"]
        if r.width * r.height < 1500:
            continue
        edges = _polygon_edges(g)
        if len(edges) < 3:
            continue
        # densify edges so the centreline statistics use the whole paved outline
        samples: list[tuple[float, float]] = []
        for (x0, y0), (x1, y1) in edges:
            n = max(2, int(math.hypot(x1 - x0, y1 - y0) / 2.0) + 1)
            for k in range(n):
                f = k / (n - 1)
                samples.append((x0 + (x1 - x0) * f, y0 + (y1 - y0) * f))
        P = np.array(samples, dtype=float)
        c = P.mean(axis=0)
        Q = P - c
        evals, evecs = np.linalg.eigh(Q.T @ Q / len(Q))
        u = evecs[:, 1]
        if u[0] < 0:
            u = -u
        v = np.array([-u[1], u[0]])
        t = Q @ u
        w = Q @ v
        L = float(t.max() - t.min())
        if L < 80:
            continue
        t_mid = (t.max() + t.min()) / 2.0
        mid = np.abs(t - t_mid) <= 0.30 * L
        if mid.sum() < 4:
            continue
        w_top, w_bot = np.percentile(w[mid], 97), np.percentile(w[mid], 3)
        width = float(w_top - w_bot)
        if width <= 0.5 or L / width < 8:
            continue
        w_center = (w_top + w_bot) / 2.0
        # ignore small stubs: use robust longitudinal extents (1/99.5 percentiles)
        t0, t1 = np.percentile(t, 0.2), np.percentile(t, 99.8)
        a = c + u * t0 + v * w_center
        b = c + u * t1 + v * w_center
        candidates.append(Strip((float(a[0]), float(a[1])), (float(b[0]), float(b[1])), width))

    # Merge fragments that lie on the same line (e.g. a runway fill split into pieces)
    merged: list[Strip] = []
    for s in sorted(candidates, key=lambda x: -x.length_pt):
        u = np.array(s.unit)
        v = np.array([-u[1], u[0]])
        done = False
        for m in merged:
            um = np.array(m.unit)
            vm = np.array([-um[1], um[0]])
            if abs(float(u @ um)) < 0.99:
                continue
            # perpendicular offset between the two axes
            perp = abs(float((np.array(s.a) - np.array(m.a)) @ vm))
            if perp > 6.0:
                continue
            # longitudinal extents along m's axis
            tsa = float((np.array(s.a) - np.array(m.a)) @ um)
            tsb = float((np.array(s.b) - np.array(m.a)) @ um)
            ts0, ts1 = sorted((tsa, tsb))
            if ts1 < -25 or ts0 > m.length_pt + 25:
                continue
            lo = min(0.0, ts0)
            hi = max(m.length_pt, ts1)
            origin = np.array(m.a)
            m.a = tuple((origin + um * lo).tolist())
            m.b = tuple((origin + um * hi).tolist())
            done = True
            break
        if not done:
            merged.append(s)
    out = []
    for s in merged:
        if 100 < s.length_pt < 1400 and (s.width_pt <= 0 or s.length_pt / s.width_pt > 15):
            out.append(s)
    return out


def strips_from_sidecar(runways: list[dict]) -> list[Strip]:
    strips = []
    for r in runways:
        ends = r.get("ends")
        if not ends or len(ends) != 2:
            continue
        strips.append(Strip(tuple(ends[0]), tuple(ends[1]), float(r.get("widthPt") or 0.0), "sidecar"))
    return strips


def _designator_number(desig: str) -> int:
    digits = "".join(ch for ch in str(desig) if ch.isdigit())
    return int(digits) if digits else 99


def _normalize_designator(value: float) -> str:
    n = int(round(value / 10.0)) % 36
    if n == 0:
        n = 36
    return f"{n:02d}"


def _sidecar_thresholds(sidecar: dict) -> list[ThresholdPoint] | None:
    ths = sidecar.get("thresholds")
    if not ths:
        return None
    out = []
    for t in ths:
        out.append(
            ThresholdPoint(
                end=str(t["end"]),
                strip_id=int(t.get("strip", 0)),
                side=int(t.get("side", 0)),
                lat=float(t["lat"]),
                lon=float(t["lon"]),
                page=tuple(t.get("page", (0.0, 0.0))),
                heading_deg=float(t["headingDeg"]) if t.get("headingDeg") is not None else None,
                displaced_m=float(t.get("displacedM", 0.0)),
            )
        )
    return out


def build_runways(
    page: pymupdf.Page,
    spans: list[Span],
    coord_entries,
    sidecar: dict | None = None,
) -> tuple[list[Runway], Similarity, list[ThresholdPoint], dict]:
    """Detect strips, match printed coordinates, apply displaced thresholds and fit."""
    sidecar = sidecar or {}
    meta: dict = {}

    strips = strips_from_sidecar(sidecar.get("runways", [])) or detect_strips(page)
    meta["stripCount"] = len(strips)
    if not strips:
        raise ValueError("No runway strips detected on the chart page")

    variation = sidecar.get("variationDeg")
    if variation is None:
        variation = parse_variation(spans)
    displaced_notes = parse_displaced(spans)
    displacement = dict(sidecar.get("displacementsM", {}))
    displacement.update({k: v for k, v in displaced_notes.items() if k not in displacement})
    headings_by_end = {k: float(v) for k, v in sidecar.get("headingsDeg", {}).items()}
    dims = parse_runway_dimensions(spans) if not sidecar.get("runways") else []
    meta["variationDeg"] = variation

    fundamentals: list[dict] = []

    if sidecar.get("thresholds"):
        ths = _sidecar_thresholds(sidecar)
        assert ths is not None
        # grouped by strip_id; sides given (0 -> strip.a, 1 -> strip.b)
        by_strip: dict[int, list[ThresholdPoint]] = {}
        for t in ths:
            by_strip.setdefault(t.strip_id, []).append(t)
        for sid, group in by_strip.items():
            strip = strips[sid]
            if len(group) != 2:
                raise ValueError("sidecar runway needs exactly two thresholds")
            g0, g1 = group
            lat0, lon0 = g0.lat, g0.lon
            lat1, lon1 = g1.lat, g1.lon
            d = gnomonic_distance(lat0, lon0, lat1, lon1)
            disp0, disp1 = g0.displaced_m, g1.displaced_m
            physical = d + disp0 + disp1
            # the displacement is measured from the physical pavement end inwards
            for g in (g0, g1):
                if g.displaced_m:
                    frac = g.displaced_m / physical
                    if g.side == 0:
                        # pavement at strip.a, threshold is displaced towards b
                        g.page = (
                            strip.a[0] + (strip.b[0] - strip.a[0]) * frac,
                            strip.a[1] + (strip.b[1] - strip.a[1]) * frac,
                        )
                    else:
                        g.page = (
                            strip.b[0] + (strip.a[0] - strip.b[0]) * frac,
                            strip.b[1] + (strip.a[1] - strip.b[1]) * frac,
                        )
                else:
                    g.page = strip.a if g.side == 0 else strip.b
            # order: side 0 threshold first, then side 1
            g0, g1 = sorted(group, key=lambda t: t.side)
            fundamentals.append({"strip": strip, "ends": [g0, g1], "physical": physical, "source": "sidecar"})
    else:
        entries = list(coord_entries)
        n = len(entries)
        if n != 2 * len(strips):
            raise ValueError(
                f"found {n} printed threshold coordinates but {len(strips)} drawn runway strips"
            )
        slots: list[tuple[int, int]] = []
        for si in range(len(strips)):
            slots += [(si, 0), (si, 1)]
        best = None
        for perm in itertools.permutations(range(n), n):
            pages = []
            for (si, side), ei in zip(slots, perm):
                s = strips[si]
                pages.append(s.a if side == 0 else s.b)
            lats = [(entries[ei].lat, entries[ei].lon) for ei in perm]
            try:
                fit = fit_similarity(pages, lats)
            except Exception:
                continue
            if best is None or fit.rms < best[0]:
                best = (fit.rms, perm, fit)
        if best is None:
            raise ValueError("could not fit a similarity transform to the threshold coordinates")
        _, perm, fit = best
        # Designators from the initial fit, then apply the displacement correction.
        ths: list[ThresholdPoint] = []
        for (si, side), ei in zip(slots, perm):
            entry = entries[ei]
            ths.append(
                ThresholdPoint(
                    end="",
                    strip_id=si,
                    side=side,
                    lat=entry.lat,
                    lon=entry.lon,
                    page=strips[si].a if side == 0 else strips[si].b,
                )
            )
        for si, strip in enumerate(strips):
            pair = [t for t in ths if t.strip_id == si]
            if len(pair) != 2:
                continue  # site strips are always pairs
            t0, t1 = pair
            true0 = bearing_deg(t0.lat, t0.lon, t1.lat, t1.lon)
            true1 = (true0 + 180.0) % 360.0
            mag0 = (true0 - (variation or 0.0)) % 360.0
            mag1 = (true1 - (variation or 0.0)) % 360.0
            t0.heading_deg = float(round(mag0)) % 360.0
            t1.heading_deg = float(round(mag1)) % 360.0
            t0.end = _normalize_designator(mag0)
            t1.end = _normalize_designator(mag1)
            d = gnomonic_distance(t0.lat, t0.lon, t1.lat, t1.lon)
            disp0 = float(displacement.get(t0.end, 0.0))
            disp1 = float(displacement.get(t1.end, 0.0))
            physical = d + disp0 + disp1
            t0.displaced_m, t1.displaced_m = disp0, disp1
            if disp0:
                frac = disp0 / physical
                t0.page = (
                    strip.a[0] + (strip.b[0] - strip.a[0]) * frac,
                    strip.a[1] + (strip.b[1] - strip.a[1]) * frac,
                )
            if disp1:
                frac = disp1 / physical
                t1.page = (
                    strip.b[0] + (strip.a[0] - strip.b[0]) * frac,
                    strip.b[1] + (strip.a[1] - strip.b[1]) * frac,
                )
            fundamentals.append({"strip": strip, "ends": [t0, t1], "physical": physical, "source": "auto"})

    all_ths = [t for f in fundamentals for t in f["ends"]]
    georef = fit_similarity([t.page for t in all_ths], [(t.lat, t.lon) for t in all_ths])

    runways: list[Runway] = []
    for f in fundamentals:
        t0, t1 = f["ends"]
        strip: Strip = f["strip"]
        d = gnomonic_distance(t0.lat, t0.lon, t1.lat, t1.lon)
        length = d + t0.displaced_m + t1.displaced_m
        # headings: use printed/sidecar values when available
        for t, other in ((t0, t1), (t1, t0)):
            if t.end in headings_by_end:
                t.heading_deg = headings_by_end[t.end]
            elif t.heading_deg is None:
                tb = bearing_deg(t.lat, t.lon, other.lat, other.lon)
                t.heading_deg = float(round((tb - (variation or 0.0)) % 360.0)) % 360.0
        rw = Runway(ends=[t0, t1], length_m=round(length))
        # width from sidecar or printed dimension labels
        width = None
        for s in sidecar.get("runways", []):
            ends = s.get("ends")
            if ends and (tuple(ends[0]) == strip.a or tuple(ends[1]) == strip.b):
                width = s.get("widthM")
                break
        if width is None:
            for dim in dims:
                if abs(dim["lengthM"] - length) < 90:
                    width = dim["widthM"]
                    rw.extra.setdefault("dimLabel", dim["text"])
                    break
        if width is None and sidecar.get("widthsM"):
            key = f"{t0.end}/{t1.end}"
            width = sidecar["widthsM"].get(key) or sidecar["widthsM"].get(f"{t1.end}/{t0.end}")
        rw.width_m = width
        rw.extra["physicalLengthM"] = round(f["physical"])
        rw.extra["source"] = f["source"]
        rw.extra["stripPage"] = [list(strip.a), list(strip.b)]
        if strip.width_pt and georef.scale_m_per_pt:
            rw.extra["measuredWidthM"] = round(strip.width_pt * georef.scale_m_per_pt)
        surfaces = sidecar.get("surfaces", {})
        surface = surfaces.get(f"{t0.end}/{t1.end}") or surfaces.get(f"{t1.end}/{t0.end}")
        if surface:
            rw.surface = surface
        runways.append(rw)

    runways.sort(key=lambda r: r.designator)
    meta["runwaySource"] = fundamentals[0]["source"] if fundamentals else "none"
    return runways, georef, all_ths, meta


def runway_to_dict(rw: Runway, georef: Similarity) -> dict:
    ends = []
    for t in sorted(rw.ends, key=lambda x: _designator_number(x.end)):
        ends.append(
            {
                "id": t.end,
                "headingDeg": t.heading_deg,
                "displacedThresholdM": round(t.displaced_m, 1),
                "threshold": [round(t.lat, 8), round(t.lon, 8)],
                "page": [round(t.page[0], 2), round(t.page[1], 2)],
            }
        )
    # physical centreline (thresholds shifted outwards by their displacement)
    a, b = sorted(rw.ends, key=lambda x: _designator_number(x.end))
    d = gnomonic_distance(a.lat, a.lon, b.lat, b.lon) or 1.0
    ae, an = georef.latlon_to_local(a.lat, a.lon)
    be, bn = georef.latlon_to_local(b.lat, b.lon)
    ue, un = (ae - be) / d, (an - bn) / d

    def shift(lat, lon, east, north):
        return list(georef.offset_latlon(lat, lon, east, north))

    phys_a = shift(a.lat, a.lon, ue * a.displaced_m, un * a.displaced_m)
    phys_b = shift(b.lat, b.lon, -ue * b.displaced_m, -un * b.displaced_m)
    out = {
        "id": rw.designator,
        "lengthM": rw.length_m,
        "widthM": rw.width_m,
        "surface": rw.surface,
        "ends": ends,
        "centreline": [phys_a, phys_b],
    }
    if rw.extra:
        out["_meta"] = rw.extra
    return out
