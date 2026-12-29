"""Vercel Python serverless function: POST a chart PDF, receive georeferenced JSON.

Usage:
    POST /api/extract?filename=UBBB-ADC.pdf
    Body: raw PDF bytes (Content-Type: application/pdf)

The response is the same JSON document produced by the bundled CLI.
"""

from __future__ import annotations

import json
import os
import sys
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from chart_extract.core import extract_pdf  # noqa: E402

MAX_BYTES = 40 * 1024 * 1024


class handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        self._send(200, {"ok": True, "service": "airport-charter extractor", "method": "POST a chart PDF to this endpoint"})

    def do_POST(self) -> None:  # noqa: N802
        try:
            query = urllib.parse.urlparse(self.path).query
            params = urllib.parse.parse_qs(query)
            filename = (params.get("filename") or ["chart.pdf"])[0]
            filename = os.path.basename(filename)[:120] or "chart.pdf"
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0:
                self._send(400, {"error": "Empty request body. POST the raw PDF bytes."})
                return
            if length > MAX_BYTES:
                self._send(413, {"error": f"PDF is too large ({length} bytes). Limit is {MAX_BYTES} bytes."})
                return
            data = self.rfile.read(length)
            if not data[:5].startswith(b"%PDF"):
                self._send(400, {"error": "Uploaded file does not look like a PDF (missing %PDF header)."})
                return
            result = extract_pdf(data, filename)
            self._send(200, result)
        except ValueError as exc:
            self._send(422, {"error": str(exc)})
        except Exception as exc:  # noqa: BLE001
            self._send(
                500,
                {
                    "error": f"{type(exc).__name__}: {exc}",
                    "trace": traceback.format_exc(limit=4),
                },
            )


Handler = handler
