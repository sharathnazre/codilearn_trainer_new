import JSZip from 'jszip';

export function parseCsvText(text: string): Array<Record<string, string>> {
  const clean = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell !== '')) rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  const out: Array<Record<string, string>> = [];

  for (let r = 1; r < rows.length; r++) {
    const obj: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      const v = rows[r][idx] ?? '';
      if (v) hasValue = true;
      obj[h] = v;
    });
    if (hasValue) out.push(obj);
  }
  return out;
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[0-9]/g, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

export async function parseXlsxFile(file: File): Promise<Array<Record<string, string>>> {
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);

  // Load shared strings if present
  const sharedStrings: string[] = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const xml = await ssFile.async('string');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const siList = Array.from(doc.getElementsByTagName('si'));
    for (const si of siList) {
      const texts = Array.from(si.getElementsByTagName('t')).map((t) => t.textContent || '');
      sharedStrings.push(texts.join(''));
    }
  }

  // Locate first worksheet
  const sheetFiles = Object.keys(zip.files)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort();
  if (sheetFiles.length === 0) {
    throw new Error('No worksheet found inside this Excel (.xlsx) file.');
  }

  const sheetXml = await zip.file(sheetFiles[0])!.async('string');
  const sheetDoc = new DOMParser().parseFromString(sheetXml, 'application/xml');
  const rowNodes = Array.from(sheetDoc.getElementsByTagName('row'));
  const matrix: string[][] = [];

  for (const rowNode of rowNodes) {
    const cells = Array.from(rowNode.getElementsByTagName('c'));
    const rowArr: string[] = [];
    for (const cell of cells) {
      const ref = cell.getAttribute('r') || '';
      const colIdx = ref ? colRefToIndex(ref) : rowArr.length;
      const type = cell.getAttribute('t');
      let val = '';

      if (type === 's') {
        const vNode = cell.getElementsByTagName('v')[0];
        const idx = vNode ? Number(vNode.textContent) : -1;
        val = idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
      } else if (type === 'inlineStr') {
        const tNode = cell.getElementsByTagName('t')[0];
        val = tNode?.textContent || '';
      } else {
        const vNode = cell.getElementsByTagName('v')[0];
        val = vNode?.textContent || '';
      }

      while (rowArr.length <= colIdx) rowArr.push('');
      rowArr[colIdx] = val.trim();
    }
    if (rowArr.some((v) => v !== '')) matrix.push(rowArr);
  }

  if (matrix.length < 2) return [];
  const headers = matrix[0].map((h) => h.trim());
  const records: Array<Record<string, string>> = [];

  for (let r = 1; r < matrix.length; r++) {
    const rec: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      if (!h) return;
      const val = (matrix[r][idx] ?? '').trim();
      if (val) hasValue = true;
      rec[h] = val;
    });
    if (hasValue) records.push(rec);
  }

  return records;
}

export async function parseSpreadsheetFile(file: File): Promise<Array<Record<string, string>>> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx')) {
    return parseXlsxFile(file);
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    const text = await file.text();
    return parseCsvText(text);
  }
  throw new Error('Please upload an Excel (.xlsx) or CSV (.csv) file.');
}

export function downloadCsvTemplate(filename: string, headers: string[], sampleRows: string[][]): void {
  const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [headers.map(esc).join(','), ...sampleRows.map((row) => row.map(esc).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
