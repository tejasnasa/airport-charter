export type LonLat = [number, number] // [lat, lon]

export interface RunwayEnd {
  id: string
  headingDeg: number | null
  displacedThresholdM: number
  threshold: LonLat
  page: [number, number]
}

export interface Runway {
  id: string
  lengthM: number
  widthM: number | null
  surface: string | null
  ends: RunwayEnd[]
  centreline: [LonLat, LonLat]
}

export interface HotSpot {
  id: string
  label?: string
  point: LonLat
  page?: [number, number]
  source?: string
}

export interface Light {
  id: string
  type: string
  label: string
  point: LonLat
  page?: [number, number]
  source?: string
}

export interface Building {
  name: string
  point: LonLat
  page?: [number, number]
  source?: string
}

export interface Stand {
  stand: string
  apron: string | null
  point: LonLat
  page?: [number, number]
  source?: string
}

export interface Apron {
  name: string
  point: LonLat
  page?: [number, number]
}

export interface ControlPoint {
  end: string
  page: [number, number]
  threshold: LonLat
  residualM: number
}

export interface Georef {
  scaleMPerPoint: number
  northRotationDeg: number
  rmsErrorM: number
  residualsM: number[]
  anchor: { lat: number; lon: number }
  method: string
  controlPoints: ControlPoint[]
  runwayDetection?: {
    source?: string
    stripsDetected?: number
    printedVariationDeg?: number | null
  }
}

export interface MissingLayer {
  layer: string
  reason: string
  detectedDesignators?: string[]
}

export interface ChartPage {
  page: number
  size: [number, number]
  status?: string
  error?: string
  georef?: Georef
  runways?: Runway[]
  taxiways?: Record<string, LonLat[][]>
  stands?: Stand[]
  aprons?: Apron[]
  buildings?: Building[]
  hotSpots?: HotSpot[]
  lights?: Light[]
  missing?: MissingLayer[]
}

export interface AirportJson {
  airport: string | null
  source: string
  meta?: {
    tool?: string
    version?: string
    generatedAt?: string
    sidecarUsed?: boolean
    coordinateReferenceSystem?: string
  }
  pages: ChartPage[]
  warnings?: string[]
}

export interface Dataset {
  id: string
  label: string
  sublabel: string
  data: AirportJson
  uploaded?: boolean
}
