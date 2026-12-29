"""Text-layer helpers: spans, table parsing, printed notes and label grouping."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable

import pymupdf


@dataclass
class Span:
    text: str
    x0: float
    y0: float
    x1: float
    y1: float
    size: float
    dir: tuple[float, float]

    @property
    def cx(self) -> float:
        return (self.x0 + self.x1) / 2.0

    @property
    def cy(self) -> float:
        return (self.y0 + self.y1) / 2.0

    @property
    def box(self) -> tuple[float, float, float, float]:
        return (self.x0, self.y0, self.x1, self.y1)


def extract_spans(page: pymupdf.Page) -> list[Span]:
    spans: list[Span] = []
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            direction = tuple(line.get("dir", (1.0, 0.0)))
            for s in line.get("spans", []):
                text = s["text"].strip()
                if not text:
                    continue
                x0, y0, x1, y1 = s["bbox"]
                spans.append(Span(text, x0, y0, x1, y1, float(s["size"]), direction))
    return spans


_DMS_LAT = re.compile(
    r"(\d{1,2})\s*[°º]?\s*(\d{1,2})\s*['′’]?\s*(\d{1,2}(?:\.\d+)?)\s*[\"″”]?\s*([NS])"
)
_DMS_LON = re.compile(
    r"(\d{1,3})\s*[°º]?\s*(\d{1,2})\s*['′’]?\s*(\d{1,2}(?:\.\d+)?)\s*[\"″”]?\s*([EW])"
)


def _dms_value(d: str, m: str, s: str, hem: str) -> float:
    v = float(d) + float(m) / 60.0 + float(s) / 3600.0
    if hem in ("S", "W"):
        v = -v
    return v


def find_dms(text: str) -> tuple[list[tuple[float, tuple[int, int]]], list[tuple[float, tuple[int, int]]]]:
    """Return latitude and longitude candidates with character spans."""
    lats = [(round(_dms_value(*m.groups()), 8), m.span()) for m in _DMS_LAT.finditer(text)]
    lons = [(round(_dms_value(*m.groups()), 8), m.span()) for m in _DMS_LON.finditer(text)]
    return lats, lons


@dataclass
class CoordEntry:
    lat: float
    lon: float
    page: tuple[float, float]
    source: str = "text"


def parse_threshold_coords(
    spans: list[Span],
    include_regions: list[tuple[float, float, float, float]] | None = None,
) -> list[CoordEntry]:
    """Parse printed degrees/minutes/seconds threshold coordinates from the text layer.

    Coordinates may be one span ("40 29 27.55 N") or split across adjacent spans
    ("28\u00b034'13.98\"N").  Every latitude is paired with the nearest unmatched
    longitude on the same row or the row immediately below it.
    """
    lat_hits: list[tuple[float, tuple[float, float]]] = []
    lon_hits: list[tuple[float, tuple[float, float]]] = []
    for sp in spans:
        if include_regions and not any(
            r[0] <= sp.cx <= r[2] and r[1] <= sp.cy <= r[3] for r in include_regions
        ):
            continue
        text = sp.text
        lats, lons = find_dms(text)
        for val, (i0, i1) in lats:
            fx = sp.x0 + (sp.x1 - sp.x0) * (i0 + i1) / 2.0 / max(len(text), 1)
            lat_hits.append((val, (fx, sp.cy)))
        for val, (i0, i1) in lons:
            fx = sp.x0 + (sp.x1 - sp.x0) * (i0 + i1) / 2.0 / max(len(text), 1)
            lon_hits.append((val, (fx, sp.cy)))

    entries: list[CoordEntry] = []
    used_lon: set[int] = set()
    for lat, (lx, ly) in lat_hits:
        best = None
        for j, (lon, (ox, oy)) in enumerate(lon_hits):
            if j in used_lon:
                continue
            dx = abs(ox - lx)
            dy = oy - ly
            if dx > 45.0 or dy < -6.0 or dy > 22.0:
                continue
            score = dx * 0.3 + abs(dy - 8.0)
            if best is None or score < best[0]:
                best = (score, j, lon, ox, oy)
        if best is None:
            continue
        used_lon.add(best[1])
        _, _, lon, ox, oy = best
        entries.append(CoordEntry(lat, lon, ((lx + ox) / 2.0, (ly + oy) / 2.0), "text"))
    entries.sort(key=lambda e: (round(e.page[1] / 6.0), e.page[0]))
    return entries


def parse_variation(spans: list[Span]) -> float | None:
    for sp in spans:
        m = re.search(r"VAR\s+(\d+(?:\.\d+)?)\s*[°º]?\s*([EW])", sp.text, re.I)
        if m:
            v = float(m.group(1))
            return v if m.group(2).upper() == "E" else -v
    return None


def parse_displaced(spans: list[Span]) -> dict[str, float]:
    """Parse notes such as 'RWY 35 THR is displaced by 135m'."""
    out: dict[str, float] = {}
    text = "\n".join(sp.text for sp in spans)
    for m in re.finditer(
        r"RWY\s+([0-9]{2}[LRC]?)\s+THR(?:ESHOLD)?[^\n]{0,60}?displaced\s+by\s+(\d+(?:\.\d+)?)\s*m",
        text,
        re.I,
    ):
        out[m.group(1).upper()] = float(m.group(2))
    return out


def parse_runway_dimensions(spans: list[Span]) -> list[dict]:
    """Parse printed runway size labels such as '4000X60' or 'RWY 29L - 4430m x 60m'."""
    found: list[dict] = []
    pat = re.compile(r"(\d{3,4})\s*m?\s*[xX×]\s*(\d{2,3})\s*m?")
    for sp in spans:
        m = pat.search(sp.text)
        if not m:
            continue
        found.append(
            {
                "lengthM": int(m.group(1)),
                "widthM": int(m.group(2)),
                "text": sp.text,
                "page": (sp.cx, sp.cy),
                "designator": _designator_from_text(sp.text),
            }
        )
    return found


def _designator_from_text(text: str) -> str | None:
    m = re.search(r"RWY\s+([0-9]{2}[LRC]?)(?:\s*/\s*([0-9]{2}[LRC]?))?", text)
    if not m:
        return None
    return m.group(0).replace("RWY", "").strip()


def normalize_name(text: str) -> str:
    t = re.sub(r"\s+", " ", text.strip())
    return t


def is_chart_note(sp: Span) -> bool:
    """True for text inside the notes / legend column (right-hand tables)."""
    return sp.x0 > 700 and sp.text.strip()[:1].isdigit() and ". " in sp.text[:5]
