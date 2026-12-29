"use client"

import * as React from "react"
import { AlertTriangle, Check, Copy, Download, FileText, Loader2, Upload } from "lucide-react"

import { AirportMap, DEFAULT_LAYERS, type LayerKey } from "@/components/airport-map"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { AirportJson, ChartPage, Dataset } from "@/lib/types"

interface Props {
  initialDatasets: Dataset[]
}

const LAYER_LABELS: { key: LayerKey; label: string; hint: string }[] = [
  { key: "runways", label: "Runways", hint: "Thick line = measured width, ticks = thresholds" },
  { key: "aprons", label: "Aprons", hint: "Printed apron labels" },
  { key: "buildings", label: "Buildings", hint: "Terminals, cargo, towers, hangars" },
  { key: "hotSpots", label: "Hot spots", hint: "Numbered red circles" },
  { key: "lights", label: "Lights", hint: "PAPI, approach lights, stop bars" },
  { key: "stands", label: "Stands", hint: "Stand numbers (labels appear from zoom 15)" },
]

function featureCount(d: AirportJson): Record<LayerKey, number> {
  const total: Record<LayerKey, number> = {
    runways: 0,
    aprons: 0,
    buildings: 0,
    hotSpots: 0,
    lights: 0,
    stands: 0,
  }
  for (const p of d.pages) {
    total.runways += p.runways?.length ?? 0
    total.aprons += p.aprons?.length ?? 0
    total.buildings += p.buildings?.length ?? 0
    total.hotSpots += p.hotSpots?.length ?? 0
    total.lights += p.lights?.length ?? 0
    total.stands += p.stands?.length ?? 0
  }
  return total
}

function residualTone(m: number): string {
  if (m <= 25) return "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
  if (m <= 100) return "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
  return "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300"
}

