"""Allowlisted public product text used by the PIM importer.

Technical CSV fields are intentionally not published until the deployed PIM
headers have been reviewed. Add approved columns to APPROVED_TECHNICAL_COLUMNS
only after classifying their data and confirming they are customer-safe.
"""

from __future__ import annotations

import math
from collections.abc import Mapping


APPROVED_TECHNICAL_COLUMNS: frozenset[str] = frozenset()

_PUBLIC_TEXT_GROUPS = (
    ("Kategoria", ("_categories", "kategoria")),
    (
        "Nazwa",
        ("nazwa_wyswietlana_sklep_b2b", "nazwa_wyswietlana_sklep_b2c", "nazwa"),
    ),
    (
        "Opis",
        ("opis_produktu_dlugi_b2b", "opis_produktu_producent", "opis"),
    ),
)

_SENSITIVE_MARKERS = (
    "purchase_price",
    "cena_zakupu",
    "internal_margin",
    "margin",
    "marza",
    "supplier_internal",
    "customer_private",
    "private_data",
    "embedding",
    "secret",
    "password",
    "api_key",
)


def _is_sensitive_name(name: str) -> bool:
    normalized = name.strip().lower().replace("-", "_").replace(" ", "_")
    return any(marker in normalized for marker in _SENSITIVE_MARKERS)


def _clean_public_value(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and math.isnan(value):
        return ""
    result = str(value).strip()
    if not result or result.lower() == "nan":
        return ""
    return result


def build_public_product_text(row: Mapping[str, object]) -> str:
    """Build embedding text from fixed, reviewed presentation columns only."""
    parts: list[str] = []
    for label, candidates in _PUBLIC_TEXT_GROUPS:
        for column in candidates:
            if column in row and not _is_sensitive_name(column):
                value = _clean_public_value(row[column])
                if value:
                    parts.append(f"{label}: {value}")
                    break
    for column in APPROVED_TECHNICAL_COLUMNS:
        if column in row and not _is_sensitive_name(column):
            value = _clean_public_value(row[column])
            if value:
                parts.append(f"{column}: {value}")
    return ". ".join(parts)


def build_approved_parameters(row: Mapping[str, object]) -> str:
    """Return only reviewed technical columns; unknown CSV headers are ignored."""
    parts: list[str] = []
    for column in sorted(APPROVED_TECHNICAL_COLUMNS):
        if column in row and not _is_sensitive_name(column):
            value = _clean_public_value(row[column])
            if value:
                parts.append(f"{column}: {value}")
    return " | ".join(parts)
