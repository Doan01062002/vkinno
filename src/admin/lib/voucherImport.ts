/**
 * Bộ phân tích file Excel / CSV / TXT và text dán cho tính năng nhập mã E-Voucher.
 * Tự nhận diện đúng cột "Mã / Code" thay vì mặc định cột A (tránh đọc nhầm cột STT).
 */

const VOUCHER_CODE_LIKE_RE = /^[A-Z0-9_-]{4,50}$/;

const CODE_HEADER_RE =
  /^(code|ma|ma[_-]?(?:voucher|e-?voucher|uu[_-]?dai|giam[_-]?gia|khuyen[_-]?mai|km)|voucher([_-]?code)?|e-?voucher|gift[_-]?code|promo([_-]?code)?)$/;

const NON_CODE_HEADER_RE =
  /^(stt|no|so[_-]?thu[_-]?tu|loai|nhom|group|type|category|doi[_-]?tuong|ghi[_-]?chu|note|ten|name|mo[_-]?ta|desc|description)$/;

export interface DetectedColumnOption {
  index: number;
  label: string;
}

export interface SheetColumnDetection {
  colIndex: number;
  hasHeader: boolean;
  columns: DetectedColumnOption[];
}

function normalizeHeader(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[\s]+/g, '_');
}

export function isCodeHeaderCell(raw: unknown): boolean {
  const n = normalizeHeader(raw);
  return n.length > 0 && CODE_HEADER_RE.test(n);
}

function isNonCodeHeaderCell(raw: unknown): boolean {
  const n = normalizeHeader(raw);
  return n.length > 0 && NON_CODE_HEADER_RE.test(n);
}

