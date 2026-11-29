import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  Columns3,
  List,
  Pencil,
  Plus,
  Search,
  Settings2,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { localDateKey } from '../../lib/crm/availability';
import { useCrm } from '../../lib/crm/CrmContext';
import { removeRecord, saveOpportunity } from '../../lib/crm/db';
import { dateLabel, money, opportunityStages, type RecordData } from '../../lib/crm/model';
import { Button, ConfirmDialog, Empty, Loading, PageTitle, WorkspaceTabs } from './Common';
import { EditorModal } from './EditorModal';
import { OpportunityModal } from './OpportunityModal';

type PipelineTab = 'kanban' | 'list' | 'won' | 'lost';

export function OpportunitiesKanban() {
  const { access, data, loading, navigate, authorName, refreshTables } = useCrm();

  const [tab, setTab] = useState<PipelineTab>('kanban');
  const [search, setSearch] = useState('');
  const [franchiseFilter, setFranchiseFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<RecordData | undefined>(undefined);
  const [removing, setRemoving] = useState<RecordData | null>(null);
  const [planTaskForOpp, setPlanTaskForOpp] = useState<RecordData | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const stageNames = useMemo(() => {
    const custom = data.stages
      .filter((s) => s.kind === 'opportunity')
      .map((s) => String(s.name ?? ''))
      .filter(Boolean);
    return custom.length > 0 ? custom : opportunityStages;
  }, [data.stages]);

  const franchiseOptions = useMemo(() => {
    const set = new Set<string>();
    data.opportunities.forEach((o) => {
      if (o.franchise_name) set.add(o.franchise_name);
      if (o.brand_id) {
        const b = data.brands.find((x) => x.id === o.brand_id);
        if (b?.name) set.add(b.name);
      }
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [data.opportunities, data.brands]);

  const baseFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.opportunities.filter((o) => {
      if (onlyMine && o.owner_id !== access.uid) return false;
      if (!onlyMine && ownerFilter && (o.owner_id ?? '') !== ownerFilter) return false;

      const brand = o.brand_id ? data.brands.find((b) => b.id === o.brand_id) : null;
      const franchiseLabel = o.franchise_name || brand?.name || '';
      if (franchiseFilter && franchiseLabel !== franchiseFilter) return false;

      if (q) {
        const lead = data.investors.find((i) => i.id === o.investor_id);
        const match =
          (o.title ?? '').toLowerCase().includes(q) ||
          franchiseLabel.toLowerCase().includes(q) ||
          (lead?.name ?? '').toLowerCase().includes(q) ||
          (o.next_action ?? '').toLowerCase().includes(q);
        if (!match) return false;
      }

      return true;
    });
  }, [
    data.opportunities,
    data.brands,
    data.investors,
    onlyMine,
    access.uid,
    ownerFilter,
    franchiseFilter,
    search,
  ]);

  const filtered = useMemo(() => {
    if (tab === 'won') return baseFiltered.filter((o) => o.outcome_status === 'Ganada');
    if (tab === 'lost') return baseFiltered.filter((o) => o.outcome_status === 'Perdida');
    return baseFiltered;
  }, [baseFiltered, tab]);

  const summary = useMemo(() => {
    let openCount = 0;
    let openAmount = 0;
    let weightedAmount = 0;
    let wonCount = 0;
    let wonAmount = 0;
    let lostCount = 0;

    for (const o of baseFiltered) {
      const inv = Number(o.estimated_investment ?? 0);
      const prob = Number(o.probability ?? 0);
      if (o.outcome_status === 'Ganada') {
        wonCount++;
        wonAmount += inv;
      } else if (o.outcome_status === 'Perdida') {
        lostCount++;
      } else {
        openCount++;
        openAmount += inv;
        weightedAmount += (inv * prob) / 100;
      }
    }
    return { openCount, openAmount, weightedAmount, wonCount, wonAmount, lostCount };
  }, [baseFiltered]);

  const nextTaskByOppOrLead = useMemo(() => {
    const map = new Map<string, RecordData>();
    const pending = data.tasks
      .filter((t) => t.status !== 'Completada')
      .sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));
    for (const opp of data.opportunities) {
      const exact = pending.find((t) => t.opportunity_id === opp.id);
      const byLead = exact || pending.find((t) => t.investor_id === opp.investor_id);
      if (byLead) map.set(opp.id, byLead);
    }
    return map;
  }, [data.tasks, data.opportunities]);

  async function moveStage(opp: RecordData, nextStage: string) {
    if (opp.stage === nextStage) return;
    setBusy(true);
    try {
      const lower = nextStage.toLowerCase();
      const nextOutcome = lower.includes('ganad')
        ? 'Ganada'
        : lower.includes('perdid')
          ? 'Perdida'
          : opp.outcome_status === 'Ganada' || opp.outcome_status === 'Perdida'
            ? 'Abierta'
            : opp.outcome_status ?? 'Abierta';
      const nextProb =
        nextOutcome === 'Ganada' ? 100 : nextOutcome === 'Perdida' ? 0 : opp.probability ?? 25;

      await saveOpportunity(access, opp.id, {
        ...opp,
        stage: nextStage,
        outcome_status: nextOutcome,
        probability: nextProb,
      });
      await refreshTables(['opportunities', 'audit_logs']);
      toast.success(`Negocio movido a "${nextStage}".`);
    } catch {
      toast.error('No se pudo mover el negocio.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!removing) return;
    setBusy(true);
    try {
      await removeRecord(access, 'opportunities', removing.id);
      await refreshTables(['opportunities', 'audit_logs']);
      setRemoving(null);
      toast.success('Negocio eliminado.');
    } catch {
      toast.error('No se pudo eliminar.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading />;

  const todayKey = localDateKey(new Date());
  const nowMs = Date.now();

  const topTabs: Array<{ id: PipelineTab; label: string; count?: number }> = [
    { id: 'kanban', label: 'Embudo Kanban', count: baseFiltered.length },
    { id: 'list', label: 'Vista de lista', count: baseFiltered.length },
    { id: 'won', label: 'Cerrados ganados', count: summary.wonCount },
    { id: 'lost', label: 'Cerrados perdidos', count: summary.lostCount },
  ];

  return (
    <>
      <PageTitle
        eyebrow="NEGOCIOS · PIPELINE"
        title="Negocios y Oportunidades"
        description="Múltiples oportunidades por franquicia sin duplicar contactos, con pronóstico ponderado y semáforo de actividad."
        actions={
          <>
            <Button variant="outline" onClick={() => navigate('/configuracion')}>
              <Settings2 size={15} />
              Configurar etapas
            </Button>
            <Button
              variant={onlyMine ? 'primary' : 'outline'}
              onClick={() => setOnlyMine((v) => !v)}
            >
              <UserCheck size={15} />
              {onlyMine ? 'Mis negocios' : 'Todo el equipo'}
            </Button>
            <Button
              onClick={() => {
                setEditing(undefined);
                setModalOpen(true);
              }}
            >
              <Plus size={16} />
              Crear negocio
            </Button>
          </>
        }
      />

      <WorkspaceTabs
        activePath="/oportunidades"
        onNavigate={navigate}
        items={[
          { path: '/leads', label: 'Contactos y Leads' },
          { path: '/inversores', label: 'Ventas · Inversores' },
          { path: '/oportunidades', label: 'Negocios · Pipeline' },
        ]}
      />

      {/* SOLAPAS ARRIBA */}
      <div className="flex gap-6 border-b mb-5 overflow-x-auto">
        {topTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className="detail-tab text-sm font-semibold text-muted-foreground hover:text-foreground flex items-center gap-2"
            data-active={tab === t.id}
            onClick={() => setTab(t.id)}
          >
            {t.id === 'kanban' ? <Columns3 size={14} /> : t.id === 'list' ? <List size={14} /> : null}
            <span>{t.label}</span>
            {t.count !== undefined && (
              <span
                className={`text-[11px] px-1.5 py-0.5 rounded tabular-nums ${
                  tab === t.id
                    ? 'bg-accent text-primary font-bold'
                    : 'bg-secondary text-muted-foreground'
                }`}
              >
                {t.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Pronóstico & filtros */}
      <div className="panel p-4 mb-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2.5 text-xs">
            <span className="badge" data-tone="warning">
              Pipeline abierto: <strong>{summary.openCount}</strong> ({money(summary.openAmount)})
            </span>
            <span className="badge">
              Ingreso ponderado (pronóstico): <strong>{money(summary.weightedAmount)}</strong>
            </span>
            <span className="badge" data-tone="success">
              Ganados: <strong>{summary.wonCount}</strong> ({money(summary.wonAmount)})
            </span>
            <span className="badge" data-tone="primary">
              Perdidos: <strong>{summary.lostCount}</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap gap-3 items-center pt-2 border-t">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="search"
              className="field pl-9"
              placeholder="Buscar por negocio, contacto o franquicia…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <select
            aria-label="Filtrar franquicia"
            className="field w-auto min-w-[180px]"
            value={franchiseFilter}
            onChange={(e) => setFranchiseFilter(e.target.value)}
          >
            <option value="">Todas las franquicias</option>
            {franchiseOptions.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>

          {!onlyMine && (
            <select
              aria-label="Filtrar propietario"
              className="field w-auto"
              value={ownerFilter}
              onChange={(e) => setOwnerFilter(e.target.value)}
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
          )}
        </div>
      </div>

      {tab === 'kanban' ? (
        <div className="flex gap-4 overflow-x-auto pb-4 items-start">
          {stageNames.map((stageName) => {
            const colItems = filtered.filter((o) => o.stage === stageName);
            const colTotal = colItems.reduce(
              (acc, item) => acc + Number(item.estimated_investment ?? 0),
              0,
            );
            const colWeighted = colItems.reduce(
              (acc, item) =>
                acc + (Number(item.estimated_investment ?? 0) * Number(item.probability ?? 0)) / 100,
              0,
            );
            const isOver = dragOverStage === stageName;

            return (
              <section
                key={stageName}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverStage !== stageName) setDragOverStage(stageName);
                }}
                onDragLeave={() => {
                  if (dragOverStage === stageName) setDragOverStage(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverStage(null);
                  const oppId = draggedId || e.dataTransfer.getData('text/plain');
                  setDraggedId(null);
                  const opp = data.opportunities.find((o) => o.id === oppId);
                  if (opp) void moveStage(opp, stageName);
                }}
                className={`w-[305px] shrink-0 rounded-lg border bg-card flex flex-col max-h-[75vh] transition-colors ${
                  isOver ? 'border-primary ring-2 ring-primary/20' : ''
                }`}
              >
                <div className="p-3.5 border-b bg-secondary/50 rounded-t-lg">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-bold text-sm truncate" title={stageName}>
                      {stageName}
                    </h2>
                    <span className="badge text-[11px] tabular-nums">{colItems.length}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground mt-1 tabular-nums">
                    <span>Total: {colTotal > 0 ? money(colTotal) : '$ 0'}</span>
                    <span>Pond.: {colWeighted > 0 ? money(colWeighted) : '$ 0'}</span>
                  </div>
                </div>

                <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1 min-h-[140px]">
                  {colItems.length === 0 ? (
                    <div className="text-center py-8 text-xs text-muted-foreground">
                      Sin negocios en esta etapa
                    </div>
                  ) : (
                    colItems.map((opp) => {
                      const lead = data.investors.find((i) => i.id === opp.investor_id);
                      const brand = opp.brand_id
                        ? data.brands.find((b) => b.id === opp.brand_id)
                        : null;
                      const franchise = opp.franchise_name || brand?.name || 'Franquicia';
                      const nextTask = nextTaskByOppOrLead.get(opp.id);
                      const taskDueMs = nextTask?.due_at ? new Date(nextTask.due_at).getTime() : NaN;
                      const taskOverdue = Boolean(!Number.isNaN(taskDueMs) && taskDueMs < nowMs);
                      const taskToday = Boolean(
                        !taskOverdue &&
                          !Number.isNaN(taskDueMs) &&
                          localDateKey(new Date(taskDueMs)) === todayKey,
                      );

                      return (
                        <article
                          key={opp.id}
                          draggable
                          onDragStart={(e) => {
                            setDraggedId(opp.id);
                            e.dataTransfer.setData('text/plain', opp.id);
                          }}
                          onDragEnd={() => {
                            setDraggedId(null);
                            setDragOverStage(null);
                          }}
                          className="panel p-3 space-y-2 cursor-grab active:cursor-grabbing hover:border-primary/40 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-bold text-sm leading-snug">{opp.title}</p>
                            <div className="flex shrink-0">
                              <button
                                type="button"
                                aria-label="Editar negocio"
                                onClick={() => {
                                  setEditing(opp);
                                  setModalOpen(true);
                                }}
                                className="p-1 text-muted-foreground hover:text-foreground rounded"
                              >
                                <Pencil size={13} />
                              </button>
                              <button
                                type="button"
                                aria-label="Eliminar negocio"
                                onClick={() => setRemoving(opp)}
                                className="p-1 text-muted-foreground hover:text-primary rounded"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="badge text-[11px]">
                              <Briefcase size={10} />
                              {franchise}
                            </span>
                            <span
                              className="badge text-[11px]"
                              data-tone={
                                opp.outcome_status === 'Ganada'
                                  ? 'success'
                                  : opp.outcome_status === 'Perdida'
                                    ? 'primary'
                                    : ''
                              }
                            >
                              {opp.probability ?? 0}%
                            </span>
                          </div>

                          {lead && (
                            <button
                              type="button"
                              onClick={() => navigate(`/leads/${lead.id}`)}
                              className="text-xs font-semibold text-primary hover:underline block text-left"
                            >
                              Contacto: {lead.name}
                            </button>
                          )}

                          <div className="text-xs text-muted-foreground space-y-0.5">
                            {opp.estimated_investment ? (
                              <p>Monto est.: {money(opp.estimated_investment)}</p>
                            ) : null}
                            {opp.franchise_fee ? <p>Canon: {money(opp.franchise_fee)}</p> : null}
                            {opp.expected_close_date && (
                              <p className="flex items-center gap-1">
                                <Calendar size={11} />
                                Cierre est.: {dateLabel(opp.expected_close_date)}
                              </p>
                            )}
                          </div>

                          {/* Pipedrive-style next activity indicator */}
                          {opp.outcome_status !== 'Ganada' && opp.outcome_status !== 'Perdida' && (
                            <div className="pt-1.5 border-t flex items-center justify-between gap-2 text-[11px]">
                              {nextTask ? (
                                <span
                                  className={`flex items-center gap-1 truncate font-medium ${
                                    taskOverdue
                                      ? 'text-primary'
                                      : taskToday
                                        ? 'text-warning'
                                        : 'text-success'
                                  }`}
                                  title={nextTask.title}
                                >
                                  {taskOverdue ? (
                                    <AlertCircle size={12} className="shrink-0" />
                                  ) : (
                                    <CheckCircle2 size={12} className="shrink-0" />
                                  )}
                                  <span className="truncate">{nextTask.title}</span>
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setPlanTaskForOpp(opp)}
                                  className="inline-flex items-center gap-1 text-warning font-semibold hover:underline"
                                >
                                  <CalendarPlus size={12} />
                                  Sin actividad · Planificar
                                </button>
                              )}
                            </div>
                          )}

                          <div className="pt-2 border-t flex items-center justify-between gap-2">
                            <span className="text-[11px] text-muted-foreground truncate">
                              {opp.owner_id ? authorName(opp.owner_id) : 'Sin asignar'}
                            </span>
                            <select
                              aria-label="Mover a etapa"
                              className="field h-7 w-auto text-[11px] py-0 px-1.5 max-w-[140px]"
                              value={opp.stage ?? stageName}
                              disabled={busy}
                              onChange={(e) => void moveStage(opp, e.target.value)}
                            >
                              {stageNames.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="panel overflow-hidden">
          {filtered.length === 0 ? (
            <Empty
              title="Sin negocios en esta vista"
              action={() => {
                setEditing(undefined);
                setModalOpen(true);
              }}
              actionLabel="Crear negocio"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Negocio</th>
                    <th>Contacto / Lead</th>
                    <th>Franquicia</th>
                    <th>Monto estimado</th>
                    <th>Canon</th>
                    <th>Etapa</th>
                    <th>Probabilidad</th>
                    <th>Cierre est.</th>
                    <th>Propietario</th>
                    <th className="text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((opp) => {
                    const lead = data.investors.find((i) => i.id === opp.investor_id);
                    const brand = opp.brand_id
                      ? data.brands.find((b) => b.id === opp.brand_id)
                      : null;
                    return (
                      <tr key={opp.id}>
                        <td className="font-semibold">{opp.title}</td>
                        <td>
                          {lead ? (
                            <button
                              type="button"
                              onClick={() => navigate(`/leads/${lead.id}`)}
                              className="text-primary font-semibold hover:underline"
                            >
                              {lead.name}
                            </button>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>{opp.franchise_name || brand?.name || '—'}</td>
                        <td className="tabular-nums">
                          {opp.estimated_investment ? money(opp.estimated_investment) : '—'}
                        </td>
                        <td className="tabular-nums">
                          {opp.franchise_fee ? money(opp.franchise_fee) : '—'}
                        </td>
                        <td>
                          <select
                            aria-label="Cambiar etapa"
                            className="field h-8 w-auto text-xs"
                            value={opp.stage ?? ''}
                            disabled={busy}
                            onChange={(e) => void moveStage(opp, e.target.value)}
                          >
                            {stageNames.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <span
                            className="badge"
                            data-tone={
                              opp.outcome_status === 'Ganada'
                                ? 'success'
                                : opp.outcome_status === 'Perdida'
                                  ? 'primary'
                                  : ''
                            }
                          >
                            {opp.outcome_status || 'Abierta'} · {opp.probability ?? 0}%
                          </span>
                        </td>
                        <td className="text-xs text-muted-foreground">
                          {opp.expected_close_date ? dateLabel(opp.expected_close_date) : '—'}
                        </td>
                        <td className="text-xs">
                          {opp.owner_id ? authorName(opp.owner_id) : 'Sin asignar'}
                        </td>
                        <td className="text-right">
                          <div className="inline-flex">
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="Editar"
                              onClick={() => {
                                setEditing(opp);
                                setModalOpen(true);
                              }}
                            >
                              <Pencil size={15} />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="Eliminar"
                              onClick={() => setRemoving(opp)}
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
        </div>
      )}

      <OpportunityModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        record={editing}
      />

      {planTaskForOpp && (
        <EditorModal
          table="tasks"
          relation={{
            investor_id: planTaskForOpp.investor_id ?? null,
            brand_id: planTaskForOpp.brand_id ?? null,
          }}
          initialTaskDefaults={{
            opportunity_id: planTaskForOpp.id,
            title: `Seguimiento: ${planTaskForOpp.title}`,
            task_type: 'Seguimiento',
          }}
          open
          onClose={() => setPlanTaskForOpp(null)}
        />
      )}

      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={() => void confirmDelete()}
        title={`¿Eliminar "${removing?.title}"?`}
        description="El contacto asociado y sus demás negocios permanecerán intactos."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />
    </>
  );
}
