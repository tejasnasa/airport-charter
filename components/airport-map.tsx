"use client"

import * as React from "react"
import { Minus, Plus, Scan } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  MAX_ZOOM,
  MIN_ZOOM,
  TILE_SIZE,
  fitBounds,
  formatDistance,
  formatLatLon,
  metersPerPixel,
  pageBounds,
  projectMercator,
  unprojectMercator,
  worldSize,
} from "@/lib/mercator"
import type { ChartPage } from "@/lib/types"

export type LayerKey = "runways" | "aprons" | "buildings" | "hotSpots" | "lights" | "stands"

export const DEFAULT_LAYERS: Record<LayerKey, boolean> = {
  runways: true,
  aprons: true,
  buildings: true,
  hotSpots: true,
  lights: true,
  stands: true,
}

interface Props {
  page: ChartPage
  layers: Record<LayerKey, boolean>
}

interface View {
  lat: number
  lon: number
  zoom: number
}

const LIGHT_COLOR: Record<string, string> = {
  PAPI: "#f59e0b",
  APPROACH_LIGHTS: "#06b6d4",
  STOP_BAR: "#ec4899",
  RUNWAY_ENTRANCE_LIGHT: "#a855f7",
}

function haloText(extra?: React.SVGProps<SVGTextElement>): React.SVGProps<SVGTextElement> {
  return {
    stroke: "#ffffff",
    strokeWidth: 3,
    paintOrder: "stroke",
    strokeLinejoin: "round",
    style: { fontFamily: "var(--font-mono, ui-monospace, monospace)" },
    ...extra,
  }
}