function downloadJson(data: AirportJson) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `${(data.airport || "chart").toUpperCase()}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function Explorer({ initialDatasets }: Props) {
  const [datasets, setDatasets] = React.useState<Dataset[]>(initialDatasets)
  const [activeId, setActiveId] = React.useState<string>(initialDatasets[0]?.id ?? "")
  const [layers, setLayers] = React.useState<Record<LayerKey, boolean>>(DEFAULT_LAYERS)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [dragOver, setDragOver] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const active = datasets.find((d) => d.id === activeId) ?? datasets[0]
  const data = active?.data
  const page: ChartPage | undefined = data?.pages[0]
  const counts = data ? featureCount(data) : null

  async function handleFiles(files: FileList | File[]) {
    const list = Array.from(files).filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name))
    if (!list.length) {
      setError("Please choose a PDF chart file.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      let lastId = ""
      for (const file of list) {
        const res = await fetch(`/api/extract?filename=${encodeURIComponent(file.name)}`, {
          method: "POST",
          headers: { "Content-Type": "application/pdf" },
          body: file,
        })
        let payload: unknown = null
        const text = await res.text()
        try {
          payload = JSON.parse(text)
        } catch {
          throw new Error(
            res.status === 404
              ? "The /api/extract endpoint is not available on this host. Upload works on the deployed Vercel site (or with `vercel dev`); the two bundled charts below work everywhere."
              : `Unexpected response (${res.status}).`
          )
        }
        if (!res.ok) {
          const message = (payload as { error?: string })?.error ?? `Extraction failed (${res.status}).`
          throw new Error(message)
        }
        const result = payload as AirportJson
        const id = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        const ds: Dataset = {
          id,
          label: (result.airport || "CHART").toUpperCase(),
          sublabel: file.name,
          data: result,
          uploaded: true,
        }
        setDatasets((prev) => [...prev.filter((d) => !(d.uploaded && d.sublabel === file.name)), ds])
        lastId = id
      }
      if (lastId) setActiveId(lastId)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Extraction failed.")
    } finally {
      setBusy(false)
    }
  }

  async function copyJson() {
    if (!data) return
    try {
      await navigator.clipboard.writeText(JSON.stringify(data, null, 2))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setError("Clipboard is not available in this browser.")
    }
  }

  return (
    <div className="grid border border-border bg-card lg:grid-cols-[340px_minmax(0,1fr)]">
      {/* ---------------------------------------------------------------- */}
      {/* Sidebar                                                          */}
      {/* ---------------------------------------------------------------- */}
      <aside className="flex min-w-0 flex-col divide-y divide-border border-b border-border lg:border-r lg:border-b-0">
        <section className="p-4">
          <h2 className="font-mono text-[11px] tracking-[0.18em] text-muted-foreground uppercase">Charts</h2>
          <div className="mt-3 flex flex-col gap-1.5">
            {datasets.map((ds) => {
              const isActive = ds.id === active?.id
              return (
                <button
                  key={ds.id}
                  type="button"
                  onClick={() => setActiveId(ds.id)}
                  className={cn(
                    "flex items-center justify-between gap-2 border border-border px-3 py-2 text-left transition-colors",
                    isActive ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted"
                  )}
                >
                  <span className="min-w-0">
                    <span className="block font-mono text-sm font-bold tracking-wider">{ds.label}</span>
                    <span className={cn("block truncate text-[11px]", isActive ? "text-primary-foreground/75" : "text-muted-foreground")}>
                      {ds.sublabel}
                    </span>
                  </span>
                  {ds.uploaded && (
                    <span
                      className={cn(
                        "shrink-0 px-1.5 py-0.5 font-mono text-[9px] tracking-wider uppercase",
                        isActive ? "bg-primary-foreground/15" : "bg-muted text-muted-foreground"
                      )}
                    >
                      session
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          <div
            className={cn(
              "mt-4 flex flex-col items-center gap-2 border border-dashed px-3 py-4 text-center transition-colors",
              dragOver ? "border-primary bg-primary/5" : "border-border bg-muted/40"
            )}
            onDragOver={(e) => {
              e.preventDefault()
              setDragOver(true)
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              if (e.dataTransfer.files?.length) void handleFiles(e.dataTransfer.files)
            }}
          >
            <Upload className="size-4 text-muted-foreground" />
            <p className="text-xs text-muted-foreground">
              Drop an AIP aerodrome chart PDF here, or
            </p>
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void handleFiles(e.target.files)
                e.target.value = ""
              }}
            />
            <Button variant="outline" size="sm" disabled={busy} onClick={() => inputRef.current?.click()}>
              {busy ? <Loader2 className="animate-spin" /> : <FileText />}
              {busy ? "Extracting…" : "Choose PDF"}
            </Button>
            <p className="text-[10px] leading-snug text-muted-foreground">
              Existing sidecars apply automatically to matching ICAO file names (e.g. UBBB…, VIDP…).
            </p>
          </div>
          {error && (
            <p className="mt-3 flex gap-2 border border-destructive/30 bg-destructive/10 p-2 text-xs whitespace-pre-wrap text-destructive">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{error}</span>
            </p>
          )}
        </section>

        <section className="p-4">
          <h2 className="font-mono text-[11px] tracking-[0.18em] text-muted-foreground uppercase">Map layers</h2>
          <div className="mt-3 flex flex-col gap-2">
            {LAYER_LABELS.map(({ key, label, hint }) => (
              <label key={key} className="flex cursor-pointer items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={layers[key]}
                  onChange={(e) => setLayers((prev) => ({ ...prev, [key]: e.target.checked }))}
                  className="mt-0.5 size-4 accent-[var(--primary)]"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-medium">{label}</span>
                    <span className="font-mono text-xs text-muted-foreground">{counts ? counts[key] : 0}</span>
                  </span>
                  <span className="block text-[11px] leading-snug text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        </section>

        {page?.status === "ok" && page.georef && (
          <section className="p-4">
            <h2 className="font-mono text-[11px] tracking-[0.18em] text-muted-foreground uppercase">Georeferencing</h2>
            <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
              <div className="border border-border bg-muted/40 p-2">
                <dt className="text-[10px] tracking-wider text-muted-foreground uppercase">Scale</dt>
                <dd className="font-mono text-sm font-semibold">{page.georef.scaleMPerPoint.toFixed(3)} m/pt</dd>
              </div>
              <div className="border border-border bg-muted/40 p-2">
                <dt className="text-[10px] tracking-wider text-muted-foreground uppercase">Page north →</dt>
                <dd className="font-mono text-sm font-semibold">{page.georef.northRotationDeg.toFixed(1)}°</dd>
              </div>
              <div className="border border-border bg-muted/40 p-2">
                <dt className="text-[10px] tracking-wider text-muted-foreground uppercase">RMS error</dt>
                <dd className="font-mono text-sm font-semibold">{page.georef.rmsErrorM.toFixed(1)} m</dd>
              </div>
              <div className="border border-border bg-muted/40 p-2">
                <dt className="text-[10px] tracking-wider text-muted-foreground uppercase">Max residual</dt>
                <dd className="font-mono text-sm font-semibold">
                  {Math.max(...page.georef.residualsM).toFixed(1)} m
                </dd>
              </div>
            </dl>
            <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
              Shift + rotation + uniform scale fitted to the printed threshold coordinates. Control point residuals:
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {page.georef.controlPoints.map((cp) => (
                <span
                  key={cp.end}
                  title={`${cp.end}: ${cp.residualM.toFixed(1)} m`}
                  className={cn("border px-1.5 py-0.5 font-mono text-[10.5px]", residualTone(cp.residualM))}
                >
                  {cp.end} · {cp.residualM.toFixed(1)} m
                </span>
              ))}
            </div>
            {Math.max(...page.georef.residualsM) > 25 && (
              <p className="mt-2 flex gap-2 border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] leading-snug text-amber-900 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
                <span>
                  This drawing is not uniformly scaled between runway groups, so one similarity transform cannot fit every
                  threshold within 25 m. Residuals are reported per threshold instead of being hidden; printed threshold
                  coordinates themselves are used verbatim.
                </span>
              </p>
            )}
          </section>
        )}

        {page?.missing && page.missing.length > 0 && (
          <section className="p-4">
            <h2 className="font-mono text-[11px] tracking-[0.18em] text-muted-foreground uppercase">Reported as missing</h2>
            <ul className="mt-3 flex flex-col gap-3">
              {page.missing.map((m) => (
                <li key={m.layer} className="border-l-2 border-amber-500 pl-3">
                  <p className="font-mono text-xs font-semibold tracking-wider uppercase">{m.layer}</p>
                  <p className="mt-1 text-[11.5px] leading-snug text-muted-foreground">{m.reason}</p>
                  {m.detectedDesignators && m.detectedDesignators.length > 0 && (
                    <p className="mt-1.5 flex flex-wrap gap-1">
                      {m.detectedDesignators.map((d) => (
                        <span key={d} className="border border-border bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {d}
                        </span>
                      ))}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {data?.meta && (
          <section className="p-4 text-[11px] leading-relaxed text-muted-foreground">
            <p>
              <span className="font-mono tracking-wider uppercase">Extractor</span> · {data.meta.tool} v{data.meta.version}
            </p>
            {data.meta.sidecarUsed && (
              <p className="mt-1">
                <span className="font-mono tracking-wider uppercase">Sidecar</span> · human-verified printed table/labels used
              </p>
            )}
            {data.warnings && data.warnings.length > 0 && (
              <p className="mt-1 text-amber-700 dark:text-amber-300">Warnings: {data.warnings.join(" | ")}</p>
            )}
          </section>
        )}
      </aside>

      {/* ---------------------------------------------------------------- */}
      {/* Map + results                                                    */}
      {/* ---------------------------------------------------------------- */}
      <div className="flex min-w-0 flex-col">
        {page && page.status === "ok" && page.georef ? (
          <AirportMap page={page} layers={layers} />
        ) : (
          <div className="flex h-[62svh] min-h-[420px] items-center justify-center p-8 text-center text-sm text-muted-foreground">
            {page?.error ?? "No georeferenced chart page to display."}
          </div>
        )}

        {data && page && (
          <div className="border-t border-border p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold tracking-tight">
                  {data.airport ?? "UNKNOWN"}{" "}
                  <span className="font-mono text-sm font-normal text-muted-foreground">· {data.source}</span>
                </h2>
                <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                  {data.meta?.coordinateReferenceSystem ?? "WGS84"} · page {page.page} of {data.pages.length} extracted ·{" "}
                  {page.georef?.runwayDetection?.source === "sidecar"
                    ? "strip endpoints from sidecar; thresholds & fit computed"
                    : "runway strips detected from vector fills"}{" "}
                  · {data.meta?.generatedAt?.replace("T", " ").replace("+00:00", " UTC")}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={copyJson}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? "Copied" : "Copy JSON"}
                </Button>
                <Button size="sm" onClick={() => downloadJson(data)}>
                  <Download />
                  Download JSON
                </Button>
              </div>
            </div>

            {page.runways && page.runways.length > 0 && (
              <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {page.runways.map((rw) => (
                  <div key={rw.id} className="border border-border bg-background p-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-mono text-base font-bold tracking-wider">{rw.id}</span>
                      <span className="text-[11px] text-muted-foreground">{rw.surface ?? "surface n/a"}</span>
                    </div>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">
                      {rw.lengthM.toLocaleString()} m{rw.widthM ? ` × ${rw.widthM} m` : " · width n/a"}
                    </p>
                    <div className="mt-2 flex flex-col gap-1.5 border-t border-border pt-2">
                      {rw.ends.map((e) => (
                        <div key={e.id} className="text-[11px] leading-tight">
                          <div className="flex items-center gap-1.5">
                            <span className="bg-muted px-1.5 py-0.5 font-mono font-semibold">{e.id}</span>
                            <span className="font-mono text-muted-foreground">
                              {e.headingDeg != null ? `${Math.round(e.headingDeg)}°` : "—"}
                            </span>
                            {e.displacedThresholdM > 0 && (
                              <span className="border border-orange-500/40 bg-orange-500/10 px-1 font-mono text-[10px] text-orange-700 dark:text-orange-300">
                                disp {e.displacedThresholdM} m
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 font-mono text-[10.5px] text-muted-foreground">
                            {e.threshold[0].toFixed(6)}, {e.threshold[1].toFixed(6)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <details className="group mt-5 border border-border bg-background">
              <summary className="cursor-pointer px-3 py-2 font-mono text-[11px] tracking-[0.15em] text-muted-foreground uppercase select-none hover:text-foreground">
                View raw JSON · {Math.round(JSON.stringify(data).length / 1024)} KB
              </summary>
              <pre className="max-h-[420px] overflow-auto border-t border-border p-3 font-mono text-[11px] leading-relaxed text-foreground/90">
                {JSON.stringify(data, null, 2)}
              </pre>
            </details>
          </div>
        )}
      </div>
    </div>
  )
}
