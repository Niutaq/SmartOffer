import math
import os
import time

import pandas as pd
import psycopg2
import requests
from psycopg2.extras import execute_values

# ==========================================
# KONFIGURACJA ŚRODOWISKA I ZMIENNYCH
# ==========================================
S3_FILE_PATH = "s3://wegotit-smartoffer-data-2026/dane.csv"

# Konfiguracja Bazy Danych (zmień hasło na właściwe z Twojego .env)
DB_CONFIG = {
    "dbname": "wegotit_products",
    "user": "wegotit_admin",
    "password": "TWOJE_HASLO_DO_BAZY",  # <- ZMIEŃ TO
    "host": "localhost",  # Zakładam, że skrypt uruchamiasz z EC2 gdzie stoi kontener DB
    "port": "5432",
}

# Konfiguracja UGotIT AI Gateway
# Gateway limit: 30 req/min. Payload max: 8 MB.
UGOTIT_API_KEY = os.getenv("UGOTIT_API_KEY", "WSTAW_TUTAJ_KLUCZ_API_LUB_CZYTAJ_Z_ENV")
UGOTIT_URL = "https://ai-gateway.ugotit.pl/openai/deployments/text-embedding-3-large/embeddings?api-version=2023-05-15"

BATCH_SIZE_API = 500  # Wysyłamy po 500 produktów w 1 requeście, aby nie zabić API
SLEEP_TIME_BETWEEN_REQUESTS = (
    2.5  # Sekundy przerwy, co daje max ~24 requesty/minutę (zapas do limitu 30)
)
BATCH_SIZE_DB = 1000  # Zapis do bazy paczkami po 1000


# ==========================================
# 1. PRZYGOTOWANIE BAZY DANYCH (PGVECTOR)
# ==========================================
def setup_database():
    print("Inicjalizacja bazy danych i pgvector...")
    conn = psycopg2.connect(**DB_CONFIG)
    cur = conn.cursor()

    # Instalacja rozszerzenia dla wektorów
    cur.execute("CREATE EXTENSION IF NOT EXISTS vector;")

    # Tworzenie tabeli docelowej (Dostosuj kolumny, jeśli Twoje CSV ma inne!)
    cur.execute("""
        CREATE TABLE IF NOT EXISTS products (
            sku VARCHAR(100) PRIMARY KEY,
            nazwa TEXT,
            kategoria TEXT,
            opis TEXT,
            cena NUMERIC(10,2),
            parametry_techniczne TEXT,
            embedding VECTOR(3072) -- text-embedding-3-large ma wymiar 3072
        );
    """)
    conn.commit()
    cur.close()
    conn.close()
    print("Baza gotowa.")


# ==========================================
# 2. POBIERANIE I CZYSZCZENIE DANYCH (PANDAS)
# ==========================================
def load_and_clean_data():
    print(f"Pobieranie i parsowanie danych z {S3_FILE_PATH}...")

    # Pandas z s3fs pobierze to w locie.
    # Uwaga: Upewnij się, że masz zainstalowane biblioteki: pip install pandas s3fs
    df = pd.read_csv(
        S3_FILE_PATH,
        sep=";",  # Często polskie CSV używają średnika
        quotechar='"',  # Poprawne radzenie sobie ze znakami nowej linii w opisach
        escapechar="\\",
        lineterminator="\n",
        on_bad_lines="skip",
        dtype=str,  # Wczytujemy wszystko jako tekst, aby uniknąć błędów typowania
    )

    print(f"Wczytano {len(df)} wierszy. Oczyszczam...")

    # Weryfikacja klucza głównego (Założyłem, że kolumna nazywa się 'SKU' - zmień jeśli trzeba)
    if "SKU" not in df.columns:
        raise ValueError("Brak kolumny 'SKU' w pliku CSV! Zmień nazwę w kodzie.")

    # Usuń wiersze bez SKU
    df = df.dropna(subset=["SKU"])

    # ROZWIĄZANIE BLOCKERA: Deduplikacja po unikalnym identyfikatorze, a nie po całym wierszu
    df.drop_duplicates(subset=["SKU"], keep="last", inplace=True)

    print(f"Po oczyszczeniu zostało {len(df)} unikalnych produktów.")
    return df


