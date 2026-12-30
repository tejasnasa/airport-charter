import fs from "node:fs"
import path from "node:path"
import { ArrowUpRight, Plane } from "lucide-react"

import { Explorer } from "@/components/explorer"
import type { AirportJson, Dataset } from "@/lib/types"

const REPO_URL = "https://github.com/tejasnasa/airport-charter"

function loadSample(file: string, id: string, sublabel: string): Dataset | null {
  try {
    const full = path.join(process.cwd(), "public", "data", file)
    const data = JSON.parse(fs.readFileSync(full, "utf-8")) as AirportJson
    return { id, label: (data.airport || id).toUpperCase(), sublabel, data }
  } catch {
    return null
  }
}

const METHOD_STEPS = [
  {
    n: "01",
    title: "Printed thresholds & notes",
    body: "Printed degree/minute/second threshold coordinates are parsed from the PDF text layer (layouts without symbols included), together with variation, displaced-threshold notes and printed runway dimensions. When a table is outlined instead of real text, a human-verified sidecar supplies the printed values.",
  },
  {
    n: "02",
    title: "Runway strips from vector fills",
    body: "Runway pavement is found as large, dark, highly elongated filled outlines in the drawing layer. Densified edges give a PCA axis, centreline and full physical extent for each strip; fragments on the same centreline are merged.",
  },
  {
    n: "03",
    title: "Assignment + similarity fit",
    body: "Printed coordinates are matched to strip ends by searching assignments that minimise the residual of a y-flip-aware shift + rotation + uniform-scale fit (WGS84 local tangent plane). Displaced thresholds are then moved from the physical end by displacement ÷ physical length, designators and headings come from geometry, and the transform is refitted.",
  },
  {
    n: "04",
    title: "Label layers & sidecars",
    body: "Hot spots, light labels, buildings, apron labels and stand numbers are located from real text spans and projected through the fitted transform. Anything not present in the text layer is either supplied by a transparent sidecar (names/printed values only, never hand-placed feature points) or reported under missing.",
  },
]

const LIMITATIONS = [
  {
    title: "Taxiway geometry is not extracted",
    body: "Both charts draw taxiways as layered pavement fills and generic line work, not as one named vector path per taxiway. Printed taxiway designators are listed in the JSON, but centreline geometry is reported missing rather than guessed.",
  },
  {
    title: "Outlined text needs a sidecar",
    body: "VIDP's threshold table and UBBB's building/apron names are outlined glyphs, invisible to text extraction. Those printed values live in api/chart_extract/sidecars/*.json and are documented; the algorithm still computes positions, matching, displacement and the transform.",
  },
  {
    title: "VIDP is not uniformly scaled",
    body: "A single similarity transform cannot fit VIDP's northern and southern runway groups within 25 m (RMS ≈ 132 m, worst ≈ 237 m). The JSON exposes every control-point residual; threshold lat/lon are the printed values verbatim and map rendering uses lat/lon, so marker placement is unaffected.",
  },
  {
    title: "Approximate label positions",
    body: "Light markers sit at the centre of their printed labels, not at a detected lamp symbol. Stand-to-apron assignment is nearest-apron within 140 pt, left null when nothing is close. UBBB publishes no stand numbers on the chart, so its stands layer is reported missing.",
  },
]

