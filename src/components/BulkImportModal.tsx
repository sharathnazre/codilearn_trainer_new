import { useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import { downloadCsvTemplate, parseSpreadsheetFile } from '../lib/spreadsheet';

export interface ImportTemplateSpec {
  title: string;
  subtitle: string;
  templateFilename: string;
  headers: string[];
  requiredColumns: string[];
  uniqueKeyColumn?: string;
  sampleRows: string[][];
}

export interface ImportResultSummary {
  imported: number;
  skippedDuplicates?: number;
  errors?: Array<{ row: number; reason: string }>;
}

interface BulkImportModalProps {
  spec: ImportTemplateSpec;
  onClose: () => void;
  onConfirmImport: (rows: Array<Record<string, string>>) => Promise<ImportResultSummary>;
  extraHeaderSlot?: React.ReactNode;
}

export function BulkImportModal({ spec, onClose, onConfirmImport, extraHeaderSlot }: BulkImportModalProps) {
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [fileName, setFileName] = useState('');
  const [validationErrors, setValidationErrors] = useState<Array<{ row: number; reason: string }>>([]);
  const [parseError, setParseError] = useState('');
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ImportResultSummary | null>(null);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParseError('');
    setResult(null);
    setFileName(file.name);

    try {
      const parsed = await parseSpreadsheetFile(file);
      if (parsed.length === 0) {
        setParseError('No data rows found in file. Ensure headers are in Row 1 and data starts on Row 2.');
        setRows([]);
        return;
      }

      // Client-side validation & duplicate detection
      const errs: Array<{ row: number; reason: string }> = [];
      const seenKeys = new Set<string>();

      parsed.forEach((rec, idx) => {
        const missing: string[] = [];
        for (const reqCol of spec.requiredColumns) {
          const matchedKey = Object.keys(rec).find((k) => k.toLowerCase() === reqCol.toLowerCase());
          const val = matchedKey ? rec[matchedKey] : '';
          if (!String(val || '').trim()) missing.push(reqCol);
        }
        if (missing.length > 0) {
          errs.push({ row: idx + 1, reason: `Missing required field(s): ${missing.join(', ')}` });
        }

        if (spec.uniqueKeyColumn) {
          const matchedKey = Object.keys(rec).find((k) => k.toLowerCase() === spec.uniqueKeyColumn!.toLowerCase());
          const uVal = matchedKey ? String(rec[matchedKey] || '').trim().toLowerCase() : '';
          if (uVal) {
            if (seenKeys.has(uVal)) {
              errs.push({ row: idx + 1, reason: `Duplicate value in upload for ${spec.uniqueKeyColumn}: "${uVal}"` });
            }
            seenKeys.add(uVal);
          }
        }
      });

      setRows(parsed);
      setValidationErrors(errs);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse file');
      setRows([]);
    }
  }

  async function handleConfirm() {
    if (rows.length === 0) return;
    setImporting(true);
    try {
      const res = await onConfirmImport(rows);
      setResult(res);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImporting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-orange-50 border border-orange-200 text-orange-600 flex items-center justify-center">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">{spec.title}</h3>
              <p className="text-xs text-slate-500">{spec.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {/* Step 1 & 2: Download Template & Upload */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Step 1 · Template</div>
              <p className="text-xs text-slate-600">
                Download the structured template ({spec.headers.join(' · ')}). Opens directly in Microsoft Excel.
              </p>
              <button
                type="button"
                onClick={() => downloadCsvTemplate(spec.templateFilename, spec.headers, spec.sampleRows)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-blue-600" />
                Download Template
              </button>
            </div>

            <div className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500">Step 2 · Upload .xlsx or .csv</div>
              <p className="text-xs text-slate-600">
                Required columns: <span className="font-semibold text-slate-800">{spec.requiredColumns.join(', ')}</span>
              </p>
              <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap">
                <Upload className="w-3.5 h-3.5" />
                {fileName ? `Replace File (${fileName})` : 'Choose Excel / CSV File'}
                <input type="file" accept=".xlsx,.csv" onChange={handleFileChange} className="hidden" />
              </label>
            </div>
          </div>

          {extraHeaderSlot}

          {parseError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{parseError}</span>
            </div>
          )}

          {/* Step 3, 4, 5: Preview & Validation Errors */}
          {rows.length > 0 && !result && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-700 tabular-nums">
                  Previewing {rows.length} row(s) from <span className="text-slate-900">{fileName}</span>
                </div>
                {validationErrors.length > 0 ? (
                  <span className="text-xs font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-md">
                    {validationErrors.length} pre-check warning(s)
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-md">
                    All rows passed pre-check validation
                  </span>
                )}
              </div>

              {validationErrors.length > 0 && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-1 max-h-36 overflow-y-auto">
                  <div className="text-xs font-bold text-amber-900">Row-wise Validation Findings:</div>
                  {validationErrors.map((err, i) => (
                    <div key={i} className="text-xs text-amber-800 tabular-nums">
                      Row {err.row}: {err.reason}
                    </div>
                  ))}
                </div>
              )}

              <div className="border border-slate-200 rounded-lg overflow-x-auto max-h-64">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 font-semibold text-slate-500">#</th>
                      {Object.keys(rows[0]).map((h) => (
                        <th key={h} className="px-3 py-2 font-semibold text-slate-600 whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.slice(0, 25).map((r, idx) => {
                      const hasErr = validationErrors.some((e) => e.row === idx + 1);
                      return (
                        <tr key={idx} className={hasErr ? 'bg-amber-50/50' : 'hover:bg-slate-50'}>
                          <td className="px-3 py-2 text-slate-400 font-mono tabular-nums">{idx + 1}</td>
                          {Object.keys(rows[0]).map((h) => (
                            <td key={h} className="px-3 py-2 text-slate-700 whitespace-nowrap max-w-[200px] truncate">
                              {r[h] || '—'}
                            </td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length > 25 && (
                  <div className="px-3 py-2 bg-slate-50 border-t border-slate-200 text-xs text-slate-500">
                    Showing first 25 of {rows.length} rows.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Step 7: Import Summary */}
          {result && (
            <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/70 space-y-3">
              <div className="flex items-center gap-2 text-emerald-800 font-bold text-sm">
                <CheckCircle2 className="w-4 h-4" />
                Import Completed
              </div>
              <div className="text-xs text-slate-700 tabular-nums">
                Successfully imported <span className="font-bold text-emerald-800">{result.imported}</span> record(s).
                {result.errors && result.errors.length > 0 && (
                  <span className="ml-2 text-amber-800 font-semibold">
                    {result.errors.length} row(s) skipped due to validation/duplicate errors.
                  </span>
                )}
              </div>
              {result.errors && result.errors.length > 0 && (
                <div className="bg-white border border-amber-200 rounded-lg p-3 max-h-40 overflow-y-auto space-y-1">
                  {result.errors.map((err, i) => (
                    <div key={i} className="text-xs text-amber-800 tabular-nums">
                      Row {err.row}: {err.reason}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            {result ? 'Done' : 'Cancel'}
          </button>
          {!result && (
            <button
              type="button"
              disabled={rows.length === 0 || importing}
              onClick={handleConfirm}
              className="px-4 py-2 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-semibold whitespace-nowrap"
            >
              {importing ? 'Importing...' : `Confirm Import (${rows.length})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