export function AirportMap({ page, layers }: Props) {
  const wrapRef = React.useRef<HTMLDivElement>(null)
  const [size, setSize] = React.useState({ w: 1000, h: 620 })
  const sizeRef = React.useRef(size)
  sizeRef.current = size
  const bounds = React.useMemo(() => pageBounds(page), [page])
  const [view, setView] = React.useState<View>(() =>
    bounds ? fitBounds(bounds, 1000, 620) : { lat: 0, lon: 0, zoom: 3 }
  )
  const fittedKey = React.useRef<ChartPage | null>(null)
  const userMoved = React.useRef(false)
  const drag = React.useRef<{ x: number; y: number; cx: number; cy: number } | null>(null)
  const [dragging, setDragging] = React.useState(false)
  const [mounted, setMounted] = React.useState(false)

  // Render map internals only after hydration: Mercator coordinates can differ
  // in the last floating-point digit between Node and the browser.
  React.useEffect(() => {
    setMounted(true)
  }, [])

  // measure container
  React.useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    let frame = 0
    const measure = () => {
      frame = 0
      const r = el.getBoundingClientRect()
      const w = Math.max(300, Math.round(r.width))
      const h = Math.max(300, Math.round(r.height))
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }))
    }
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure)
    }
    measure()
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      ro.disconnect()
    }
  }, [])

  // fit when the page changes, or refit on resize until the user pans/zooms
  React.useEffect(() => {
    if (!bounds) return
    if (fittedKey.current !== page) {
      fittedKey.current = page
      userMoved.current = false
      setView(fitBounds(bounds, sizeRef.current.w, sizeRef.current.h))
    } else if (!userMoved.current) {
      setView(fitBounds(bounds, sizeRef.current.w, sizeRef.current.h))
    }
  }, [bounds, page, size.w, size.h])

  // wheel zoom around the cursor (native non-passive listener)
  React.useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      const w = Math.max(300, rect.width)
      const h = Math.max(300, rect.height)
      userMoved.current = true
      setView((v) => {
        const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.zoom - e.deltaY * 0.0022))
        if (nz === v.zoom) return v
        const [ccx, ccy] = projectMercator(v.lat, v.lon, v.zoom)
        const [latP, lonP] = unprojectMercator(ccx + (mx - w / 2), ccy + (my - h / 2), v.zoom)
        const [nx, ny] = projectMercator(latP, lonP, nz)
        const [latC, lonC] = unprojectMercator(nx - (mx - w / 2), ny - (my - h / 2), nz)
        return { lat: Math.max(-85, Math.min(85, latC)), lon: lonC, zoom: nz }
      })
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [])

  const ws = worldSize(view.zoom)
  const [cx, cy] = projectMercator(view.lat, view.lon, view.zoom)
  const mpp = metersPerPixel(view.lat, view.zoom)
  const tileZoom = Math.max(0, Math.min(18, Math.floor(view.zoom)))
  const tileScale = 2 ** (view.zoom - tileZoom)
  const tilePx = TILE_SIZE * tileScale
  const tilesPerSide = 2 ** tileZoom

  const toScreen = React.useCallback(
    (lat: number, lon: number): [number, number] => {
      const [x, y] = projectMercator(lat, lon, view.zoom)
      return [x - cx + size.w / 2, y - cy + size.h / 2]
    },
    [view.zoom, cx, cy, size.w, size.h]
  )

  const tiles: React.ReactNode[] = []
  if (mounted) {
    const tx0 = Math.floor((cx - size.w / 2) / tilePx) - 1
    const tx1 = Math.floor((cx + size.w / 2) / tilePx) + 1
    const ty0 = Math.max(0, Math.floor((cy - size.h / 2) / tilePx) - 1)
    const ty1 = Math.min(tilesPerSide - 1, Math.floor((cy + size.h / 2) / tilePx) + 1)
    for (let tx = tx0; tx <= tx1; tx++) {
      for (let ty = ty0; ty <= ty1; ty++) {
        const wrapped = ((tx % tilesPerSide) + tilesPerSide) % tilesPerSide
        const left = tx * tilePx - (cx - size.w / 2)
        const top = ty * tilePx - (cy - size.h / 2)
        tiles.push(
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={`${tileZoom}/${wrapped}/${ty}/${tx}`}
            src={`https://tile.openstreetmap.org/${tileZoom}/${wrapped}/${ty}.png`}
            alt=""
            draggable={false}
            width={TILE_SIZE}
            height={TILE_SIZE}
            className="pointer-events-none absolute max-w-none select-none"
            style={{ left, top, width: tilePx + 0.5, height: tilePx + 0.5 }}
          />
        )
      }
    }
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    ;(e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, y: e.clientY, cx, cy }
    setDragging(true)
  }
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    const nx = d.cx - (e.clientX - d.x)
    const ny = d.cy - (e.clientY - d.y)
    const [lat, lon] = unprojectMercator(nx, ny, view.zoom)
    userMoved.current = true
    setView((v) => ({ ...v, lat: Math.max(-85, Math.min(85, lat)), lon }))
  }
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    drag.current = null
    setDragging(false)
    try {
      ;(e.currentTarget as HTMLDivElement).releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
  }

  const changeZoom = (delta: number) => {
    userMoved.current = true
    setView((v) => ({ ...v, zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.zoom + delta)) }))
  }
  const refit = () => {
    if (!bounds) return
    userMoved.current = false
    setView(fitBounds(bounds, size.w, size.h))
  }

  // nice scale bar length close to ~110 px
  const targetMeters = mpp * 110
  const pow = 10 ** Math.floor(Math.log10(Math.max(1, targetMeters)))
  const candidates = [1, 2, 5, 10].map((n) => n * pow)
  const scaleMeters = candidates.reduce((a, b) => (Math.abs(b - targetMeters) < Math.abs(a - targetMeters) ? b : a), candidates[0])
  const scalePx = scaleMeters / mpp
  const zoom = view.zoom

  const runways = page.runways ?? []

  return (
    <div
      ref={wrapRef}
      className="relative h-[62svh] min-h-[420px] w-full touch-none overflow-hidden bg-[#dbe4ea] select-none"
      style={{ cursor: dragging ? "grabbing" : "grab" }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        const nx = cx + (e.clientX - r.left - size.w / 2)
        const ny = cy + (e.clientY - r.top - size.h / 2)
        const [lat, lon] = unprojectMercator(nx, ny, zoom)
        userMoved.current = true
        setView((v) => ({ ...v, lat, lon, zoom: Math.min(MAX_ZOOM, v.zoom + 1) }))
      }}
    >
      <div className="absolute inset-0">{tiles}</div>

      {mounted ? (
      <svg
        className="pointer-events-none absolute inset-0"
        width={size.w}
        height={size.h}
        viewBox={`0 0 ${size.w} ${size.h}`}
        aria-label={`Map of ${page.page ? "chart" : ""} features`}
      >
        {/* aprons (labels only; apron boundaries are not vectorised) */}
        {layers.aprons &&
          (page.aprons ?? []).map((a, i) => {
            const [x, y] = toScreen(a.point[0], a.point[1])
            if (x < -100 || y < -40 || x > size.w + 100 || y > size.h + 40) return null
            return (
              <text
                key={`${a.name}-${i}`}
                x={x}
                y={y}
                textAnchor="middle"
                fontSize={10}
                letterSpacing={1.2}
                fill="#334155"
                fontWeight={600}
                {...haloText({ strokeWidth: 3.5 })}
              >
                {a.name}
              </text>
            )
          })}

        {/* taxiways (currently never present; kept for forward compatibility) */}
        {Object.entries(page.taxiways ?? {}).flatMap(([name, lines]) =>
          lines.map((line, li) => (
            <polyline
              key={`${name}-${li}`}
              points={line.map(([lat, lon]) => toScreen(lat, lon).join(",")).join(" ")}
              fill="none"
              stroke="#eab308"
              strokeWidth={2.2}
              strokeDasharray="6 4"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))
        )}

        {/* runways */}
        {layers.runways &&
          runways.map((rw) => {
            const [x1, y1] = toScreen(rw.centreline[0][0], rw.centreline[0][1])
            const [x2, y2] = toScreen(rw.centreline[1][0], rw.centreline[1][1])
            const dx = x2 - x1
            const dy = y2 - y1
            const len = Math.hypot(dx, dy) || 1
            const ux = dx / len
            const uy = dy / len
            const widthPx = Math.max(7, (rw.widthM ?? 45) / mpp)
            const [a, b] = rw.ends
            const aScreen = toScreen(a.threshold[0], a.threshold[1])
            const bScreen = toScreen(b.threshold[0], b.threshold[1])
            const ticks = rw.ends.map((e) => ({ e, p: toScreen(e.threshold[0], e.threshold[1]) }))
            return (
              <g key={rw.id}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#0f172a" strokeWidth={widthPx + 2.5} strokeLinecap="butt" />
                <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#3f4a5a" strokeWidth={widthPx} strokeLinecap="butt" />
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="#f8fafc"
                  strokeWidth={1.4}
                  strokeDasharray="10 8"
                  strokeLinecap="butt"
                />
                {ticks.map(({ e, p }) => {
                  const px = -uy
                  const py = ux
                  const half = widthPx / 2 + 2
                  return (
                    <g key={e.id}>
                      <line
                        x1={p[0] - px * half}
                        y1={p[1] - py * half}
                        x2={p[0] + px * half}
                        y2={p[1] + py * half}
                        stroke="#ffffff"
                        strokeWidth={3}
                      />
                      <circle cx={p[0]} cy={p[1]} r={3} fill={e.displacedThresholdM > 0 ? "#f97316" : "#22c55e"} stroke="#ffffff" strokeWidth={1.5} />
                    </g>
                  )
                })}
                <text
                  x={aScreen[0] - ux * 26}
                  y={aScreen[1] - uy * 26 + 4}
                  textAnchor="middle"
                  fontSize={12.5}
                  fontWeight={800}
                  fill="#0f172a"
                  {...haloText({ strokeWidth: 4 })}
                >
                  {a.id}
                  {a.headingDeg != null ? ` · ${Math.round(a.headingDeg)}°` : ""}
                </text>
                <text
                  x={bScreen[0] + ux * 26}
                  y={bScreen[1] + uy * 26 + 4}
                  textAnchor="middle"
                  fontSize={12.5}
                  fontWeight={800}
                  fill="#0f172a"
                  {...haloText({ strokeWidth: 4 })}
                >
                  {b.id}
                  {b.headingDeg != null ? ` · ${Math.round(b.headingDeg)}°` : ""}
                </text>
                <text
                  x={(aScreen[0] + bScreen[0]) / 2}
                  y={(aScreen[1] + bScreen[1]) / 2 - widthPx / 2 - 10}
                  textAnchor="middle"
                  fontSize={10.5}
                  fontWeight={700}
                  fill="#0f172a"
                  {...haloText({ strokeWidth: 3.5 })}
                >
                  {rw.id} · {rw.lengthM.toLocaleString()} m
                  {rw.widthM ? ` × ${rw.widthM} m` : ""}
                </text>
              </g>
            )
          })}

        {/* stands */}
        {layers.stands &&
          (page.stands ?? []).map((s, i) => {
            const [x, y] = toScreen(s.point[0], s.point[1])
            if (x < -20 || y < -20 || x > size.w + 20 || y > size.h + 20) return null
            return (
              <g key={`${s.stand}-${i}`}>
                <circle cx={x} cy={y} r={zoom >= 15 ? 2.8 : 2} fill="#0284c7" stroke="#ffffff" strokeWidth={0.8} />
                {zoom >= 15 && (
                  <text x={x + 5.5} y={y + 3} fontSize={9} fill="#0f172a" fontWeight={600} {...haloText({ strokeWidth: 2.5 })}>
                    {s.stand}
                  </text>
                )}
              </g>
            )
          })}

        {/* buildings */}
        {layers.buildings &&
          (page.buildings ?? []).map((b, i) => {
            const [x, y] = toScreen(b.point[0], b.point[1])
            if (x < -80 || y < -40 || x > size.w + 80 || y > size.h + 40) return null
            return (
              <g key={`${b.name}-${i}`}>
                <rect x={x - 5} y={y - 5} width={10} height={10} transform={`rotate(45 ${x} ${y})`} fill="#d97706" stroke="#ffffff" strokeWidth={1.6} />
                <text x={x + 10} y={y + 3.5} fontSize={11} fontWeight={700} fill="#0f172a" {...haloText({ strokeWidth: 3.5 })}>
                  {b.name}
                </text>
              </g>
            )
          })}

        {/* lights */}
        {layers.lights &&
          (page.lights ?? []).map((l, i) => {
            const [x, y] = toScreen(l.point[0], l.point[1])
            if (x < -20 || y < -20 || x > size.w + 20 || y > size.h + 20) return null
            const color = LIGHT_COLOR[l.type] ?? "#a855f7"
            return (
              <g key={`${l.id}-${i}`}>
                <circle cx={x} cy={y} r={5} fill={color} stroke="#ffffff" strokeWidth={1.6} />
                <circle cx={x} cy={y} r={1.6} fill="#ffffff" />
                {zoom >= 14 && (
                  <text x={x} y={y - 9} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#0f172a" {...haloText({ strokeWidth: 2.5 })}>
                    {l.type === "PAPI" ? "PAPI" : l.type === "APPROACH_LIGHTS" ? "APP LGT" : l.type === "STOP_BAR" ? "STOP BAR" : l.type}
                  </text>
                )}
              </g>
            )
          })}

        {/* hot spots */}
        {layers.hotSpots &&
          (page.hotSpots ?? []).map((h, i) => {
            const [x, y] = toScreen(h.point[0], h.point[1])
            if (x < -30 || y < -30 || x > size.w + 30 || y > size.h + 30) return null
            const label = h.id.replace(/[^0-9A-Z]/gi, "").replace(/^HS/i, "")
            return (
              <g key={`${h.id}-${i}`}>
                <circle cx={x} cy={y} r={12.5} fill="#dc2626" fillOpacity={0.88} stroke="#ffffff" strokeWidth={2} />
                <text x={x} y={y + 4.2} textAnchor="middle" fontSize={12} fontWeight={800} fill="#ffffff" style={{ fontFamily: "var(--font-mono, monospace)" }}>
                  {label}
                </text>
              </g>
            )
          })}
      </svg>
      ) : null}

      {/* top-left status */}
      <div className="pointer-events-none absolute top-3 left-3 border border-black/10 bg-white/90 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 shadow-sm backdrop-blur">
        Z{zoom.toFixed(1)} · {formatLatLon(view.lat, view.lon)}
      </div>

      {/* controls */}
      <div className="absolute top-3 right-3 flex flex-col gap-1" onPointerDown={(e) => e.stopPropagation()}>
        <Button variant="secondary" size="icon-sm" aria-label="Zoom in" onClick={() => changeZoom(1)} disabled={zoom >= MAX_ZOOM}>
          <Plus />
        </Button>
        <Button variant="secondary" size="icon-sm" aria-label="Zoom out" onClick={() => changeZoom(-1)} disabled={zoom <= MIN_ZOOM}>
          <Minus />
        </Button>
        <Button variant="secondary" size="icon-sm" aria-label="Fit chart extent" onClick={refit}>
          <Scan />
        </Button>
      </div>

      {/* scale bar */}
      {mounted && (
        <div className="pointer-events-none absolute bottom-3 left-3 flex flex-col gap-1 bg-white/80 px-2 py-1 backdrop-blur">
          <div className="h-2 border-x-2 border-b-2 border-slate-800" style={{ width: Math.max(20, Math.round(scalePx * 100) / 100) }} />
          <span className="font-mono text-[10px] text-slate-800">{formatDistance(scaleMeters)}</span>
        </div>
      )}

      {/* attribution */}
      <div className="absolute right-0 bottom-0 bg-white/80 px-1.5 py-0.5 text-[10px] text-slate-600">
        ©{" "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">
          OpenStreetMap
        </a>{" "}
        contributors
      </div>
    </div>
  )
}
