import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Building2,
  Download,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  UsersRound,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { clearAllInvestors, removeRecord } from '../../lib/crm/db';
import { exportSheet } from '../../lib/crm/files';
import {
  brandFields,
  dateLabel,
  investorFields,
  money,
  type RecordData,
} from '../../lib/crm/model';
import {
  Button,
  ConfirmDialog,
  Empty,
  EntityMark,
  Loading,
  PageTitle,
  Pager,
  Status,
  WorkspaceTabs,
} from './Common';
import { DataCleanupModal } from './DataCleanupModal';
import { EditorModal } from './EditorModal';
import { ImportModal } from './ImportModal';

export function Records({ kind }: { kind: 'brands' | 'investors' }) {
  const { access, data, loading, navigate, refreshTables } = useCrm();
  const [salesSubTab, setSalesSubTab] = useState<'investors' | 'brands_in_sales'>('investors');
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [province, setProvince] = useState('');
  const [sector, setSector] = useState('');
  const [minBranches, setMinBranches] = useState('');
  const [contactFrom, setContactFrom] = useState('');
  const [contactTo, setContactTo] = useState('');
  const [onlySales, setOnlySales] = useState(false);
  const [qualifiesFilter, setQualifiesFilter] = useState('');
  const [contactedFilter, setContactedFilter] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [editor, setEditor] = useState<RecordData | null | false>(false);
  const [removing, setRemoving] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearingBusy, setClearingBusy] = useState(false);
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx');

  const isBrand = kind === 'brands';
  const showingTransferredBrands = !isBrand && salesSubTab === 'brands_in_sales';
  const effectiveTable: 'brands' | 'investors' =
    isBrand || showingTransferredBrands ? 'brands' : 'investors';
  const fields = effectiveTable === 'brands' ? brandFields : investorFields;

  const stages = useMemo(
    () => data.stages.filter((s) => s.kind === (effectiveTable === 'brands' ? 'brand' : 'investor')),
    [data.stages, effectiveTable],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const prov = province.trim().toLowerCase();
    const sec = sector.trim().toLowerCase();
    const sourceList = effectiveTable === 'brands' ? data.brands : data.investors;

    return sourceList.filter((r) => {
      if (showingTransferredBrands && !r.in_sales) return false;
      if (isBrand && onlySales && !r.in_sales) return false;
      if (q) {
        const match =
          (r.name ?? '').toLowerCase().includes(q) ||
          (effectiveTable === 'brands' &&
            ((r.sector ?? '').toLowerCase().includes(q) ||
              String(r.details?.owner ?? '').toLowerCase().includes(q) ||
              String(r.details?.prospected_by ?? '').toLowerCase().includes(q) ||
              String(r.details?.email ?? '').toLowerCase().includes(q) ||
              String(r.details?.phone ?? '').toLowerCase().includes(q)));
        if (!match) return false;
      }
      if (status && r.status !== status) return false;
      if (prov && !(r.province ?? '').toLowerCase().includes(prov)) return false;
      if (effectiveTable === 'brands') {
        if (sec && !(r.sector ?? '').toLowerCase().includes(sec)) return false;
        if (minBranches && Number(r.own_branches ?? 0) < Number(minBranches)) return false;
        if (contactFrom && (!r.first_contact || r.first_contact < contactFrom)) return false;
        if (contactTo && (!r.first_contact || r.first_contact > contactTo)) return false;
        if (qualifiesFilter && String(r.details?.qualifies ?? '') !== qualifiesFilter) return false;
        if (contactedFilter && String(r.details?.contacted ?? '') !== contactedFilter) return false;
      }
      return true;
    });
  }, [
    data.brands,
    data.investors,
    effectiveTable,
    showingTransferredBrands,
    isBrand,
    onlySales,
    search,
    status,
    province,
    sector,
    minBranches,
    contactFrom,
    contactTo,
    qualifiesFilter,
    contactedFilter,
  ]);

  const pageRows = filtered.slice(page * 50, page * 50 + 50);

  async function handleExport() {
    setBusy(true);
    try {
      await exportSheet(
        filtered,
        fields,
        effectiveTable === 'brands' ? 'marcas-300' : 'inversores-300',
        format,
      );
      toast.success('Exportación descargada.');
    } catch {
      toast.error('No se pudo exportar.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusy(true);
    try {
      await removeRecord(access, effectiveTable, removing.id);
      await refreshTables([effectiveTable, 'audit_logs']);
      setRemoving(null);
      toast.success('Registro eliminado.');
    } catch {
      toast.error('No se pudo eliminar el registro.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmClearAllLeads() {
    setClearingBusy(true);
    try {
      const res = await clearAllInvestors(access);
      await refreshTables([
        'investors',
        'contacts',
        'brand_investors',
        'opportunities',
        'notes',
        'tasks',
        'calls',
        'meetings',
        'conversations',
        'messages',
        'message_attachments',
        'audit_logs',
      ]);
      setClearOpen(false);
      setPage(0);
      toast.success(
        `Se eliminaron ${res.deletedInvestors} contactos / inversores${res.deletedRelated ? ` y ${res.deletedRelated} registros vinculados` : ''}. Ya podés subir el Excel desde 0.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron vaciar los contactos.');
    } finally {
      setClearingBusy(false);
    }
  }

  if (loading) return <Loading />;

  return (
    <>
      <PageTitle
        eyebrow={isBrand ? 'ÁREA DE FORMATO' : 'ÁREA DE VENTAS'}
        title={isBrand ? 'Marcas y franquicias' : 'Inversores y comercialización'}
        description={
          isBrand
            ? 'Base independiente de marcas candidatas, desarrollo de formato y derivación a Ventas.'
            : 'Inversores interesados y marcas listas para comercializar sin duplicación.'
        }
        actions={
          <>
            {!showingTransferredBrands && (
              <>
                {access.isAdmin && effectiveTable === 'investors' && data.investors.length > 0 && (
                  <Button variant="outline" onClick={() => setClearOpen(true)}>
                    <Trash2 size={16} />
                    Vaciar leads
                  </Button>
                )}
                <Button variant="outline" onClick={() => setCleanupOpen(true)}>
                  <Sparkles size={16} />
                  Organizar datos
                </Button>
                <Button variant="outline" onClick={() => setImportOpen(true)}>
                  <Upload size={16} />
                  Importar
                </Button>
                <div className="flex">
                  <select
                    aria-label="Formato de exportación"
                    className="field rounded-r-none w-24"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as 'csv' | 'xlsx')}
                  >
                    <option value="xlsx">Excel</option>
                    <option value="csv">CSV</option>
                  </select>
                  <Button
                    variant="outline"
                    className="rounded-l-none border-l-0"
                    onClick={handleExport}
                    disabled={busy}
                  >
                    <Download size={16} />
                    Exportar
                  </Button>
                </div>
              </>
            )}
            <Button onClick={() => setEditor(null)}>
              <Plus size={16} />
              {effectiveTable === 'brands' ? 'Nueva marca' : 'Nuevo inversor'}
            </Button>
          </>
        }
      />

      {!isBrand && (
        <WorkspaceTabs
          activePath="/inversores"
          onNavigate={navigate}
          items={[
            { path: '/leads', label: 'Contactos y Leads' },
            { path: '/inversores', label: 'Ventas · Inversores' },
            { path: '/oportunidades', label: 'Negocios · Pipeline' },
          ]}
        />
      )}

      {!isBrand && (
        <div className="flex gap-2 mb-5">
          <Button
            variant={salesSubTab === 'investors' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => {
              setSalesSubTab('investors');
              setStatus('');
              setPage(0);
            }}
          >
            <UsersRound size={15} />
            Inversores ({data.investors.length})
          </Button>
          <Button
            variant={salesSubTab === 'brands_in_sales' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => {
              setSalesSubTab('brands_in_sales');
              setStatus('');
              setPage(0);
            }}
          >
            <Building2 size={15} />
            Marcas en Ventas ({data.brands.filter((b) => b.in_sales).length})
          </Button>
        </div>
      )}

      <div className="panel p-4 mb-5 space-y-3">
        <div className="grid md:grid-cols-[1fr_220px_auto] gap-3">
          <div className="relative">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              className="field pl-9"
              placeholder={
                effectiveTable === 'brands'
                  ? 'Buscar por marca, rubro, responsable o prospectada por…'
                  : 'Buscar por nombre y apellido…'
              }
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </div>

          <select
            className="field"
            aria-label="Filtrar por estado"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Todos los estados</option>
            {stages.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>

          <Button variant="outline" onClick={() => setFiltersOpen((v) => !v)}>
            <SlidersHorizontal size={16} />
            Más filtros
          </Button>
        </div>

        {filtersOpen && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-3 border-t">
            <div>
              <label className="field-label">Provincia</label>
              <input
                className="field"
                placeholder="Ej: Córdoba"
                value={province}
                onChange={(e) => {
                  setProvince(e.target.value);
                  setPage(0);
                }}
              />
            </div>

            {effectiveTable === 'brands' && (
              <>
                <div>
                  <label className="field-label">Rubro</label>
                  <input
                    className="field"
                    placeholder="Ej: Gastronomía"
                    value={sector}
                    onChange={(e) => {
                      setSector(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
                <div>
                  <label className="field-label">Sucursales propias (mín.)</label>
                  <input
                    className="field"
                    type="number"
                    min={0}
                    value={minBranches}
                    onChange={(e) => {
                      setMinBranches(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
                <div>
                  <label className="field-label">1er contacto desde</label>
                  <input
                    className="field"
                    type="date"
                    value={contactFrom}
                    onChange={(e) => {
                      setContactFrom(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
                <div>
                  <label className="field-label">1er contacto hasta</label>
                  <input
                    className="field"
                    type="date"
                    value={contactTo}
                    onChange={(e) => {
                      setContactTo(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
                <div>
                  <label className="field-label">Califica</label>
                  <select
                    className="field"
                    value={qualifiesFilter}
                    onChange={(e) => {
                      setQualifiesFilter(e.target.value);
                      setPage(0);
                    }}
                  >
                    <option value="">Todos</option>
                    <option value="Sí">Sí</option>
                    <option value="No">No</option>
                    <option value="A revisar">A revisar</option>
                    <option value="Pendiente de evaluar">Pendiente de evaluar</option>
                  </select>
                </div>
                <div>
                  <label className="field-label">Contactado</label>
                  <select
                    className="field"
                    value={contactedFilter}
                    onChange={(e) => {
                      setContactedFilter(e.target.value);
                      setPage(0);
                    }}
                  >
                    <option value="">Todos</option>
                    <option value="Sí">Sí</option>
                    <option value="No">No</option>
                    <option value="En proceso">En proceso</option>
                  </select>
                </div>
              </>
            )}

            {isBrand && (
              <label className="flex items-center gap-2 text-sm pt-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-primary size-4"
                  checked={onlySales}
                  onChange={(e) => {
                    setOnlySales(e.target.checked);
                    setPage(0);
                  }}
                />
                Solo derivadas a Ventas
              </label>
            )}
          </div>
        )}
      </div>

      <div className="panel overflow-hidden">
        {!filtered.length ? (
          <Empty
            title={
              showingTransferredBrands
                ? 'Todavía no hay marcas derivadas a Ventas'
                : effectiveTable === 'brands'
                  ? 'No hay marcas que coincidan'
                  : 'No hay inversores que coincidan'
            }
            action={!showingTransferredBrands ? () => setEditor(null) : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>{effectiveTable === 'brands' ? 'Marca' : 'Inversor'}</th>
                  <th>{effectiveTable === 'brands' ? 'Rubro' : 'Ubicación'}</th>
                  <th>
                    {effectiveTable === 'brands' ? 'Locales / Franq.' : 'Capital disponible'}
                  </th>
                  <th>Estado</th>
                  <th>{effectiveTable === 'brands' ? '1er contacto' : 'Ingreso'}</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r) => {
                  const detailRoute =
                    effectiveTable === 'brands'
                      ? `/marcas/${r.id}${showingTransferredBrands ? '?area=ventas' : ''}`
                      : `/inversores/${r.id}`;
                  const totalStores = Number(r.details?.total_stores ?? 0);
                  const qualifies = String(r.details?.qualifies ?? '').trim();
                  const contacted = String(r.details?.contacted ?? '').trim();
                  const prospectedBy = String(r.details?.prospected_by ?? '').trim();
                  const ownerName = String(r.details?.owner ?? '').trim();
                  const nextStep = String(r.details?.next_step ?? '').trim();
                  const contactStatus = String(r.details?.contact_status ?? '').trim();
                  return (
                    <tr key={r.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => navigate(detailRoute)}
                          className="flex items-center gap-3 text-left group"
                        >
                          <EntityMark name={r.name} />
                          <div>
                            <p className="font-semibold group-hover:text-primary flex items-center gap-1">
                              {r.name}
                              <ArrowUpRight size={14} className="opacity-50" />
                            </p>
                            {effectiveTable === 'brands' && (
                              <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                                {r.in_sales && (
                                  <span className="text-[11px] text-primary font-semibold">
                                    Activa en Formato y Ventas
                                  </span>
                                )}
                                {qualifies && (
                                  <span
                                    className="badge text-[10px] py-0.5"
                                    data-tone={
                                      qualifies.toLowerCase() === 'sí' || qualifies.toLowerCase() === 'si'
                                        ? 'success'
                                        : qualifies.toLowerCase() === 'no'
                                          ? 'primary'
                                          : ''
                                    }
                                  >
                                    Califica: {qualifies}
                                  </span>
                                )}
                                {contacted && (
                                  <span className="badge text-[10px] py-0.5">
                                    Contactado: {contacted}
                                  </span>
                                )}
                                {(ownerName || prospectedBy) && (
                                  <span className="text-[11px] text-muted-foreground">
                                    {[ownerName && `Resp: ${ownerName}`, prospectedBy && `Prosp: ${prospectedBy}`]
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </button>
                      </td>
                      <td className="text-muted-foreground">
                        <p>
                          {effectiveTable === 'brands'
                            ? [r.sector, r.province].filter(Boolean).join(' · ') || 'Sin especificar'
                            : [r.city, r.province].filter(Boolean).join(' · ') || 'Sin especificar'}
                        </p>
                        {effectiveTable === 'brands' && nextStep && (
                          <p className="text-[11px] text-foreground mt-0.5 truncate max-w-[220px]">
                            Próx. paso: {nextStep}
                          </p>
                        )}
                      </td>
                      <td>
                        {effectiveTable === 'brands' ? (
                          <div>
                            <span>
                              {totalStores > 0
                                ? `${totalStores} locales`
                                : `${r.own_branches ?? 0} propias · ${r.franchises ?? 0} franq.`}
                            </span>
                            {totalStores > 0 && ((r.own_branches ?? 0) > 0 || (r.franchises ?? 0) > 0) && (
                              <p className="text-[11px] text-muted-foreground">
                                {r.own_branches ?? 0} propias · {r.franchises ?? 0} franq.
                              </p>
                            )}
                          </div>
                        ) : (
                          money(r.capital)
                        )}
                      </td>
                      <td>
                        <div className="space-y-1">
                          <Status value={r.status} />
                          {effectiveTable === 'brands' && contactStatus && (
                            <p className="text-[11px] text-muted-foreground">{contactStatus}</p>
                          )}
                        </div>
                      </td>
                      <td className="text-muted-foreground whitespace-nowrap">
                        {dateLabel(
                          effectiveTable === 'brands'
                            ? r.first_contact
                            : String(r.details?.entry_date ?? r.created_at ?? ''),
                        )}
                      </td>
                      <td>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Editar"
                            aria-label={`Editar ${r.name}`}
                            onClick={() => setEditor(r)}
                          >
                            <Pencil size={15} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Eliminar"
                            aria-label={`Eliminar ${r.name}`}
                            onClick={() => setRemoving(r)}
                          >
                            <Trash2 size={15} />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} count={filtered.length} onChange={setPage} />
      </div>

      {editor !== false && (
        <EditorModal
          table={effectiveTable}
          {...(editor ? { record: editor } : {})}
          open
          onClose={() => setEditor(false)}
        />
      )}

      <ImportModal
        table={effectiveTable}
        open={importOpen}
        onClose={() => setImportOpen(false)}
      />

      <DataCleanupModal
        table={effectiveTable}
        open={cleanupOpen}
        onClose={() => setCleanupOpen(false)}
      />

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={confirmRemove}
        title={`¿Eliminar ${removing?.name}?`}
        description="El registro será eliminado y la acción quedará guardada en la auditoría."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />

      <ConfirmDialog
        open={clearOpen}
        onClose={() => {
          if (!clearingBusy) setClearOpen(false);
        }}
        onConfirm={() => void confirmClearAllLeads()}
        title={`¿Vaciar todos los contactos / leads (${data.investors.length})?`}
        description="Se eliminarán todos los contactos/inversores cargados y sus oportunidades, notas o tareas exclusivas para que puedas reimportar tu Excel limpio desde 0. Las Marcas y configuraciones no se verán afectadas."
        confirmLabel="Sí, borrar todos los leads"
        destructive
        busy={clearingBusy}
      />
    </>
  );
}
