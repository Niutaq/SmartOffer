import os
import time

import pandas as pd
import psycopg2
import requests
from dotenv import load_dotenv
from psycopg2.extras import execute_values

# ==========================================
# KONFIGURACJA ŚRODOWISKA I ZMIENNYCH
# ==========================================
# Wczytanie zmiennych z pliku .env
load_dotenv()

# Rygorystyczne pobieranie z ENV - brak jakichkolwiek domyślnych wartości (fallbacków) w kodzie.
DB_NAME = os.environ.get("DB_NAME")
DB_USER = os.environ.get("DB_USER")
DB_PASSWORD = os.environ.get("DB_PASSWORD")
DB_HOST = os.environ.get("DB_HOST")
DB_PORT = os.environ.get("DB_PORT")
UGOTIT_API_KEY = os.environ.get("UGOTIT_API_KEY")
S3_FILE_PATH = os.environ.get("S3_FILE_PATH")

# Weryfikacja (Fail-fast): Jeśli brakuje czegokolwiek, przerywamy działanie
missing_envs = []
for var_name, var_val in [
    ("DB_NAME", DB_NAME),
    ("DB_USER", DB_USER),
    ("DB_PASSWORD", DB_PASSWORD),
    ("DB_HOST", DB_HOST),
    ("DB_PORT", DB_PORT),
    ("UGOTIT_API_KEY", UGOTIT_API_KEY),
    ("S3_FILE_PATH", S3_FILE_PATH),
]:
    if not var_val:
        missing_envs.append(var_name)

if missing_envs:
    raise ValueError(
        f"BŁĄD KRYTYCZNY: Brak następujących zmiennych środowiskowych w pliku .env: {', '.join(missing_envs)}"
    )

DB_CONFIG = {
    "dbname": DB_NAME,
    "user": DB_USER,
    "password": DB_PASSWORD,
    "host": DB_HOST,
    "port": DB_PORT,
}

# Konfiguracja UGotIT AI Gateway
UGOTIT_URL = "https://ai-gateway.ugotit.pl/openai/deployments/text-embedding-3-large/embeddings?api-version=2023-05-15"

BATCH_SIZE_API = 500  # Wysyłamy po 500 produktów, limit to 8MB per request
SLEEP_TIME_BETWEEN_REQUESTS = 2.5  # Odstęp dla limitu 30 req/min
BATCH_SIZE_DB = 1000  # Paczkowanie insertów do bazy


# ==========================================
# 1. PRZYGOTOWANIE BAZY DANYCH (PGVECTOR)
# ==========================================
def setup_database():
    print("Inicjalizacja bazy danych i pgvector...")
    conn = psycopg2.connect(**DB_CONFIG)
    cur = conn.cursor()

    cur.execute("CREATE EXTENSION IF NOT EXISTS vector;")

    cur.execute("""
        CREATE TABLE IF NOT EXISTS products (
            sku VARCHAR(100) PRIMARY KEY,
            nazwa TEXT,
            kategoria TEXT,
            opis TEXT,
            cena NUMERIC(10,2),
            parametry_techniczne TEXT,
            embedding VECTOR(3072)
        );
    """)
    conn.commit()
    cur.close()
    conn.close()
    print("Baza gotowa.")


# ==========================================
# 2. POBIERANIE I CZYSZCZENIE DANYCH
# ==========================================
def load_and_clean_data():
    print(f"Pobieranie i parsowanie danych z {S3_FILE_PATH}...")

    df = pd.read_csv(
        S3_FILE_PATH,
        sep=";",
        quotechar='"',
        escapechar="\\",
        lineterminator="\n",
        on_bad_lines="skip",
        dtype=str,
    )

    print(f"Wczytano {len(df)} wierszy. Oczyszczam...")

    if "SKU" not in df.columns:
        raise ValueError("Brak kolumny 'SKU' w pliku CSV! Sprawdź nagłówki w S3.")

    df = df.dropna(subset=["SKU"])

    # Deduplikacja po kluczu głównym - rozwiązanie Twojego błędu CardinalityViolation
    df.drop_duplicates(subset=["SKU"], keep="last", inplace=True)

    print(f"Po oczyszczeniu zostało {len(df)} unikalnych produktów.")
    return df


