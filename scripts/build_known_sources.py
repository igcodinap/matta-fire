#!/usr/bin/env python3
"""Build backend/known_sources_gen.go: the map cells where most NASA FIRMS detections were not forest fires.

The labels come from the research repo (langs-for-ai, limpieza-focos.ipynb), which tags every FIRMS
detection in Chile from November 2000 to June 2024:
- fuente_fija: NASA's archive marks it as a static source (type 2), mostly copper smelters and refineries.
- volcan: NASA marks it as a volcano (type 1), or it is next to an active volcano that season.
- punto_fijo: heat seen on 50 or more different days in the same ~1 km spot. A forest fire does not burn that long.
- sin_vegetacion: north of -30, where 1% or less of the ~1 km around it has vegetation (ESA WorldCover).
- mar: NASA marks it as offshore (type 3).
The live feed (NRT) has no `type` column, so the app cannot know any of this without a list.

A 0.01-degree cell enters the list when at least half of its detections had one of these labels and
those came on 2 or more different days. Tested on three seasons the list did not see (2021-22, 2022-23 and
2023-24, each with a list built only from earlier data), it caught 90-95% of each season's non-fire
detections, labelled 0.3-0.6% of its vegetation detections, and none of the 311 big CONAF fires had all of
its first-day detections labelled. Its kind is the label most of them had. Names are only the ones the research states: the six smelters
with the most static-source detections (conaf-task1.ipynb) and the volcanoes in limpieza-focos.ipynb,
matched by the same 0.1-degree groups those notebooks used. Keys match GetGridID in backend/history.go.

Usage:
    python3 scripts/build_known_sources.py <langs-for-ai>/datos/limpios/focos.csv [--out backend/known_sources_gen.go]
"""

import argparse
import csv
import math
from collections import Counter, defaultdict
from pathlib import Path

LABELS = {"fuente fija": "fuente_fija", "volcan": "volcan", "punto fijo": "punto_fijo",
          "sin vegetacion": "sin_vegetacion", "mar": "mar"}
PRIORITY = ["volcan", "fuente_fija", "punto_fijo", "sin_vegetacion", "mar"]  # breaks ties between kinds
# the Go constants for each kind, defined in backend/known_sources.go
CONSTANTS = {"fuente_fija": "KnownIndustry", "punto_fijo": "KnownRepeated", "volcan": "KnownVolcano",
             "sin_vegetacion": "KnownDesert", "mar": "KnownSea"}
MIN_SHARE = 0.5
MIN_DAYS = 2  # days with non-fire heat; a single day is too little to call a place a known source
# the same box the app downloads from FIRMS (ChileWest, ChileSouth, ChileEast, ChileNorth in backend/main.go)
WEST, SOUTH, EAST, NORTH = -75.6, -55.9, -66.4, -17.5
# 0.1-degree groups named in the research, as (kind, lat, lon)
NAMES = {
    ("fuente_fija", -34.1, -70.5): "Fundición Caletones",
    ("fuente_fija", -22.3, -68.9): "Fundición Chuquicamata",
    ("fuente_fija", -23.8, -70.3): "Fundición Altonorte",
    ("fuente_fija", -32.8, -71.0): "Fundición Chagres",
    ("fuente_fija", -26.4, -69.5): "Fundición Potrerillos",
    ("fuente_fija", -27.4, -70.3): "Fundición Paipote",
    ("volcan", -40.5, -72.2): "Cordón Caulle",
    ("volcan", -40.5, -72.1): "Cordón Caulle",
    ("volcan", -39.4, -71.9): "Volcán Villarrica",
    ("volcan", -36.9, -71.4): "Nevados de Chillán",
    ("volcan", -37.9, -71.2): "Volcán Copahue",
    ("volcan", -41.3, -72.6): "Volcán Calbuco",
}


def go_round(x: float) -> float:
    """Go's math.Round: nearest integer, halves away from zero."""
    t = math.trunc(x)
    return t + math.copysign(1.0, x) if abs(x - t) >= 0.5 else float(t)


