# Airport Charter — aerodrome chart → georeferenced JSON

Upload an ICAO aerodrome chart (AIP ADC) PDF and get back a georeferenced JSON document: runways with thresholds in WGS84, hot spots, PAPI/approach-light/stop-bar labels, terminals/cargo/towers/hangars, apron labels and (where printed) stand numbers — plus an explicit list of what could **not** be extracted and why.

The repository contains:

- a **Next.js 16** front end (map explorer, JSON viewer/download, upload flow, methodology notes),
- a **Python extractor** (`api/chart_extract/`, PyMuPDF + NumPy) that is also deployed as a **Vercel Python serverless function** at `api/extract.py`,
- two precomputed result files for the supplied charts: `public/data/UBBB.json` and `public/data/VIDP.json`.

Live site: **https://airport-charter.vercel.app** · repository: **https://github.com/tejasnasa/airport-charter**

---

## What the JSON looks like

```jsonc
{
  "airport": "UBBB",
  "source": "UBBB-ADC.pdf",
  "meta": {
    "tool": "airport-charter extractor",
    "version": "1.0.0",
    "generatedAt": "2026-12-29T…+00:00",
    "sidecarUsed": true,
    "coordinateReferenceSystem": "WGS84 (EPSG:4326), [latitude, longitude]"
  },
  "pages": [
    {
      "page": 1,
      "size": [1190.0, 841.0],
      "status": "ok",
      "georef": {
        "scaleMPerPoint": 5.482,          // metres per PDF point
        "northRotationDeg": 249.29,       // bearing that the top of the page points to
        "rmsErrorM": 5.15,
        "residualsM": [3.92, 5.37, 3.46, 7.08],
        "anchor": { "lat": 40.47246806, "lon": 50.04947014 },
        "method": "similarity (shift + rotation + uniform scale, y-flip aware) fitted to printed runway threshold coordinates",
        "controlPoints": [                // every printed threshold used in the fit
          { "end": "16", "page": [1037.5, 281.0], "threshold": [40.4909861, 50.0304139], "residualM": 3.92 }
        ],
        "runwayDetection": { "source": "auto", "stripsDetected": 2, "printedVariationDeg": 6.0 }
      },
      "runways": [
        {
          "id": "16/34",
          "lengthM": 4005,
          "widthM": 60,
          "surface": "ASPHALT CONCRETE",
          "ends": [
            {
              "id": "16",
              "headingDeg": 161,
              "displacedThresholdM": 0,
              "threshold": [40.4909861, 50.0304139],
              "page": [1037.5, 281.0]
            }
            // … other end
          ],
          "centreline": [[lat, lon], [lat, lon]]   // physical pavement ends (for drawing)
        }
      ],
      "taxiways": {},                     // geometry is not extracted — see "Reported as missing"
      "stands": [                          // VIDP: 154 labelled stands; UBBB: none printed
        { "stand": "A14", "apron": "APRON II", "point": [lat, lon], "page": [337.2, 399.3], "source": "text" }
      ],
      "aprons":  [ { "name": "APRON II", "point": [lat, lon], "page": [442.5, 406.1] } ],
      "buildings": [ { "name": "TERMINAL 1", "point": [lat, lon], "page": [445.5, 415.5], "source": "label sidecar" } ],
      "hotSpots": [ { "id": "HS1", "label": "1", "point": [lat, lon], "page": [682.6, 258.5], "source": "text-digit" } ],
      "lights": [ { "id": "PAPI-1", "type": "PAPI", "label": "PAPI 3°", "point": [lat, lon], "page": [397.7, 163.1], "source": "text" } ],
      "missing": [
        { "layer": "taxiways", "reason": "…", "detectedDesignators": ["E2", "G", "H", "H1", "…"] }
      ]
    }
  ],
  "warnings": []
}
```

Coordinates are `[latitude, longitude]` in WGS84. `page` values are PDF points (origin top-left) and are kept so every feature can be traced back to the drawing.

---

## General extraction pipeline

The extractor is written as a general chart pipeline, not per-airport code. Airport-specific input is limited to human-verified **sidecars** for text that is vectorised (outlined) in the PDF — see below.

### 1. Printed threshold table, notes and dimensions (text layer)

- All text spans are read from the page. Latitude/longitude triples in degrees, minutes, seconds are recognised with or without symbols (`40 29 27.55 N`, `28°34'13.98"N`, …). Each latitude is paired with the nearest longitude on the same row / row below.
- Magnetic variation (`VAR 6° E`), displaced-threshold notes (`RWY 35 THR is displaced by 135m …`) and dimension labels (`ASPHALT CONCRETE 3200X45`, `RWY 10/28 - 3813m x 45m`) are parsed with regexes.

### 2. Runway strips from the vector drawing layer

