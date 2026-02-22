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
# Wczytanie zmiennych z pliku .env (dokładnie takich, jakie podałeś)
load_dotenv()

# Pobieranie zmiennych z ENV
DB_USER = os.environ.get("DB_USER")
DB_PASS = os.environ.get("DB_PASS")
DB_NAME = os.environ.get("DB_NAME")
DB_PORT = os.environ.get("DB_PORT")
DB_HOST = os.environ.get("DB_HOST")

AI_GATEWAY_KEY = os.environ.get("AI_GATEWAY_KEY")

S3_BUCKET = os.environ.get("S3_BUCKET")
CSV_FILE_KEY = os.environ.get("CSV_FILE_KEY")

# Weryfikacja (Fail-fast): Jeśli brakuje czegokolwiek, przerywamy działanie
missing_envs = []
for var_name, var_val in [
    ("DB_NAME", DB_NAME),
    ("DB_USER", DB_USER),
    ("DB_PASS", DB_PASS),
    ("DB_HOST", DB_HOST),
    ("DB_PORT", DB_PORT),
    ("AI_GATEWAY_KEY", AI_GATEWAY_KEY),
    ("S3_BUCKET", S3_BUCKET),
    ("CSV_FILE_KEY", CSV_FILE_KEY),
    ("AWS_ACCESS_KEY_ID", os.environ.get("AWS_ACCESS_KEY_ID")),
    ("AWS_SECRET_ACCESS_KEY", os.environ.get("AWS_SECRET_ACCESS_KEY")),
]:
    if not var_val:
        missing_envs.append(var_name)

if missing_envs:
    raise ValueError(
        f"BŁĄD KRYTYCZNY: Brak następujących zmiennych w pliku .env: {', '.join(missing_envs)}"
    )

# Budowanie ścieżki S3
S3_FILE_PATH = f"s3://{S3_BUCKET}/{CSV_FILE_KEY}"

DB_CONFIG = {
    "dbname": DB_NAME,
    "user": DB_USER,
    "password": DB_PASS,
    "host": DB_HOST,
    "port": DB_PORT,
}

# Konfiguracja UGotIT AI Gateway
UGOTIT_URL = "https://ai-gateway.ugotit.pl/openai/deployments/text-embedding-3-large/embeddings?api-version=2023-05-15"

BATCH_SIZE_API = 500
SLEEP_TIME_BETWEEN_REQUESTS = 2.5
BATCH_SIZE_DB = 1000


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

    # Pandas automatycznie użyje AWS_ACCESS_KEY_ID i AWS_SECRET_ACCESS_KEY z os.environ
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
        raise ValueError("Brak kolumny 'SKU' w pliku CSV! Sprawdź nagłówki.")

    df = df.dropna(subset=["SKU"])

    # Deduplikacja po kluczu głównym - rozwiązanie Twojego błędu CardinalityViolation
    df.drop_duplicates(subset=["SKU"], keep="last", inplace=True)

    print(f"Po oczyszczeniu zostało {len(df)} unikalnych produktów.")
    return df


# ==========================================
# 3. WEKTORYZACJA Z LIMITAMI API
# ==========================================
def get_embeddings_batch(texts_batch):
    headers = {"api-key": AI_GATEWAY_KEY, "Content-Type": "application/json"}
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
