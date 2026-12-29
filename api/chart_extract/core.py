"""Assemble the final georeferenced JSON for an airport chart PDF."""
from __future__ import annotations

import datetime as _dt
import json
import math
import re
from pathlib import Path

import pymupdf

from .features import (
    detect_aprons,
    detect_buildings_from_text,
    detect_hotspots,
    detect_lights,
    detect_stands,
    sidecar_buildings,
)
from .geo import Similarity
from .runways import build_runways, runway_to_dict
from .textutil import extract_spans, parse_threshold_coords

SIDECAR_DIR = Path(__file__).resolve().parent / "sidecars"
TOOL_VERSION = "1.0.0"


def _icao_from_filename(filename: str) -> str | None:
    base = Path(filename).name.upper()
    m = re.match(r"([A-Z]{4})", base)
    return m.group(1) if m else None


def load_sidecar(filename: str) -> dict | None:
    icao = _icao_from_filename(filename)
    if not icao:
        return None
    p = SIDECAR_DIR / f"{icao}.json"
    if not p.exists():
        return None
    with p.open("r", encoding="utf-8") as fh:
        data = json.load(fh)
    # optional filename filter so a sidecar can be restricted to known chart files
    match = data.get("match")
    if match and not re.search(match, Path(filename).name, re.I):
        return None
    return data


def _r(v: float, nd: int = 7) -> float:
    return round(float(v), nd)


def _attach_geo(item: dict, georef: Similarity) -> dict:
    page = item.pop("page", None)
    if page is not None:
        lat, lon = georef.page_to_latlon(page[0], page[1])
        item["point"] = [_r(lat), _r(lon)]
        item["page"] = [round(float(page[0]), 2), round(float(page[1]), 2)]
    return item


def _taxiway_labels(spans) -> list[str]:
    names: set[str] = set()
    for sp in spans:
        if sp.size > 8.5:
            continue
        for m in re.finditer(r"\bTWY\s+([A-Z]{1,2}\d{0,2})\b", sp.text):
            names.add(m.group(1))
    return sorted(names)


