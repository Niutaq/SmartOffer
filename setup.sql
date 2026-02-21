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

CREATE OR REPLACE FUNCTION match_products(query_embedding vector(1536), match_limit int DEFAULT 5)
RETURNS TABLE (
    sku varchar,
    nazwa text,
    opis text,
    cena numeric,
    podobienstwo float
) LANGUAGE plpgsql AS $$
BEGIN
    RETURN QUERY
    SELECT
        p.sku,
        p.nazwa_wyswietlana_sklep_b2b AS nazwa,
        p.opis_produktu_producent AS opis,
        p.cena_katalogowa AS cena,
        1 - (p.embedding <=> query_embedding) AS podobienstwo
    FROM products p
    WHERE p.embedding IS NOT NULL
    ORDER BY p.embedding <=> query_embedding
    LIMIT match_limit;
END;
$$;