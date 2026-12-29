"""Feature extraction from the chart text/label layer.

Only printed labels are used.  Anything that is drawn as outlined vector glyphs
(instead of real PDF text) will not be seen here; the caller reports such layers
as missing rather than guessing positions.
"""
from __future__ import annotations

import math
import re
from collections import defaultdict

from .textutil import Span

# --------------------------------------------------------------------------- #
# Hot spots
# --------------------------------------------------------------------------- #


def detect_hotspots(spans: list[Span], chart_box: tuple[float, float, float, float] | None = None) -> list[dict]:
    found: dict[str, dict] = {}
    for sp in spans:
        m = re.fullmatch(r"HS\s*0?(\d{1,2})", sp.text.strip(), re.I)
        if m:
            num = int(m.group(1))
            found.setdefault(f"HS{num}", {"id": f"HS{num}", "label": sp.text.strip(), "page": [sp.cx, sp.cy], "source": "text"})
    if found:
        return _sorted_hotspots(found)

    # Charts that print only a number inside each hot-spot circle.
    xmin, ymin, xmax, ymax = chart_box or (120.0, 110.0, 1000.0, 700.0)
    for sp in spans:
        t = sp.text.strip()
        if not re.fullmatch(r"[1-9]", t):
            continue
        if not (6.0 <= sp.size <= 9.5):
            continue
        if not (xmin <= sp.cx <= xmax and ymin <= sp.cy <= ymax):
            continue
        num = int(t)
        found.setdefault(f"HS{num}", {"id": f"HS{num}", "label": t, "page": [sp.cx, sp.cy], "source": "text-digit"})
    return _sorted_hotspots(found)


def _sorted_hotspots(found: dict[str, dict]) -> list[dict]:
    def key(item: dict) -> tuple[int, str]:
        m = re.search(r"\d+", item["id"])
        return (int(m.group()) if m else 0, item["id"])

    return sorted(found.values(), key=key)


# --------------------------------------------------------------------------- #
# Lights
# --------------------------------------------------------------------------- #

_LIGHT_KINDS = [
    ("PAPI", re.compile(r"\bPAPI\b", re.I)),
    ("APPROACH_LIGHTS", re.compile(r"\bAPPROACH\s+LIGHTS?\b", re.I)),
    ("STOP_BAR", re.compile(r"^stop\s*bar(?:\s*lights?)?$", re.I)),
    ("RUNWAY_ENTRANCE_LIGHT", re.compile(r"^runway\s+entrance\s+lights?$", re.I)),
]


def detect_lights(spans: list[Span], chart_box: tuple[float, float, float, float] | None = None) -> list[dict]:
    xmin, ymin, xmax, ymax = chart_box or (100.0, 100.0, 1080.0, 760.0)
    counts: dict[str, int] = defaultdict(int)
    out: list[dict] = []
    for sp in spans:
        text = sp.text.strip()
        if len(text) > 32:
            continue
        kind = None
        for name, pat in _LIGHT_KINDS:
            if pat.search(text):
                kind = name
                break
        if kind is None:
            continue
        if not (xmin <= sp.cx <= xmax and ymin <= sp.cy <= ymax):
            continue
        counts[kind] += 1
        out.append(
            {
                "id": f"{kind}-{counts[kind]}",
                "type": kind,
                "label": text,
                "page": [sp.cx, sp.cy],
                "source": "text",
            }
        )
    return out


# --------------------------------------------------------------------------- #
# Buildings / terminals / hangars / towers
# --------------------------------------------------------------------------- #

_BUILDING_RE = re.compile(r"\b(TERMINAL|HANGARS?|TOWER|TWR|CARGO)\b", re.I)
_BUILDING_EXTRA_RE = re.compile(r"^T-\d$", re.I)
_BUILDING_REJECT_RE = re.compile(r"(APRON|LIGHT|RUNWAY|RWY|TAXIWAY|TWY|ELEV|VAR\b|HOT\s*SPOT|AREA|FREQ)", re.I)


def _is_building_name(text: str) -> bool:
    return bool(_BUILDING_RE.search(text) or _BUILDING_EXTRA_RE.match(text.strip()))


def _group_stacked(spans: list[Span]) -> list[dict]:
    """Join labels that are printed on two lines (e.g. CARGO / TERMINAL)."""
    used = [False] * len(spans)
    groups: list[dict] = []
    order = sorted(range(len(spans)), key=lambda i: (spans[i].cy, spans[i].cx))
    for i in order:
        if used[i]:
            continue
        sp = spans[i]
        used[i] = True
        members = [sp]
        changed = True
        while changed:
            changed = False
            last = members[-1]
            for j in range(len(spans)):
                if used[j]:
                    continue
                o = spans[j]
                gap = o.y0 - last.y1
                dx = abs(o.cx - last.cx)
                if -2.0 <= gap <= 6.0 and dx <= 4.5 and o.size >= 0.7 * sp.size:
                    used[j] = True
                    members.append(o)
                    changed = True
                    break
        x0 = min(m.x0 for m in members)
        y0 = min(m.y0 for m in members)
        x1 = max(m.x1 for m in members)
        y1 = max(m.y1 for m in members)
        groups.append(
            {
                "name": " ".join(m.text.strip() for m in members),
                "page": [(x0 + x1) / 2.0, (y0 + y1) / 2.0],
                "size": max(m.size for m in members),
                "horizontal": any(abs(m.dir[0]) > abs(m.dir[1]) for m in members),
            }
        )
    return groups


