import { useMemo, useState } from 'react';
import {
  Activity as ActivityIcon,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  HardDrive,
  LoaderCircle,
  RotateCcw,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { exportAuditSheet } from '../../lib/crm/files';
import { dateLabel, type RecordData } from '../../lib/crm/model';
import { Button, Empty, Modal, PageTitle, Pager, WorkspaceTabs } from './Common';

export const tableLabels: Record<string, string> = {
  brands: 'Marcas',
  investors: 'Inversores / Leads',
  notes: 'Notas internas',
  messages: 'Mensajes',
  message_attachments: 'Adjuntos de mensajes',
  contacts: 'Contactos',
  tasks: 'Tareas',
  opportunities: 'Oportunidades',
  calls: 'Llamadas',
  meetings: 'Reuniones',
  conversations: 'Conversaciones',
  stages: 'Etapas',
  brand_investors: 'Vinculación de inversores',
  profiles: 'Perfiles de usuario',
  authorized_users: 'Cuentas autorizadas',
  team_calendars: 'Calendarios del equipo',
  document_folders: 'Carpetas documentales',
  documents: 'Documentos',
  document_versions: 'Versiones documentales',
  automation_rules: 'Reglas de automatización',
  automation_alerts: 'Alertas automáticas',
  backup_schedules: 'Política de respaldos',
  backup_runs: 'Ejecuciones de respaldo',
};

const documentActionLabels: Record<string, string> = {
  UPLOAD: 'Carga inicial',
  NEW_VERSION: 'Nueva versión',
  UPDATE: 'Edición de ficha',
  PERMISSIONS: 'Cambio de permisos',
  DOWNLOAD: 'Descarga',
  PREVIEW: 'Vista previa',
  RESTORE_VERSION: 'Versión restaurada',
  ARCHIVE: 'Archivado',
  RESTORE_DOC: 'Restaurado',
  DELETE: 'Eliminación',
};

const ignoredDiffKeys = new Set([
  'updated_at',
  'created_at',
  'updated_by',
  'created_by',
  'member_emails',
]);

function formatBytes(bytes?: number | null): string {
  const n = Number(bytes || 0);
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function docLogDetail(log: RecordData): string {
  const rawDetails: unknown = log.details;
  if (typeof rawDetails === 'string' && rawDetails.trim()) return rawDetails;
  if (log.file_name) return String(log.file_name);
  return '';
}

function summarizeVal(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return s.length > 90 ? `${s.slice(0, 87)}…` : s;
  }
  const str = String(v);
  return str.length > 90 ? `${str.slice(0, 87)}…` : str;
}

function computeFieldDiffs(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): Array<{ field: string; before: string; after: string }> {
  const b = before ?? {};
  const a = after ?? {};
  const keys = Array.from(new Set([...Object.keys(b), ...Object.keys(a)])).filter(
    (k) => !ignoredDiffKeys.has(k),
  );
  const diffs: Array<{ field: string; before: string; after: string }> = [];
  for (const key of keys) {
    const prev = b[key];
    const next = a[key];
    if (JSON.stringify(prev ?? null) !== JSON.stringify(next ?? null)) {
      diffs.push({
        field: key,
        before: summarizeVal(prev),
        after: summarizeVal(next),
      });
    }
  }
  return diffs;
}

type AuditTab = 'general' | 'documents' | 'backups';

export function Activity({ recordId }: { recordId?: string }) {
  const {
    data,
    authorName,
    navigate,
    runFullBackupExport,
    backupBusy,
    backupSchedule,
    scheduledBackupDue,
  } = useCrm();

  const [tab, setTab] = useState<AuditTab>('general');
  const [page, setPage] = useState(0);
  const [docPage, setDocPage] = useState(0);
  const [backupPage, setBackupPage] = useState(0);
  const [selected, setSelected] = useState<RecordData | null>(null);

  const [search, setSearch] = useState('');
  const [tableFilter, setTableFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [actorFilter, setActorFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exporting, setExporting] = useState<'xlsx' | 'csv' | null>(null);

  const [docSearch, setDocSearch] = useState('');
  const [docActionFilter, setDocActionFilter] = useState('');
  const [docActorFilter, setDocActorFilter] = useState('');

  const actorOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of data.audit_logs) {
      if (r.actor_id) {
        map.set(r.actor_id, r.actor_name || authorName(r.actor_id));
      }
    }
    for (const r of data.document_logs) {
      if (r.actor_id) {
        map.set(r.actor_id, r.actor_name || authorName(r.actor_id));
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [data.audit_logs, data.document_logs, authorName]);

  const moduleOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of data.audit_logs) {
      if (r.table_name) set.add(r.table_name);
    }
    return Array.from(set).sort((a, b) =>
      (tableLabels[a] ?? a).localeCompare(tableLabels[b] ?? b, 'es'),
    );
  }, [data.audit_logs]);

  const filtered = useMemo(() => {
    if (recordId) {
      return data.audit_logs.filter((r) => r.record_id === recordId);
    }
    const q = search.trim().toLowerCase();
    return data.audit_logs.filter((r) => {
      if (tableFilter && r.table_name !== tableFilter) return false;
      if (actionFilter && r.action !== actionFilter) return false;
      if (actorFilter && r.actor_id !== actorFilter) return false;
      const day = String(r.occurred_at || '').slice(0, 10);
      if (dateFrom && (!day || day < dateFrom)) return false;
      if (dateTo && (!day || day > dateTo)) return false;
      if (q) {
        const label = String(
          r.after_data?.name ??
            r.after_data?.title ??
            r.before_data?.name ??
            r.before_data?.title ??
            '',
        ).toLowerCase();
        const actor = String(r.actor_name || authorName(r.actor_id)).toLowerCase();
        const mod = (tableLabels[r.table_name ?? ''] ?? r.table_name ?? '').toLowerCase();
        const idMatch = (r.record_id ?? '').toLowerCase().includes(q);
        if (!label.includes(q) && !actor.includes(q) && !mod.includes(q) && !idMatch) {
          return false;
        }
      }
      return true;
    });
  }, [
    recordId,
    data.audit_logs,
    search,
    tableFilter,
    actionFilter,
    actorFilter,
    dateFrom,
    dateTo,
    authorName,
  ]);

  const enrichedDocLogs = useMemo(() => {
    const docsById = new Map(data.documents.map((d) => [d.id, d]));
    return data.document_logs.map((log) => {
      const docItem = log.document_id ? docsById.get(log.document_id) : undefined;
      return {
        log,
        docItem,
        docTitle: String(
          docItem?.title ||
            log.file_name ||
            log.after_data?.title ||
            log.before_data?.title ||
            log.document_id ||
            'Documento',
        ),
      };
    });
  }, [data.document_logs, data.documents]);

  const filteredDocLogs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    return enrichedDocLogs.filter(({ log, docTitle }) => {
      if (docActionFilter && log.action !== docActionFilter) return false;
      if (docActorFilter && log.actor_id !== docActorFilter) return false;
      const day = String(log.occurred_at || log.created_at || '').slice(0, 10);
      if (dateFrom && (!day || day < dateFrom)) return false;
      if (dateTo && (!day || day > dateTo)) return false;
      if (q) {
        const actor = String(log.actor_name || authorName(log.actor_id)).toLowerCase();
        const detail = docLogDetail(log).toLowerCase();
        if (
          !String(docTitle).toLowerCase().includes(q) &&
          !actor.includes(q) &&
          !detail.includes(q)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [enrichedDocLogs, docSearch, docActionFilter, docActorFilter, dateFrom, dateTo, authorName]);

  const pageRows = filtered.slice(page * 50, page * 50 + 50);
  const docPageRows = filteredDocLogs.slice(docPage * 50, docPage * 50 + 50);
  const backupPageRows = data.backup_runs.slice(backupPage * 25, backupPage * 25 + 25);

  const selectedDiffs = useMemo(
    () => (selected ? computeFieldDiffs(selected.before_data, selected.after_data) : []),
    [selected],
  );

  async function handleExportGeneral(format: 'xlsx' | 'csv') {
    setExporting(format);
    try {
      const headers = ['Fecha y hora', 'Acción', 'Módulo', 'Registro', 'ID', 'Actor'];
      const rows = filtered.map((r) => [
        r.occurred_at || '',
        r.action === 'INSERT' ? 'Creación' : r.action === 'UPDATE' ? 'Edición' : 'Eliminación',
        tableLabels[r.table_name ?? ''] ?? r.table_name ?? '',
        String(
          r.after_data?.name ??
            r.after_data?.title ??
            r.before_data?.name ??
            r.before_data?.title ??
            '',
        ),
        r.record_id || '',
        r.actor_name || authorName(r.actor_id),
      ]);
      await exportAuditSheet(headers, rows, 'belira_auditoria_general', format);
      toast.success(`Auditoría exportada en ${format.toUpperCase()}.`);
    } catch {
      toast.error('No se pudo exportar la auditoría.');
    } finally {
      setExporting(null);
    }
  }

  async function handleExportDocumentAudit(format: 'xlsx' | 'csv') {
    setExporting(format);
    try {
      const headers = ['Fecha y hora', 'Evento', 'Documento', 'Versión', 'Detalle', 'Actor'];
      const rows = filteredDocLogs.map(({ log, docTitle }) => [
        log.occurred_at || log.created_at || '',
        documentActionLabels[log.action ?? ''] ?? log.action ?? '',
        docTitle,
        log.version_number ?? '',
        docLogDetail(log),
        log.actor_name || authorName(log.actor_id),
      ]);
      await exportAuditSheet(headers, rows, 'belira_auditoria_documental', format);
      toast.success(`Auditoría documental exportada en ${format.toUpperCase()}.`);
    } catch {
      toast.error('No se pudo exportar la auditoría documental.');
    } finally {
      setExporting(null);
    }
  }

  async function handleQuickBackup() {
    try {
      const res = await runFullBackupExport({
        includeAttachments: true,
        includeDocuments: true,
        triggerMode: 'manual',
      });
      if (res) {
        toast.success(`Backup ZIP generado (${res.totalRecords} registros).`);
      }
    } catch {
      toast.error('No se pudo generar el respaldo ZIP.');
    }
  }

  function resetFilters() {
    setSearch('');
    setTableFilter('');
    setActionFilter('');
    setActorFilter('');
    setDateFrom('');
    setDateTo('');
    setDocSearch('');
    setDocActionFilter('');
    setDocActorFilter('');
    setPage(0);
    setDocPage(0);
  }

  return (
    <>
      {!recordId && (
        <>
          <PageTitle
            eyebrow="TRAZABILIDAD Y AUDITORÍA"
            title="Historial de actividad y auditoría"
            description="Trazabilidad completa de cambios en fichas, eventos sobre documentos y ejecuciones de respaldo."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {tab === 'general' && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={exporting !== null || filtered.length === 0}
                      onClick={() => void handleExportGeneral('csv')}
                    >
                      <Download size={14} />
                      CSV
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={exporting !== null || filtered.length === 0}
                      onClick={() => void handleExportGeneral('xlsx')}
                    >
                      {exporting === 'xlsx' ? (
                        <LoaderCircle size={14} className="animate-spin" />
                      ) : (
                        <Download size={14} />
                      )}
                      Excel
                    </Button>
                  </>
                )}
                {tab === 'documents' && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={exporting !== null || filteredDocLogs.length === 0}
                      onClick={() => void handleExportDocumentAudit('csv')}
                    >
                      <Download size={14} />
                      CSV
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={exporting !== null || filteredDocLogs.length === 0}
                      onClick={() => void handleExportDocumentAudit('xlsx')}
                    >
                      {exporting === 'xlsx' ? (
                        <LoaderCircle size={14} className="animate-spin" />
                      ) : (
                        <Download size={14} />
                      )}
                      Excel
                    </Button>
                  </>
                )}
                {tab === 'backups' && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => navigate('/configuracion')}
                    >
                      Política y verificador
                    </Button>
                    <Button size="sm" disabled={backupBusy} onClick={() => void handleQuickBackup()}>
                      {backupBusy ? (
                        <LoaderCircle size={14} className="animate-spin" />
                      ) : (
                        <HardDrive size={14} />
                      )}
                      Generar backup ZIP
                    </Button>
                  </>
                )}
              </div>
            }
          />
          <WorkspaceTabs
            activePath="/actividad"
            onNavigate={navigate}
            items={[
              { path: '/reportes', label: 'Reportes y exportación' },
              { path: '/panel-comercial', label: 'Dashboard comercial' },
              { path: '/actividad', label: 'Historial de actividad' },
            ]}
          />

          <div className="flex flex-wrap gap-2 mb-4">
            <Button
              variant={tab === 'general' ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setTab('general')}
            >
              <ActivityIcon size={14} />
              Auditoría general ({data.audit_logs.length})
            </Button>
            <Button
              variant={tab === 'documents' ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setTab('documents')}
            >
              <FileText size={14} />
              Auditoría documental ({data.document_logs.length})
            </Button>
            <Button
              variant={tab === 'backups' ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setTab('backups')}
            >
              <HardDrive size={14} />
              Historial de respaldos ({data.backup_runs.length})
            </Button>
          </div>
        </>
      )}

      {(recordId || tab === 'general') && (
        <>
          {!recordId && (
            <div className="panel p-4 mb-4 grid sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <div className="lg:col-span-2">
                <label className="field-label" htmlFor="audit-q">
                  Buscar
                </label>
                <div className="relative">
                  <Search
                    size={15}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                  />
                  <input
                    id="audit-q"
                    type="search"
                    className="field pl-9"
                    placeholder="Nombre de ficha, actor, módulo o ID…"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
              </div>

              <div>
                <label className="field-label" htmlFor="audit-module">
                  Módulo
                </label>
                <select
                  id="audit-module"
                  className="field"
                  value={tableFilter}
                  onChange={(e) => {
                    setTableFilter(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="">Todos los módulos</option>
                  {moduleOptions.map((m) => (
                    <option key={m} value={m}>
                      {tableLabels[m] ?? m}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="field-label" htmlFor="audit-action">
                  Acción
                </label>
                <select
                  id="audit-action"
                  className="field"
                  value={actionFilter}
                  onChange={(e) => {
                    setActionFilter(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="">Todas</option>
                  <option value="INSERT">Creación</option>
                  <option value="UPDATE">Edición</option>
                  <option value="DELETE">Eliminación</option>
                </select>
              </div>

              <div>
                <label className="field-label" htmlFor="audit-actor">
                  Usuario
                </label>
                <select
                  id="audit-actor"
                  className="field"
                  value={actorFilter}
                  onChange={(e) => {
                    setActorFilter(e.target.value);
                    setPage(0);
                  }}
                >
                  <option value="">Todo el equipo</option>
                  {actorOptions.map(([uid, name]) => (
                    <option key={uid} value={uid}>
                      {name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end gap-2">
                <div className="flex-1 min-w-0">
                  <label className="field-label" htmlFor="audit-from">
                    Desde
                  </label>
                  <input
                    id="audit-from"
                    type="date"
                    className="field"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  title="Limpiar filtros"
                  onClick={resetFilters}
                >
                  <RotateCcw size={15} />
                </Button>
              </div>
            </div>
          )}

          <div className="panel overflow-hidden">
            {!filtered.length ? (
              <Empty title="Sin modificaciones registradas" />
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Acción</th>
                      <th>Registro</th>
                      <th>Autor</th>
                      <th>Fecha y hora</th>
                      <th>Detalle</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <span
                            className="badge"
                            data-tone={
                              r.action === 'DELETE'
                                ? 'primary'
                                : r.action === 'INSERT'
                                  ? 'success'
                                  : ''
                            }
                          >
                            {r.action === 'INSERT'
                              ? 'Creación'
                              : r.action === 'UPDATE'
                                ? 'Edición'
                                : 'Eliminación'}
                          </span>
                        </td>
                        <td>
                          <p className="font-semibold text-sm">
                            {String(
                              r.after_data?.name ??
                                r.after_data?.title ??
                                r.before_data?.name ??
                                r.before_data?.title ??
                                tableLabels[r.table_name ?? ''] ??
                                r.table_name,
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {tableLabels[r.table_name ?? ''] ?? r.table_name}
                          </p>
                        </td>
                        <td className="whitespace-nowrap">
                          {r.actor_name || authorName(r.actor_id)}
                        </td>
                        <td className="whitespace-nowrap text-muted-foreground">
                          {dateLabel(r.occurred_at, true)}
                        </td>
                        <td>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Ver cambios"
                            aria-label="Ver cambios"
                            onClick={() => setSelected(r)}
                          >
                            <Eye size={16} />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pager page={page} count={filtered.length} onChange={setPage} />
          </div>
        </>
      )}

      {!recordId && tab === 'documents' && (
        <>
          <div className="panel p-4 mb-4 grid sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <div className="lg:col-span-2">
              <label className="field-label" htmlFor="doc-audit-q">
                Buscar documento o detalle
              </label>
              <div className="relative">
                <Search
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  id="doc-audit-q"
                  type="search"
                  className="field pl-9"
                  placeholder="Título del documento, usuario o detalle…"
                  value={docSearch}
                  onChange={(e) => {
                    setDocSearch(e.target.value);
                    setDocPage(0);
                  }}
                />
              </div>
            </div>

            <div>
              <label className="field-label" htmlFor="doc-audit-action">
                Evento
              </label>
              <select
                id="doc-audit-action"
                className="field"
                value={docActionFilter}
                onChange={(e) => {
                  setDocActionFilter(e.target.value);
                  setDocPage(0);
                }}
              >
                <option value="">Todos</option>
                {Object.entries(documentActionLabels).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label" htmlFor="doc-audit-actor">
                Usuario
              </label>
              <select
                id="doc-audit-actor"
                className="field"
                value={docActorFilter}
                onChange={(e) => {
                  setDocActorFilter(e.target.value);
                  setDocPage(0);
                }}
              >
                <option value="">Todo el equipo</option>
                {actorOptions.map(([uid, name]) => (
                  <option key={uid} value={uid}>
                    {name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <label className="field-label" htmlFor="doc-audit-to">
                  Hasta
                </label>
                <input
                  id="doc-audit-to"
                  type="date"
                  className="field"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setDocPage(0);
                  }}
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                title="Limpiar filtros"
                onClick={resetFilters}
              >
                <RotateCcw size={15} />
              </Button>
            </div>
          </div>

          <div className="panel overflow-hidden">
            {!filteredDocLogs.length ? (
              <Empty title="Sin eventos documentales registrados" />
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Evento</th>
                      <th>Documento</th>
                      <th>Detalle</th>
                      <th>Usuario</th>
                      <th>Fecha y hora</th>
                      <th>Ir</th>
                    </tr>
                  </thead>
                  <tbody>
                    {docPageRows.map(({ log, docItem, docTitle }) => (
                      <tr key={log.id}>
                        <td>
                          <span
                            className="badge"
                            data-tone={
                              log.action === 'DELETE' || log.action === 'ARCHIVE'
                                ? 'warning'
                                : log.action === 'UPLOAD' || log.action === 'NEW_VERSION'
                                  ? 'success'
                                  : ''
                            }
                          >
                            {documentActionLabels[log.action ?? ''] ?? log.action ?? 'Evento'}
                          </span>
                        </td>
                        <td>
                          <p className="font-semibold text-sm">{docTitle}</p>
                          {log.version_number ? (
                            <p className="text-xs text-muted-foreground">v{log.version_number}</p>
                          ) : null}
                        </td>
                        <td className="text-xs text-muted-foreground max-w-xs truncate">
                          {docLogDetail(log) || '—'}
                        </td>
                        <td className="whitespace-nowrap">
                          {log.actor_name || authorName(log.actor_id)}
                        </td>
                        <td className="whitespace-nowrap text-muted-foreground">
                          {dateLabel(log.occurred_at || log.created_at, true)}
                        </td>
                        <td>
                          {docItem ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Abrir documento"
                              aria-label="Abrir documento"
                              onClick={() =>
                                navigate(`/documentos?doc=${encodeURIComponent(docItem.id)}`)
                              }
                            >
                              <ExternalLink size={15} />
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pager page={docPage} count={filteredDocLogs.length} onChange={setDocPage} />
          </div>
        </>
      )}

      {!recordId && tab === 'backups' && (
        <>
          <div className="grid sm:grid-cols-3 gap-4 mb-4">
            <div className="panel p-4">
              <p className="text-xs text-muted-foreground">Ejecuciones registradas</p>
              <p className="text-2xl font-bold mt-1 tabular-nums">{data.backup_runs.length}</p>
            </div>
            <div className="panel p-4">
              <p className="text-xs text-muted-foreground">Último respaldo</p>
              <p className="text-sm font-semibold mt-1.5">
                {data.backup_runs[0]
                  ? dateLabel(data.backup_runs[0].occurred_at || data.backup_runs[0].created_at, true)
                  : 'Sin respaldos aún'}
              </p>
            </div>
            <div className="panel p-4">
              <p className="text-xs text-muted-foreground">Política programada</p>
              <p className="text-sm font-semibold mt-1.5 flex items-center gap-2">
                {backupSchedule?.enabled ? (
                  <>
                    <span
                      className="badge"
                      data-tone={scheduledBackupDue ? 'warning' : 'success'}
                    >
                      {scheduledBackupDue ? 'Vencido / pendiente' : 'Activa'}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {backupSchedule.next_due_at
                        ? dateLabel(String(backupSchedule.next_due_at), true)
                        : ''}
                    </span>
                  </>
                ) : (
                  'No configurada'
                )}
              </p>
            </div>
          </div>

          <div className="panel overflow-hidden">
            {!data.backup_runs.length ? (
              <Empty title="Sin ejecuciones de respaldo registradas todavía" />
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Modo</th>
                      <th>Alcance y formato</th>
                      <th>Registros</th>
                      <th>Tamaño</th>
                      <th>SHA-256</th>
                      <th>Ejecutado por</th>
                      <th>Fecha y hora</th>
                    </tr>
                  </thead>
                  <tbody>
                    {backupPageRows.map((run) => (
                      <tr key={run.id}>
                        <td>
                          <span
                            className="badge"
                            data-tone={
                              run.trigger_mode === 'scheduled'
                                ? 'success'
                                : run.trigger_mode === 'api_export'
                                  ? 'warning'
                                  : ''
                            }
                          >
                            {run.trigger_mode === 'scheduled'
                              ? 'Programado'
                              : run.trigger_mode === 'api_export'
                                ? 'API'
                                : 'Manual'}
                          </span>
                        </td>
                        <td>
                          <p className="font-semibold text-sm">
                            {run.scope_summary || 'Respaldo completo BELIRA'}
                          </p>
                          <p className="text-xs text-muted-foreground uppercase">
                            {run.format || 'zip'} · {(run.collections_included ?? []).length}{' '}
                            colecciones
                          </p>
                        </td>
                        <td className="tabular-nums font-medium">{run.total_records ?? 0}</td>
                        <td className="tabular-nums text-muted-foreground">
                          {formatBytes(run.file_size_bytes)}
                        </td>
                        <td>
                          {run.checksum_sha256 ? (
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground"
                              title={`Copiar checksum completo: ${run.checksum_sha256}`}
                              onClick={() => {
                                if (navigator.clipboard) {
                                  void navigator.clipboard
                                    .writeText(String(run.checksum_sha256))
                                    .then(() => toast.success('Checksum SHA-256 copiado.'))
                                    .catch(() => undefined);
                                }
                              }}
                            >
                              <Copy size={12} />
                              {String(run.checksum_sha256).slice(0, 12)}…
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="whitespace-nowrap">
                          {run.actor_name || authorName(run.actor_id)}
                        </td>
                        <td className="whitespace-nowrap text-muted-foreground">
                          {dateLabel(run.occurred_at || run.created_at, true)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Pager
              page={backupPage}
              count={data.backup_runs.length}
              pageSize={25}
              onChange={setBackupPage}
            />
          </div>
        </>
      )}

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title="Detalle de modificación"
        description={`${selected?.actor_name || authorName(selected?.actor_id)} · ${dateLabel(selected?.occurred_at, true)}`}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          {selectedDiffs.length > 0 && (
            <div className="border rounded-lg overflow-hidden">
              <div className="bg-secondary/60 px-3 py-2 text-xs font-semibold text-foreground">
                Campos modificados ({selectedDiffs.length})
              </div>
              <div className="overflow-x-auto max-h-56 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b bg-secondary/25 text-left text-muted-foreground">
                      <th className="px-3 py-1.5 font-medium">Campo</th>
                      <th className="px-3 py-1.5 font-medium">Antes</th>
                      <th className="px-3 py-1.5 font-medium">Después</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {selectedDiffs.map((d) => (
                      <tr key={d.field}>
                        <td className="px-3 py-1.5 font-mono font-medium text-foreground">
                          {d.field}
                        </td>
                        <td className="px-3 py-1.5 text-muted-foreground break-all">{d.before}</td>
                        <td className="px-3 py-1.5 text-foreground font-medium break-all">
                          {d.after}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <h3 className="font-semibold mb-2 text-sm">Antes</h3>
              <pre className="text-xs bg-secondary p-4 rounded-md whitespace-pre-wrap break-all max-h-80 overflow-y-auto">
                {selected?.before_data ? JSON.stringify(selected.before_data, null, 2) : 'No existía'}
              </pre>
            </div>
            <div>
              <h3 className="font-semibold mb-2 text-sm">Después</h3>
              <pre className="text-xs bg-secondary p-4 rounded-md whitespace-pre-wrap break-all max-h-80 overflow-y-auto">
                {selected?.after_data
                  ? JSON.stringify(selected.after_data, null, 2)
                  : 'Registro eliminado'}
              </pre>
            </div>
          </div>
        </div>
      </Modal>
    </>
  );
}
