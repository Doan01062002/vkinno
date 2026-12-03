-- Migration 0015: Product Variant Classification (Nhóm phân loại & Nhãn dung tích/quy cách)
-- Keeps each packaging SKU (500ml, 5L, Combo) as an independent inventory/BOM SKU
-- while linking related packaging options on the storefront & adding Admin variant fields.

ALTER TABLE product_web_meta ADD COLUMN variant_group TEXT NOT NULL DEFAULT '';
ALTER TABLE product_web_meta ADD COLUMN variant_label TEXT NOT NULL DEFAULT '';

-- Safe idempotent seed for initial catalog variant groups
UPDATE product_web_meta
SET variant_group = 'CLEARWAY-GLASSPRO',
    variant_label = 'Chai 500ml'
WHERE sku = 'VK-CLEARWAY-GLASSPRO-500ML' AND variant_group = '';

UPDATE product_web_meta
SET variant_group = 'CLEARWAY-GLASSPRO',
    variant_label = 'Can 5L (Tặng bình xịt)'
WHERE sku = 'VK-CLEARWAY-GLASSPRO-5L' AND variant_group = '';

UPDATE product_web_meta
SET variant_group = 'BOSSMAN-DEGREASER-SET',
    variant_label = 'Tẩy cặn canxi 500ml'
WHERE sku = 'VK-BOSSMAN-DESCALER-500ML' AND variant_group = '';

UPDATE product_web_meta
SET variant_group = 'BOSSMAN-DEGREASER-SET',
    variant_label = 'Tẩy dầu mỡ 500ml'
WHERE sku = 'VK-DEGREASER-500ML' AND variant_group = '';

UPDATE product_web_meta
SET variant_group = 'BOSSMAN-DEGREASER-SET',
    variant_label = 'Combo 2 chai (Tiết kiệm)'
WHERE sku = 'VK-COMBO-BOSSMAN-VKINNO-500ML' AND variant_group = '';
