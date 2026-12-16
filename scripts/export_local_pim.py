#!/usr/bin/env python3
"""Export a slim local catalog CSV from the Bechcicki PIM spreadsheet."""

from __future__ import annotations

import argparse
import csv
import os
import posixpath
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Iterator

OUTPUT_COLUMNS = (
    "sku",
    "nazwa_wyswietlana_sklep_b2b",
    "opis_produktu_producent",
    "cena_katalogowa",
    "application",
    "unit",
    "vat_basis_points",
)

UNIT_ALIASES = {
    "szt": "szt.",
    "szt.": "szt.",
    "sztuka": "szt.",
    "sztuki": "szt.",
    "op": "opak.",
    "opak": "opak.",
    "opak.": "opak.",
    "opakowanie": "opak.",
    "paczka": "opak.",
    "worek": "worek",
    "worki": "worek",
    "litr": "litr",
    "litry": "litr",
    "l": "litr",
    "kg": "kg",
    "m": "m",
    "mb": "mb",
    "m2": "m2",
    "m²": "m2",
    "m3": "m3",
    "m³": "m3",
    "kpl": "kpl.",
    "kpl.": "kpl.",
    "komplet": "kpl.",
    "rolka": "rolka",
    "wiazka": "wiązka",
    "wiązka": "wiązka",
    "paleta": "paleta",
    "karton": "karton",
    "blister": "blister",
}

VAT_RE = re.compile(r"^(?:zw|sp)(\d{1,2})$", re.IGNORECASE)
SKU_RE = re.compile(r"^[A-Z0-9][A-Z0-9-]{1,39}$")
UNIT_RE = re.compile(r"^[A-Za-z0-9./²³\-]{1,32}$")
CELL_COL_RE = re.compile(r"^([A-Za-z]+)")


def read_dotenv_value(env_path: Path, key: str) -> str:
    """Read a single key from a .env file using stdlib only."""
    if not env_path.is_file():
        return ""
    found = ""
    with env_path.open("r", encoding="utf-8-sig") as handle:
        for line in handle:
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            if stripped.startswith("export "):
                stripped = stripped[len("export ") :].lstrip()
            if "=" not in stripped:
                continue
            raw_key, raw_val = stripped.split("=", 1)
            if raw_key.strip() != key:
                continue
            val = raw_val.strip()
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
                val = val[1:-1]
            found = val
    return found


def default_sources(repo: Path) -> tuple[Path, ...]:
    """Return candidate PIM spreadsheet locations in priority order."""
    home = Path.home()
    return (
        repo / "baza - konkurs.xlsx",
        repo / "demo" / "baza - konkurs.xlsx",
        repo / "dane.xlsx",
        repo / "demo" / "dane.xlsx",
        home / "Downloads" / "baza - konkurs.xlsx",
        home / "Downloads" / "Zadanie_Konkursowe_AB_Bechcicki" / "Dane_Testowe" / "baza - konkurs.xlsx",
        home
        / "Downloads"
        / "Zadanie_Konkursowe_AB_Bechcicki"
        / "Zadanie_Konkursowe_AB_Bechcicki"
        / "Dane_Testowe"
        / "baza - konkurs.xlsx",
        home
        / "Downloads"
        / "UGotIT_konkurs"
        / "Zadanie_Konkursowe_AB_Bechcicki"
        / "Dane_Testowe"
        / "baza - konkurs.xlsx",
        home / "Downloads" / "UGotIT_konkurs" / "Projekt" / "dane.xlsx",
        home / "Desktop" / "baza - konkurs.xlsx",
        home
        / "Desktop"
        / "UGotIT_konkurs"
        / "Zadanie_Konkursowe_AB_Bechcicki"
        / "Dane_Testowe"
        / "baza - konkurs.xlsx",
        home / "Desktop" / "UGotIT_konkurs" / "Projekt" / "dane.xlsx",
        home
        / "OneDrive"
        / "Desktop"
        / "UGotIT_konkurs"
        / "Zadanie_Konkursowe_AB_Bechcicki"
        / "Dane_Testowe"
        / "baza - konkurs.xlsx",
        home / "OneDrive" / "Desktop" / "UGotIT_konkurs" / "Projekt" / "dane.xlsx",
        Path(r"C:\Users\macie\OneDrive\Desktop\UGotIT_konkurs")
        / "Zadanie_Konkursowe_AB_Bechcicki"
        / "Dane_Testowe"
        / "baza - konkurs.xlsx",
        Path(r"C:\Users\macie\OneDrive\Desktop\UGotIT_konkurs") / "Projekt" / "dane.xlsx",
    )


