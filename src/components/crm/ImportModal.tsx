import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileSpreadsheet,
  LoaderCircle,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { importBatchRecords } from '../../lib/crm/db';
import {
  autoMapColumns,
  exportTemplate,
  importPayload,
  readWorkbookSheets,
  type WorkbookSheetResult,
} from '../../lib/crm/files';
import {
  brandFields,
  investorFields,
  money,
  type JsonValue,
} from '../../lib/crm/model';
import { Button, Modal } from './Common';

export function ImportModal({
  table,
  open,
  onClose,
}: {
  table: 'brands' | 'investors';
  open: boolean;
  onClose: () => void;
}) {
  const { access, data, refreshTables } = useCrm();
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState('');
  const [workbook, setWorkbook] = useState<WorkbookSheetResult | null>(null);
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState('');
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [combineNameWith, setCombineNameWith] = useState('');
  const [extraMapping, setExtraMapping] = useState<{ status: string; advisor: string }>({
    status: '',
    advisor: '',
  });
  const [defaultAdvisorId, setDefaultAdvisorId] = useState<string>(
    table === 'investors' ? access.uid : '',
  );
  const [mode, setMode] = useState<'skip' | 'update'>('skip');

  const fields = table === 'brands' ? brandFields : investorFields;
  const columns = useMemo(() => Object.keys(rows[0] ?? {}), [rows]);

  const validStageNames = useMemo(
    () =>
      data.stages
        .filter((s) => s.kind === (table === 'brands' ? 'brand' : 'investor'))
        .map((s) => s.name ?? '')
        .filter(Boolean),
    [data.stages, table],
  );

  function resolveAdvisorId(rawAdvisor: string): string | null {
    const q = rawAdvisor.trim().toLowerCase();
    if (!q) return null;
    const match = data.profiles.find((p) => {
      const uid = p.uid ?? p.id;
      return (
        uid.toLowerCase() === q ||
        (p.email ?? '').toLowerCase() === q ||
        (p.display_name ?? '').toLowerCase() === q ||
        (p.display_name ?? '').toLowerCase().includes(q)
      );
    });
    return match ? (match.uid ?? match.id) : null;
  }

  function loadSheetRows(wb: WorkbookSheetResult, sheetName: string) {
    const parsed = wb.readSheetByName(sheetName);
    if (!parsed.length) throw new Error('La hoja seleccionada está vacía o no tiene filas con datos.');
    if (parsed.length > 2000) {
      throw new Error('Dividí el archivo en lotes de hasta 2.000 filas.');
    }
    const cols = Object.keys(parsed[0] ?? {});
    const auto = autoMapColumns(cols, fields, table, parsed.slice(0, 30));
    setSelectedSheet(sheetName);
    setRows(parsed);
    setMapping(auto.mapping);
    setCombineNameWith(auto.combineNameWith);
    setExtraMapping(auto.extraMapping);
    return parsed.length;
  }

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const wb = await readWorkbookSheets(file);
      const defaultSheet = wb.sheetNames[0];
      const count = loadSheetRows(wb, defaultSheet);
      setWorkbook(wb);
      setSheetNames(wb.sheetNames);
      setFileName(file.name);
      toast.success(
        `Archivo leído (${count} filas). Revisá la asignación de columnas y las correcciones automáticas.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo leer el archivo.');
    } finally {
      setBusy(false);
    }
  }

  const validation = useMemo(
    () =>
      rows.map((r, i) => {
        try {
          const result = importPayload(r, fields, mapping, {
            combineNameWith,
            extraMapping,
            resolveAdvisorId,
            table,
            validStageNames,
          });
          return {
            row: i + 2,
            payload: result.payload,
            cleanedCount: result.cleanedChanges.length,
            error: '',
          };
        } catch (err) {
          return {
            row: i + 2,
            payload: null as Record<string, JsonValue> | null,
            cleanedCount: 0,
            error: err instanceof Error ? err.message : 'Fila inválida',
          };
        }
      }),
    [rows, fields, mapping, combineNameWith, extraMapping, data.profiles, table, validStageNames],
  );

  const importErrors = useMemo(
    () => validation.filter((v) => v.error),
    [validation],
  );

  const totalAutoCleaned = useMemo(
    () => validation.reduce((acc, item) => acc + item.cleanedCount, 0),
    [validation],
  );

  const mappedColumnsCount = useMemo(() => {
    const used = new Set<string>();
    Object.values(mapping).forEach((v) => {
      if (v) used.add(v);
    });
    if (combineNameWith) used.add(combineNameWith);
    if (extraMapping.status) used.add(extraMapping.status);
    if (extraMapping.advisor) used.add(extraMapping.advisor);
    return used.size;
  }, [mapping, combineNameWith, extraMapping]);

  const unmappedSpreadsheetCols = useMemo(() => {
    const used = new Set<string>([
      ...Object.values(mapping).filter(Boolean),
      ...(combineNameWith ? [combineNameWith] : []),
      ...(extraMapping.status ? [extraMapping.status] : []),
      ...(extraMapping.advisor ? [extraMapping.advisor] : []),
    ]);
    return columns.filter((c) => !used.has(c));
  }, [columns, mapping, combineNameWith, extraMapping]);

  const previewFields = useMemo(() => {
    const priorityKeys =
      table === 'investors'
        ? ['name', 'phone', 'whatsapp', 'email', 'city', 'province', 'capital', 'franchise_interests']
        : [
            'name',
            'sector',
            'first_contact',
            'owner',
            'prospected_by',
            'phone',
            'email',
            'total_stores',
            'instagram',
            'ig_followers',
            'qualifies',
            'contacted',
            'contact_status',
            'next_step',
          ];
    const selected = priorityKeys
      .map((k) => fields.find((f) => f.key === k))
      .filter((f): f is NonNullable<typeof f> => Boolean(f));
    const extras = fields.filter(
      (f) => !priorityKeys.includes(f.key) && Boolean(mapping[f.key]),
    );
    return [...selected, ...extras].slice(0, 12);
  }, [fields, mapping, table]);

  function resetAndClose() {
    if (busy) return;
    setFileName('');
    setWorkbook(null);
    setSheetNames([]);
    setSelectedSheet('');
    setRows([]);
    setMapping({});
    setCombineNameWith('');
    setExtraMapping({ status: '', advisor: '' });
    onClose();
  }

  async function runImport() {
    if (importErrors.length > 0 || rows.length === 0) return;
    setBusy(true);
    try {
      const validRows = validation.map((v) => v.payload!).filter(Boolean);
      const res = await importBatchRecords(access, table, validRows, mode, {
        defaultAdvisorId: table === 'investors' ? defaultAdvisorId || null : null,
      });
      await refreshTables([table, 'audit_logs']);
      toast.success(
        `Importación lista: ${res.inserted} nuevas, ${res.updated} actualizadas, ${res.skipped} omitidas.`,
      );
      setFileName('');
      setWorkbook(null);
      setSheetNames([]);
      setSelectedSheet('');
      setRows([]);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al importar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={resetAndClose}
      title={`Importar ${table === 'brands' ? 'marcas' : 'contactos / leads'}`}
      description="Subí un archivo CSV o Excel (.xlsx). Detectamos cada columna, corregimos datos mal ubicados y podés verificar la vista previa antes de guardar."
      maxWidth="max-w-5xl"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-md bg-secondary/60">
          <span className="text-xs text-muted-foreground">
            Acepta fechas <strong>AAAA-MM-DD</strong>, <strong>DD/MM/AAAA</strong> o seriales de Excel, números con moneda (`$`, `ARS`, `15k`) y reubica automáticamente mails o redes sociales en columnas equivocadas.
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              void exportTemplate(
                fields,
                table === 'brands' ? 'marcas' : 'leads_inversores',
                'xlsx',
              )
            }
          >
            <FileSpreadsheet size={14} />
            Descargar plantilla Excel
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept=".csv,.xlsx"
            className="field pt-1.5 flex-1 min-w-[240px]"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              void chooseFile(file);
            }}
          />
          {workbook && sheetNames.length > 1 && (
            <select
              aria-label="Hoja del Excel"
              className="field w-auto h-9 text-xs"
              value={selectedSheet}
              onChange={(e) => {
                try {
                  const count = loadSheetRows(workbook, e.target.value);
                  toast.success(`Hoja "${e.target.value}" cargada (${count} filas).`);
                } catch (err) {
                  toast.error(err instanceof Error ? err.message : 'La hoja seleccionada no tiene filas válidas.');
                }
              }}
            >
              {sheetNames.map((s) => (
                <option key={s} value={s}>
                  Hoja: {s}
                </option>
              ))}
            </select>
          )}
          {fileName && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const auto = autoMapColumns(columns, fields, table, rows.slice(0, 30));
                setMapping(auto.mapping);
                setCombineNameWith(auto.combineNameWith);
                setExtraMapping(auto.extraMapping);
                toast.success('Mapeo automático reaplicado.');
              }}
            >
              <Sparkles size={14} />
              Autodetectar columnas
            </Button>
          )}
        </div>

        {rows.length > 0 && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-secondary/40 px-3 py-2 rounded-md border">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold">
                  {rows.length} filas detectadas · {mappedColumnsCount} de {columns.length} columnas asignadas
                </span>
                {totalAutoCleaned > 0 && (
                  <span className="text-primary font-medium">
                    · {totalAutoCleaned} correcciones y reubicaciones automáticas aplicadas
                  </span>
                )}
                {unmappedSpreadsheetCols.length > 0 && (
                  <span className="text-muted-foreground">
                    Sin asignar: {unmappedSpreadsheetCols.slice(0, 4).join(', ')}
                    {unmappedSpreadsheetCols.length > 4
                      ? ` (+${unmappedSpreadsheetCols.length - 4})`
                      : ''}
                  </span>
                )}
              </div>
              <span className={importErrors.length ? 'text-primary font-semibold' : 'text-success font-semibold'}>
                {importErrors.length ? `${importErrors.length} filas con error` : 'Listo para importar'}
              </span>
            </div>

            {/* Mapeo de columnas */}
            <div className="space-y-3 border rounded-md p-3.5 max-h-72 overflow-y-auto bg-card">
              <p className="eyebrow">Asignación de columnas del archivo al CRM</p>

              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {fields.map((f) => {
                  const isMapped = Boolean(mapping[f.key]);
                  const isMissingReq = Boolean(f.required && !isMapped);
                  return (
                    <div
                      key={f.key}
                      className={`p-2 rounded border ${
                        isMissingReq
                          ? 'border-primary/60 bg-accent/30'
                          : isMapped
                            ? 'border-success/40 bg-secondary/20'
                            : 'border-border'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="field-label mb-0 text-xs">
                          {f.label}
                          {f.required ? ' *' : ''}
                        </label>
                        {isMapped ? (
                          <CheckCircle2 size={13} className="text-success shrink-0" />
                        ) : isMissingReq ? (
                          <AlertTriangle size={13} className="text-primary shrink-0" />
                        ) : null}
                      </div>
                      <select
                        className="field h-8 text-xs"
                        value={mapping[f.key] ?? ''}
                        onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value }))}
                      >
                        <option value="">(Omitir columna)</option>
                        {columns.map((col) => (
                          <option key={col} value={col}>
                            {col}
                          </option>
                        ))}
                      </select>

                      {f.key === 'name' && table === 'investors' && (
                        <div className="mt-2 pt-2 border-t border-dashed">
                          <label className="text-[11px] text-muted-foreground block mb-1">
                            Combinar con Apellido (si viene aparte):
                          </label>
                          <select
                            className="field h-7 text-[11px]"
                            value={combineNameWith}
                            onChange={(e) => setCombineNameWith(e.target.value)}
                          >
                            <option value="">No combinar (ya viene completo)</option>
                            {columns.map((col) => (
                              <option key={col} value={col}>
                                + {col}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Columna extra: Estado / Etapa */}
                <div className={`p-2 rounded border ${extraMapping.status ? 'border-success/40 bg-secondary/20' : 'border-border'}`}>
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <label className="field-label mb-0 text-xs">Estado / Etapa (opcional)</label>
                    {extraMapping.status && <CheckCircle2 size={13} className="text-success shrink-0" />}
                  </div>
                  <select
                    className="field h-8 text-xs"
                    value={extraMapping.status}
                    onChange={(e) => setExtraMapping((m) => ({ ...m, status: e.target.value }))}
                  >
                    <option value="">(Usar estado inicial)</option>
                    {columns.map((col) => (
                      <option key={col} value={col}>
                        {col}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Columna extra: Responsable (solo inversores/leads) */}
                {table === 'investors' && (
                  <div className={`p-2 rounded border ${extraMapping.advisor ? 'border-success/40 bg-secondary/20' : 'border-border'}`}>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label className="field-label mb-0 text-xs">Responsable en archivo (opcional)</label>
                      {extraMapping.advisor && <CheckCircle2 size={13} className="text-success shrink-0" />}
                    </div>
                    <select
                      className="field h-8 text-xs"
                      value={extraMapping.advisor}
                      onChange={(e) => setExtraMapping((m) => ({ ...m, advisor: e.target.value }))}
                    >
                      <option value="">(Usar responsable por defecto)</option>
                      {columns.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Vista previa de cómo quedan las columnas en el CRM */}
            <div className="space-y-2">
              <p className="eyebrow">Vista previa de columnas en el CRM (primeras 5 filas)</p>
              <div className="border rounded-md overflow-x-auto max-h-56">
                <table className="crm-table text-xs">
                  <thead>
                    <tr>
                      <th>Fila</th>
                      {previewFields.map((f) => (
                        <th key={f.key}>{f.label}</th>
                      ))}
                      {extraMapping.status && <th>Estado</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {validation.slice(0, 5).map((item) => {
                      const p = item.payload;
                      return (
                        <tr key={item.row} className={item.error ? 'bg-accent/40' : ''}>
                          <td className="font-mono text-muted-foreground">{item.row}</td>
                          {previewFields.map((f) => {
                            if (item.error) {
                              return (
                                <td key={f.key} className="text-primary">
                                  {f.required ? item.error : '—'}
                                </td>
                              );
                            }
                            const val = f.main
                              ? p?.[f.key]
                              : (p?.details as Record<string, JsonValue> | undefined)?.[f.key];
                            const display =
                              val === undefined || val === null || val === ''
                                ? '—'
                                : f.key === 'capital' || f.key === 'estimated_investment'
                                  ? money(Number(val))
                                  : String(val);
                            return (
                              <td key={f.key} className={f.key === 'name' ? 'font-semibold' : ''}>
                                {display}
                              </td>
                            );
                          })}
                          {extraMapping.status && (
                            <td>{String(p?.status ?? 'Nuevo interesado')}</td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {importErrors.length > 0 && (
              <div className="bg-accent text-primary text-xs p-3 rounded-md max-h-28 overflow-y-auto space-y-1">
                {importErrors.slice(0, 8).map((err) => (
                  <p key={err.row}>
                    Fila {err.row}: {err.error}
                  </p>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Modo de duplicados"
                  className="field w-auto h-9 text-xs"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as 'skip' | 'update')}
                >
                  <option value="skip">
                    {table === 'investors'
                      ? 'Omitir duplicados (nombre o email)'
                      : 'Omitir duplicados por nombre'}
                  </option>
                  <option value="update">
                    {table === 'investors'
                      ? 'Actualizar existentes (nombre o email)'
                      : 'Actualizar duplicados por nombre'}
                  </option>
                </select>

                {table === 'investors' && (
                  <select
                    aria-label="Propietario por defecto"
                    className="field w-auto h-9 text-xs"
                    value={defaultAdvisorId}
                    onChange={(e) => setDefaultAdvisorId(e.target.value)}
                  >
                    <option value="">Propietario por defecto: Sin asignar</option>
                    {data.profiles.map((p) => {
                      const uid = p.uid ?? p.id;
                      return (
                        <option key={uid} value={uid}>
                          Propietario: {p.display_name || p.email}
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>

              <div className="flex gap-2 ml-auto">
                <Button variant="outline" onClick={resetAndClose} disabled={busy}>
                  Cancelar
                </Button>
                <Button
                  onClick={() => void runImport()}
                  disabled={busy || importErrors.length > 0}
                >
                  {busy && <LoaderCircle size={15} className="animate-spin" />}
                  Confirmar importación ({rows.length})
                </Button>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