- Filled outlines that are dark (max channel ≤ 0.45) and large are densified along their edges and analysed with PCA.
- Candidates must be highly elongated (length / width ≥ 8, length ≥ 80 pt). The centreline is the mid-line between the two long edges over the middle 60 % of the strip; robust longitudinal percentiles (0.2 / 99.8) give its physical ends, ignoring tiny end stubs.
- Collinear overlapping fragments (same axis, ≤ 6 pt offset) are merged, so runways whose black fill is split into several pieces are reconstructed as one strip.

### 3. Assignment and georeferencing

- A chart page is georeferenced with one **similarity transform** (shift + rotation + uniform scale) from PDF points to a WGS84 local tangent plane. Because PDF y grows downwards, the fit is formulated on `(x, −y)` → `(east, north)`; the rotation reported is the bearing the page top points to.
- **Assignment:** when no end identifiers are available, all assignments of printed coordinates to strip ends are tried and the one minimising the fit RMS is chosen. The correct pairing is separated from wrong ones by a wide margin.
- **Displaced thresholds:** the printed threshold is `displacement ÷ physical length` of the strip inward from the physical end, where physical length = geodetic threshold distance + displacements. The transform is then refitted on the true threshold positions.
- **Designators / headings** are derived from the geodesic bearing between the two thresholds minus printed variation, then rounded to the nearest 10° (e.g. true 166.6° − 6.0° ≈ 161° → runway `16`). Printed headings from a sidecar override the computed ones.
- Every control point keeps its residual; RMS and max residual are written into `georef`.

### 4. Feature layers

| Layer | Source | Rule |
| --- | --- | --- |
| Hot spots | text layer | `HS n` labels; charts that number circles with bare digits use single digits 6–9.5 pt inside the chart box (notes/legend excluded). |
| Lights | text layer | labels containing `PAPI`, `APPROACH LIGHTS`, `Stop bar`, `Runway entrance light`; position = label centre. |
| Buildings | text layer | stacked labels are joined (`CARGO` + `TERMINAL`), keywords `TERMINAL / HANGAR / TOWER / TWR / CARGO`, `T-n` → `TERMINAL n`; apron/light/rwy labels rejected; near-duplicate rotated labels merged. |
| Aprons | text layer | `APRON`, `APRON 31…`, `APRON II`, `CARGO APRON`, `GA APRON`; stacked labels joined; repeated labels collapsed to mean position. |
| Stands | text layer | tokens `[A-Z]\d{2}` or `\d{3}[A-Z]?` in the apron region, font size 3.2–4.6 pt; apron = nearest apron label within 140 pt, else `null`. |
| Taxiways | — | **not extracted** (geometry); printed `TWY x` designators are listed under `missing`. |
| Runways | strips + threshold table (+ sidecar for VIDP) | see above. |

All page positions are converted to lat/lon with the fitted transform.

---

## Sidecars — what they are and why

Some AIP charts print tables/labels as **outlined vector glyphs**. They look like text but are not in the PDF text layer, so no algorithm can read them without OCR (trial OCR of the tiny rotated airport-chart type was unreliable and was not used to guess values).

For those items a transparent, human-verified sidecar under `api/chart_extract/sidecars/<ICAO>.json` supplies **only printed values / label positions**. Sidecars never contain runway threshold positions, runway centrelines or any hand-placed feature point.

### `UBBB.json`

| Field | Why |
| --- | --- |
| `variationDeg: 6.0` | also in the text layer; kept so headings are reproducible |
| `widthsM`, `surfaces` | `ASPHALT CONCRETE 4000X60` for RWY 16/34 is outlined; the 17/35 label is read from text and cross-checked |
| `headingsDeg` | printed headings in the outlined table (computed headings agree within 0.6°) |
| `buildings`, `aprons` | names and label centres transcribed from a high-zoom render (Terminal 1, Baku Cargo Terminal 1/2, Technical Base, TWR, Hangar, Aprons A–G) |
| `regions` | chart/hot-spot bounding boxes |

For UBBB the pipeline is otherwise fully automatic: the DMS table is parsed from the text layer, both runway strips are detected from vector fills, the assignment/headings/displacement (135 m for RWY 35) are computed, and the fit residual is **5.15 m RMS (max 7.08 m)**.

### `VIDP.json`

| Field | Why |
| --- | --- |
| `runways` | physical strip endpoints are page-coordinate hints (the southern strips cannot be separated reliably by the automatic fill detector because their fills are fragmented and the drawing is not uniformly scaled) |
| `thresholds` | printed threshold table (lat/lon, headings, displacements) transcribed from the outlined table |
| `widthsM`, `surfaces`, `headingsDeg`, `variationDeg` | printed values |

The algorithm still computes displaced-threshold page positions, runway ends/designators, lengths and the similarity fit, and reports residuals per threshold.