DEFAULT_SOURCES = default_sources(Path(__file__).resolve().parents[1])


def _clean(value: object) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    if not text or text.lower() == "nan":
        return ""
    return text


def _normalize_ascii(text: str) -> str:
    table = str.maketrans("ąćęłńóśźżĄĆĘŁŃÓŚŹŻ", "acelnoszzACELNOSZZ")
    return text.translate(table).lower()


def resolve_source(explicit: str | None, repo: Path | None = None) -> Path:
    base_repo = repo if repo is not None else Path(__file__).resolve().parents[1]
    if explicit:
        path = Path(explicit).expanduser()
        if not path.is_file():
            raise FileNotFoundError(f"PIM source not found: {path}")
        return path
    env = os.environ.get("SMARTOFFER_PIM_SOURCE", "").strip()
    if not env:
        env = read_dotenv_value(base_repo / ".env", "SMARTOFFER_PIM_SOURCE")
    if env:
        path = Path(env).expanduser()
        if not path.is_file() and not path.is_absolute():
            repo_rel = base_repo / path
            if repo_rel.is_file():
                return repo_rel
        if not path.is_file():
            raise FileNotFoundError(f"SMARTOFFER_PIM_SOURCE not found: {path}")
        return path
    for candidate in default_sources(base_repo):
        if candidate.is_file():
            return candidate
    raise FileNotFoundError(
        "No PIM source found. Place 'baza - konkurs.xlsx' in the repository root, "
        "demo/, ~/Downloads, or ~/Desktop (or provide demo/pim-catalog.csv), "
        "or set SMARTOFFER_PIM_SOURCE in your shell or .env."
    )


def map_vat(raw: str) -> int:
    cleaned = _clean(raw).replace(" ", "")
    if not cleaned:
        return 2300
    match = VAT_RE.match(cleaned)
    if match:
        return max(0, min(10000, int(match.group(1)) * 100))
    digits = re.sub(r"[^\d]", "", cleaned)
    if digits.isdigit():
        value = int(digits)
        if value <= 100:
            return value * 100
        if value <= 10000:
            return value
    return 2300


def map_unit(raw: str) -> str:
    cleaned = _clean(raw)
    if not cleaned:
        return "szt."
    key = _normalize_ascii(cleaned).replace(" ", "")
    if key in UNIT_ALIASES:
        return UNIT_ALIASES[key]
    if UNIT_RE.match(cleaned):
        return cleaned[:32]
    return "szt."


def map_application(*parts: str) -> str:
    blob = _normalize_ascii(" ".join(part for part in parts if part))
    indoor = any(
        token in blob
        for token in ("wewnetrz", "wnetrz", "indoor", "inside")
    )
    outdoor = any(
        token in blob
        for token in ("zewnetrz", "elewacj", "outdoor", "outside", "balkon", "taras")
    )
    if indoor and outdoor:
        return "both"
    if indoor:
        return "indoor"
    if outdoor:
        return "outdoor"
    return "both"


def map_price(raw: str) -> str | None:
    """Return a decimal string, '' for missing price, or None for invalid values."""
    cleaned = (
        _clean(raw)
        .replace("\u00a0", "")
        .replace(" ", "")
        .replace("zł", "")
        .replace("PLN", "")
        .replace(",", ".")
    )
    if not cleaned:
        return ""
    try:
        value = float(cleaned)
    except ValueError:
        return None
    if value < 0 or value >= 1e9:
        return None
    return f"{value:.2f}"