def grid_id(lat: float, lon: float) -> str:
    """Same key as GetGridID in backend/history.go."""
    return f"{go_round(lat / 0.01) * 0.01:.2f}_{go_round(lon / 0.01) * 0.01:.2f}"


def group(lat: float, lon: float) -> tuple[float, float]:
    """0.1-degree group, rounded like pandas .round(1) in the notebooks (halves to even)."""
    return round(lat * 10) / 10, round(lon * 10) / 10


def build(focos: Path) -> tuple[dict[str, dict], int]:
    """Read the labelled detections and return {cell: fields} and the number of rows read."""
    total: Counter[str] = Counter()
    kinds: defaultdict[str, Counter[str]] = defaultdict(Counter)
    days: defaultdict[str, set[str]] = defaultdict(set)
    groups: defaultdict[tuple[str, str], Counter[tuple[float, float]]] = defaultdict(Counter)
    rows = 0
    with focos.open(newline="", encoding="utf-8") as archivo:
        for row in csv.DictReader(archivo):
            lat, lon = float(row["latitude"]), float(row["longitude"])
            if not (SOUTH <= lat <= NORTH and WEST <= lon <= EAST):
                continue
            rows += 1
            cell = grid_id(lat, lon)
            total[cell] += 1
            kind = LABELS.get(row["etiqueta"])
            if kind:
                kinds[cell][kind] += 1
                days[cell].add(row["acq_date"])
                groups[(cell, kind)][group(lat, lon)] += 1
    cells = {}
    for cell, counts in kinds.items():
        if sum(counts.values()) < MIN_SHARE * total[cell] or len(days[cell]) < MIN_DAYS:
            continue
        kind = max(counts, key=lambda k: (counts[k], -PRIORITY.index(k)))
        lat_g, lon_g = groups[(cell, kind)].most_common(1)[0][0]
        years = sorted(days[cell])
        cells[cell] = {"Kind": kind, "Days": len(days[cell]), "FirstYear": int(years[0][:4]), "LastYear": int(years[-1][:4]),
                       "Name": NAMES.get((kind, lat_g, lon_g), "")}
    return cells, rows


def write_go(cells: dict[str, dict], rows: int, out: Path) -> None:
    """Write the cells as a Go map of KnownSource, sorted so that regenerating gives a clean diff."""
    per_kind = Counter(c["Kind"] for c in cells.values())
    lines = [
        "// Code generated by scripts/build_known_sources.py; DO NOT EDIT.",
        "// Source: langs-for-ai datos/limpios/focos.csv (FIRMS detections in Chile, Nov 2000 - Jun 2024,",
        "// labelled in limpieza-focos.ipynb). Regenerate with the command in the script's docstring.",
        "",
        "package main",
        "",
        f"// knownSources holds the {len(cells)} cells (GetGridID keys) where at least half of the FIRMS",
        f"// detections, on 2 or more days, were not forest fires ({rows} detections read).",
        "// Cells per kind: " + ", ".join(f"{k} {per_kind[k]}" for k in PRIORITY) + ".",
        "var knownSources = map[string]KnownSource{",
    ]
    for cell, c in sorted(cells.items()):
        name = f', Name: "{c["Name"]}"' if c["Name"] else ""
        lines.append(f'\t"{cell}": {{Kind: {CONSTANTS[c["Kind"]]}, Days: {c["Days"]}, FirstYear: {c["FirstYear"]}, LastYear: {c["LastYear"]}{name}}},')
    lines.append("}")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("focos", type=Path, help="langs-for-ai datos/limpios/focos.csv")
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parent.parent / "backend" / "known_sources_gen.go")
    args = parser.parse_args()
    cells, rows = build(args.focos)
    write_go(cells, rows, args.out)
    named = Counter(c["Name"] for c in cells.values() if c["Name"])
    print(f"{len(cells)} cells -> {args.out} | per kind: {dict(Counter(c['Kind'] for c in cells.values()))} | named cells: {dict(named)}")


if __name__ == "__main__":
    main()