def detect_buildings_from_text(spans: list[Span], chart_box: tuple[float, float, float, float] | None = None) -> list[dict]:
    xmin, ymin, xmax, ymax = chart_box or (80.0, 80.0, 1120.0, 780.0)
    candidates = [
        sp
        for sp in spans
        if sp.size >= 3.2
        and xmin <= sp.cx <= xmax
        and ymin <= sp.cy <= ymax
        and _is_building_name(sp.text)
        and not _BUILDING_REJECT_RE.search(sp.text)
    ]
    groups = _group_stacked(candidates)
    cleaned: list[dict] = []
    for g in groups:
        name = re.sub(r"\s+", " ", g["name"]).strip()
        if not name or not _is_building_name(name) or _BUILDING_REJECT_RE.search(name):
            continue
        if re.fullmatch(r"T-\d", name, re.I):
            name = "TERMINAL " + name.split("-")[1]
        cleaned.append({"name": name, "page": g["page"], "size": g["size"], "horizontal": g["horizontal"]})

    # drop near-duplicates (e.g. rotated "A I HANGARS" next to "HANGARS")
    kept: list[dict] = []
    for g in sorted(cleaned, key=lambda x: (x["page"][1], x["page"][0])):
        duplicate = False
        for k in list(kept):
            dist = math.hypot(g["page"][0] - k["page"][0], g["page"][1] - k["page"][1])
            if dist > 36.0:
                continue
            ta = set(re.findall(r"[A-Z0-9]+", g["name"].upper()))
            tb = set(re.findall(r"[A-Z0-9]+", k["name"].upper()))
            if ta == tb:
                same = True
            elif ta < tb:
                same = all(len(t) <= 1 for t in tb - ta)
            elif tb < ta:
                same = all(len(t) <= 1 for t in ta - tb)
            else:
                same = False
            if same:
                # keep the horizontal, cleaner label
                if not g["horizontal"] and k["horizontal"]:
                    duplicate = True
                    break
                if g["horizontal"] and not k["horizontal"]:
                    kept.remove(k)
                    break
                duplicate = True
                break
        if not duplicate:
            kept.append(g)
    # same-name duplicates at different positions (repeated labels in notes/insets)
    final: list[dict] = []
    seen: set[str] = set()
    for g in kept:
        key = g["name"].upper()
        if key in seen:
            continue
        seen.add(key)
        final.append({"name": g["name"], "page": g["page"], "source": "text"})
    return final


def sidecar_buildings(sidecar: dict) -> list[dict]:
    out = []
    for b in sidecar.get("buildings", []):
        p = b.get("page")
        if not p or len(p) != 2:
            continue
        out.append({"name": str(b["name"]), "page": [float(p[0]), float(p[1])], "source": "label sidecar"})
    return out


# --------------------------------------------------------------------------- #
# Stands and aprons
# --------------------------------------------------------------------------- #

STAND_RE = re.compile(r"^(?:[A-Z]\d{2}|\d{3}[A-Z]?)$")
APRON_RE = re.compile(r"^(?:(?:CARGO|GA|MAIN|DOMESTIC|INTERNATIONAL)\s+)?APRON(?:\s+[IVXL]+|\s+\d{1,2})?$", re.I)


def detect_aprons(spans: list[Span], chart_box: tuple[float, float, float, float] | None = None) -> list[dict]:
    xmin, ymin, xmax, ymax = chart_box or (200.0, 200.0, 1050.0, 700.0)
    out = []
    candidates = [
        sp
        for sp in spans
        if sp.size >= 3.5
        and xmin <= sp.cx <= xmax
        and ymin <= sp.cy <= ymax
        and (re.search(r"\bAPRON\b", sp.text, re.I) or re.fullmatch(r"\s*(?:CARGO|GA|MAIN|DOMESTIC|INTERNATIONAL)\s*", sp.text, re.I))
    ]
    for g in _group_stacked(candidates):
        name = re.sub(r"\s+", " ", g["name"].strip())
        if APRON_RE.match(name):
            out.append({"name": name.upper(), "page": g["page"]})
    # collapse repeated apron names to their mean position
    grouped: dict[str, list[dict]] = defaultdict(list)
    for a in out:
        grouped[a["name"]].append(a)
    result = []
    for name, items in grouped.items():
        result.append(
            {
                "name": name,
                "page": [
                    sum(i["page"][0] for i in items) / len(items),
                    sum(i["page"][1] for i in items) / len(items),
                ],
            }
        )
    return result


def detect_stands(
    spans: list[Span],
    aprons: list[dict] | None = None,
    region: tuple[float, float, float, float] = (300.0, 240.0, 940.0, 655.0),
    max_apron_dist: float = 140.0,
) -> list[dict]:
    xmin, ymin, xmax, ymax = region
    out: list[dict] = []
    seen: set[tuple[str, int, int]] = set()
    for sp in spans:
        text = sp.text.strip()
        if not (3.2 <= sp.size <= 4.6):
            continue
        if not (xmin <= sp.cx <= xmax and ymin <= sp.cy <= ymax):
            continue
        if not STAND_RE.match(text):
            continue
        key = (text, int(round(sp.cx)), int(round(sp.cy)))
        if key in seen:
            continue
        seen.add(key)
        apron = None
        if aprons:
            best = min(aprons, key=lambda a: math.hypot(a["page"][0] - sp.cx, a["page"][1] - sp.cy), default=None)
            if best is not None:
                d = math.hypot(best["page"][0] - sp.cx, best["page"][1] - sp.cy)
                if d <= max_apron_dist:
                    apron = best["name"]
        out.append({"stand": text, "apron": apron, "page": [sp.cx, sp.cy], "source": "text"})
    out.sort(key=lambda x: (x["apron"] or "~", x["stand"]))
    return out
