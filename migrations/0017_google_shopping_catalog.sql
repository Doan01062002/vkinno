-- 0017: Chuẩn hóa tên 9 sản phẩm, brand & ghi chú quà tặng phục vụ Google Shopping.
-- Giữ nguyên tuyệt đối cột products.slug để không mất thứ hạng SEO.

UPDATE products SET name = 'VKINNO Vệ sinh tấm pin mặt trời Solar Shield 5L đậm đặc', updated_at = datetime('now')
WHERE sku = 'VK-SOLAR-SHIELD-5L';

UPDATE products SET name = 'VKINNO Bình xịt rỗng phun sương 500ml nhựa PET có khóa', updated_at = datetime('now')
WHERE sku = 'VK-BOTTLE-SPRAY-500ML';

UPDATE products SET name = 'VKINNO Nước lau kính ClearWay GlassPro 5L dùng ngay không vệt', updated_at = datetime('now')
WHERE sku = 'VK-CLEARWAY-GLASSPRO-5L';

UPDATE products SET name = 'VKINNO Nước lau kính ClearWay GlassPro 500ml không vệt mờ', updated_at = datetime('now')
WHERE sku = 'VK-CLEARWAY-GLASSPRO-500ML';

UPDATE products SET name = 'VKINNO Tẩy cặn canxi nhà tắm Bossman 500ml không HCl/HF', updated_at = datetime('now')
WHERE sku = 'VK-BOSSMAN-DESCALER-500ML';

UPDATE products SET name = 'VKINNO Tẩy ố kính ô tô VisionX Clean 500ml sạch màng dầu', updated_at = datetime('now')
WHERE sku = 'VK-VISIONX-CLEAN-500ML';

UPDATE products SET name = 'VKINNO Nước rửa kính ô tô ClearWay 5L không Methanol', updated_at = datetime('now')
WHERE sku = 'VK-CLEARWAY-AUTO-5L';

UPDATE products SET name = 'VKINNO Tẩy dầu mỡ bếp từ & hút mùi 500ml không xút NaOH', updated_at = datetime('now')
WHERE sku = 'VK-DEGREASER-500ML';

UPDATE products SET name = 'VKINNO Combo tẩy cặn Bossman & tẩy dầu mỡ bếp 2x500ml', updated_at = datetime('now')
WHERE sku = 'VK-COMBO-BOSSMAN-VKINNO-500ML';

-- Chuẩn hóa brand về 'VKINNO' cho đồng bộ toàn bộ 9 SKU
UPDATE product_web_meta
SET brand = 'VKINNO',
    updated_at = datetime('now')
WHERE sku IN ('VK-CLEARWAY-GLASSPRO-5L', 'VK-BOSSMAN-DESCALER-500ML')
  AND brand IN ('ClearWay (by VKINNO)', 'BOSSMAN (by VKINNO)');

-- Chuyển ghi chú quà tặng bình xịt 500ml xuống short_description (tránh hạn chế hiển thị Google Shopping)
UPDATE product_web_meta
SET short_description = CASE
      WHEN lower(short_description) LIKE '%bình xịt%' THEN short_description
      WHEN trim(short_description) = '' THEN 'Tặng kèm bình xịt rỗng 500ml.'
      ELSE rtrim(short_description, '.') || '. Tặng kèm bình xịt rỗng 500ml.'
    END,
    updated_at = datetime('now')
WHERE sku = 'VK-SOLAR-SHIELD-5L';

-- Đảm bảo VK-CLEARWAY-GLASSPRO-5L cũng giữ ghi chú quà tặng trong short_description và gọn variant_label
UPDATE product_web_meta
SET short_description = CASE
      WHEN lower(short_description) LIKE '%bình xịt%' THEN short_description
      WHEN trim(short_description) = '' THEN 'Tặng kèm bình xịt rỗng 500ml.'
      ELSE rtrim(short_description, '.') || '. Tặng kèm bình xịt rỗng 500ml.'
    END,
    variant_label = CASE
      WHEN variant_label = 'Can 5L (Tặng bình xịt)' THEN 'Can 5L'
      ELSE variant_label
    END,
    updated_at = datetime('now')
WHERE sku = 'VK-CLEARWAY-GLASSPRO-5L';