function colLetter(index: number): string {
  let n = index;
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

function scoreCellAsVoucher(raw: unknown): number {
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  const upper = s.toUpperCase();
  if (!VOUCHER_CODE_LIKE_RE.test(upper)) {
    return -3;
  }
  const hasLetter = /[A-Z]/.test(upper);
  const hasDigit = /[0-9]/.test(upper);
  if (hasLetter && hasDigit) return 5;
  if (hasLetter && upper.length >= 6) return 3;
  if (hasLetter) return 2;
  // Chuỗi toàn số (như STT >= 1000) rất ít khi là mã voucher khi đứng cạnh cột mã chữ+số
  return -2;
}

function findNonEmptyRows(rows: unknown[][]): unknown[][] {
  return rows.filter((r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim() !== ''));
}

/**
 * Nhận diện hàng tiêu đề, cột chứa mã mặc định và danh sách cột cho giao diện chọn.
 */
export function detectCodeColumn(rawRows: unknown[][]): SheetColumnDetection {
  const rows = findNonEmptyRows(rawRows);
  if (rows.length === 0) {
    return { colIndex: 0, hasHeader: false, columns: [] };
  }

  const maxCols = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const firstRow = rows[0] ?? [];

  let headerCodeCol = -1;
  let anyKnownHeader = false;
  for (let c = 0; c < maxCols; c++) {
    if (isCodeHeaderCell(firstRow[c])) {
      if (headerCodeCol === -1) headerCodeCol = c;
      anyKnownHeader = true;
    } else if (isNonCodeHeaderCell(firstRow[c])) {
      anyKnownHeader = true;
    }
  }

  // Nếu dòng 0 không chứa cell nào giống mã nhưng dòng 1 có, xem dòng 0 là header
  const firstRowHasCode = firstRow.some((cell) => scoreCellAsVoucher(cell) >= 3);
  const secondRowHasCode = (rows[1] ?? []).some((cell) => scoreCellAsVoucher(cell) >= 3);
  const hasHeader = anyKnownHeader || (!firstRowHasCode && secondRowHasCode);

  const sampleRows = rows.slice(hasHeader ? 1 : 0, hasHeader ? 26 : 25);
  let bestCol = headerCodeCol >= 0 ? headerCodeCol : 0;

  if (headerCodeCol === -1) {
    let bestScore = -Infinity;
    for (let c = 0; c < maxCols; c++) {
      let score = 0;
      let nonEmpty = 0;
      for (const r of sampleRows) {
        const cell = String(r[c] ?? '').trim();
        if (!cell) continue;
        nonEmpty++;
        score += scoreCellAsVoucher(cell);
      }
      if (nonEmpty === 0) continue;
      if (score > bestScore) {
        bestScore = score;
        bestCol = c;
      }
    }
  }

  const columns: DetectedColumnOption[] = [];
  for (let c = 0; c < maxCols; c++) {
    const headerLabel = hasHeader ? String(firstRow[c] ?? '').trim() : '';
    const sampleCell = String((sampleRows[0] ?? [])[c] ?? '').trim();
    const detail = headerLabel || (sampleCell ? `VD: ${sampleCell.slice(0, 20)}` : 'Trống');
    columns.push({
      index: c,
      label: `Cột ${colLetter(c)} — ${detail}`,
    });
  }

  return { colIndex: bestCol, hasHeader, columns };
}

/**
 * Trích xuất danh sách mã từ 1 cột của bảng 2D (tự bỏ dòng tiêu đề nếu có).
 */
export function extractCodesFromRows(
  rawRows: unknown[][],
  colIndex?: number,
  hasHeader?: boolean,
): string[] {
  const rows = findNonEmptyRows(rawRows);
  if (rows.length === 0) return [];

  const detected = detectCodeColumn(rows);
  const targetCol = colIndex ?? detected.colIndex;
  const skipFirst = hasHeader ?? detected.hasHeader;

  const out: string[] = [];
  rows.forEach((row, idx) => {
    if (idx === 0 && skipFirst) return;
    const raw = String(row[targetCol] ?? '').trim();
    if (!raw) return;
    if (idx === 0 && isCodeHeaderCell(raw)) return;
    out.push(raw.toUpperCase());
  });
  return out;
}

/**
 * Chọn sheet mặc định phù hợp với tên/prefix chiến dịch (VD: Tasker / Asker), mặc định sheet 0.
 */
export function pickDefaultSheetIndex(sheetNames: string[], campaignHint = ''): number {
  if (sheetNames.length <= 1) return 0;
  const hint = normalizeHeader(campaignHint);
  const words = (s: string) => normalizeHeader(s).split(/[^a-z0-9]+/).filter(Boolean);
  if (/\btasker\b|btvk/.test(hint)) {
    const idx = sheetNames.findIndex((s) => words(s).includes('tasker'));
    if (idx >= 0) return idx;
  }
  if (/\basker\b|bavk/.test(hint)) {
    const idx = sheetNames.findIndex((s) => words(s).includes('asker'));
    if (idx >= 0) return idx;
  }
  return 0;
}

function splitCsvLine(line: string, delim: ',' | ';' | '\t'): string[] {
  if (delim === '\t') {
    return line.split('\t').map((s) => s.trim());
  }
  // Xử lý dấu ngoặc kép CSV cơ bản
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delim && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/**
 * Phân tích văn bản dán trực tiếp hoặc nội dung CSV/TXT:
 * - Nếu là bảng nhiều cột (TSV copy từ Excel hoặc CSV kiểu STT,Loại,Mã): trích đúng cột Mã.
 * - Nếu là danh sách mã đơn thuần (mỗi dòng 1 mã hoặc cách nhau dấu phẩy): lấy tất cả mã.
 */
export function parseRawCodesText(raw: string): string[] {
  const clean = String(raw || '').replace(/^\uFEFF/, '');
  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  if (lines.length >= 2) {
    for (const delim of ['\t', ';', ','] as const) {
      const sample = lines.slice(0, 10).map((l) => splitCsvLine(l, delim));
      const firstLen = sample[0].length;
      if (firstLen >= 2 && sample.every((r) => r.length === firstLen)) {
        const allRows = lines.map((l) => splitCsvLine(l, delim));
        const hasKnownHdr = allRows[0].some((c) => isCodeHeaderCell(c) || isNonCodeHeaderCell(c));
        const someColNotCodes = Array.from({ length: firstLen }, (_, col) =>
          allRows
            .slice(hasKnownHdr ? 1 : 0, 11)
            .some((r) => String(r[col] ?? '').trim() !== '' && scoreCellAsVoucher(r[col]) < 2),
        ).some(Boolean);

        if (hasKnownHdr || someColNotCodes || delim === '\t') {
          return extractCodesFromRows(allRows);
        }
      }
    }
  }

  const tokens = clean
    .split(/[\r\n,;\t]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  if (tokens.length > 1 && isCodeHeaderCell(tokens[0])) {
    tokens.shift();
  }
  return tokens;
}