**VIDP georeferencing caveat:** the drawing is not a uniform-scale copy of reality. The northern runways (09/27, 10/28) imply ≈ 6.6 m/pt; the southern pair (11L/29R, 11R/29L) is drawn smaller (≈ 7.5–7.7 m/pt) and slightly offset. A single similarity transform therefore fits only to **RMS ≈ 132 m, worst residual ≈ 237 m** (see `georef.controlPoints` in `public/data/VIDP.json`). This is reported openly rather than hidden: `threshold` lat/lon values are the printed values verbatim and the map draws from lat/lon, so map placement is exact; the residual only expresses page-to-ground consistency of the drawing.

### Using a sidecar for a new chart

Name the PDF starting with its ICAO code (e.g. `LTFM-ADC.pdf`) and drop a matching `LTFM.json` into `api/chart_extract/sidecars/`. If no sidecar exists the automatic pipeline still runs; if the threshold table is outlined it will fail with a clear "found 0 printed threshold coordinates" style error rather than inventing coordinates.

---

## Known limitations (also reported in each JSON)

- **Taxiway geometry is missing.** Both charts draw taxiways as layered light fills and generic line work (UBBB's yellow paths are multi-branch routing lines, not one path per taxiway). Printed taxiway designators are still listed. No geometry was guessed.
- **UBBB stands are missing.** The chart shows dashed parking outlines but no stand numbers; the `stands` array is empty and `missing` explains why.
- **VIDP non-uniform scale** — max residual 237 m as described above.
- **Light positions are label centroids**, not detected lamp symbols. Multiple PAPI bars per runway end appear as separate labels.
- **Stand-to-apron assignment is heuristic** (nearest apron label within 140 pt; 25 VIDP stands are farther than that and get `apron: null`).
- **UBBB stop bars**: only the label present in the text layer is reported (1); others are outlined and therefore not extracted.
- Sidecars apply only to the exact chart files they were verified against (matched by ICAO filename prefix).

---

## Local development

Requirements: Node 20+, Python 3.11+ (tested on 3.14).

```powershell
npm install
npm run dev          # front end at http://localhost:3000 (uses precomputed JSON)
```

The browser upload posts to `/api/extract`, which only exists when Python functions are served. Use `vercel dev` for the full stack locally; on `next dev` the two bundled charts work and uploads show a helpful message.

### Extractor CLI

```powershell
pip install -r requirements.txt
$env:PYTHONPATH = "api"
python -m chart_extract.cli UBBB-ADC.pdf public/data/UBBB.json
python -m chart_extract.cli VIDP-ADC.pdf public/data/VIDP.json
```

### HTTP API

```powershell
curl -X POST "https://<deployment>/api/extract?filename=UBBB-ADC.pdf" `
  -H "Content-Type: application/pdf" `
  --data-binary "@UBBB-ADC.pdf" -o UBBB.json
```

Returns the JSON document (`200`), or `{ "error": "…" }` with `400/413/422/500`.

### Project layout

```
api/
  extract.py                  Vercel Python serverless handler (POST raw PDF)
  chart_extract/
    geo.py                    DMS parsing, WGS84 local plane, similarity fit/inverse
    textutil.py               spans, threshold table, notes, dimensions
    runways.py                strip detection, assignment, displacement, runway output
    features.py               hot spots, lights, buildings, aprons, stands
    core.py                   JSON assembly, sidecar loading, missing-layer reporting
    cli.py                    python -m chart_extract.cli
    sidecars/UBBB.json        human-verified labels/values for UBBB
    sidecars/VIDP.json        human-verified threshold table + strip hints for VIDP
app/                          Next.js App Router page (server component)
components/
  explorer.tsx                datasets, upload, layers, georef/missing panels, JSON actions
  airport-map.tsx             dependency-free slippy map (OSM tiles + SVG overlay)
lib/                          types, Web Mercator helpers
public/data/UBBB.json         precomputed output for UBBB-ADC.pdf
public/data/VIDP.json         precomputed output for VIDP-ADC.pdf
UBBB-ADC.pdf, VIDP-ADC.pdf    source charts
final.pdf                     assignment brief
```

## Rebuild after changing the extractor

```powershell
$env:PYTHONPATH = "api"
python -m chart_extract.cli UBBB-ADC.pdf public/data/UBBB.json
python -m chart_extract.cli VIDP-ADC.pdf public/data/VIDP.json
npm run build
```

## Attribution

- Chart data: AIP Azerbaijan (UBBB AD 2.24.1-1) and AIP India (VIDP AD 2.24.1-1), as supplied with the assignment.
- Basemap tiles: © OpenStreetMap contributors.
- Extractor: PyMuPDF, NumPy. UI: Next.js, React, shadcn/ui-sdk.
