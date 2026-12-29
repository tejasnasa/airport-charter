import type { ChartPage, LonLat } from "./types"

export const TILE_SIZE = 256
export const MIN_ZOOM = 3
export const MAX_ZOOM = 18

export function worldSize(zoom: number): number {
  return TILE_SIZE * 2 ** zoom
}

/** Web Mercator projection into global pixel coordinates at a given integer zoom. */
export function projectMercator(lat: number, lon: number, zoom: number): [number, number] {
  const ws = worldSize(zoom)
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat))
  const phi = (clamped * Math.PI) / 180
  const x = ((lon + 180) / 360) * ws
  const y = ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * ws
  return [x, y]
}

export function unprojectMercator(x: number, y: number, zoom: number): [number, number] {
  const ws = worldSize(zoom)
  const lon = (x / ws) * 360 - 180
  const n = Math.PI - (2 * Math.PI * y) / ws
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
  return [lat, lon]
}

export function metersPerPixel(lat: number, zoom: number): number {
  return (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom
}

export interface Bounds {
  minLat: number
  maxLat: number
  minLon: number
  maxLon: number
}

export function pageBounds(page: ChartPage): Bounds | null {
  const pts: LonLat[] = []
  for (const rw of page.runways ?? []) {
    pts.push(rw.centreline[0], rw.centreline[1])
    for (const e of rw.ends) pts.push(e.threshold)
  }
  for (const s of page.hotSpots ?? []) pts.push(s.point)
  for (const s of page.stands ?? []) pts.push(s.point)
  for (const b of page.buildings ?? []) pts.push(b.point)
  for (const l of page.lights ?? []) pts.push(l.point)
  for (const a of page.aprons ?? []) pts.push(a.point)
  if (!pts.length) return null
  let minLat = 90
  let maxLat = -90
  let minLon = 180
  let maxLon = -180
  for (const [lat, lon] of pts) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue
    minLat = Math.min(minLat, lat)
    maxLat = Math.max(maxLat, lat)
    minLon = Math.min(minLon, lon)
    maxLon = Math.max(maxLon, lon)
  }
  if (minLat > maxLat) return null
  return { minLat, maxLat, minLon, maxLon }
}

export interface FitView {
  lat: number
  lon: number
  zoom: number
}

/** Pick the continuous zoom at which the padded bounds fill a viewport of the given size. */
export function fitBounds(bounds: Bounds, width: number, height: number, padding = 44): FitView {
  const centerLat = (bounds.minLat + bounds.maxLat) / 2
  const centerLon = (bounds.minLon + bounds.maxLon) / 2
  const usableW = Math.max(120, width - padding * 2)
  const usableH = Math.max(120, height - padding * 2)
  // Mercator world pixel spans at zoom 0
  const [x1, y1] = projectMercator(bounds.minLat, bounds.minLon, 0)
  const [x2, y2] = projectMercator(bounds.maxLat, bounds.maxLon, 0)
  const spanX = Math.abs(x2 - x1)
  const spanY = Math.abs(y2 - y1)
  let zoom: number
  if (spanX < 1e-9 && spanY < 1e-9) {
    zoom = 16
  } else {
    const zx = spanX > 1e-9 ? Math.log2(usableW / spanX) : MAX_ZOOM
    const zy = spanY > 1e-9 ? Math.log2(usableH / spanY) : MAX_ZOOM
    zoom = Math.min(zx, zy)
  }
  zoom = Math.max(MIN_ZOOM, Math.min(17.5, zoom))
  return { lat: centerLat, lon: centerLon, zoom }
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`
  return `${Math.round(meters)} m`
}

export function formatLatLon(lat: number, lon: number): string {
  const ns = lat >= 0 ? "N" : "S"
  const ew = lon >= 0 ? "E" : "W"
  return `${Math.abs(lat).toFixed(5)}° ${ns}, ${Math.abs(lon).toFixed(5)}° ${ew}`
}
