"""Command line entry point: python -m chart_extract.cli INPUT.pdf OUTPUT.json"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .core import extract_pdf


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Extract georeferenced JSON from an airport chart PDF")
    parser.add_argument("input", help="input chart PDF")
    parser.add_argument("output", help="output JSON path")
    parser.add_argument("--pretty", action="store_true", default=True)
    args = parser.parse_args(argv)
    src = Path(args.input)
    result = extract_pdf(src.read_bytes(), src.name)
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size} bytes)")
    for page in result["pages"]:
        if page.get("status") == "ok":
            g = page["georef"]
            print(
                f"page {page['page']}: runways={len(page['runways'])} hotspots={len(page['hotSpots'])} "
                f"lights={len(page['lights'])} buildings={len(page['buildings'])} stands={len(page['stands'])} "
                f"scale={g['scaleMPerPoint']} m/pt rms={g['rmsErrorM']} m maxResidual={max(g['residualsM'])} m"
            )
    return 0


if __name__ == "__main__":
    sys.exit(main())