# ==========================================
# 3. WEKTORYZACJA Z LIMITAMI API
# ==========================================
def get_embeddings_batch(texts_batch):
    headers = {"api-key": UGOTIT_API_KEY, "Content-Type": "application/json"}
    payload = {"input": texts_batch}

    max_retries = 3
    for attempt in range(max_retries):
        response = requests.post(UGOTIT_URL, headers=headers, json=payload)

        if response.status_code == 200:
            data = response.json()
            return [
                item["embedding"]
                for item in sorted(data["data"], key=lambda x: x["index"])
            ]
        elif response.status_code == 429:
            wait_time = (attempt + 1) * 10
            print(
                f"Limit API (429)! Czekam {wait_time}s i ponawiam (próba {attempt + 1}/{max_retries})..."
            )
            time.sleep(wait_time)
        else:
            print(f"Błąd API: {response.status_code} - {response.text}")
            response.raise_for_status()

    raise Exception("Nie udało się pobrać wektorów po maksymalnej liczbie prób.")


# ==========================================
# 4. GŁÓWNY PIPELINE (ETL)
# ==========================================
def process_and_import():
    setup_database()
    df = load_and_clean_data()

    df["text_to_embed"] = (
        "Kategoria: "
        + df.get("Kategoria", "").fillna("")
        + ". "
        + "Nazwa: "
        + df.get("Nazwa", "").fillna("")
        + ". "
        + "Parametry: "
        + df.get("Parametry", "").fillna("")
        + ". "
        + "Opis: "
        + df.get("Opis", "").fillna("")
    )

    records_to_insert = []
    total_products = len(df)

    print(f"Rozpoczynam wektoryzację i zapis do bazy ({total_products} rekordów)...")

    conn = psycopg2.connect(**DB_CONFIG)
    cur = conn.cursor()

    query = """
        INSERT INTO products (sku, nazwa, kategoria, opis, cena, parametry_techniczne, embedding)
        VALUES %s
        ON CONFLICT (sku) DO UPDATE SET
            nazwa = EXCLUDED.nazwa,
            kategoria = EXCLUDED.kategoria,
            opis = EXCLUDED.opis,
            cena = EXCLUDED.cena,
            parametry_techniczne = EXCLUDED.parametry_techniczne,
            embedding = EXCLUDED.embedding;
    """

    for i in range(0, total_products, BATCH_SIZE_API):
        batch_df = df.iloc[i : i + BATCH_SIZE_API]
        texts = batch_df["text_to_embed"].tolist()

        print(f"Wektoryzacja paczki {i} do {i + len(texts)} z {total_products}...")

        embeddings = get_embeddings_batch(texts)
        time.sleep(SLEEP_TIME_BETWEEN_REQUESTS)

        for idx, row in enumerate(batch_df.itertuples()):
            cena_str = (
                str(getattr(row, "Cena", "0"))
                .replace(",", ".")
                .replace(" zł", "")
                .strip()
            )
            try:
                cena_float = float(cena_str) if cena_str and cena_str != "nan" else 0.0
            except ValueError:
                cena_float = 0.0

            records_to_insert.append(
                (
                    getattr(row, "SKU"),
                    getattr(row, "Nazwa", ""),
                    getattr(row, "Kategoria", ""),
                    getattr(row, "Opis", ""),
                    cena_float,
                    getattr(row, "Parametry", ""),
                    embeddings[idx],
                )
            )

        if len(records_to_insert) >= BATCH_SIZE_DB:
            print(f"Zapisywanie {len(records_to_insert)} rekordów do bazy...")
            execute_values(cur, query, records_to_insert)
            conn.commit()
            records_to_insert = []

    if records_to_insert:
        print(f"Zapisywanie ostatnich {len(records_to_insert)} rekordów do bazy...")
        execute_values(cur, query, records_to_insert)
        conn.commit()

    cur.close()
    conn.close()
    print("✅ ZAKOŃCZONO SUKCESEM!")


if __name__ == "__main__":
    process_and_import()
