CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS products (
    sku VARCHAR(100) PRIMARY KEY,
    nazwa_wyswietlana_sklep_b2b TEXT,
    opis_produktu_producent TEXT,
    cena_katalogowa NUMERIC(10, 2),
    attributes JSONB,
    embedding vector(1536)
);

CREATE INDEX IF NOT EXISTS idx_products_attributes ON products USING GIN (attributes);
