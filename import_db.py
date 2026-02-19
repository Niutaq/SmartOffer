import json
import math
import os

import pandas as pd
from dotenv import load_dotenv
from sqlalchemy import create_engine, text

# 1. Ładowanie zmiennych z .env
load_dotenv()
DB_USER = os.getenv("DB_USER")
DB_PASS = os.getenv("DB_PASS")
DB_NAME = os.getenv("DB_NAME")
DB_HOST = os.getenv("DB_HOST")
DB_PORT = os.getenv("DB_PORT")

# 2. Połączenie z bazą PostgreSQL
DATABASE_URI = f"postgresql://{DB_USER}:{DB_PASS}@{DB_HOST}:{DB_PORT}/{DB_NAME}"
engine = create_engine(DATABASE_URI)

# 3. Definicja stałych kolumn
CORE_COLUMNS = [
    "_sku",
    "_template",
    "_categories",
    "producent",
    "nazwa_producent",
    "kod_producenta",
    "marka",
    "cena_katalogowa",
    "ean",
    "jednostka_miary",
    "waga_jednostkowa",
    "nazwa_wyswietlana_sklep_b2b",
    "zastosowanie",
    "opis_produktu_producent",
]


def clean_value(val):
    if pd.isna(val) or val == "nan":
        return None
    return val


def process_chunk(chunk, engine):
    records = []

    for _, row in chunk.iterrows():
        # Pobieranie danych stałych
        core_data = {col: clean_value(row.get(col)) for col in CORE_COLUMNS}

        # Pakowanie pozostałych (niepustych) parametrów do struktury JSONB
        attributes = {}
        for col in chunk.columns:
            if col not in CORE_COLUMNS:
                val = clean_value(row.get(col))
                if val is not None:
                    attributes[col] = val

        core_data["attributes"] = json.dumps(attributes)
        records.append(core_data)

    # Zapis do Dataframe i wysłanie do bazy SQL
    df_records = pd.DataFrame(records)

    # Zmiana nazw kolumn na czystsze pod SQL
    df_records.rename(
        columns={"_sku": "sku", "_template": "template", "_categories": "categories"},
        inplace=True,
    )

    df_records.to_sql(
        "products",
        engine,
        if_exists="append",
        index=False,
        method="multi",
        chunksize=500,
    )
    print(f"Załadowano paczkę {len(df_records)} produktów do bazy.")


def init_db():
    # Tworzenie tabeli, jeśli nie istnieje, z odpowiednimi typami (JSONB)
    with engine.connect() as conn:
        conn.execute(text("DROP TABLE IF EXISTS products;"))
        conn.execute(
            text("""
            CREATE TABLE products (
                sku VARCHAR(100) PRIMARY KEY,
                template VARCHAR(255),
                categories TEXT,
                producent VARCHAR(255),
                nazwa_producent TEXT,
                kod_producenta VARCHAR(255),
                marka VARCHAR(255),
                cena_katalogowa NUMERIC(10, 2),
                ean VARCHAR(255),
                jednostka_miary VARCHAR(50),
                waga_jednostkowa NUMERIC(10, 2),
                nazwa_wyswietlana_sklep_b2b TEXT,
                zastosowanie TEXT,
                opis_produktu_producent TEXT,
                attributes JSONB
            );
            CREATE INDEX idx_products_attributes ON products USING GIN (attributes);
        """)
        )
        conn.commit()
    print("Baza zainicjalizowana. Indexy GIN dla JSONB są gotowe.")


if __name__ == "__main__":
    init_db()

    print("Rozpoczynam przetwarzanie pliku CSV w paczkach...")
    # Czytanie dużego pliku po 5000 wierszy
    chunk_size = 5000
    for chunk in pd.read_csv("dane.csv", chunksize=chunk_size, low_memory=False):
        process_chunk(chunk, engine)

    print("Plik został zaimportowany")
