"""Geodesy helpers and the page -> WGS84 similarity transform.

The chart page uses screen coordinates (x right, y down).  Geographic local
coordinates use (east, north) metres on a tangent plane anchored at the mean
latitude/longitude of the printed threshold coordinates.  Because of the
y-down page, the best-fit transform is written on (x, -y):

    east  = a * x - b * (-y) + tx
    north = b * x + a * (-y) + ty

which is an exact similarity (scale = hypot(a, b), no shear) in the ground
plane.  Its inverse maps any page point to latitude/longitude.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable

import numpy as np

WGS84_A = 6378137.0
WGS84_E2 = 0.00669437999014


def _meters_per_degree(lat_deg: float) -> tuple[float, float]:
    """Metres per degree of latitude and longitude (WGS84 series)."""
    phi = math.radians(lat_deg)
    m_lat = 111132.92 - 559.82 * math.cos(2 * phi) + 1.175 * math.cos(4 * phi) - 0.0023 * math.cos(6 * phi)
    m_lon = 111412.84 * math.cos(phi) - 93.5 * math.cos(3 * phi) + 0.118 * math.cos(5 * phi)
    return m_lat, m_lon


def geodetic_distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Haversine distance in metres."""
    r = 6371008.8
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(h)))


def gnomonic_distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Distance using the local tangent-plane approximation (consistent with the fit)."""
    lat0 = (lat1 + lat2) / 2.0
    m_lat, m_lon = _meters_per_degree(lat0)
    return math.hypot((lon2 - lon1) * m_lon, (lat2 - lat1) * m_lat)


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Initial true bearing from point 1 to point 2, degrees clockwise from north."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


@dataclass
class Similarity:
    """Best-fit similarity mapping page (x, y_down) to (east, north) metres."""

    lat0: float
    lon0: float
    a: float
    b: float
    tx: float
    ty: float
    residuals: list[float]
    rms: float

    @property
    def scale_m_per_pt(self) -> float:
        return math.hypot(self.a, self.b)

    @property
    def north_rotation_deg(self) -> float:
        """Bearing (clockwise from true north) that the top of the page points to."""
        return (math.degrees(math.atan2(-self.b, self.a)) + 360.0) % 360.0

    @property
    def _m_lat(self) -> float:
        return _meters_per_degree(self.lat0)[0]

    @property
    def _m_lon(self) -> float:
        return _meters_per_degree(self.lat0)[1]

    def page_to_local(self, x: float, y: float) -> tuple[float, float]:
        yp = -y
        return (self.a * x - self.b * yp + self.tx, self.b * x + self.a * yp + self.ty)

    def local_to_page(self, east: float, north: float) -> tuple[float, float]:
        u, v = east - self.tx, north - self.ty
        det = self.a * self.a + self.b * self.b
        x = (self.a * u + self.b * v) / det
        yp = (-self.b * u + self.a * v) / det
        return (x, -yp)

    def latlon_to_local(self, lat: float, lon: float) -> tuple[float, float]:
        return ((lon - self.lon0) * self._m_lon, (lat - self.lat0) * self._m_lat)

    def local_to_latlon(self, east: float, north: float) -> tuple[float, float]:
        return (self.lat0 + north / self._m_lat, self.lon0 + east / self._m_lon)

    def page_to_latlon(self, x: float, y: float) -> tuple[float, float]:
        e, n = self.page_to_local(x, y)
        return self.local_to_latlon(e, n)

    def latlon_to_page(self, lat: float, lon: float) -> tuple[float, float]:
        e, n = self.latlon_to_local(lat, lon)
        return self.local_to_page(e, n)

    def offset_latlon(self, lat: float, lon: float, east_m: float, north_m: float) -> tuple[float, float]:
        m_lat, m_lon = _meters_per_degree(lat)
        return (lat + north_m / m_lat, lon + east_m / m_lon)

    def to_dict(self) -> dict:
        return {
            "scaleMPerPoint": round(self.scale_m_per_pt, 4),
            "northRotationDeg": round(self.north_rotation_deg, 3),
            "rmsErrorM": round(self.rms, 2),
            "residualsM": [round(r, 2) for r in self.residuals],
            "anchor": {"lat": round(self.lat0, 8), "lon": round(self.lon0, 8)},
        }


def fit_similarity(
    page_points: Iterable[tuple[float, float]],
    latlon_points: Iterable[tuple[float, float]],
) -> Similarity:
    src = list(page_points)
    dst = list(latlon_points)
    if len(src) < 2:
        raise ValueError("need at least two control points for a similarity fit")
    lat0 = sum(p[0] for p in dst) / len(dst)
    lon0 = sum(p[1] for p in dst) / len(dst)
    m_lat, m_lon = _meters_per_degree(lat0)

    rows: list[list[float]] = []
    rhs: list[float] = []
    local: list[tuple[float, float]] = []
    for (x, y), (lat, lon) in zip(src, dst):
        u = (lon - lon0) * m_lon
        v = (lat - lat0) * m_lat
        local.append((u, v))
        yp = -y
        rows.append([x, -yp, 1.0, 0.0])
        rhs.append(u)
        rows.append([yp, x, 0.0, 1.0])
        rhs.append(v)
    A = np.array(rows, dtype=float)
    b = np.array(rhs, dtype=float)
    (a, bb, tx, ty), *_ = np.linalg.lstsq(A, b, rcond=None)
    residuals = []
    for (x, y), (u, v) in zip(src, local):
        yp = -y
        pu = a * x - bb * yp + tx
        pv = bb * x + a * yp + ty
        residuals.append(math.hypot(pu - u, pv - v))
    rms = math.sqrt(sum(r * r for r in residuals) / len(residuals))
    return Similarity(lat0, lon0, float(a), float(bb), float(tx), float(ty), residuals, rms)