# ==========================================
# 3. WEKTORYZACJA (AI GATEWAY) Z LIMITAMI
# ==========================================
def get_embeddings_batch(texts_batch):
    headers = {"api-key": UGOTIT_API_KEY, "Content-Type": "application/json"}
    payload = {"input": texts_batch}

    max_retries = 3
    for attempt in range(max_retries):
        response = requests.post(UGOTIT_URL, headers=headers, json=payload)

        if response.status_code == 200:
            data = response.json()
            # Wyciągamy wektory w odpowiedniej kolejności
            embeddings = [
                item["embedding"]
                for item in sorted(data["data"], key=lambda x: x["index"])
            ]
            return embeddings
        elif response.status_code == 429:
            wait_time = (attempt + 1) * 10
            print(
                f"Limit API (429)! Czekam {wait_time}s i ponawiam (próba {attempt + 1}/{max_retries})..."
            )
            time.sleep(wait_time)
        else:
            print(f"Błąd API: {response.status_code} - {response.text}")
            response.raise_for_status()

    raise Exception("Nie udało się pobrać embeddingów po maksymalnej liczbie prób.")


# ==========================================
# 4. GŁÓWNY PIPELINE (ETL)
# ==========================================
def process_and_import():
    setup_database()
    df = load_and_clean_data()

    # Tworzymy pełny tekst do wektoryzacji dla każdego produktu (kontekst dla RAG)
    # Zmień nazwy kolumn poniżej na te, które faktycznie masz w CSV.
    # Używamy fillna('') żeby nie skonkatenować słowa "nan".
    df["text_to_embed"] = (
        "Kategoria: "
        + df.get("Kategoria", "")
        + ". "
        + "Nazwa: "
        + df.get("Nazwa", "")
        + ". "
        + "Parametry: "
        + df.get("Parametry", "")
        + ". "
        + "Opis: "
        + df.get("Opis", "")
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

    # Iteracja po paczkach (batchach)
    for i in range(0, total_products, BATCH_SIZE_API):
        batch_df = df.iloc[i : i + BATCH_SIZE_API]
        texts = batch_df["text_to_embed"].tolist()

        print(f"Wektoryzacja paczki {i} - {i + len(texts)} z {total_products}...")

        # Pobieranie wektorów z API (batch mode)
        embeddings = get_embeddings_batch(texts)

        # Oczekujemy, by nie przekroczyć limitu 30 req/min
        time.sleep(SLEEP_TIME_BETWEEN_REQUESTS)

        # Kompletowanie danych dla paczki do bazy
        for idx, row in enumerate(batch_df.itertuples()):
            # Pobranie czystej ceny bez waluty
            cena_str = (
                str(getattr(row, "Cena", "0"))
                .replace(",", ".")
                .replace(" zł", "")
                .strip()
            )
            try:
                cena_float = float(cena_str) if cena_str else 0.0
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
                    embeddings[idx],  # <- Tutaj ląduje nasz wektor!
                )
            )

        # Zapis do bazy w mniejszych paczkach by uniknąć zapchania pamięci
        if len(records_to_insert) >= BATCH_SIZE_DB:
            print(f"Zapisywanie {len(records_to_insert)} rekordów do PostgreSQL...")
            execute_values(cur, query, records_to_insert)
            conn.commit()
            records_to_insert = []  # Wyczyszczenie bufora

    # Zapisz "resztkówki"
    if records_to_insert:
        print(
            f"Zapisywanie ostatnich {len(records_to_insert)} rekordów do PostgreSQL..."
        )
        execute_values(cur, query, records_to_insert)
        conn.commit()

    cur.close()
    conn.close()
    print("✅ PROCES IMPORTU I WEKTORYZACJI ZAKOŃCZONY SUKCESEM!")


if __name__ == "__main__":
    process_and_import()