def _localname(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _extract_rich_text(elem: ET.Element) -> str:
    parts: list[str] = []
    for child in elem:
        name = _localname(child.tag)
        if name == "t":
            if child.text:
                parts.append(child.text)
        elif name == "r":
            for sub in child:
                if _localname(sub.tag) == "t" and sub.text:
                    parts.append(sub.text)
    return "".join(parts)


def _col_ref_to_index(cell_ref: str) -> int:
    match = CELL_COL_RE.match(cell_ref)
    if not match:
        return 0
    idx = 0
    for ch in match.group(1).upper():
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


def _resolve_first_sheet_path(zf: zipfile.ZipFile) -> str:
    names = {name.lower(): name for name in zf.namelist()}
    wb_name = names.get("xl/workbook.xml")
    rels_name = names.get("xl/_rels/workbook.xml.rels")
    if wb_name:
        with zf.open(wb_name) as handle:
            wb_root = ET.parse(handle).getroot()
        sheet_rid = ""
        for elem in wb_root.iter():
            if _localname(elem.tag) == "sheet":
                for attr_key, attr_val in elem.attrib.items():
                    if attr_key.endswith("}id") or attr_key == "r:id":
                        sheet_rid = attr_val
                        break
                if sheet_rid:
                    break
        if sheet_rid and rels_name:
            with zf.open(rels_name) as handle:
                rels_root = ET.parse(handle).getroot()
            for elem in rels_root.iter():
                if _localname(elem.tag) == "Relationship" and elem.attrib.get("Id") == sheet_rid:
                    target = elem.attrib.get("Target", "").replace("\\", "/")
                    if target.startswith("/"):
                        candidate = target.lstrip("/")
                    else:
                        candidate = posixpath.normpath(posixpath.join("xl", target))
                    matched = names.get(candidate.lower())
                    if matched:
                        return matched
    fallback = names.get("xl/worksheets/sheet1.xml")
    if fallback:
        return fallback
    for lower_name, actual_name in sorted(names.items()):
        if lower_name.startswith("xl/worksheets/sheet") and lower_name.endswith(".xml"):
            return actual_name
    raise RuntimeError("No worksheet found in XLSX archive.")


def _load_shared_strings(zf: zipfile.ZipFile) -> list[str]:
    names = {name.lower(): name for name in zf.namelist()}
    ss_name = names.get("xl/sharedstrings.xml")
    if not ss_name:
        return []
    strings: list[str] = []
    with zf.open(ss_name) as handle:
        for _, elem in ET.iterparse(handle, events=("end",)):
            if _localname(elem.tag) == "si":
                strings.append(_extract_rich_text(elem))
                elem.clear()
    return strings


def _iter_xlsx_rows_stdlib(source: Path) -> Iterator[tuple[str, ...]]:
    with zipfile.ZipFile(source, "r") as zf:
        sheet_path = _resolve_first_sheet_path(zf)
        shared_strings = _load_shared_strings(zf)
        with zf.open(sheet_path) as handle:
            for _, elem in ET.iterparse(handle, events=("end",)):
                if _localname(elem.tag) != "row":
                    continue
                cells: dict[int, str] = {}
                next_col = 0
                for child in elem:
                    if _localname(child.tag) != "c":
                        continue
                    ref = child.attrib.get("r", "")
                    col_idx = _col_ref_to_index(ref) if ref else next_col
                    next_col = col_idx + 1
                    cell_type = child.attrib.get("t", "")
                    v_text = ""
                    is_elem: ET.Element | None = None
                    for sub in child:
                        sub_name = _localname(sub.tag)
                        if sub_name == "v" and sub.text is not None:
                            v_text = sub.text
                        elif sub_name == "is":
                            is_elem = sub
                    if cell_type == "s":
                        if v_text.isdigit():
                            idx = int(v_text)
                            val = shared_strings[idx] if 0 <= idx < len(shared_strings) else ""
                        else:
                            val = ""
                    elif cell_type == "inlineStr":
                        val = _extract_rich_text(is_elem) if is_elem is not None else ""
                    elif cell_type == "b":
                        val = "TRUE" if v_text == "1" else "FALSE" if v_text == "0" else v_text
                    else:
                        val = v_text
                    cells[col_idx] = val
                elem.clear()
                if not cells:
                    yield ()
                else:
                    max_col = max(cells)
                    yield tuple(cells.get(i, "") for i in range(max_col + 1))


def iter_source_rows(source: Path) -> Iterator[tuple[object, ...]]:
    """Stream rows from a .csv or .xlsx source without requiring external packages."""
    if source.suffix.lower() == ".csv":
        with source.open("r", encoding="utf-8-sig", newline="") as handle:
            for row in csv.reader(handle):
                yield tuple(row)
        return
    try:
        from openpyxl import load_workbook
    except ImportError:
        yield from _iter_xlsx_rows_stdlib(source)
        return

    wb = load_workbook(source, read_only=True, data_only=True)
    try:
        ws = wb[wb.sheetnames[0]]
        for row in ws.iter_rows(values_only=True):
            yield row
    finally:
        wb.close()


def column_index(header: list[object], *names: str) -> int | None:
    normalized = {
        _normalize_ascii(_clean(cell)).replace(" ", "_"): idx
        for idx, cell in enumerate(header)
        if _clean(cell)
    }
    for name in names:
        key = _normalize_ascii(name).replace(" ", "_")
        if key in normalized:
            return normalized[key]
    return None


def cell(row: tuple[object, ...], index: int | None) -> str:
    if index is None or index >= len(row):
        return ""
    return _clean(row[index])


def destination_fresh(source: Path, output: Path, force: bool) -> bool:
    if force or not output.is_file():
        return True
    return source.stat().st_mtime > output.stat().st_mtime


def _count_csv_rows(path: Path) -> int:
    with path.open(encoding="utf-8", newline="") as handle:
        return max(sum(1 for _ in handle) - 1, 0)


def export_catalog(source: Path, output: Path) -> int:
    rows = iter_source_rows(source)
    header = next(rows, None)
    if header is None:
        raise RuntimeError(f"Empty workbook: {source}")

    sku_i = column_index(list(header), "_sku", "sku", "indeks")
    name_i = column_index(
        list(header),
        "nazwa_wyswietlana_sklep_b2b",
        "nazwa_wyswietlana_sklep_b2c",
        "nazwa",
    )
    desc_i = column_index(
        list(header),
        "opis_produktu_producent",
        "opis_produktu_dlugi_b2b",
        "opis",
    )
    price_i = column_index(list(header), "cena_katalogowa", "cena")
    unit_i = column_index(list(header), "jednostka_miary", "unit")
    vat_i = column_index(list(header), "cecha_na_potrzeby_vat", "vat_basis_points", "vat")
    app_i = column_index(list(header), "powierzchnia_aplikacji", "application")
    cat_i = column_index(list(header), "_categories", "kategoria")
    if sku_i is None or name_i is None:
        raise RuntimeError(
            "Required columns _sku and nazwa_wyswietlana_sklep_b2b were not found."
        )

    przeznaczenie_indexes = [
        idx
        for idx, name in enumerate(header)
        if _clean(name).lower().startswith("przeznaczenie_")
    ]

    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_suffix(output.suffix + ".tmp")
    seen: set[str] = set()
    written = 0

    with tmp.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=OUTPUT_COLUMNS, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            sku = cell(row, sku_i).upper()
            name = cell(row, name_i)
            if not sku or not name or not SKU_RE.match(sku) or sku in seen:
                continue
            price = map_price(cell(row, price_i))
            if price is None:
                # Keep rows without a catalogue price; only skip unparsable values.
                continue
            application_bits = [cell(row, app_i), cell(row, cat_i)]
            for idx in przeznaczenie_indexes:
                value = cell(row, idx)
                if value:
                    application_bits.append(value)
            seen.add(sku)
            writer.writerow(
                {
                    "sku": sku,
                    "nazwa_wyswietlana_sklep_b2b": name.replace("\n", " ").strip(),
                    "opis_produktu_producent": cell(row, desc_i)
                    .replace("\n", " ")
                    .strip(),
                    "cena_katalogowa": price,
                    "application": map_application(*application_bits),
                    "unit": map_unit(cell(row, unit_i)),
                    "vat_basis_points": map_vat(cell(row, vat_i)),
                }
            )
            written += 1
            if written % 20000 == 0:
                print(f"exported {written} products...", flush=True)
    tmp.replace(output)
    return written


def main(argv: list[str] | None = None) -> int:
    repo = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", help="Path to baza - konkurs.xlsx / dane.xlsx / .csv")
    parser.add_argument(
        "--output",
        type=Path,
        default=repo / "demo" / "pim-catalog.csv",
        help="Slim CSV path (gitignored)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Rebuild even when the cached CSV is newer than the source",
    )
    args = parser.parse_args(argv)
    output = args.output

    env_source = (
        os.environ.get("SMARTOFFER_PIM_SOURCE", "").strip()
        or read_dotenv_value(repo / ".env", "SMARTOFFER_PIM_SOURCE")
    )
    has_explicit_source = bool(args.source or env_source)

    try:
        source = resolve_source(args.source, repo=repo)
    except FileNotFoundError as exc:
        if (
            not has_explicit_source
            and not args.force
            and output.is_file()
            and output.stat().st_size > 0
        ):
            rows = _count_csv_rows(output)
            print(f"Using existing catalog {output} ({rows} products) (no source spreadsheet found)")
            return 0
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1

    if source.resolve() == output.resolve():
        rows = _count_csv_rows(output)
        print(f"Using existing catalog {output} ({rows} products)")
        return 0

    if not destination_fresh(source, output, args.force):
        rows = _count_csv_rows(output)
        print(f"Using cached catalog {output} ({rows} products) from {source}")
        return 0

    print(f"Exporting slim catalog from {source} -> {output}")
    count = export_catalog(source, output)
    print(f"Wrote {count} products to {output}")

    min_count_raw = (
        os.environ.get("SMARTOFFER_PIM_MIN_COUNT", "").strip()
        or read_dotenv_value(repo / ".env", "SMARTOFFER_PIM_MIN_COUNT")
    )
    min_count = int(min_count_raw) if min_count_raw.isdigit() else 90_000
    if count < min_count:
        print(
            f"WARNING: expected about {min_count} products, got {count}.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
