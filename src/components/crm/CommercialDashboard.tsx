import { useMemo, useState } from 'react';
import {
  Activity as ActivityIcon,
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Briefcase,
  Check,
  CheckCircle2,
  ListTodo,
  Mail,
  Phone,
  Play,
  Plus,
  Sparkles,
  TrendingUp,
  UserCheck,
  UsersRound,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { saveTask } from '../../lib/crm/db';
import {
  getLeadEmail,
  getLeadFranchises,
  getLeadLastContact,
  getLeadNextTask,
  getLeadPhone,
} from '../../lib/crm/leads';
import { dateLabel, money, opportunityStages, type RecordData } from '../../lib/crm/model';
import { Button, Empty, EntityMark, Loading, PageTitle, Status, WorkspaceTabs } from './Common';

type PeriodKey = 'all' | 'today' | '7d' | 'month' | '90d' | 'custom';
type DashboardTab = 'resumen' | 'leads' | 'seguimiento' | 'embudo';
type LeadSubFilter = 'unfollowed' | 'new' | 'active';
type TaskSubFilter = 'all_pending' | 'overdue';

function getPeriodRange(
  period: PeriodKey,
  customFrom: string,
  customTo: string,
): { startIso: string | null; endIso: string | null } {
  const now = new Date();
  if (period === 'all') return { startIso: null, endIso: null };
  if (period === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return { startIso: start.toISOString(), endIso: now.toISOString() };
  }
  if (period === '7d') {
    const start = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    return { startIso: start.toISOString(), endIso: now.toISOString() };
  }
  if (period === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { startIso: start.toISOString(), endIso: now.toISOString() };
  }
  if (period === '90d') {
    const start = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
    return { startIso: start.toISOString(), endIso: now.toISOString() };
  }
  return {
    startIso: customFrom ? new Date(`${customFrom}T00:00:00`).toISOString() : null,
    endIso: customTo ? new Date(`${customTo}T23:59:59.999`).toISOString() : null,
  };
}

function inRange(iso: string | undefined | null, startIso: string | null, endIso: string | null): boolean {
  if (!startIso && !endIso) return true;
  if (!iso) return false;
  const normalized = iso.length === 10 ? new Date(`${iso}T12:00:00`).toISOString() : iso;
  if (startIso && normalized < startIso) return false;
  if (endIso && normalized > endIso) return false;
  return true;
}

export function CommercialDashboard() {
  const { access, data, loading, navigate, authorName, refreshTables } = useCrm();

  const [tab, setTab] = useState<DashboardTab>('resumen');
  const [leadSubFilter, setLeadSubFilter] = useState<LeadSubFilter>('unfollowed');
  const [taskSubFilter, setTaskSubFilter] = useState<TaskSubFilter>('all_pending');
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const [period, setPeriod] = useState<PeriodKey>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [franchiseFilter, setFranchiseFilter] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);

  const effectiveOwnerId = onlyMine ? access.uid : ownerFilter;

  const franchiseOptions = useMemo(() => {
    const set = new Set<string>();
    data.brands.forEach((b) => {
      if (b.name) set.add(b.name);
    });
    data.opportunities.forEach((o) => {
      if (o.franchise_name) set.add(o.franchise_name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [data.brands, data.opportunities]);

  const oppStages = useMemo(() => {
    const custom = data.stages
      .filter((s) => s.kind === 'opportunity')
      .map((s) => String(s.name ?? ''))
      .filter(Boolean);
    return custom.length > 0 ? custom : opportunityStages;
  }, [data.stages]);

  const stats = useMemo(() => {
    const nowMs = Date.now();
    const sevenDaysAgoIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { startIso, endIso } = getPeriodRange(period, customFrom, customTo);

    const scopedLeads = data.investors.filter((lead) => {
      if (effectiveOwnerId && lead.advisor_id !== effectiveOwnerId) return false;
      if (franchiseFilter) {
        const { names } = getLeadFranchises(
          lead,
          data.brands,
          data.brand_investors,
          data.opportunities,
        );
        if (!names.some((n) => n.toLowerCase() === franchiseFilter.toLowerCase())) return false;
      }
      return true;
    });

    const leadIdSet = new Set(scopedLeads.map((l) => l.id));

    const leadsInPeriod = scopedLeads.filter((lead) =>
      inRange(String(lead.details?.entry_date || lead.created_at || ''), startIso, endIso),
    );

    const totalLeads = leadsInPeriod.length;
    const newLeadsList = leadsInPeriod.filter((l) => l.status === 'Nuevo interesado');
    const activeLeadsList = leadsInPeriod.filter(
      (l) => l.status !== 'Cerrado' && l.status !== 'No interesado',
    );

    const unfollowedLeadsList = scopedLeads.filter((l) => {
      if (l.status === 'Cerrado' || l.status === 'No interesado') return false;
      const nextTask = getLeadNextTask(l.id, data.tasks);
      if (nextTask) return false;
      const lastContact = getLeadLastContact(l, data.calls, data.messages);
      return !lastContact || lastContact < sevenDaysAgoIso;
    });

    const scopedTasks = data.tasks.filter((t) => {
      if (effectiveOwnerId) {
        const isOwner =
          t.assignee_id === effectiveOwnerId || (!t.assignee_id && t.created_by === effectiveOwnerId);
        if (!isOwner) return false;
      }
      if (franchiseFilter) {
        if (t.investor_id && leadIdSet.has(t.investor_id)) return true;
        const brand = t.brand_id ? data.brands.find((b) => b.id === t.brand_id) : null;
        return brand?.name?.toLowerCase() === franchiseFilter.toLowerCase();
      }
      return true;
    });

    const pendingTasksList = scopedTasks
      .filter((t) => t.status !== 'Completada' && inRange(t.due_at || t.created_at, startIso, endIso))
      .sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));

    const overdueTasksList = scopedTasks
      .filter((t) => {
        if (t.status === 'Completada' || !t.due_at) return false;
        const dueMs = new Date(t.due_at).getTime();
        return !Number.isNaN(dueMs) && dueMs < nowMs;
      })
      .sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));

    const completedTasksCount = scopedTasks.filter(
      (t) =>
        t.status === 'Completada' &&
        inRange(t.completed_at || t.updated_at || t.due_at, startIso, endIso),
    ).length;

    const callsCount = data.calls.filter((c) => {
      if (effectiveOwnerId && c.created_by !== effectiveOwnerId) return false;
      if (franchiseFilter && c.investor_id && !leadIdSet.has(c.investor_id)) return false;
      return inRange(c.occurred_at || c.created_at, startIso, endIso);
    }).length;

    const sentMsgsCount = data.messages.filter((m) => {
      if (m.direction !== 'sent') return false;
      if (effectiveOwnerId && m.created_by !== effectiveOwnerId) return false;
      if (franchiseFilter && m.investor_id && !leadIdSet.has(m.investor_id)) return false;
      return inRange(m.occurred_at || m.created_at, startIso, endIso);
    }).length;

    const notesCount = data.notes.filter((n) => {
      if (effectiveOwnerId && n.created_by !== effectiveOwnerId) return false;
      if (franchiseFilter && n.investor_id && !leadIdSet.has(n.investor_id)) return false;
      return inRange(n.created_at, startIso, endIso);
    }).length;

    const activitiesCount = completedTasksCount + callsCount + sentMsgsCount + notesCount;

    const scopedOpps = data.opportunities.filter((o) => {
      if (effectiveOwnerId && o.owner_id !== effectiveOwnerId) return false;
      if (franchiseFilter) {
        const brand = o.brand_id ? data.brands.find((b) => b.id === o.brand_id) : null;
        const label = o.franchise_name || brand?.name || '';
        if (label.toLowerCase() !== franchiseFilter.toLowerCase()) return false;
      }
      return inRange(o.updated_at || o.created_at, startIso, endIso);
    });

    const openOpps = scopedOpps.filter(
      (o) => o.outcome_status !== 'Ganada' && o.outcome_status !== 'Perdida',
    );
    const wonOpps = scopedOpps.filter((o) => o.outcome_status === 'Ganada');
    const lostOpps = scopedOpps.filter((o) => o.outcome_status === 'Perdida');

    const pipelineValue = openOpps.reduce(
      (acc, o) => acc + Number(o.estimated_investment ?? 0),
      0,
    );
    const weightedPipelineValue = openOpps.reduce(
      (acc, o) =>
        acc + (Number(o.estimated_investment ?? 0) * Number(o.probability ?? 0)) / 100,
      0,
    );
    const wonValue = wonOpps.reduce((acc, o) => acc + Number(o.estimated_investment ?? 0), 0);

    const stageBreakdown = oppStages.map((stageName) => {
      const items = scopedOpps.filter((o) => o.stage === stageName);
      return {
        name: stageName,
        count: items.length,
        amount: items.reduce((acc, o) => acc + Number(o.estimated_investment ?? 0), 0),
        weighted: items.reduce(
          (acc, o) =>
            acc + (Number(o.estimated_investment ?? 0) * Number(o.probability ?? 0)) / 100,
          0,
        ),
      };
    });

    return {
      totalLeads,
      newLeads: newLeadsList.length,
      newLeadsList,
      activeLeads: activeLeadsList.length,
      activeLeadsList,
      unfollowedLeads: unfollowedLeadsList.length,
      unfollowedLeadsList,
      pendingTasks: pendingTasksList.length,
      pendingTasksList,
      overdueTasks: overdueTasksList.length,
      overdueTasksList,
      activitiesCount,
      openOpportunities: openOpps.length,
      wonOpportunities: wonOpps.length,
      lostOpportunities: lostOpps.length,
      pipelineValue,
      weightedPipelineValue,
      wonValue,
      stageBreakdown,
    };
  }, [
    data.investors,
    data.brands,
    data.brand_investors,
    data.opportunities,
    data.tasks,
    data.calls,
    data.messages,
    data.notes,
    period,
    customFrom,
    customTo,
    franchiseFilter,
    effectiveOwnerId,
    oppStages,
  ]);

  async function completeTaskQuick(t: RecordData) {
    setBusyTaskId(t.id);
    try {
      await saveTask(access, t.id, {
        ...t,
        status: 'Completada',
      });
      await refreshTables(['tasks', 'audit_logs']);
      toast.success('Tarea completada.');
    } catch {
      toast.error('No se pudo completar la tarea.');
    } finally {
      setBusyTaskId(null);
    }
  }

  if (loading) return <Loading />;

  const kpis = [
    {
      label: 'Total de leads',
      value: stats.totalLeads,
      icon: UsersRound,
      onClick: () => navigate('/leads'),
    },
    {
      label: 'Leads nuevos',
      value: stats.newLeads,
      icon: Sparkles,
      onClick: () => {
        setLeadSubFilter('new');
        setTab('leads');
      },
    },
    {
      label: 'Leads activos',
      value: stats.activeLeads,
      icon: TrendingUp,
      onClick: () => {
        setLeadSubFilter('active');
        setTab('leads');
      },
    },
    {
      label: 'Leads sin seguimiento',
      value: stats.unfollowedLeads,
      icon: AlertCircle,
      highlight: stats.unfollowedLeads > 0,
      onClick: () => {
        setLeadSubFilter('unfollowed');
        setTab('leads');
      },
    },
    {
      label: 'Tareas pendientes',
      value: stats.pendingTasks,
      icon: ListTodo,
      onClick: () => {
        setTaskSubFilter('all_pending');
        setTab('seguimiento');
      },
    },
    {
      label: 'Tareas vencidas',
      value: stats.overdueTasks,
      icon: AlertTriangle,
      highlight: stats.overdueTasks > 0,
      onClick: () => {
        setTaskSubFilter('overdue');
        setTab('seguimiento');
      },
    },
    {
      label: 'Actividades realizadas',
      value: stats.activitiesCount,
      icon: ActivityIcon,
      onClick: () => navigate('/actividad'),
    },
    {
      label: 'Oportunidades abiertas',
      value: stats.openOpportunities,
      icon: Briefcase,
      onClick: () => setTab('embudo'),
    },
    {
      label: 'Negocios ganados',
      value: stats.wonOpportunities,
      icon: CheckCircle2,
      onClick: () => navigate('/oportunidades'),
    },
    {
      label: 'Negocios perdidos',
      value: stats.lostOpportunities,
      icon: XCircle,
      onClick: () => navigate('/oportunidades'),
    },
  ];

  const topTabs: Array<{ id: DashboardTab; label: string; count?: number }> = [
    { id: 'resumen', label: 'Resumen general' },
    { id: 'leads', label: 'Leads', count: stats.unfollowedLeads },
    {
      id: 'seguimiento',
      label: 'Seguimiento pendiente',
      count: stats.pendingTasks,
    },
    { id: 'embudo', label: 'Embudo de negocios', count: stats.openOpportunities },
  ];

  const displayedLeads =
    leadSubFilter === 'unfollowed'
      ? stats.unfollowedLeadsList
      : leadSubFilter === 'new'
        ? stats.newLeadsList
        : stats.activeLeadsList;

  const displayedTasks =
    taskSubFilter === 'overdue' ? stats.overdueTasksList : stats.pendingTasksList;

  const nowMs = Date.now();

  return (
    <>
      <PageTitle
        eyebrow="GESTIÓN COMERCIAL"
        title="Dashboard Comercial"
        description="Control diario de leads, seguimiento activo, tareas y oportunidades por franquicia."
        actions={
          <>
            <Button
              variant={onlyMine ? 'primary' : 'outline'}
              onClick={() => setOnlyMine((v) => !v)}
            >
              <UserCheck size={15} />
              {onlyMine ? 'Solo mi gestión' : 'Todo el equipo'}
            </Button>
            <Button variant="outline" onClick={() => navigate('/leads')}>
              <Plus size={15} />
              Ir a Mis Leads
            </Button>
            <Button onClick={() => navigate('/mis-tareas')}>
              <Play size={15} />
              Comenzar tareas
            </Button>
          </>
        }
      />

      <WorkspaceTabs
        activePath="/panel-comercial"
        onNavigate={navigate}
        items={[
          { path: '/reportes', label: 'Reportes y exportación' },
          { path: '/panel-comercial', label: 'Dashboard comercial' },
          { path: '/actividad', label: 'Historial de actividad' },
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

      {/* Filtros globales de período, franquicia y responsable */}
      <div className="panel p-4 mb-6 flex flex-wrap items-center gap-3">
        <div>
          <label className="field-label mb-1 text-xs" htmlFor="dash-period">
            Período
          </label>
          <select
            id="dash-period"
            className="field h-9 w-auto text-sm"
            value={period}
            onChange={(e) => setPeriod(e.target.value as PeriodKey)}
          >
            <option value="all">Todo el histórico</option>
            <option value="today">Hoy</option>
            <option value="7d">Últimos 7 días</option>
            <option value="month">Este mes</option>
            <option value="90d">Últimos 90 días</option>
            <option value="custom">Rango personalizado</option>
          </select>
        </div>

        {period === 'custom' && (
          <>
            <div>
              <label className="field-label mb-1 text-xs" htmlFor="dash-from">
                Desde
              </label>
              <input
                id="dash-from"
                type="date"
                className="field h-9 w-auto text-sm"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
              />
            </div>
            <div>
              <label className="field-label mb-1 text-xs" htmlFor="dash-to">
                Hasta
              </label>
              <input
                id="dash-to"
                type="date"
                className="field h-9 w-auto text-sm"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
              />
            </div>
          </>
        )}

        <div>
          <label className="field-label mb-1 text-xs" htmlFor="dash-franchise">
            Franquicia
          </label>
          <select
            id="dash-franchise"
            className="field h-9 w-auto min-w-[200px] text-sm"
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
        </div>

        <div>
          <label className="field-label mb-1 text-xs" htmlFor="dash-owner">
            Responsable
          </label>
          <select
            id="dash-owner"
            className="field h-9 w-auto min-w-[180px] text-sm"
            disabled={onlyMine}
            value={onlyMine ? access.uid : ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
          >
            <option value="">Todo el equipo</option>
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

        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
          <span className="badge" data-tone="warning">
            Cartera abierta: <strong>{money(stats.pipelineValue)}</strong>
          </span>
          <span className="badge">
            Ingreso ponderado: <strong>{money(stats.weightedPipelineValue)}</strong>
          </span>
          <span className="badge" data-tone="success">
            Cerrado ganado: <strong>{money(stats.wonValue)}</strong>
          </span>
        </div>
      </div>

      {/* TAB 1: RESUMEN GENERAL */}
      {tab === 'resumen' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {kpis.map((k) => (
              <button
                key={k.label}
                type="button"
                onClick={k.onClick}
                className="panel metric text-left hover:border-primary/50 transition-colors group"
              >
                <div className="flex items-center justify-between w-full mb-3">
                  <span className="metric-icon">
                    <k.icon size={18} className={k.highlight ? 'text-primary' : ''} />
                  </span>
                  <ArrowUpRight
                    size={15}
                    className="text-muted-foreground opacity-0 group-hover:opacity-100 transition-opacity"
                  />
                </div>
                <p className={`metric-number ${k.highlight ? 'text-primary' : ''}`}>{k.value}</p>
                <p className="text-xs text-muted-foreground mt-1 font-semibold">{k.label}</p>
              </button>
            ))}
          </div>

          <section className="panel p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-semibold">Embudo de negocios por etapa</h2>
                <p className="text-xs text-muted-foreground">
                  Para revisar leads sin contacto o seguimientos pendientes usá las solapas superiores.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setTab('leads')}>
                  Ver Leads ({stats.unfollowedLeads} sin seguimiento)
                </Button>
                <Button size="sm" variant="outline" onClick={() => setTab('seguimiento')}>
                  Ver Seguimiento pendiente ({stats.pendingTasks})
                </Button>
                <Button size="sm" variant="outline" onClick={() => navigate('/oportunidades')}>
                  Abrir Kanban
                </Button>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-x-8 gap-y-3">
              {stats.stageBreakdown.map((st) => {
                const maxCount = Math.max(1, ...stats.stageBreakdown.map((x) => x.count));
                return (
                  <div key={st.name} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold">{st.name}</span>
                      <span className="text-muted-foreground tabular-nums">
                        {st.count} · {money(st.amount)}
                      </span>
                    </div>
                    <progress className="crm-progress" value={st.count} max={maxCount} />
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: LEADS (SIN SEGUIMIENTO / NUEVOS / ACTIVOS) */}
      {tab === 'leads' && (
        <section className="panel overflow-hidden">
          <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={leadSubFilter === 'unfollowed' ? 'primary' : 'outline'}
                onClick={() => setLeadSubFilter('unfollowed')}
              >
                Sin seguimiento ({stats.unfollowedLeads})
              </Button>
              <Button
                size="sm"
                variant={leadSubFilter === 'new' ? 'primary' : 'outline'}
                onClick={() => setLeadSubFilter('new')}
              >
                Leads nuevos ({stats.newLeads})
              </Button>
              <Button
                size="sm"
                variant={leadSubFilter === 'active' ? 'primary' : 'outline'}
                onClick={() => setLeadSubFilter('active')}
              >
                Leads activos ({stats.activeLeads})
              </Button>
            </div>
            <Button size="sm" variant="outline" onClick={() => navigate('/leads')}>
              Ir a tabla completa de Mis Leads
            </Button>
          </div>

          {displayedLeads.length === 0 ? (
            <Empty
              title={
                leadSubFilter === 'unfollowed'
                  ? 'Todos tus leads activos tienen seguimiento al día'
                  : 'No hay leads en esta vista'
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Lead</th>
                    <th>Contacto</th>
                    <th>Franquicia de interés</th>
                    <th>Capital</th>
                    <th>Último contacto</th>
                    <th>Estado</th>
                    <th>Responsable</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedLeads.map((lead) => {
                    const phone = getLeadPhone(lead, data.contacts);
                    const email = getLeadEmail(lead, data.contacts);
                    const { names: franchises } = getLeadFranchises(
                      lead,
                      data.brands,
                      data.brand_investors,
                      data.opportunities,
                    );
                    const lastContact = getLeadLastContact(lead, data.calls, data.messages);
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
                              <p className="font-semibold text-sm">{lead.name}</p>
                              <p className="text-xs text-muted-foreground">
                                {[lead.city, lead.province].filter(Boolean).join(', ') || 'Sin localidad'}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="text-xs space-y-0.5">
                          {phone ? (
                            <p className="flex items-center gap-1">
                              <Phone size={12} className="text-muted-foreground" />
                              {phone}
                            </p>
                          ) : null}
                          {email ? (
                            <p className="flex items-center gap-1 text-muted-foreground">
                              <Mail size={12} />
                              {email}
                            </p>
                          ) : null}
                          {!phone && !email && <span className="text-muted-foreground">—</span>}
                        </td>
                        <td>
                          {franchises.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {franchises.slice(0, 2).map((f) => (
                                <span key={f} className="badge text-[11px]">
                                  {f}
                                </span>
                              ))}
                              {franchises.length > 2 && (
                                <span className="badge text-[11px]">+{franchises.length - 2}</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="text-sm font-semibold tabular-nums">
                          {lead.capital ? money(lead.capital) : '—'}
                        </td>
                        <td className="text-xs text-muted-foreground">
                          {lastContact ? dateLabel(lastContact) : 'Sin contacto'}
                        </td>
                        <td>
                          <Status value={lead.status} />
                        </td>
                        <td className="text-xs">
                          {lead.advisor_id ? authorName(lead.advisor_id) : 'Sin asignar'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: SEGUIMIENTO PENDIENTE (TAREAS PENDIENTES Y VENCIDAS) */}
      {tab === 'seguimiento' && (
        <section className="panel overflow-hidden">
          <div className="p-4 border-b flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={taskSubFilter === 'all_pending' ? 'primary' : 'outline'}
                onClick={() => setTaskSubFilter('all_pending')}
              >
                Pendientes ({stats.pendingTasks})
              </Button>
              <Button
                size="sm"
                variant={taskSubFilter === 'overdue' ? 'primary' : 'outline'}
                onClick={() => setTaskSubFilter('overdue')}
              >
                <AlertTriangle size={14} />
                Vencidas ({stats.overdueTasks})
              </Button>
            </div>
            <Button size="sm" onClick={() => navigate('/mis-tareas')}>
              <Play size={14} />
              Comenzar tareas
            </Button>
          </div>

          {displayedTasks.length === 0 ? (
            <Empty title="No tenés seguimientos pendientes en esta vista" />
          ) : (
            <div className="divide-y">
              {displayedTasks.map((t) => {
                const lead = t.investor_id
                  ? data.investors.find((i) => i.id === t.investor_id)
                  : null;
                const brand = t.brand_id
                  ? data.brands.find((b) => b.id === t.brand_id)
                  : null;
                const dueMs = t.due_at ? new Date(t.due_at).getTime() : NaN;
                const isOverdue = !Number.isNaN(dueMs) && dueMs < nowMs;

                return (
                  <div
                    key={t.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-secondary/20"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold">{t.title}</p>
                        {t.task_type && <span className="badge text-[11px]">{t.task_type}</span>}
                        {t.priority && (
                          <span
                            className="badge text-[11px]"
                            data-tone={t.priority === 'Alta' ? 'primary' : ''}
                          >
                            {t.priority}
                          </span>
                        )}
                        {isOverdue && (
                          <span className="badge text-[11px]" data-tone="primary">
                            Vencida
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Vence: <strong>{dateLabel(t.due_at, true)}</strong> · Responsable:{' '}
                        {authorName(t.assignee_id)}
                      </p>
                      {lead && (
                        <button
                          type="button"
                          onClick={() => navigate(`/leads/${lead.id}`)}
                          className="text-xs font-semibold text-primary hover:underline"
                        >
                          Lead: {lead.name}
                        </button>
                      )}
                      {!lead && brand && (
                        <button
                          type="button"
                          onClick={() => navigate(`/marcas/${brand.id}`)}
                          className="text-xs font-semibold text-primary hover:underline"
                        >
                          Marca: {brand.name}
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {lead && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(`/leads/${lead.id}`)}
                        >
                          Abrir ficha
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyTaskId === t.id}
                        onClick={() => void completeTaskQuick(t)}
                      >
                        <Check size={14} />
                        Completar
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* TAB 4: EMBUDO DE OPORTUNIDADES */}
      {tab === 'embudo' && (
        <section className="panel p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold">Embudo de negocios por etapa</h2>
              <p className="text-xs text-muted-foreground">
                {stats.openOpportunities} abiertas · {stats.wonOpportunities} ganadas ·{' '}
                {stats.lostOpportunities} perdidas
              </p>
            </div>
            <Button size="sm" onClick={() => navigate('/oportunidades')}>
              Abrir embudo Kanban
            </Button>
          </div>

          <div className="space-y-3">
            {stats.stageBreakdown.map((st) => {
              const maxCount = Math.max(1, ...stats.stageBreakdown.map((x) => x.count));
              return (
                <div key={st.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold">{st.name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {st.count} · {money(st.amount)} · Pond. {money(st.weighted)}
                    </span>
                  </div>
                  <progress className="crm-progress" value={st.count} max={maxCount} />
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
