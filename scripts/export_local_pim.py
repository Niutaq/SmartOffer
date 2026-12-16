#!/usr/bin/env python3
"""Export a slim local catalog CSV from the Bechcicki PIM spreadsheet."""

from __future__ import annotations

import argparse
import csv
import os
import re
import sys
from pathlib import Path

DEFAULT_SOURCES = (
    Path.home() / "Downloads" / "Zadanie_Konkursowe_AB_Bechcicki"
    / "Zadanie_Konkursowe_AB_Bechcicki" / "Dane_Testowe" / "baza - konkurs.xlsx",
    Path(r"C:\Users\macie\OneDrive\Desktop\UGotIT_konkurs")
    / "Zadanie_Konkursowe_AB_Bechcicki"
    / "Dane_Testowe"
    / "baza - konkurs.xlsx",
    Path(r"C:\Users\macie\OneDrive\Desktop\UGotIT_konkurs") / "Projekt" / "dane.xlsx",
)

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


def resolve_source(explicit: str | None) -> Path:
    if explicit:
        path = Path(explicit)
        if not path.is_file():
            raise FileNotFoundError(f"PIM source not found: {path}")
        return path
    env = os.environ.get("SMARTOFFER_PIM_SOURCE", "").strip()
    if env:
        path = Path(env)
        if not path.is_file():
            raise FileNotFoundError(f"SMARTOFFER_PIM_SOURCE not found: {path}")
        return path
    for candidate in DEFAULT_SOURCES:
        if candidate.is_file():
            return candidate
    raise FileNotFoundError(
        "No PIM source found. Set SMARTOFFER_PIM_SOURCE to baza - konkurs.xlsx "
        "or place it at the default UGotIT_konkurs path."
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


def ensure_openpyxl():
    try:
        from openpyxl import load_workbook  # noqa: F401
    except ImportError:
        import subprocess

        subprocess.check_call(
            [sys.executable, "-m", "pip", "install", "openpyxl", "-q"],
        )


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


def export_catalog(source: Path, output: Path) -> int:
    ensure_openpyxl()
    from openpyxl import load_workbook

    wb = load_workbook(source, read_only=True, data_only=True)
    try:
        ws = wb[wb.sheetnames[0]]
        rows = ws.iter_rows(values_only=True)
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
        vat_i = column_index(list(header), "cecha_na_potrzeby_vat", "vat")
        app_i = column_index(list(header), "powierzchnia_aplikacji")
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
    finally:
        wb.close()


def main(argv: list[str] | None = None) -> int:
    repo = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", help="Path to baza - konkurs.xlsx / dane.xlsx")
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

    source = resolve_source(args.source)
    output = args.output
    if not destination_fresh(source, output, args.force):
        with output.open(encoding="utf-8", newline="") as handle:
            rows = max(sum(1 for _ in handle) - 1, 0)
        print(f"Using cached catalog {output} ({rows} products) from {source}")
        return 0

    print(f"Exporting slim catalog from {source} -> {output}")
    count = export_catalog(source, output)
    print(f"Wrote {count} products to {output}")
    if count < 90_000:
        print(
            f"WARNING: expected about 97k products, got {count}.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
