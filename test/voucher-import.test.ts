import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  detectCodeColumn,
  extractCodesFromRows,
  parseRawCodesText,
  pickDefaultSheetIndex,
} from '../src/admin/lib/voucherImport';

describe('voucherImport', () => {
  it('detects "Mã" column instead of STT column in 3-col and 2-col tables', () => {
    const rows3 = [
      ['STT', 'Loại', 'Mã'],
      [1, 'Tasker', 'BTVKI0001'],
      [2, 'Tasker', 'BTVKI0002'],
      [1001, 'Asker', 'BAVKI0001'],
    ];
    const det3 = detectCodeColumn(rows3);
    expect(det3.colIndex).toBe(2);
    expect(det3.hasHeader).toBe(true);
    expect(extractCodesFromRows(rows3)).toEqual(['BTVKI0001', 'BTVKI0002', 'BAVKI0001']);

    const rows2 = [
      ['STT', 'Mã'],
      [1, 'BTVKI0001'],
      [2, 'BTVKI0002'],
    ];
    expect(extractCodesFromRows(rows2)).toEqual(['BTVKI0001', 'BTVKI0002']);
  });

  it('detects alphanumeric voucher column even without header row and skips STT >= 1000', () => {
    const rowsNoHeader = [
      [999, 'Tasker', 'BTVKI0999'],
      [1000, 'Tasker', 'BTVKI1000'],
      [1001, 'Asker', 'BAVKI0001'],
    ];
    const det = detectCodeColumn(rowsNoHeader);
    expect(det.hasHeader).toBe(false);
    expect(det.colIndex).toBe(2);
    expect(extractCodesFromRows(rowsNoHeader)).toEqual(['BTVKI0999', 'BTVKI1000', 'BAVKI0001']);
  });

  it('extracts codes accurately from multi-column TSV/CSV pastes while preserving plain code lists', () => {
    const tsv = 'STT\tLoại\tMã\n1\tTasker\tBTVKI0001\n2\tAsker\tBAVKI0001';
    expect(parseRawCodesText(tsv)).toEqual(['BTVKI0001', 'BAVKI0001']);

    const csv = 'STT,Loại,Mã\n1,Tasker,btvki0001\n2,Asker,bavki0001';
    expect(parseRawCodesText(csv)).toEqual(['BTVKI0001', 'BAVKI0001']);

    const plainSingleLine = 'BTK001, BTK002, BTK003';
    expect(parseRawCodesText(plainSingleLine)).toEqual(['BTK001', 'BTK002', 'BTK003']);

    const plainWrapped = 'BTK001, BTK002\nBTK003, BTK004';
    expect(parseRawCodesText(plainWrapped)).toEqual(['BTK001', 'BTK002', 'BTK003', 'BTK004']);
  });

  it('matches Tasker / Asker sheets by campaign hint', () => {
    const sheets = ['Tất cả', 'Tasker', 'Asker'];
    expect(pickDefaultSheetIndex(sheets, 'bTaskee Tasker BTVKI')).toBe(1);
    expect(pickDefaultSheetIndex(sheets, 'bTaskee Asker BAVKI')).toBe(2);
    expect(pickDefaultSheetIndex(sheets, 'bTaskee liên kết chung')).toBe(0);
  });

  it('parses the real BTaskee_VKINNO_codes.xlsx workbook cleanly when present', () => {
    const xlsxPath =
      'C:/Users/vando/.gemini/antigravity/brain/6138ada2-8497-4d9a-ab17-64440641027c/.user_uploaded/media_1796011212768_63d003c2.xlsx';
    if (!fs.existsSync(xlsxPath)) return;
    const wb = XLSX.read(fs.readFileSync(xlsxPath), { type: 'buffer' });
    expect(wb.SheetNames).toEqual(['Tất cả', 'Tasker', 'Asker']);

    const allRows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['Tất cả'], { header: 1 });
    const allCodes = extractCodesFromRows(allRows);
    expect(allCodes).toHaveLength(2000);
    expect(allCodes[0]).toBe('BTVKI0001');
    expect(allCodes[1999]).toBe('BAVKI1000');

    const taskerRows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['Tasker'], { header: 1 });
    const taskerCodes = extractCodesFromRows(taskerRows);
    expect(taskerCodes).toHaveLength(1000);
    expect(taskerCodes[0]).toBe('BTVKI0001');
    expect(taskerCodes[999]).toBe('BTVKI1000');

    const askerRows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets['Asker'], { header: 1 });
    const askerCodes = extractCodesFromRows(askerRows);
    expect(askerCodes).toHaveLength(1000);
    expect(askerCodes[0]).toBe('BAVKI0001');
    expect(askerCodes[999]).toBe('BAVKI1000');
  });
});
