import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  CalendarClock,
  CheckCircle2,
  Mail,
  Phone,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { localDateKey } from '../../lib/crm/availability';
import { useCrm } from '../../lib/crm/CrmContext';
import { clearAllInvestors } from '../../lib/crm/db';
import { computeLeadMeta } from '../../lib/crm/leads';
import { dateLabel, money, type RecordData } from '../../lib/crm/model';
import { Button, ConfirmDialog, Empty, EntityMark, Loading, PageTitle, Pager, Status, WorkspaceTabs } from './Common';
import { DataCleanupModal } from './DataCleanupModal';
import { EditorModal } from './EditorModal';
import { ImportModal } from './ImportModal';

type LeadListView = 'all' | 'mine' | 'no_activity' | 'unfollowed' | 'hot';

export function Leads() {
  const { access, data, loading, navigate, authorName, refreshTables } = useCrm();

  const [listView, setListView] = useState<LeadListView>('all');
  const [search, setSearch] = useState('');
  const [franchiseFilter, setFranchiseFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(0);
  const [creating, setCreating] = useState<RecordData | null | false>(false);
  const [importOpen, setImportOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearingBusy, setClearingBusy] = useState(false);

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
        `Se eliminaron ${res.deletedInvestors} contactos / leads${res.deletedRelated ? ` y ${res.deletedRelated} registros vinculados` : ''}. Ya podés subir el Excel desde 0.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron vaciar los contactos.');
    } finally {
      setClearingBusy(false);
    }
  }

  const stages = useMemo(
    () => data.stages.filter((s) => s.kind === 'investor'),
    [data.stages],
  );

  const enrichedLeads = useMemo(() => {
    return data.investors.map((lead) => ({
      lead,
      meta: computeLeadMeta(lead, {
        contacts: data.contacts,
        brands: data.brands,
        brandInvestors: data.brand_investors,
        opportunities: data.opportunities,
        calls: data.calls,
        messages: data.messages,
        tasks: data.tasks,
      }),
    }));
  }, [
    data.investors,
    data.contacts,
    data.brands,
    data.brand_investors,
    data.opportunities,
    data.calls,
    data.messages,
    data.tasks,
  ]);

  const franchiseOptions = useMemo(() => {
    const set = new Set<string>();
    data.brands.forEach((b) => {
      if (b.name) set.add(b.name);
    });
    enrichedLeads.forEach(({ meta }) => {
      meta.franchises.forEach((f) => set.add(f));
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [data.brands, enrichedLeads]);

  const viewCounts = useMemo(() => {
    const sevenDaysAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    let mine = 0;
    let noActivity = 0;
    let unfollowed = 0;
    let hot = 0;

    for (const { lead, meta } of enrichedLeads) {
      const isClosed = lead.status === 'Cerrado' || lead.status === 'No interesado';
      if (lead.advisor_id === access.uid) mine++;
      if (!isClosed && !meta.nextTask) noActivity++;
      if (!isClosed && !meta.nextTask && (!meta.lastContactAt || meta.lastContactAt < sevenDaysAgoIso)) {
        unfollowed++;
      }
      if (!isClosed && lead.details?.interest_level === 'Alto') hot++;
    }

    return {
      all: enrichedLeads.length,
      mine,
      noActivity,
      unfollowed,
      hot,
    };
  }, [enrichedLeads, access.uid]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sevenDaysAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

    return enrichedLeads.filter(({ lead, meta }) => {
      const isClosed = lead.status === 'Cerrado' || lead.status === 'No interesado';
      if (listView === 'mine' && lead.advisor_id !== access.uid) return false;
      if (listView === 'no_activity' && (isClosed || Boolean(meta.nextTask))) return false;
      if (
        listView === 'unfollowed' &&
        (isClosed || Boolean(meta.nextTask) || (meta.lastContactAt && meta.lastContactAt >= sevenDaysAgoIso))
      ) {
        return false;
      }
      if (listView === 'hot' && (isClosed || lead.details?.interest_level !== 'Alto')) return false;

      if (listView !== 'mine' && ownerFilter && (lead.advisor_id ?? '') !== ownerFilter) return false;
      if (statusFilter && lead.status !== statusFilter) return false;

      if (franchiseFilter) {
        const matchFranchise = meta.franchises.some(
          (f) => f.toLowerCase() === franchiseFilter.toLowerCase(),
        );
        if (!matchFranchise) return false;
      }

      if (dateFrom || dateTo) {
        const entryDay = String(
          lead.details?.entry_date || lead.created_at || '',
        ).slice(0, 10);
        if (dateFrom && (!entryDay || entryDay < dateFrom)) return false;
        if (dateTo && (!entryDay || entryDay > dateTo)) return false;
      }

      if (q) {
        const digitsQ = q.replace(/\D/g, '');
        const nameMatch = (lead.name ?? '').toLowerCase().includes(q);
        const emailMatch = meta.email.toLowerCase().includes(q);
        const phoneMatch =
          meta.phone.toLowerCase().includes(q) ||
          meta.whatsapp.toLowerCase().includes(q) ||
          (digitsQ.length >= 3 &&
            (meta.phone.replace(/\D/g, '').includes(digitsQ) ||
              meta.whatsapp.replace(/\D/g, '').includes(digitsQ)));
        const cityMatch =
          (lead.city ?? '').toLowerCase().includes(q) ||
          (lead.province ?? '').toLowerCase().includes(q);
        const subContactMatch = data.contacts.some(
          (c) =>
            c.investor_id === lead.id &&
            ((c.name ?? '').toLowerCase().includes(q) ||
              (c.email ?? '').toLowerCase().includes(q) ||
              (c.phone ?? '').toLowerCase().includes(q)),
        );
        if (!nameMatch && !emailMatch && !phoneMatch && !cityMatch && !subContactMatch) {
          return false;
        }
      }

      return true;
    });
  }, [
    enrichedLeads,
    listView,
    access.uid,
    ownerFilter,
    statusFilter,
    franchiseFilter,
    dateFrom,
    dateTo,
    search,
    data.contacts,
  ]);

  const pageRows = filtered.slice(page * 50, page * 50 + 50);

  if (loading) return <Loading />;

  const listViews: Array<{ id: LeadListView; label: string; count: number }> = [
    { id: 'all', label: 'Todos los contactos', count: viewCounts.all },
    { id: 'mine', label: 'Mis leads', count: viewCounts.mine },
    { id: 'no_activity', label: 'Sin actividad programada', count: viewCounts.noActivity },
    { id: 'unfollowed', label: 'Sin contacto (>7 días)', count: viewCounts.unfollowed },
    { id: 'hot', label: 'Interés alto', count: viewCounts.hot },
  ];

  const todayKey = localDateKey(new Date());

  return (
    <>
      <PageTitle
        eyebrow="CONTACTOS Y LEADS"
        title="Contactos y Leads"
        description="Vistas de lista inteligentes, semáforo de próxima actividad, capital disponible y negocios vinculados."
        actions={
          <>
            {access.isAdmin && data.investors.length > 0 && (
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
              Importar Excel / CSV
            </Button>
            <Button onClick={() => setCreating(null)}>
              <Plus size={16} />
              Crear contacto / lead
            </Button>
          </>
        }
      />

      <WorkspaceTabs
        activePath="/leads"
        onNavigate={navigate}
        items={[
          { path: '/leads', label: 'Contactos y Leads' },
          { path: '/inversores', label: 'Ventas · Inversores' },
          { path: '/oportunidades', label: 'Negocios · Pipeline' },
        ]}
      />

      {/* SOLAPAS ARRIBA: Vistas de lista estilo HubSpot / Salesforce */}
      <div className="flex gap-6 border-b mb-5 overflow-x-auto">
        {listViews.map((v) => (
          <button
            key={v.id}
            type="button"
            className="detail-tab text-sm font-semibold text-muted-foreground hover:text-foreground flex items-center gap-2"
            data-active={listView === v.id}
            onClick={() => {
              setListView(v.id);
              setPage(0);
            }}
          >
            <span>{v.label}</span>
            <span
              className={`text-[11px] px-1.5 py-0.5 rounded tabular-nums ${
                listView === v.id
                  ? 'bg-accent text-primary font-bold'
                  : 'bg-secondary text-muted-foreground'
              }`}
            >
              {v.count}
            </span>
          </button>
        ))}
      </div>

      <div className="panel p-4 mb-5 space-y-3">
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-[260px]">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="search"
              className="field pl-9"
              placeholder="Buscar rápido por nombre, teléfono, WhatsApp o email…"
              aria-label="Buscar leads"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </div>

          <select
            className="field w-auto min-w-[180px]"
            aria-label="Filtrar por franquicia"
            value={franchiseFilter}
            onChange={(e) => {
              setFranchiseFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Todas las franquicias</option>
            {franchiseOptions.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>

          <select
            className="field w-auto min-w-[170px]"
            aria-label="Filtrar por etapa"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Todas las etapas</option>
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
          <div className="grid sm:grid-cols-3 gap-3 pt-3 border-t">
            <div>
              <label className="field-label" htmlFor="lead-owner-filter">
                Propietario del contacto
              </label>
              <select
                id="lead-owner-filter"
                className="field"
                disabled={listView === 'mine'}
                value={listView === 'mine' ? access.uid : ownerFilter}
                onChange={(e) => {
                  setOwnerFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">Todos los propietarios</option>
                {data.profiles.map((p) => {
                  const uid = p.uid ?? p.id;
                  return (
                    <option key={uid} value={uid}>
                      {p.display_name || p.email}
                    </option>
                  );
                })}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="lead-date-from">
                Fecha de creación desde
              </label>
              <input
                id="lead-date-from"
                type="date"
                className="field"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(0);
                }}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="lead-date-to">
                Fecha de creación hasta
              </label>
              <input
                id="lead-date-to"
                type="date"
                className="field"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(0);
                }}
              />
            </div>
          </div>
        )}
      </div>

      <div className="panel overflow-hidden">
        {!filtered.length ? (
          <Empty
            title="No hay contactos en esta vista"
            action={() => setCreating(null)}
            actionLabel="Crear contacto / lead"
          >
            <span>Probá cambiando de vista, limpiando filtros o creando un nuevo lead.</span>
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Contacto / Lead</th>
                  <th>Teléfono / Email</th>
                  <th>Localidad</th>
                  <th>Franquicia de interés</th>
                  <th>Capital disponible</th>
                  <th>Etapa del ciclo</th>
                  <th>Última actividad</th>
                  <th>Próxima actividad</th>
                  <th>Propietario</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map(({ lead, meta }) => {
                  const dueIso = meta.nextTask?.due_at ?? '';
                  const dueMs = dueIso ? new Date(dueIso).getTime() : NaN;
                  const dueDay = dueIso && !Number.isNaN(dueMs) ? localDateKey(new Date(dueMs)) : '';
                  const isOverdueTask = Boolean(!Number.isNaN(dueMs) && dueMs < Date.now());
                  const isTodayTask = Boolean(!isOverdueTask && dueDay === todayKey);

                  return (
                    <tr
                      key={lead.id}
                      onClick={() => navigate(`/leads/${lead.id}`)}
                      className="cursor-pointer"
                    >
                      <td>
                        <div className="flex items-center gap-3">
                          <EntityMark name={lead.name} />
                          <div>
                            <p className="font-semibold text-foreground">{lead.name}</p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              {lead.details?.interest_level && (
                                <span
                                  className="badge text-[10px] py-0.5"
                                  data-tone={
                                    lead.details.interest_level === 'Alto'
                                      ? 'success'
                                      : lead.details.interest_level === 'Medio'
                                        ? 'warning'
                                        : ''
                                  }
                                >
                                  Interés {String(lead.details.interest_level)}
                                </span>
                              )}
                              {meta.openOpportunitiesCount > 0 && (
                                <span className="badge text-[10px] py-0.5" data-tone="primary">
                                  <Briefcase size={10} />
                                  {meta.openOpportunitiesCount}{' '}
                                  {meta.openOpportunitiesCount === 1 ? 'negocio' : 'negocios'}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="text-xs space-y-1">
                        {meta.phone ? (
                          <div className="flex items-center gap-1.5 text-foreground">
                            <Phone size={12} className="text-muted-foreground shrink-0" />
                            <span>{meta.phone}</span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">Sin teléfono</span>
                        )}
                        {meta.email ? (
                          <div className="flex items-center gap-1.5 text-muted-foreground">
                            <Mail size={12} className="shrink-0" />
                            <span className="truncate max-w-[190px]">{meta.email}</span>
                          </div>
                        ) : null}
                      </td>

                      <td className="text-sm text-muted-foreground">
                        {[lead.city, lead.province].filter(Boolean).join(', ') || '—'}
                      </td>

                      <td>
                        {meta.franchises.length > 0 ? (
                          <div className="flex flex-wrap gap-1 max-w-[200px]">
                            {meta.franchises.slice(0, 2).map((f) => (
                              <span key={f} className="badge text-[11px]">
                                {f}
                              </span>
                            ))}
                            {meta.franchises.length > 2 && (
                              <span className="badge text-[11px]">
                                +{meta.franchises.length - 2}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>

                      <td className="font-semibold tabular-nums whitespace-nowrap">
                        {lead.capital ? money(lead.capital) : '—'}
                      </td>

                      <td>
                        <Status value={lead.status} />
                      </td>

                      <td className="text-xs text-muted-foreground whitespace-nowrap">
                        {meta.lastContactAt ? dateLabel(meta.lastContactAt, false) : 'Sin actividad'}
                      </td>

                      <td className="text-xs">
                        {meta.nextTask ? (
                          <div className="max-w-[200px]">
                            <p
                              className={`font-semibold truncate flex items-center gap-1 ${
                                isOverdueTask
                                  ? 'text-primary'
                                  : isTodayTask
                                    ? 'text-warning'
                                    : 'text-success'
                              }`}
                            >
                              {isOverdueTask ? (
                                <AlertCircle size={12} className="shrink-0" />
                              ) : (
                                <CheckCircle2 size={12} className="shrink-0" />
                              )}
                              <span className="truncate">{meta.nextTask.title}</span>
                            </p>
                            <p className="text-muted-foreground flex items-center gap-1 mt-0.5">
                              <CalendarClock size={11} />
                              {isOverdueTask ? 'Vencida · ' : isTodayTask ? 'Hoy · ' : ''}
                              {dateLabel(meta.nextTask.due_at, true)}
                            </p>
                          </div>
                        ) : (
                          <span className="badge text-[11px]" data-tone="warning">
                            Sin actividad
                          </span>
                        )}
                      </td>

                      <td className="text-xs whitespace-nowrap">
                        {lead.advisor_id ? authorName(lead.advisor_id) : 'Sin asignar'}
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

      {creating !== false && (
        <EditorModal
          table="investors"
          {...(creating ? { record: creating } : {})}
          open
          onClose={() => setCreating(false)}
        />
      )}

      <ImportModal
        table="investors"
        open={importOpen}
        onClose={() => setImportOpen(false)}
      />

      <DataCleanupModal
        table="investors"
        open={cleanupOpen}
        onClose={() => setCleanupOpen(false)}
      />

      <ConfirmDialog
        open={clearOpen}
        onClose={() => {
          if (!clearingBusy) setClearOpen(false);
        }}
        onConfirm={() => void confirmClearAllLeads()}
        title={`¿Vaciar todos los contactos / leads (${data.investors.length})?`}
        description="Se eliminarán todos los contactos/leads cargados y sus oportunidades, notas o tareas exclusivas para que puedas reimportar tu Excel limpio desde 0. Las Marcas y configuraciones no se verán afectadas."
        confirmLabel="Sí, borrar todos los leads"
        destructive
        busy={clearingBusy}
      />
    </>
  );
}
