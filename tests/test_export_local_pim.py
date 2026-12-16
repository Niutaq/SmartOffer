import csv
import io
import os
import sys
import tempfile
import unittest
import zipfile
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

SCRIPTS_DIR = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

import export_local_pim as pim  # noqa: E402


def _col_letter(index: int) -> str:
    letters = []
    n = index + 1
    while n > 0:
        n, rem = divmod(n - 1, 26)
        letters.append(chr(ord("A") + rem))
    return "".join(reversed(letters))


def _write_synthetic_xlsx(
    path: Path,
    shared_strings_xml: str,
    sheet_xml: str,
    sheet_target: str = "worksheets/sheet2.xml",
) -> None:
    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="PIM" sheetId="1" r:id="rId1"/></sheets>'
        "</workbook>"
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        f'Target="{sheet_target}"/>'
        "</Relationships>"
    )
    zip_sheet_path = sheet_target.lstrip("/")
    if not zip_sheet_path.startswith("xl/"):
        zip_sheet_path = f"xl/{zip_sheet_path}"
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/workbook.xml", workbook_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", rels_xml)
        zf.writestr("xl/sharedStrings.xml", shared_strings_xml)
        zf.writestr(zip_sheet_path, sheet_xml)


class ExportLocalPimTests(unittest.TestCase):
    def test_stdlib_xlsx_reader_and_export_catalog(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            xlsx = tmp / "baza - konkurs.xlsx"
            out_csv = tmp / "out" / "pim-catalog.csv"

            shared_strings_xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                "<si><t>_sku</t></si>"  # 0
                "<si><t>nazwa_wyswietlana_sklep_b2b</t></si>"  # 1
                "<si><t>opis_produktu_producent</t></si>"  # 2
                "<si><t>cena_katalogowa</t></si>"  # 3
                "<si><t>jednostka_miary</t></si>"  # 4
                "<si><t>cecha_na_potrzeby_vat</t></si>"  # 5
                "<si><t>przeznaczenie_pomieszczenie</t></si>"  # 6
                '<si><r><t>Farba </t></r><r><t>biała</t></r><rPh sb="0" eb="5"><t>PHONETIC</t></rPh></si>'  # 7
                "<si><t>Do ścian wewnętrznych</t></si>"  # 8
                "<si><t>Klej tarasowy</t></si>"  # 9
                "<si><t>Na zewnątrz i taras</t></si>"  # 10
                "</sst>"
            )

            # Sparse cells + multi-letter column AA (index 26)
            aa = _col_letter(26)
            sheet_xml = (
                '<?xml version="1.0" encoding="UTF-8"?>'
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                "<sheetData>"
                '<row r="1">'
                '<c r="A1" t="s"><v>0</v></c>'
                '<c r="B1" t="s"><v>1</v></c>'
                '<c r="C1" t="s"><v>2</v></c>'
                '<c r="D1" t="s"><v>3</v></c>'
                '<c r="E1" t="s"><v>4</v></c>'
                '<c r="F1" t="s"><v>5</v></c>'
                f'<c r="{aa}1" t="s"><v>6</v></c>'
                "</row>"
                # Valid row with shared strings + rich text + phonetic ignored + VAT zw8 + unit sztuka
                '<row r="2">'
                '<c r="A2" t="inlineStr"><is><t>fa-001</t></is></c>'
                '<c r="B2" t="s"><v>7</v></c>'
                '<c r="C2" t="s"><v>8</v></c>'
                '<c r="D2"><v>49.9</v></c>'
                '<c r="E2" t="inlineStr"><is><t>sztuka</t></is></c>'
                '<c r="F2" t="inlineStr"><is><t>zw8</t></is></c>'
                f'<c r="{aa}2" t="inlineStr"><is><t>wewnętrzne</t></is></c>'
                "</row>"
                # Duplicate SKU -> skipped
                '<row r="3">'
                '<c r="A3" t="inlineStr"><is><t>FA-001</t></is></c>'
                '<c r="B3" t="s"><v>7</v></c>'
                '<c r="D3"><v>55.00</v></c>'
                "</row>"
                # Invalid SKU -> skipped
                '<row r="4">'
                '<c r="A4" t="inlineStr"><is><t>INVALID SKU!</t></is></c>'
                '<c r="B4" t="s"><v>9</v></c>'
                '<c r="D4"><v>10</v></c>'
                "</row>"
                # Invalid price -> skipped
                '<row r="5">'
                '<c r="A5" t="inlineStr"><is><t>KL-999</t></is></c>'
                '<c r="B5" t="s"><v>9</v></c>'
                '<c r="D5" t="inlineStr"><is><t>abc</t></is></c>'
                "</row>"
                # Valid row with empty price, Polish comma price skipped vs empty kept, outdoor from AA
                '<row r="6">'
                '<c r="A6" t="inlineStr"><is><t>KL-002</t></is></c>'
                '<c r="B6" t="s"><v>9</v></c>'
                '<c r="C6" t="s"><v>10</v></c>'
                '<c r="E6" t="inlineStr"><is><t>op</t></is></c>'
                f'<c r="{aa}6" t="inlineStr"><is><t>taras</t></is></c>'
                "</row>"
                "</sheetData>"
                "</worksheet>"
            )
            _write_synthetic_xlsx(xlsx, shared_strings_xml, sheet_xml)

            rows = list(pim._iter_xlsx_rows_stdlib(xlsx))
            self.assertEqual(len(rows), 6)
            self.assertEqual(rows[0][0], "_sku")
            self.assertEqual(rows[0][26], "przeznaczenie_pomieszczenie")
            self.assertEqual(rows[1][1], "Farba biała")

            count = pim.export_catalog(xlsx, out_csv)
            self.assertEqual(count, 2)

            with out_csv.open("r", encoding="utf-8", newline="") as handle:
                exported = list(csv.DictReader(handle))
            self.assertEqual(
                exported,
                [
                    {
                        "sku": "FA-001",
                        "nazwa_wyswietlana_sklep_b2b": "Farba biała",
                        "opis_produktu_producent": "Do ścian wewnętrznych",
                        "cena_katalogowa": "49.90",
                        "application": "indoor",
                        "unit": "szt.",
                        "vat_basis_points": "800",
                    },
                    {
                        "sku": "KL-002",
                        "nazwa_wyswietlana_sklep_b2b": "Klej tarasowy",
                        "opis_produktu_producent": "Na zewnątrz i taras",
                        "cena_katalogowa": "",
                        "application": "outdoor",
                        "unit": "opak.",
                        "vat_basis_points": "2300",
                    },
                ],
            )

    def test_csv_export_with_bom_and_idempotent_columns(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            src_csv = tmp / "input.csv"
            out_csv = tmp / "output.csv"
            src_csv.write_text(
                "\ufeffsku,nazwa_wyswietlana_sklep_b2b,opis_produktu_producent,"
                "cena_katalogowa,application,unit,vat_basis_points\n"
                'KL-001,Klej W,"Opis, krótki",37.50,indoor,worek,800\n',
                encoding="utf-8",
            )
            count = pim.export_catalog(src_csv, out_csv)
            self.assertEqual(count, 1)
            with out_csv.open("r", encoding="utf-8", newline="") as handle:
                exported = list(csv.DictReader(handle))
            self.assertEqual(
                exported,
                [
                    {
                        "sku": "KL-001",
                        "nazwa_wyswietlana_sklep_b2b": "Klej W",
                        "opis_produktu_producent": "Opis, krótki",
                        "cena_katalogowa": "37.50",
                        "application": "indoor",
                        "unit": "worek",
                        "vat_basis_points": "800",
                    }
                ],
            )

    def test_resolve_source_priority_and_dotenv(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            home = tmp / "home"
            repo = tmp / "repo"
            downloads = home / "Downloads"
            downloads.mkdir(parents=True)
            (repo / "demo").mkdir(parents=True)

            dl_file = downloads / "Zadanie_Konkursowe_AB_Bechcicki" / "Dane_Testowe" / "baza - konkurs.xlsx"
            dl_file.parent.mkdir(parents=True)
            dl_file.write_bytes(b"dl")

            demo_file = repo / "demo" / "baza - konkurs.xlsx"
            demo_file.write_bytes(b"demo")

            root_file = repo / "baza - konkurs.xlsx"
            root_file.write_bytes(b"root")

            dotenv_file = tmp / "from-dotenv.xlsx"
            dotenv_file.write_bytes(b"dotenv")

            env_file = tmp / "from-env.xlsx"
            env_file.write_bytes(b"env")

            explicit_file = home / "explicit.xlsx"
            explicit_file.write_bytes(b"explicit")

            (repo / ".env").write_text(
                f'# comment\nexport SMARTOFFER_PIM_SOURCE="{dotenv_file}"\n',
                encoding="utf-8",
            )

            with mock.patch.dict(os.environ, {"HOME": str(home)}, clear=True):
                # 1. Explicit wins (with ~ expansion)
                self.assertEqual(
                    pim.resolve_source("~/explicit.xlsx", repo=repo),
                    explicit_file,
                )
                # 2. Env var wins over .env and defaults
                with mock.patch.dict(os.environ, {"SMARTOFFER_PIM_SOURCE": str(env_file)}):
                    self.assertEqual(pim.resolve_source(None, repo=repo), env_file)
                # 3. .env wins over defaults
                self.assertEqual(pim.resolve_source(None, repo=repo), dotenv_file)

                # 4. Auto-discovery priority: repo root -> demo/ -> ~/Downloads
                (repo / ".env").unlink()
                self.assertEqual(pim.resolve_source(None, repo=repo), root_file)
                root_file.unlink()
                self.assertEqual(pim.resolve_source(None, repo=repo), demo_file)
                demo_file.unlink()
                self.assertEqual(pim.resolve_source(None, repo=repo), dl_file)
                dl_file.unlink()
                with self.assertRaises(FileNotFoundError):
                    pim.resolve_source(None, repo=repo)

    def test_main_reuses_existing_csv_or_fails_cleanly_without_traceback(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            home = tmp / "home"
            home.mkdir()
            fake_repo = tmp / "repo"
            fake_repo.mkdir()
            out_csv = fake_repo / "demo" / "pim-catalog.csv"

            with mock.patch.dict(os.environ, {"HOME": str(home)}, clear=True):
                with mock.patch.object(pim, "default_sources", return_value=()):
                    # Missing both source and CSV -> exit 1, clean ERROR line
                    stderr = io.StringIO()
                    with redirect_stderr(stderr):
                        code = pim.main(["--output", str(out_csv)])
                    self.assertEqual(code, 1)
                    self.assertIn("ERROR: No PIM source found.", stderr.getvalue())
                    self.assertNotIn("Traceback", stderr.getvalue())

                    # Existing CSV reused when no source spreadsheet is present -> exit 0
                    out_csv.parent.mkdir(parents=True, exist_ok=True)
                    out_csv.write_text(
                        "sku,nazwa_wyswietlana_sklep_b2b,opis_produktu_producent,"
                        "cena_katalogowa,application,unit,vat_basis_points\n"
                        "KL-001,Klej,Opis,10.00,indoor,worek,2300\n",
                        encoding="utf-8",
                    )
                    stdout = io.StringIO()
                    with redirect_stdout(stdout):
                        code = pim.main(["--output", str(out_csv)])
                    self.assertEqual(code, 0)
                    self.assertIn("Using existing catalog", stdout.getvalue())
                    self.assertIn("(1 products)", stdout.getvalue())

                    # --source == --output -> exit 0
                    stdout = io.StringIO()
                    with redirect_stdout(stdout):
                        code = pim.main(["--source", str(out_csv), "--output", str(out_csv)])
                    self.assertEqual(code, 0)
                    self.assertIn("Using existing catalog", stdout.getvalue())


if __name__ == "__main__":
    unittest.main()
