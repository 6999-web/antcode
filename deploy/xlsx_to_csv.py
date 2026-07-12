#!/usr/bin/env python3
from __future__ import annotations

import argparse
import csv
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path


XLSX_NS = {"a": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def read_xlsx_rows(path: Path) -> list[list[str]]:
    with zipfile.ZipFile(path) as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.findall("a:si", XLSX_NS):
                texts = [t.text or "" for t in si.iterfind(".//a:t", XLSX_NS)]
                shared_strings.append("".join(texts))

        sheet = ET.fromstring(zf.read("xl/worksheets/sheet1.xml"))
        rows: list[list[str]] = []
        for row in sheet.findall(".//a:sheetData/a:row", XLSX_NS):
            values: list[str] = []
            for cell in row.findall("a:c", XLSX_NS):
                cell_type = cell.get("t")
                raw = cell.find("a:v", XLSX_NS)
                value = "" if raw is None or raw.text is None else raw.text
                if cell_type == "s" and value:
                    value = shared_strings[int(value)]
                values.append(value)
            rows.append(values)
        return rows


def trim_trailing_empty_cells(rows: list[list[str]]) -> list[list[str]]:
    trimmed: list[list[str]] = []
    for row in rows:
        current = list(row)
        while current and current[-1] == "":
            current.pop()
        trimmed.append(current)
    return trimmed


def write_csv(path: Path, rows: list[list[str]]) -> None:
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerows(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description="Convert .xlsx to raw .csv without adding token column.")
    parser.add_argument("input", help="Path to input .xlsx")
    parser.add_argument(
        "-o",
        "--output",
        help="Path to output .csv (default: alongside input with .csv suffix)",
    )
    args = parser.parse_args()

    source = Path(args.input).expanduser().resolve()
    if not source.exists():
        print(f"input not found: {source}", file=sys.stderr)
        return 1
    if source.suffix.lower() != ".xlsx":
        print("only .xlsx is supported", file=sys.stderr)
        return 1

    rows = trim_trailing_empty_cells(read_xlsx_rows(source))
    if not rows:
        print("input file is empty", file=sys.stderr)
        return 1

    output = Path(args.output).expanduser().resolve() if args.output else source.with_suffix(".csv")
    write_csv(output, rows)
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
