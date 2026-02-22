import json
import os
import time

import pandas as pd
import psycopg2
import requests
from dotenv import load_dotenv
from psycopg2.extras import execute_values

load_dotenv()

DB_USER = os.getenv("DB_USER")
DB_PASS = os.getenv("DB_PASS")
DB_NAME = os.getenv("DB_NAME")
DB_HOST = os.getenv("DB_HOST", "127.0.0.1")
DB_PORT = os.getenv("DB_PORT", "5432")

API_KEY = os.getenv("AI_GATEWAY_KEY")
AI_URL = "https://ai-gateway.ugotit.pl/openai/deployments/text-embedding-3-small/embeddings?api-version=2024-02-15-preview"
HEADERS = {"api-key": API_KEY, "Content-Type": "application/json"}

AWS_KEY = os.getenv("AWS_ACCESS_KEY_ID")
AWS_SECRET = os.getenv("AWS_SECRET_ACCESS_KEY")
S3_BUCKET = os.getenv("S3_BUCKET")
FILE_KEY = os.getenv("CSV_FILE_KEY")


def process_and_vectorize():
    s3_uri = f"s3://{S3_BUCKET}/{FILE_KEY}"
    print(f"Pobieranie danych z S3: {s3_uri}")

    # Wczytujemy CAŁY PLIK z S3, używając TABULACJI i pomijając ewentualne uszkodzone wiersze
    df = pd.read_csv(
        s3_uri,
        sep="\t",
        low_memory=False,
        on_bad_lines="skip",
        storage_options={"key": AWS_KEY, "secret": AWS_SECRET},
    )

    print(f"Wczytano {len(df)} wierszy. Rozpoczynam wektoryzację CAŁEJ BAZY...")

    conn = psycopg2.connect(
        dbname=DB_NAME, user=DB_USER, password=DB_PASS, host=DB_HOST, port=DB_PORT
    )
    cur = conn.cursor()

    batch_size = 50

    for i in range(0, len(df), batch_size):
        batch = df.iloc[i : i + batch_size]
        texts_to_embed = []
        records_to_insert = []

        for _, row in batch.iterrows():
            sku = str(row.get("_sku", ""))
            nazwa = str(row.get("nazwa_wyswietlana_sklep_b2b", ""))
            opis = str(row.get("opis_produktu_producent", ""))
            cena = row.get("cena_katalogowa", 0.0)

            # Pobieramy kluczowe dane do zbudowania mądrego zdania dla AI
            kategoria = str(row.get("_categories", "Brak kategorii"))
            kolor = str(row.get("kolor", "Brak informacji"))

            attrs = {}
            # Pakujemy całą resztę parametrów do słownika, omijając te, które już wyciągnęliśmy
            for col in batch.columns:
                if col not in [
                    "_sku",
                    "nazwa_wyswietlana_sklep_b2b",
                    "opis_produktu_producent",
                    "cena_katalogowa",
                    "_categories",
                    "kolor",
                ]:
                    val = row.get(col)
                    if pd.notna(val):
                        attrs[col] = val

            # TWORZENIE INTELIGENTNEGO PROMPTU DLA MODELU WEKTOROWEGO
            text_for_ai = f"Kategoria: {kategoria}. Nazwa produktu: {nazwa}. Cena brutto: {cena} PLN. Kolor: {kolor}. Opis: {opis}. "

            # Doklejamy resztę parametrów jako czytelny tekst, a nie format JSON
            parametry_tekst = ", ".join([f"{k}: {v}" for k, v in attrs.items()])
            text_for_ai += f"Pozostałe cechy: {parametry_tekst}"

            # Ucinamy do 12000 znaków, żeby złapać wszystko, ale nie wywalić błędu tokenów OpenAI
            texts_to_embed.append(text_for_ai[:12000])

            # Do bazy zapisujemy surowe dane
            records_to_insert.append((sku, nazwa, opis, cena, json.dumps(attrs)))

        # Wysłanie paczki do modelu AI Gateway
        response = requests.post(
            AI_URL, headers=HEADERS, json={"input": texts_to_embed}
        )

        if response.status_code == 200:
            data = response.json()
            embeddings = [item["embedding"] for item in data["data"]]

            final_records = [
                (*rec, embeddings[idx]) for idx, rec in enumerate(records_to_insert)
            ]

            insert_query = """
                INSERT INTO products (sku, nazwa_wyswietlana_sklep_b2b, opis_produktu_producent, cena_katalogowa, attributes, embedding)
                VALUES %s
                ON CONFLICT (sku) DO UPDATE SET
                    nazwa_wyswietlana_sklep_b2b = EXCLUDED.nazwa_wyswietlana_sklep_b2b,
                    opis_produktu_producent = EXCLUDED.opis_produktu_producent,
                    cena_katalogowa = EXCLUDED.cena_katalogowa,
                    attributes = EXCLUDED.attributes,
                    embedding = EXCLUDED.embedding;
            """
            execute_values(cur, insert_query, final_records)
            conn.commit()
            print(f"Zapisano paczkę od {i} do {i + len(batch)}")
        else:
            print(f"Błąd API Gateway: {response.text}")

        # Ominięcie limitu 30 zapytań na minutę w systemie ugotit.pl
        time.sleep(2.1)

    cur.close()
    conn.close()
    print("Zakończono import z S3 i wektoryzację CAŁEJ bazy!")


if __name__ == "__main__":
    process_and_vectorize()
