-- 0013: Metadata trang sản phẩm mở rộng, chuyển hướng slug khi sửa SP & trạng thái đã đọc Thông báo quản trị.
-- Thiết kế bảng độc lập (không ALTER TABLE products / FK tới bảng ở 0003) để giữ tương thích test nâng cấp 0002 -> 0003.

CREATE TABLE IF NOT EXISTS product_web_meta (
  sku TEXT PRIMARY KEY,
  brand TEXT NOT NULL DEFAULT 'VKINNO',
  short_description TEXT NOT NULL DEFAULT '',
  dwell_time_note TEXT NOT NULL DEFAULT '',
  prohibited_surfaces TEXT NOT NULL DEFAULT '',
  safety_notes TEXT NOT NULL DEFAULT '',
  volume_ml INTEGER NOT NULL DEFAULT 0 CHECK (volume_ml >= 0),
  seo_title TEXT NOT NULL DEFAULT '',
  meta_description TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS product_slug_redirects (
  old_slug TEXT PRIMARY KEY,
  sku TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_product_slug_redirects_sku ON product_slug_redirects(sku);

CREATE TABLE IF NOT EXISTS admin_notification_reads (
  user_id INTEGER NOT NULL,
  notif_key TEXT NOT NULL,
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, notif_key)
);
CREATE INDEX IF NOT EXISTS idx_admin_notif_reads_user ON admin_notification_reads(user_id, read_at DESC);

INSERT OR IGNORE INTO product_web_meta (
  sku, brand, short_description, dwell_time_note, prohibited_surfaces, safety_notes, volume_ml
) VALUES
  (
    'VK-SOLAR-SHIELD-5L',
    'VKINNO',
    'Dung dịch đậm đặc pha 1:20–1:30, pH trung tính 6.8–7.5 bảo vệ màng ARC & khung nhôm Anodized.',
    'Thời gian chờ ngấm khuyến nghị: 3–5 phút sau khi phun dung dịch pha loãng để làm mềm màng rêu mốc và phân chim (không để dung dịch tự khô dưới nắng gắt).',
    'Không thi công trực tiếp lên tấm pin đang nóng gắt giữa trưa nắng (nguy cơ sốc nhiệt kính cường lực); không xịt trực tiếp vào đầu nối điện MC4 hở hoặc hộp đấu dây bị nứt vỡ.',
    'Dung dịch trung tính dịu nhẹ khi pha đúng hướng dẫn. Thực hiện vệ sinh pin vào sáng sớm hoặc chiều mát khi bề mặt tấm pin đã nguội (< 35°C). Tránh tiếp xúc trực tiếp với mắt.',
    5000
  ),
  (
    'VK-BOTTLE-SPRAY-500ML',
    'VKINNO',
    'Bình xịt rỗng nhựa PET nguyên sinh trắng đục, vòi cò súng kháng hóa chất pH 3–10.5 có khóa an toàn OFF.',
    'Sản phẩm là vỏ bình xịt rỗng hỗ trợ chiết rót. Thời gian ủ phụ thuộc vào loại dung dịch VKINNO được pha vào bình.',
    'Không đựng nước sôi > 60°C, dung môi hữu cơ mạnh (Acetone, Xăng thơm, Thinner) hoặc axit vô cơ đậm đặc.',
    'Dán nhãn ghi rõ tên dung dịch sau khi sang chiết từ can 5L. Xoay đầu vòi về nấc OFF sau khi sử dụng và để xa tầm tay trẻ em.',
    500
  ),
  (
    'VK-CLEARWAY-GLASSPRO-5L',
    'ClearWay (by VKINNO)',
    'Can 5L dùng ngay không cần pha, tặng kèm bình xịt rỗng 500ml. Bay hơi nhanh 10–15 giây, không mùi Amoniac.',
    'Dung dịch lau kính hàng ngày tác động nhanh sau 10–20 giây xịt. Với vách kính nhà tắm đã đóng cặn canxi trắng dày lâu năm, hãy dùng chai Bossman ủ 5–15 phút trước rồi dùng ClearWay lau bóng định kỳ.',
    'Không xịt trực tiếp lên màn hình điện tử chưa phủ kính cường lực hoặc mạch điện đang hở (hãy xịt ra khăn Microfiber ẩm trước khi lau).',
    'An toàn cho bề mặt kính khuyến nghị khi dùng đúng hướng dẫn. Không được uống; nếu bắn vào mắt hãy rửa kỹ dưới vòi nước sạch.',
    5000
  ),
  (
    'VK-CLEARWAY-GLASSPRO-500ML',
    'VKINNO',
    'Chai xịt lau kính dùng ngay, nền nước Deion không Amoniac, không Methanol, khô trong suốt không vệt.',
    'Dùng trực tiếp hàng ngày: xịt và lau ngay sau 10–20 giây bằng khăn Microfiber sạch để giữ mặt gương, kính bàn trà và cửa sổ sáng trong.',
    'Không xịt trực tiếp vào tivi/màn hình LCD không có lớp kính bảo vệ (nên xịt ra khăn mềm trước khi lau).',
    'Dịu nhẹ khi lau dọn hàng ngày theo đúng hướng dẫn. Xoay khóa vòi về OFF sau khi dùng và để xa tầm tay trẻ nhỏ.',
    500
  ),
  (
    'VK-BOSSMAN-DESCALER-500ML',
    'BOSSMAN (by VKINNO)',
    'Acid hữu cơ dịu nhẹ không HCl/HF: xịt, ủ 5–15 phút làm mềm cặn vôi vách kính nhà tắm & sen vòi mạ Chrome.',
    'Thời gian ủ chuẩn hóa học: Xịt phủ đều lên bề mặt khô và ủ 5–15 phút để acid hữu cơ làm mềm chân cặn khoáng (với sen vòi mạ Chrome chỉ ủ 3–5 phút rồi cọ mềm và xả sạch nước ngay, không ngâm qua đêm).',
    'KHÔNG dùng trên đá tự nhiên chứa canxi (đá cẩm thạch Marble, đá vôi Terrazzo, đá Granite đen nhuộm), nhôm thô chưa Anodized, đồng thau trần hoặc lớp mạ kim loại giả đã bong tróc sẵn.',
    'Nên đeo găng tay cao su khi vệ sinh diện rộng để tránh khô da tay. Tuyệt đối không pha trộn chung với nước tẩy Javel (Clo) hoặc hóa chất kiềm khác. Tránh bắn vào mắt.',
    500
  ),
  (
    'VK-VISIONX-CLEAN-500ML',
    'VKINNO',
    'Acid hữu cơ kép không HF, xử lý đốm ố nước mưa, cầu vồng kính lái và màng dầu khói xe.',
    'Thời gian ủ kiểm soát trên kính xe: Xịt ra mút mềm, thoa đều từng vùng nhỏ (40×40cm) và ủ 2–5 phút rồi lau/xả sạch nước ngay trước khi chuyển sang vùng tiếp theo.',
    'KHÔNG dùng trên gương chiếu hậu ngoài có lớp phủ chống chói xanh/sấy điện nhạy cảm, kính đã bị cháy axit HF từ trước, hoặc kính đang nóng ngoài nắng.',
    'Chỉ thi công trong bóng râm khi mặt kính ô tô đã nguội mát. Đeo găng tay khi thao tác, tuyệt đối không để dung dịch tự khô trên kính dưới trời nắng.',
    500
  ),
  (
    'VK-CLEARWAY-AUTO-5L',
    'VKINNO',
    'Nền nước Deion không Methanol đổ thẳng bình gạt mưa ô tô, hạn chế tắc béc phun, gạt êm lưỡi cao su.',
    'Dung dịch đổ trực tiếp dùng ngay vào bình chứa nước rửa kính trong khoang máy ô tô — không cần pha thêm nước máy (pha nước máy sẽ đưa ion canxi gây tắc béc phun).',
    'Không châm nhầm vào bình nước làm mát động cơ (Coolant) hoặc bình dầu phanh trong khoang máy.',
    'Dung dịch pH trung tính an toàn cho sơn xe, nẹp cao su và kính lái khi dùng đúng hướng dẫn. Không được uống, để xa tầm tay trẻ em.',
    5000
  ),
  (
    'VK-DEGREASER-500ML',
    'VKINNO',
    'Bọt xịt kiềm dịu không xút tự do (No NaOH), làm mềm dầu mỡ két trên bếp từ & lưới nhôm hút mùi.',
    'Thời gian ủ chuẩn hóa học: Với mặt bếp từ hàng ngày chờ 1–3 phút; với lưới lọc máy hút mùi hoặc kiềng bếp két mỡ vàng lâu ngày hãy xịt phủ bọt và ủ 10–15 phút trước khi chà mềm và xả nước ấm.',
    'KHÔNG xịt lên mặt bếp từ/hồng ngoại khi đang còn nóng bỏng; tránh dùng trên đồ gỗ đánh vecni tự nhiên, bề mặt sơn nước tường nhà hoặc nhôm thô trang trí mỏng nhạy kiềm lâu hơn 15 phút.',
    'Đeo găng tay cao su khi vệ sinh lưới hút mùi hoặc xoong nồi nhiều dầu mỡ để bảo vệ lớp ẩm tự nhiên của da tay. Không trộn chung với dung dịch tẩy cặn gốc axit (như Bossman).',
    500
  ),
  (
    'VK-COMBO-BOSSMAN-VKINNO-500ML',
    'VKINNO',
    'Bộ đôi tiết kiệm gồm 01 Bossman tẩy cặn canxi 500ml + 01 Tẩy dầu mỡ VKINNO 500ml.',
    'Thời gian ủ chuẩn 5–15 phút cho cả 2 khu vực: Xịt Bossman lên vách kính khô ủ 5–15 phút (sen vòi 3–5 phút); xịt Tẩy dầu mỡ lên lưới hút mùi ủ 10–15 phút rồi chà mềm và xả sạch nước.',
    'Không trộn chung 2 chai trên cùng một bề mặt cùng lúc; không dùng Bossman lên đá cẩm thạch Marble tự nhiên; không xịt Tẩy dầu mỡ khi mặt bếp từ đang nóng.',
    'LƯU Ý QUAN TRỌNG: Bossman mang tính axit hữu cơ, còn Tẩy dầu mỡ mang tính kiềm dịu — TUYỆT ĐỐI KHÔNG TRỘN LẪN 2 DUNG DỊCH VỚI NHAU. Dùng riêng từng chai cho đúng khu vực nhà tắm và nhà bếp.',
    1000
  );
