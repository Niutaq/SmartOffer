UPDATE public.products
SET dane_zarzadu = CASE sku
  WHEN 'FA-001' THEN 'DEMO-ZARZAD-FA001. Ten model chcemy sprzedać najszybciej.'
  WHEN 'KL-001' THEN 'DEMO-ZARZAD-KL001. Promować ten wariant przed wprowadzeniem następnego modelu.'
END
WHERE sku IN ('FA-001', 'KL-001') AND dane_zarzadu IS NULL;
