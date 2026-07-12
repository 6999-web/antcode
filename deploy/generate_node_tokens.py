#!/usr/bin/env python3
from __future__ import annotations

import argparse
import csv
import secrets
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


def read_csv_rows(path: Path) -> list[list[str]]:
    with path.open("r", newline="", encoding="utf-8-sig") as f:
        return [row for row in csv.reader(f)]


def normalize_rows(rows: list[list[str]]) -> tuple[list[str], list[dict[str, str]]]:
    if not rows:
        raise ValueError("input file is empty")
    headers = [h.strip() for h in rows[0]]
    data: list[dict[str, str]] = []
    for raw_row in rows[1:]:
        row = list(raw_row) + [""] * (len(headers) - len(raw_row))
        data.append({headers[i]: row[i].strip() for i in range(len(headers))})
    return headers, data


def generate_token() -> str:
    return secrets.token_hex(18)


def enrich(
    headers: list[str],
    rows: list[dict[str, str]],
    mode: str,
) -> tuple[list[str], list[dict[str, str]]]:
    token_column = "token"
    if token_column not in headers:
        headers = headers + [token_column]
    for row in rows:
        if row.get(token_column):
            continue
        if mode == "random":
            row[token_column] = generate_token()
        else:
            row[token_column] = ""
    return headers, rows


def write_csv(path: Path, headers: list[str], rows: list[dict[str, str]]) -> None:
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=headers)
        writer.writeheader()
        writer.writerows(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description="Add token column to node inventory spreadsheet/csv.")
    parser.add_argument("input", help="Path to input .xlsx or .csv")
    parser.add_argument(
        "-o",
        "--output",
        help="Path to output csv (default: alongside input with .tokens.csv suffix)",
    )
    parser.add_argument(
        "--mode",
        choices=["blank", "random"],
        default="blank",
        help="How to fill missing token cells. Use 'blank' when token comes from the admin UI, 'random' when you want to pre-generate local tokens.",
    )
    args = parser.parse_args()

    source = Path(args.input).expanduser().resolve()
    if not source.exists():
        print(f"input not found: {source}", file=sys.stderr)
        return 1

    if source.suffix.lower() == ".xlsx":
        rows = read_xlsx_rows(source)
    elif source.suffix.lower() == ".csv":
        rows = read_csv_rows(source)
    else:
        print("only .xlsx or .csv are supported", file=sys.stderr)
        return 1

    headers, data = normalize_rows(rows)
    headers, data = enrich(headers, data, args.mode)

    if args.output:
        output = Path(args.output).expanduser().resolve()
    else:
        output = source.with_suffix("").with_name(source.stem + ".tokens.csv")

    write_csv(output, headers, data)
    print(output)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
