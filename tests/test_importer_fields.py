import unittest

from importer_fields import build_approved_parameters, build_public_product_text


class ImporterAllowlistTests(unittest.TestCase):
    def setUp(self):
        self.row = {
            "SKU": "TEST-01",
            "nazwa_wyswietlana_sklep_b2b": "Płyta testowa",
            "_categories": "izolacje",
            "opis_produktu_producent": "Opis dla klienta",
            "cena_katalogowa": "99.00",
            "purchase_price": "12.00",
            "internal_margin": "0.75",
            "supplier_internal_notes": "notatka poufna",
            "dane_zarzadu": "DEMO-ZARZAD: sprzedać przed wymianą modelu",
            "customer_private_data": "dane klienta",
            "embedding": "wektor testowy",
            "unknown_future_column": "nowe pole poufne",
        }

    def test_embedding_text_contains_only_fixed_presentation_fields(self):
        text = build_public_product_text(self.row)
        self.assertIn("Nazwa: Płyta testowa", text)
        self.assertIn("Kategoria: izolacje", text)
        self.assertIn("Opis: Opis dla klienta", text)
        for protected in (
            "12.00",
            "0.75",
            "notatka poufna",
            "DEMO-ZARZAD",
            "dane klienta",
            "wektor testowy",
            "nowe pole poufne",
        ):
            self.assertNotIn(protected, text)

    def test_unknown_and_sensitive_csv_fields_do_not_become_parameters(self):
        parameters = build_approved_parameters(self.row)
        self.assertEqual(parameters, "")


if __name__ == "__main__":
    unittest.main()
