# Potrzebne biblioteki
import os
import time

import pandas as pd
import psycopg2
import requests
from dotenv import load_dotenv
from psycopg2.extras import execute_values
from importer_fields import build_approved_parameters, build_public_product_text

# Konfiguracja Ĺ›rodowiska i zmiennych
load_dotenv()

DB_USER = os.environ.get("DB_USER")
DB_PASS = os.environ.get("DB_PASS")
DB_NAME = os.environ.get("DB_NAME")
DB_PORT = os.environ.get("DB_PORT")
DB_HOST = os.environ.get("DB_HOST")
AI_GATEWAY_KEY = os.environ.get("AI_GATEWAY_KEY")
S3_BUCKET = os.environ.get("S3_BUCKET")
CSV_FILE_KEY = os.environ.get("CSV_FILE_KEY")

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
]:
    if not var_val:
        missing_envs.append(var_name)

if missing_envs:
    raise ValueError(
        f"BĹÄ„D KRYTYCZNY: Brak zmiennych w .env: {', '.join(missing_envs)}"
    )

S3_FILE_PATH = f"s3://{S3_BUCKET}/{CSV_FILE_KEY}"

DB_CONFIG = {
    "dbname": DB_NAME,
    "user": DB_USER,
    "password": DB_PASS,
    "host": DB_HOST,
    "port": DB_PORT,
}

UGOTIT_URL = "https://ai-gateway.ugotit.pl/openai/deployments/text-embedding-3-large/embeddings?api-version=2023-05-15"

BATCH_SIZE_API = 500
SLEEP_TIME_BETWEEN_REQUESTS = 2.5
BATCH_SIZE_DB = 1000


# Weryfikacja istniejÄ…cej roli i schematu. Importer nie wykonuje DDL.
def setup_database():
    conn = psycopg2.connect(**DB_CONFIG)
    cur = conn.cursor()
    try:
        cur.execute("""
            SELECT session_user, current_user, role.rolsuper, role.rolbypassrls,
                   role.rolcreatedb, role.rolcreaterole,
                   pg_has_role(session_user, 'smartoffer_migrator', 'MEMBER')
            FROM pg_roles AS role
            WHERE role.rolname = current_user;
        """)
        role = cur.fetchone()
        if (
            role is None
            or role[0] != "smartoffer_migrator_login"
            or role[1] != "smartoffer_migrator_login"
            or any(role[index] for index in (2, 3, 4, 5))
            or not role[6]
        ):
            raise RuntimeError(
                "Importer requires the non-superuser smartoffer_migrator_login role."
            )

        cur.execute("""
            SELECT column_name
            FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'products';
        """)
        existing_columns = {row[0] for row in cur.fetchall()}
        expected_columns = {
            "sku", "nazwa", "kategoria", "opis", "cena",
            "parametry_techniczne", "embedding",
        }
        if not expected_columns.issubset(existing_columns):
            raise RuntimeError(
                "Importer schema does not match public.products. No data was read or changed; "
                "review the PIM-to-database mapping and embedding dimension before enabling imports."
            )
    finally:
        cur.close()
        conn.close()


# Pobieranie i czyszczenie danych
def load_and_clean_data():
    print(f"Pobieranie danych z S3 ({S3_FILE_PATH})...")

    df = pd.read_csv(
        S3_FILE_PATH,
        sep=",",
        quotechar='"',
        escapechar="\\",
        lineterminator="\n",
        on_bad_lines="skip",
        dtype=str,
    )

    df.columns = df.columns.str.strip()

    # Automatyczne zlokalizowanie kolumny _sku
    sku_col = next(
        (col for col in df.columns if col.lower() in ["sku", "_sku", "indeks"]), None
    )
    if not sku_col:
        raise ValueError(
            f"BĹÄ„D: Nie znaleziono kolumny ze SKU. NagĹ‚Ăłwki to: {df.columns.tolist()}"
        )

    df.rename(columns={sku_col: "SKU"}, inplace=True)
    df = df.dropna(subset=["SKU"])
    df.drop_duplicates(subset=["SKU"], keep="last", inplace=True)

    print(f"Po oczyszczeniu zostaĹ‚o {len(df)} unikalnych produktĂłw.")
    return df