def extract_pdf(pdf_bytes: bytes, filename: str = "chart.pdf") -> dict:
    icao = _icao_from_filename(filename)
    sidecar = load_sidecar(filename)
    if sidecar and sidecar.get("icao"):
        icao = str(sidecar["icao"]).upper()

    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    pages_out: list[dict] = []
    warnings: list[str] = []

    for pno, page in enumerate(doc):
        sc = None
        if sidecar:
            sc_page = sidecar.get("page")
            if sc_page is None or int(sc_page) == pno + 1:
                sc = sidecar
        spans = extract_spans(page)
        entries = parse_threshold_coords(spans)
        has_sc_runways = bool(sc and sc.get("thresholds"))
        if not entries and not has_sc_runways:
            continue

        page_missing: list[dict] = []
        try:
            runways, georef, thresholds, meta = build_runways(page, spans, entries, sc or {})
        except Exception as exc:  # noqa: BLE001 - report extraction failures in-band
            warnings.append(f"page {pno + 1}: {type(exc).__name__}: {exc}")
            pages_out.append(
                {
                    "page": pno + 1,
                    "size": [round(page.rect.width, 1), round(page.rect.height, 1)],
                    "status": "failed",
                    "error": f"{type(exc).__name__}: {exc}",
                    "missing": [
                        {
                            "layer": "runways",
                            "reason": "Runway thresholds could not be georeferenced on this page.",
                        }
                    ],
                }
            )
            continue

        regions = (sc or {}).get("regions", {})
        chart_box = tuple(regions["chart"]) if "chart" in regions else None
        hotspot_box = tuple(regions["hotspots"]) if "hotspots" in regions else None

        hotspots = [_attach_geo(h, georef) for h in detect_hotspots(spans, hotspot_box)]
        lights = [_attach_geo(x, georef) for x in detect_lights(spans, chart_box)]
        aprons = detect_aprons(spans, chart_box)
        for extra in (sc or {}).get("aprons", []):
            aprons.append({"name": str(extra["name"]).upper(), "page": list(extra["page"])})

        buildings = detect_buildings_from_text(spans, chart_box)
        if sc:
            existing = {b["name"].upper() for b in buildings}
            for b in sidecar_buildings(sc):
                if b["name"].upper() not in existing:
                    buildings.append(b)
                    existing.add(b["name"].upper())
        buildings = [_attach_geo(b, georef) for b in buildings]

        stand_cfg = (sc or {}).get("stands", {})
        region = tuple(stand_cfg.get("region", (300.0, 240.0, 940.0, 655.0)))
        stands = detect_stands(
            spans,
            aprons,
            region=region,
            max_apron_dist=float(stand_cfg.get("maxApronDistancePt", 140.0)),
        )
        for extra in (sc or {}).get("extraStands", []):
            apron = None
            if aprons:
                best = min(aprons, key=lambda a: math.hypot(a["page"][0] - extra["page"][0], a["page"][1] - extra["page"][1]))
                if math.hypot(best["page"][0] - extra["page"][0], best["page"][1] - extra["page"][1]) <= float(
                    stand_cfg.get("maxApronDistancePt", 140.0)
                ):
                    apron = best["name"]
            stands.append(
                {
                    "stand": str(extra["stand"]),
                    "apron": apron,
                    "page": list(extra["page"]),
                    "source": "label sidecar",
                }
            )
        stands = [_attach_geo(s, georef) for s in stands]
        aprons = [_attach_geo(a, georef) for a in aprons]

        # Taxiways: centreline geometry is not reliably separable from the chart's
        # generic line work, so record printed designators only and mark geometry missing.
        twy_names = _taxiway_labels(spans)
        if sc and sc.get("taxiwayLabels"):
            twy_names = sorted(set(twy_names) | {str(n) for n in sc["taxiwayLabels"]})
        page_missing.append(
            {
                "layer": "taxiways",
                "reason": (
                    "Taxiway centreline geometry is not extracted: the chart draws taxiways as layered "
                    "pavement fills / generic line work without one named vector path per taxiway. "
                    "Geometry was left out instead of being guessed."
                ),
                "detectedDesignators": twy_names,
            }
        )
        if not stands:
            page_missing.append(
                {
                    "layer": "stands",
                    "reason": (
                        "No stand numbers are present in the PDF text layer for this chart (they are drawn "
                        "as outlined vector glyphs). Positions were not guessed."
                    ),
                }
            )
        if not buildings:
            page_missing.append(
                {
                    "layer": "buildings",
                    "reason": "No terminal/hangar/tower/cargo labels were found in the PDF text layer.",
                }
            )
        if not hotspots:
            page_missing.append({"layer": "hotSpots", "reason": "No hot-spot labels were found in the PDF text layer."})
        if not lights:
            page_missing.append({"layer": "lights", "reason": "No PAPI / approach-light labels were found in the PDF text layer."})

        controls = [
            {
                "end": t.end,
                "page": [round(t.page[0], 2), round(t.page[1], 2)],
                "threshold": [_r(t.lat, 8), _r(t.lon, 8)],
                "residualM": round(res, 2),
            }
            for t, res in zip(thresholds, georef.residuals)
        ]

        pages_out.append(
            {
                "page": pno + 1,
                "size": [round(page.rect.width, 1), round(page.rect.height, 1)],
                "status": "ok",
                "georef": {
                    **georef.to_dict(),
                    "method": "similarity (shift + rotation + uniform scale, y-flip aware) fitted to printed runway threshold coordinates",
                    "controlPoints": controls,
                    "runwayDetection": {
                        "source": meta.get("runwaySource"),
                        "stripsDetected": meta.get("stripCount"),
                        "printedVariationDeg": meta.get("variationDeg"),
                    },
                },
                "runways": [runway_to_dict(rw, georef) for rw in runways],
                "taxiways": {},
                "stands": stands,
                "aprons": aprons,
                "buildings": buildings,
                "hotSpots": hotspots,
                "lights": lights,
                "missing": page_missing,
            }
        )

    if not pages_out:
        raise ValueError("No airport chart page with runway threshold coordinates was found in the PDF")

    mx = sum(p["size"][0] for p in pages_out)
    return {
        "airport": icao,
        "source": Path(filename).name,
        "meta": {
            "tool": "airport-charter extractor",
            "version": TOOL_VERSION,
            "generatedAt": _dt.datetime.now(_dt.timezone.utc).replace(microsecond=0).isoformat(),
            "sidecarUsed": sidecar is not None,
            "coordinateReferenceSystem": "WGS84 (EPSG:4326), [latitude, longitude]",
        },
        "pages": pages_out,
        "warnings": warnings,
    }