export default function Page() {
  const datasets = [
    loadSample("UBBB.json", "UBBB", "UBBB-ADC.pdf · Baku / Heydar Aliyev"),
    loadSample("VIDP.json", "VIDP", "VIDP-ADC.pdf · Delhi / Indira Gandhi"),
  ].filter((d): d is Dataset => d !== null)

  return (
    <div className="min-h-svh bg-background text-foreground">
      {/* Top bar */}
      <header className="sticky top-0 z-30 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <a href="#top" className="flex items-center gap-2.5">
            <span className="flex size-7 items-center justify-center bg-primary text-primary-foreground">
              <Plane className="size-4" />
            </span>
            <span className="font-mono text-xs font-bold tracking-[0.22em] uppercase">Airport Charter</span>
            <span className="hidden font-mono text-[10px] tracking-[0.18em] text-muted-foreground uppercase sm:inline">
              / chart → json
            </span>
          </a>
          <nav className="flex items-center gap-5 font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
            <a href="#tool" className="transition-colors hover:text-foreground">
              Tool
            </a>
            <a href="#method" className="hidden transition-colors hover:text-foreground sm:inline">
              Method
            </a>
            <a href="#api" className="hidden transition-colors hover:text-foreground sm:inline">
              API
            </a>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
            >
              GitHub <ArrowUpRight className="size-3.5" />
            </a>
          </nav>
        </div>
      </header>

      <main id="top">
        {/* Hero */}
        <section className="chart-grid border-b border-border">
          <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 lg:grid-cols-[1.35fr_1fr] lg:py-20">
            <div className="min-w-0">
              <p className="font-mono text-[11px] tracking-[0.24em] text-primary uppercase">
                AIP aerodrome charts · PDF → georeferenced JSON
              </p>
              <h1 className="mt-5 text-4xl leading-[1.04] font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl">
                Turn an airport chart into coordinates you can map, diff and ship.
              </h1>
              <p className="mt-5 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                Upload an ICAO aerodrome chart PDF. The extractor reads printed threshold coordinates, finds runway strips
                in the vector layer, fits a WGS84 similarity transform and returns runways, hot spots, lights, buildings,
                aprons and stands as JSON — with residuals and missing layers stated openly.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <a
                  href="#tool"
                  className="inline-flex h-10 items-center gap-2 bg-primary px-5 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/85"
                >
                  Open the map & JSON <ArrowUpRight className="size-4" />
                </a>
                <a
                  href="/api/extract"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-10 items-center gap-2 border border-border px-5 font-mono text-xs tracking-wider uppercase transition-colors hover:bg-muted"
                >
                  /api/extract
                </a>
              </div>
            </div>

            <div className="min-w-0 border border-border bg-card p-5 shadow-[6px_6px_0_0_color-mix(in_oklch,var(--foreground)_8%,transparent)]">
              <p className="font-mono text-[10px] tracking-[0.2em] text-muted-foreground uppercase">Pipeline briefing</p>
              <ol className="mt-4 flex flex-col gap-4">
                {[
                  ["Parse", "DMS threshold table · variation · displaced-threshold notes"],
                  ["Detect", "dark elongated runway fills → PCA centreline & physical ends"],
                  ["Fit", "assignment search · y-flip-aware similarity · displacement correction"],
                  ["Report", "lat/lon features · per-threshold residuals · explicit missing layers"],
                ].map(([k, v], i) => (
                  <li key={k} className="flex gap-3 border-b border-border pb-3 last:border-b-0 last:pb-0">
                    <span className="font-mono text-[11px] text-primary">{String(i + 1).padStart(2, "0")}</span>
                    <div>
                      <p className="font-mono text-xs font-bold tracking-[0.14em] uppercase">{k}</p>
                      <p className="mt-0.5 text-[13px] leading-snug text-muted-foreground">{v}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-border pt-4 font-mono text-[11px] text-muted-foreground">
                <span>CRS · WGS84 [lat, lon]</span>
                <span>Deps · PyMuPDF + NumPy</span>
                <span>Runtime · Vercel Python</span>
                <span>Local fallback · sample JSON</span>
              </div>
            </div>
          </div>
        </section>

        {/* Tool */}
        <section id="tool" className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:py-14">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="font-mono text-[11px] tracking-[0.22em] text-muted-foreground uppercase">Workspace</p>
              <h2 className="mt-1.5 text-2xl font-semibold tracking-tight sm:text-3xl">Map explorer & JSON output</h2>
            </div>
            <p className="max-w-md text-sm leading-snug text-muted-foreground">
              Two precomputed charts are bundled so the page works without the backend. Uploads POST raw PDF bytes to the
              Python function and replace the active dataset.
            </p>
          </div>
          {datasets.length > 0 ? (
            <Explorer initialDatasets={datasets} />
          ) : (
            <p className="border border-dashed border-border p-8 text-sm text-muted-foreground">
              No sample data found in public/data. Run the extractor CLI first.
            </p>
          )}
        </section>

        {/* Method */}
        <section id="method" className="border-t border-border bg-muted/30">
          <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-16">
            <p className="font-mono text-[11px] tracking-[0.22em] text-muted-foreground uppercase">Methodology</p>
            <h2 className="mt-1.5 max-w-2xl text-2xl font-semibold tracking-tight sm:text-3xl">
              One general pipeline — no hand-placed feature points.
            </h2>
            <div className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              {METHOD_STEPS.map((s) => (
                <article key={s.n} className="border border-border bg-card p-5">
                  <span className="font-mono text-xs font-bold text-primary">{s.n}</span>
                  <h3 className="mt-2 text-base font-semibold tracking-tight">{s.title}</h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">{s.body}</p>
                </article>
              ))}
            </div>

            <div className="mt-10 grid gap-8 lg:grid-cols-[1fr_1.1fr]">
              <div className="min-w-0">
                <h3 className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">
                  Known limits · reported, not hidden
                </h3>
                <div className="mt-4 flex flex-col gap-4">
                  {LIMITATIONS.map((l) => (
                    <div key={l.title} className="border-l-2 border-primary pl-4">
                      <p className="text-sm font-semibold">{l.title}</p>
                      <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{l.body}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div id="api" className="min-w-0 border border-border bg-card p-5">
                <h3 className="font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">
                  HTTP API · mixed into this Next.js deployment
                </h3>
                <pre className="mt-4 overflow-x-auto border border-border bg-background p-3 font-mono text-[11.5px] leading-relaxed">
{`curl -X POST "https://<your-deployment>/api/extract?filename=UBBB-ADC.pdf" \\
  -H "Content-Type: application/pdf" \\
  --data-binary @UBBB-ADC.pdf \\
  -o UBBB.json`}
                </pre>
                <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
                  The function returns the same JSON shown in the explorer. Sidecars are matched by the filename&apos;s
                  leading ICAO code; a chart without a sidecar still runs the automatic pipeline (text table + detected
                  strips). The browser upload in the workspace needs the deployed site or{" "}
                  <code className="bg-muted px-1 font-mono text-[12px]">vercel dev</code> for this endpoint.
                </p>
                <h4 className="mt-5 font-mono text-[11px] tracking-[0.2em] text-muted-foreground uppercase">Local CLI</h4>
                <pre className="mt-2 overflow-x-auto border border-border bg-background p-3 font-mono text-[11.5px] leading-relaxed">
{`pip install -r requirements.txt
$env:PYTHONPATH = "api"
python -m chart_extract.cli UBBB-ADC.pdf public/data/UBBB.json
python -m chart_extract.cli VIDP-ADC.pdf public/data/VIDP.json`}
                </pre>
                <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">
                  Full algorithm notes, JSON schema and sidecar documentation live in the repository{" "}
                  <a href={`${REPO_URL}#readme`} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
                    README
                  </a>
                  .
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-background">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-6 font-mono text-[11px] text-muted-foreground sm:px-6">
          <span>Airport Charter · chart-to-JSON extractor</span>
          <span>
            Map tiles © OpenStreetMap contributors · Chart data: AIP Azerbaijan (UBBB) & AIP India (VIDP)
          </span>
        </div>
      </footer>
    </div>
  )
}