# Helper do pozbycia siÄ™ brzydkich "nan"
def clean_str(val):
    if pd.isna(val) or str(val).strip().lower() == "nan":
        return ""
    return str(val).strip()


# Wektoryzacja z limitami API
def get_embeddings_batch(texts_batch):
    headers = {"api-key": AI_GATEWAY_KEY, "Content-Type": "application/json"}
    max_retries = 3
    for attempt in range(max_retries):
        response = requests.post(
            UGOTIT_URL, headers=headers, json={"input": texts_batch}
        )
        if response.status_code == 200:
            data = response.json()
            return [
                item["embedding"]
                for item in sorted(data["data"], key=lambda x: x["index"])
            ]
        elif response.status_code == 429:
            wait_time = (attempt + 1) * 10
            print(f"Limit API (429)! Czekam {wait_time}s i ponawiam...")
            time.sleep(wait_time)
        else:
            print(f"BĹ‚Ä…d API: {response.status_code} - {response.text}")
            response.raise_for_status()
    raise Exception("Nie udaĹ‚o siÄ™ pobraÄ‡ wektorĂłw po maksymalnej liczbie prĂłb.")


# 4. GĹ‚Ăłwny pipeline
def process_and_import():
    setup_database()
    df = load_and_clean_data()

    records_to_insert = []
    total_products = len(df)
    print(f"Rozpoczynam wektoryzacjÄ™ i zapis ({total_products} rekordĂłw)...")

    conn = psycopg2.connect(**DB_CONFIG)
    cur = conn.cursor()

    query = """
        INSERT INTO products (sku, nazwa, kategoria, opis, cena, parametry_techniczne, embedding)
        VALUES %s
        ON CONFLICT (sku) DO UPDATE SET
            nazwa = EXCLUDED.nazwa, kategoria = EXCLUDED.kategoria, opis = EXCLUDED.opis,
            cena = EXCLUDED.cena, parametry_techniczne = EXCLUDED.parametry_techniczne,
            embedding = EXCLUDED.embedding;
    """

    all_records = df.to_dict("records")

    for i in range(0, total_products, BATCH_SIZE_API):
        batch = all_records[i : i + BATCH_SIZE_API]

        # Przygotowanie kontekstu
        texts = []
        for row in batch:
            texts.append(build_public_product_text(row))

        print(f"Wektoryzacja paczki {i} do {i + len(texts)} z {total_products}...")
        embeddings = get_embeddings_batch(texts)
        time.sleep(SLEEP_TIME_BETWEEN_REQUESTS)

        for idx, row in enumerate(batch):
            nazwa = clean_str(
                row.get("nazwa_wyswietlana_sklep_b2b", row.get("nazwa", ""))
            )
            kategoria = clean_str(row.get("_categories", ""))
            opis = clean_str(
                row.get("opis_produktu_producent", row.get("opis", ""))
            )

            cena_str = (
                clean_str(row.get("cena_katalogowa", "0"))
                .replace(",", ".")
                .replace(" zĹ‚", "")
            )
            try:
                cena_float = float(cena_str) if cena_str else 0.0
            except ValueError:
                cena_float = 0.0

            parametry_str = build_approved_parameters(row)[:2000]
            records_to_insert.append(
                (
                    str(row["SKU"]),
                    nazwa,
                    kategoria,
                    opis,
                    cena_float,
                    parametry_str,
                    embeddings[idx],
                )
            )

        if len(records_to_insert) >= BATCH_SIZE_DB:
            print(
                f"Zapisywanie {len(records_to_insert)} rekordĂłw do bazy PostgreSQL..."
            )
            execute_values(cur, query, records_to_insert)
            conn.commit()
            records_to_insert = []

    if records_to_insert:
        print(f"Zapisywanie ostatnich {len(records_to_insert)} rekordĂłw...")
        execute_values(cur, query, records_to_insert)
        conn.commit()

    cur.close()
    conn.close()
    print("PROCES IMPORTU ZAKOĹCZONY SUKCESEM!")


if __name__ == "__main__":
    process_and_import()
