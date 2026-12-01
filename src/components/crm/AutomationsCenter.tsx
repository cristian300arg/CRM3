import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  Check,
  CheckCheck,
  Clock,
  ExternalLink,
  GitBranch,
  History,
  Inbox,
  ListChecks,
  LoaderCircle,
  MessageSquareWarning,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  UserMinus,
  UserPlus,
  X,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import {
  DEFAULT_AUTOMATION_RULES,
  formatDelayLabel,
} from '../../lib/crm/automations';
import {
  bulkUpdateAutomationAlertStatus,
  createTaskFromAutomationAlert,
  deleteAutomationRule,
  restoreDefaultAutomationRules,
  saveAutomationRule,
  toggleAutomationRule,
  updateAutomationAlertStatus,
} from '../../lib/crm/db';
import {
  automationActionLabels,
  automationAlertStatusLabels,
  automationAssignmentLabels,
  automationScopeLabels,
  automationSeverityLabels,
  automationTriggerDescriptions,
  automationTriggerLabels,
  channelNames,
  dateLabel,
  type AutomationActionType,
  type AutomationAssignmentMode,
  type AutomationEntityScope,
  type AutomationSeverity,
  type AutomationTriggerType,
  type RecordData,
} from '../../lib/crm/model';
import { Button, ConfirmDialog, Empty, Modal, PageTitle } from './Common';

type ActiveTab = 'alerts' | 'rules' | 'history';
type DelayUnit = 'minutes' | 'hours' | 'days';

function triggerIcon(trigger: string) {
  switch (trigger) {
    case 'follow_up_reminder':
      return Clock;
    case 'unanswered_contact':
      return MessageSquareWarning;
    case 'upcoming_meeting':
      return CalendarClock;
    case 'new_message':
      return Inbox;
    case 'lead_assignment':
      return UserPlus;
    case 'opportunity_stage_change':
      return GitBranch;
    case 'overdue_task':
      return AlertTriangle;
    case 'inactive_contact':
      return UserMinus;
    default:
      return Zap;
  }
}

function severityStyle(severity: string | undefined) {
  if (severity === 'urgent') {
    return 'bg-[var(--destructive-soft)] text-destructive border-[var(--destructive-border)]';
  }
  if (severity === 'warning') {
    return 'bg-[var(--warning-soft)] text-[var(--accent-foreground)] border-primary/30';
  }
  return 'bg-[var(--success-soft)] text-[var(--success)] border-emerald-500/30';
}

function splitDelay(minutes: number): { value: number; unit: DelayUnit } {
  const m = Math.max(0, Math.round(minutes || 0));
  if (m > 0 && m % 1440 === 0) return { value: m / 1440, unit: 'days' };
  if (m > 0 && m % 60 === 0) return { value: m / 60, unit: 'hours' };
  return { value: m, unit: 'minutes' };
}

function toMinutes(value: number, unit: DelayUnit): number {
  const clean = Math.max(0, Math.round(Number(value) || 0));
  if (unit === 'days') return Math.min(525600, clean * 1440);
  if (unit === 'hours') return Math.min(525600, clean * 60);
  return Math.min(525600, clean);
}

export function AutomationsCenter() {
  const {
    access,
    data,
    navigate,
    authorName,
    runAutomationsSweep,
    runningAutomationsSweep,
  } = useCrm();

  const [tab, setTab] = useState<ActiveTab>('alerts');
  const [search, setSearch] = useState('');
  const [triggerFilter, setTriggerFilter] = useState<string>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'open' | 'active' | 'acknowledged' | 'all'>('open');
  const [onlyMine, setOnlyMine] = useState(false);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [restoringDefaults, setRestoringDefaults] = useState(false);

  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RecordData | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RecordData | null>(null);
  const [deletingRule, setDeletingRule] = useState(false);

  const rules = data.automation_rules;
  const alerts = data.automation_alerts;

  const stats = useMemo(() => {
    const enabledRules = rules.filter((r) => r.enabled).length;
    const openAlerts = alerts.filter((a) => a.status === 'active' || a.status === 'acknowledged');
    const activeAlerts = alerts.filter((a) => a.status === 'active').length;
    const urgentOpen = openAlerts.filter((a) => a.severity === 'urgent').length;
    const totalExecutions = rules.reduce((acc, r) => acc + Number(r.trigger_count ?? 0), 0);
    const linkedTasks = alerts.filter((a) => Boolean(a.task_id)).length;
    return {
      enabledRules,
      totalRules: rules.length,
      openAlertsCount: openAlerts.length,
      activeAlerts,
      urgentOpen,
      totalExecutions,
      linkedTasks,
    };
  }, [alerts, rules]);

  const missingDefaultsCount = useMemo(() => {
    const existingIds = new Set(rules.map((r) => r.id));
    return DEFAULT_AUTOMATION_RULES.filter((d) => !existingIds.has(d.id)).length;
  }, [rules]);

  const filteredAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alerts.filter((a) => {
      if (statusFilter === 'open') {
        if (a.status !== 'active' && a.status !== 'acknowledged') return false;
      } else if (statusFilter !== 'all' && a.status !== statusFilter) {
        return false;
      }
      if (triggerFilter !== 'all' && a.trigger_type !== triggerFilter) return false;
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (onlyMine && a.target_uid !== access.uid) return false;
      if (q) {
        const hay = `${a.title ?? ''} ${a.message ?? ''} ${a.rule_name ?? ''} ${a.action_taken ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [alerts, statusFilter, triggerFilter, severityFilter, onlyMine, access.uid, search]);

  const historyAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alerts.filter((a) => {
      if (triggerFilter !== 'all' && a.trigger_type !== triggerFilter) return false;
      if (q) {
        const hay = `${a.title ?? ''} ${a.message ?? ''} ${a.rule_name ?? ''} ${a.action_taken ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [alerts, triggerFilter, search]);

  const openEntityForAlert = (alert: RecordData) => {
    if (alert.investor_id) {
      navigate(`/leads/${encodeURIComponent(alert.investor_id)}`);
      return;
    }
    if (alert.brand_id) {
      navigate(`/marcas/${encodeURIComponent(alert.brand_id)}`);
      return;
    }
    if (alert.opportunity_id || alert.entity_kind === 'opportunity') {
      navigate('/oportunidades');
      return;
    }
    if (alert.entity_kind === 'conversation') {
      navigate('/comunicaciones');
      return;
    }
    if (alert.task_id || alert.entity_kind === 'task') {
      navigate('/mis-tareas');
      return;
    }
    if (alert.entity_kind === 'meeting') {
      navigate('/calendario');
      return;
    }
    navigate('/dashboard');
  };

  const handleManualSweep = async () => {
    try {
      const res = await runAutomationsSweep(true);
      if (res.alertsCreated === 0) {
        toast.success('Evaluación completada: no hay nuevas condiciones pendientes.');
      } else {
        toast.success(
          `Evaluación completada: ${res.alertsCreated} ${res.alertsCreated === 1 ? 'alerta nueva' : 'alertas nuevas'}${res.tasksCreated ? `, ${res.tasksCreated} tareas creadas` : ''}${res.leadsAssigned ? `, ${res.leadsAssigned} leads asignados` : ''}.`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo ejecutar la evaluación.');
    }
  };

  const handleAlertStatus = async (alert: RecordData, nextStatus: 'acknowledged' | 'resolved' | 'dismissed') => {
    setBusyId(alert.id);
    try {
      await updateAutomationAlertStatus(access, alert, nextStatus);
      toast.success(
        nextStatus === 'resolved'
          ? 'Alerta marcada como resuelta.'
          : nextStatus === 'dismissed'
            ? 'Alerta descartada.'
            : 'Alerta marcada como vista.',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo actualizar la alerta.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateTaskFromAlert = async (alert: RecordData) => {
    setBusyId(alert.id);
    try {
      await createTaskFromAutomationAlert(access, alert);
      toast.success('Tarea de seguimiento creada y vinculada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo crear la tarea.');
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkResolve = async (nextStatus: 'acknowledged' | 'resolved') => {
    const targets = filteredAlerts.filter((a) =>
      nextStatus === 'acknowledged' ? a.status === 'active' : a.status === 'active' || a.status === 'acknowledged',
    );
    if (targets.length === 0) return;
    setBulkBusy(true);
    try {
      const count = await bulkUpdateAutomationAlertStatus(access, targets, nextStatus);
      toast.success(
        nextStatus === 'resolved'
          ? `${count} alertas marcadas como resueltas.`
          : `${count} alertas marcadas como vistas.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al actualizar alertas.');
    } finally {
      setBulkBusy(false);
    }
  };

  const handleToggleRule = async (rule: RecordData) => {
    setBusyId(rule.id);
    try {
      const next = !rule.enabled;
      await toggleAutomationRule(access, rule, next);
      toast.success(next ? `Regla "${rule.name}" activada.` : `Regla "${rule.name}" pausada.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo cambiar el estado de la regla.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRestoreDefaults = async () => {
    setRestoringDefaults(true);
    try {
      const restored = await restoreDefaultAutomationRules(access);
      toast.success(
        restored > 0
          ? `Se restauraron ${restored} reglas predeterminadas.`
          : 'Todas las reglas predeterminadas ya están configuradas.',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron restaurar las reglas.');
    } finally {
      setRestoringDefaults(false);
    }
  };

  const handleDeleteRule = async () => {
    if (!deleteTarget) return;
    setDeletingRule(true);
    try {
      await deleteAutomationRule(access, deleteTarget);
      toast.success('Regla eliminada.');
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo eliminar la regla.');
    } finally {
      setDeletingRule(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageTitle
        eyebrow="BELIRA · Automatización Comercial"
        title="Centro de automatizaciones"
        description="Reglas configurables de seguimiento, alertas SLA, reuniones próximas, tareas vencidas y asignación de leads en tiempo real."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => void handleManualSweep()}
              disabled={runningAutomationsSweep}
            >
              {runningAutomationsSweep ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : (
                <Play size={15} />
              )}
              {runningAutomationsSweep ? 'Evaluando…' : 'Evaluar ahora'}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setEditingRule(null);
                setRuleModalOpen(true);
              }}
            >
              <Plus size={16} />
              Nueva regla
            </Button>
          </>
        }
      />

      {/* KPI Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="metric">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Reglas activas
              </p>
              <p className="metric-number mt-2">{stats.enabledRules}</p>
            </div>
            <div className="metric-icon">
              <Zap size={20} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            De {stats.totalRules} reglas configuradas
          </p>
        </div>

        <div className="metric">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Alertas abiertas
              </p>
              <p className="metric-number mt-2">{stats.openAlertsCount}</p>
            </div>
            <div className="metric-icon-muted">
              <BellRing size={20} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {stats.activeAlerts} sin revisar todavía
          </p>
        </div>

        <div className="metric">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Prioridad urgente
              </p>
              <p className="metric-number mt-2">{stats.urgentOpen}</p>
            </div>
            <div className="metric-icon-muted">
              <AlertTriangle size={20} className={stats.urgentOpen > 0 ? 'text-destructive' : ''} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Vencimientos, reuniones o SLA críticos
          </p>
        </div>

        <div className="metric">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Disparos acumulados
              </p>
              <p className="metric-number mt-2">{stats.totalExecutions}</p>
            </div>
            <div className="metric-icon-muted">
              <Sparkles size={20} className="text-primary" />
            </div>
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {stats.linkedTasks} tareas generadas desde alertas
          </p>
        </div>
      </div>

      {/* Section Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-secondary/70 border border-border">
          <button
            type="button"
            onClick={() => setTab('alerts')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              tab === 'alerts'
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground hover:bg-card/60'
            }`}
          >
            <BellRing size={14} />
            <span>Alertas activas</span>
            {stats.openAlertsCount > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                  tab === 'alerts'
                    ? 'bg-white/20 text-white'
                    : 'bg-primary/15 text-primary'
                }`}
              >
                {stats.openAlertsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setTab('rules')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              tab === 'rules'
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground hover:bg-card/60'
            }`}
          >
            <Zap size={14} />
            <span>Reglas configurables ({rules.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('history')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              tab === 'history'
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground hover:bg-card/60'
            }`}
          >
            <History size={14} />
            <span>Historial ({alerts.length})</span>
          </button>
        </div>

        {tab === 'rules' && missingDefaultsCount > 0 && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleRestoreDefaults()}
            disabled={restoringDefaults}
          >
            {restoringDefaults ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : (
              <RotateCcw size={14} />
            )}
            Restaurar reglas base ({missingDefaultsCount})
          </Button>
        )}
      </div>

      {/* TAB 1: ACTIVE ALERTS */}
      {tab === 'alerts' && (
        <div className="space-y-4">
          <div className="panel p-4 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                className="field !pl-9 !h-9 text-xs"
                placeholder="Buscar alerta por contacto, marca o regla…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select
              className="field !w-auto !h-9 text-xs min-w-[175px]"
              aria-label="Filtrar por tipo de regla"
              value={triggerFilter}
              onChange={(e) => setTriggerFilter(e.target.value)}
            >
              <option value="all">Todos los disparadores</option>
              {Object.entries(automationTriggerLabels).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>

            <select
              className="field !w-auto !h-9 text-xs"
              aria-label="Filtrar por prioridad"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
            >
              <option value="all">Todas las prioridades</option>
              <option value="urgent">Urgente</option>
              <option value="warning">Atención</option>
              <option value="info">Informativa</option>
            </select>

            <select
              className="field !w-auto !h-9 text-xs"
              aria-label="Filtrar por estado de alerta"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
            >
              <option value="open">Pendientes (Activas + Vistas)</option>
              <option value="active">Solo sin revisar</option>
              <option value="acknowledged">Solo vistas</option>
              <option value="all">Todas</option>
            </select>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer px-2">
              <input
                type="checkbox"
                className="rounded border-border accent-primary"
                checked={onlyMine}
                onChange={(e) => setOnlyMine(e.target.checked)}
              />
              <span>Solo mis alertas</span>
            </label>

            {filteredAlerts.some((a) => a.status === 'active' || a.status === 'acknowledged') && (
              <div className="flex items-center gap-2 ml-auto">
                {filteredAlerts.some((a) => a.status === 'active') && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={bulkBusy}
                    onClick={() => void handleBulkResolve('acknowledged')}
                  >
                    <Check size={14} />
                    Marcar vistas
                  </Button>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={bulkBusy}
                  onClick={() => void handleBulkResolve('resolved')}
                >
                  <CheckCheck size={14} />
                  Resolver visibles
                </Button>
              </div>
            )}
          </div>

          {filteredAlerts.length === 0 ? (
            <div className="panel">
              <Empty
                title="No hay alertas pendientes con estos filtros"
                action={() => void handleManualSweep()}
                actionLabel="Evaluar reglas ahora"
              >
                Cuando una regla detecte seguimientos pendientes, mensajes sin responder, tareas vencidas o cambios en el pipeline, aparecerá acá.
              </Empty>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredAlerts.map((alert) => {
                const Icon = triggerIcon(String(alert.trigger_type || ''));
                const isBusy = busyId === alert.id;
                const isOpen = alert.status === 'active' || alert.status === 'acknowledged';
                return (
                  <div
                    key={alert.id}
                    className={`panel p-4 sm:p-5 transition-colors ${
                      alert.status === 'active' ? 'border-primary/40' : ''
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="size-10 rounded-xl bg-accent border border-primary/25 text-primary flex items-center justify-center shrink-0 mt-0.5">
                          <Icon size={18} />
                        </div>
                        <div className="min-w-0 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${severityStyle(alert.severity)}`}
                            >
                              {automationSeverityLabels[
                                (alert.severity as AutomationSeverity) || 'info'
                              ] || 'Informativa'}
                            </span>
                            <span className="badge text-[11px]">
                              {automationAlertStatusLabels[
                                (alert.status as keyof typeof automationAlertStatusLabels) || 'active'
                              ] || alert.status}
                            </span>
                            <span className="text-xs text-muted-foreground">
                              {alert.rule_name ||
                                automationTriggerLabels[alert.trigger_type as AutomationTriggerType] ||
                                'Regla automática'}
                            </span>
                            <span className="text-xs text-muted-foreground tabular-nums">
                              · {dateLabel(alert.triggered_at, true)}
                            </span>
                          </div>

                          <h3 className="text-sm sm:text-base font-bold text-foreground">
                            {alert.title}
                          </h3>
                          <p className="text-xs sm:text-sm text-muted-foreground">
                            {alert.message}
                          </p>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground">
                            <span>
                              Acción: <strong className="text-foreground font-medium">{alert.action_taken}</strong>
                            </span>
                            {alert.target_uid && (
                              <span>
                                Responsable: <strong className="text-foreground font-medium">{authorName(alert.target_uid)}</strong>
                              </span>
                            )}
                            {alert.task_id && (
                              <button
                                type="button"
                                onClick={() => navigate('/mis-tareas')}
                                className="inline-flex items-center gap-1 text-primary font-semibold hover:underline"
                              >
                                <ListChecks size={13} />
                                Ver tarea vinculada
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openEntityForAlert(alert)}
                        >
                          <ExternalLink size={14} />
                          Abrir ficha
                        </Button>

                        {!alert.task_id && isOpen && (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleCreateTaskFromAlert(alert)}
                          >
                            <ListChecks size={14} />
                            Crear tarea
                          </Button>
                        )}

                        {alert.status === 'active' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => void handleAlertStatus(alert, 'acknowledged')}
                            title="Marcar como vista"
                          >
                            <Check size={14} />
                            Vista
                          </Button>
                        )}

                        {isOpen && (
                          <>
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={isBusy}
                              onClick={() => void handleAlertStatus(alert, 'resolved')}
                            >
                              <CheckCheck size={14} />
                              Resolver
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={isBusy}
                              aria-label="Descartar alerta"
                              title="Descartar alerta"
                              onClick={() => void handleAlertStatus(alert, 'dismissed')}
                            >
                              <X size={15} />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CONFIGURABLE RULES */}
      {tab === 'rules' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {rules.length === 0 ? (
            <div className="panel lg:col-span-2">
              <Empty
                title="No hay reglas de automatización configuradas"
                action={() => void handleRestoreDefaults()}
                actionLabel="Cargar 8 reglas recomendadas"
              >
                Creá reglas personalizadas o restaurá las 8 automatizaciones base de BELIRA.
              </Empty>
            </div>
          ) : (
            rules.map((rule) => {
              const trigger = (rule.trigger_type || 'follow_up_reminder') as AutomationTriggerType;
              const Icon = triggerIcon(trigger);
              const isBusy = busyId === rule.id;
              const canDelete = access.isAdmin || rule.created_by === access.uid;

              return (
                <div
                  key={rule.id}
                  className={`panel p-5 flex flex-col justify-between gap-4 transition-all ${
                    rule.enabled ? 'border-primary/30' : 'opacity-80'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`size-10 rounded-xl flex items-center justify-center shrink-0 border ${
                            rule.enabled
                              ? 'bg-accent border-primary/30 text-primary'
                              : 'bg-secondary border-border text-muted-foreground'
                          }`}
                        >
                          <Icon size={18} />
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-base font-bold text-foreground truncate">
                            {rule.name}
                          </h3>
                          <p className="text-xs text-primary font-semibold mt-0.5">
                            {automationTriggerLabels[trigger] || trigger}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(rule.enabled)}
                        aria-label={rule.enabled ? `Pausar ${rule.name}` : `Activar ${rule.name}`}
                        disabled={isBusy}
                        onClick={() => void handleToggleRule(rule)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                          rule.enabled
                            ? 'bg-primary border-primary'
                            : 'bg-secondary border-border'
                        }`}
                      >
                        <span
                          className={`inline-block size-4 transform rounded-full bg-white shadow transition-transform ${
                            rule.enabled ? 'translate-x-5.5' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                      {rule.description || automationTriggerDescriptions[trigger]}
                    </p>

                    <div className="grid grid-cols-2 gap-2.5 pt-1 text-xs">
                      <div className="rounded-lg bg-secondary/60 border border-border px-3 py-2">
                        <span className="text-[10.5px] uppercase tracking-wider text-muted-foreground block">
                          Alcance y ventana
                        </span>
                        <span className="font-semibold text-foreground">
                          {automationScopeLabels[(rule.entity_scope as AutomationEntityScope) || 'all']}{' '}
                          · {formatDelayLabel(trigger, Number(rule.delay_minutes ?? 0))}
                        </span>
                      </div>

                      <div className="rounded-lg bg-secondary/60 border border-border px-3 py-2">
                        <span className="text-[10.5px] uppercase tracking-wider text-muted-foreground block">
                          Acción configurada
                        </span>
                        <span className="font-semibold text-foreground">
                          {automationActionLabels[(rule.action_type as AutomationActionType) || 'notify_and_alert']}
                        </span>
                      </div>

                      <div className="rounded-lg bg-secondary/60 border border-border px-3 py-2">
                        <span className="text-[10.5px] uppercase tracking-wider text-muted-foreground block">
                          Asignación
                        </span>
                        <span className="font-semibold text-foreground">
                          {rule.assignment_mode === 'fixed' && rule.assignee_id
                            ? authorName(rule.assignee_id)
                            : automationAssignmentLabels[
                                (rule.assignment_mode as AutomationAssignmentMode) || 'entity_owner'
                              ]}
                        </span>
                      </div>

                      <div className="rounded-lg bg-secondary/60 border border-border px-3 py-2">
                        <span className="text-[10.5px] uppercase tracking-wider text-muted-foreground block">
                          Frecuencia / Filtro
                        </span>
                        <span className="font-semibold text-foreground tabular-nums">
                          Cada {rule.cooldown_hours ?? 24}h
                          {rule.target_channel && rule.target_channel !== 'all'
                            ? ` · ${channelNames[rule.target_channel] || rule.target_channel}`
                            : ''}
                          {rule.target_stage ? ` · ${rule.target_stage}` : ''}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border text-xs text-muted-foreground">
                    <div className="tabular-nums">
                      <span>{Number(rule.trigger_count ?? 0)} ejecuciones</span>
                      {rule.last_run_at && (
                        <span> · Última: {dateLabel(rule.last_run_at, true)}</span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setEditingRule(rule);
                          setRuleModalOpen(true);
                        }}
                      >
                        <Pencil size={13} />
                        Configurar
                      </Button>
                      {canDelete && (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Eliminar regla ${rule.name}`}
                          onClick={() => setDeleteTarget(rule)}
                        >
                          <Trash2 size={14} className="text-destructive" />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: EXECUTION HISTORY */}
      {tab === 'history' && (
        <div className="panel overflow-hidden">
          <div className="p-4 border-b border-border flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                className="field !pl-9 !h-9 text-xs"
                placeholder="Buscar en el historial de automatizaciones…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <select
              className="field !w-auto !h-9 text-xs"
              aria-label="Filtrar historial por tipo"
              value={triggerFilter}
              onChange={(e) => setTriggerFilter(e.target.value)}
            >
              <option value="all">Todas las reglas</option>
              {Object.entries(automationTriggerLabels).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {historyAlerts.length === 0 ? (
            <Empty title="Todavía no hay ejecuciones registradas">
              Acá vas a ver cada alerta disparada, tarea generada o lead asignado por las automatizaciones.
            </Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="crm-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Regla</th>
                    <th>Detalle</th>
                    <th>Acción ejecutada</th>
                    <th>Responsable</th>
                    <th>Estado</th>
                    <th className="text-right">Ficha</th>
                  </tr>
                </thead>
                <tbody>
                  {historyAlerts.slice(0, 120).map((alert) => (
                    <tr key={alert.id}>
                      <td className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        {dateLabel(alert.triggered_at, true)}
                      </td>
                      <td className="text-xs font-semibold text-foreground">
                        {alert.rule_name ||
                          automationTriggerLabels[alert.trigger_type as AutomationTriggerType] ||
                          alert.trigger_type}
                      </td>
                      <td className="max-w-md">
                        <p className="text-sm font-semibold text-foreground truncate">
                          {alert.title}
                        </p>
                        <p className="text-xs text-muted-foreground line-clamp-1">
                          {alert.message}
                        </p>
                      </td>
                      <td className="text-xs text-muted-foreground">{alert.action_taken}</td>
                      <td className="text-xs text-foreground">
                        {alert.target_uid ? authorName(alert.target_uid) : 'Equipo'}
                      </td>
                      <td>
                        <span className="badge text-[11px]">
                          {automationAlertStatusLabels[
                            (alert.status as keyof typeof automationAlertStatusLabels) || 'active'
                          ] || alert.status}
                        </span>
                      </td>
                      <td className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEntityForAlert(alert)}
                        >
                          <ExternalLink size={14} />
                          Abrir
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Rule Modal */}
      {ruleModalOpen && (
        <AutomationRuleModal
          open={ruleModalOpen}
          rule={editingRule}
          profiles={data.profiles}
          stages={data.stages}
          onClose={() => {
            setRuleModalOpen(false);
            setEditingRule(null);
          }}
        />
      )}

      {/* Delete Rule Confirm */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteRule()}
        title="Eliminar regla de automatización"
        description={`¿Querés eliminar "${deleteTarget?.name}"? Las alertas previas del historial se conservarán, pero la regla dejará de evaluarse.`}
        confirmLabel="Eliminar regla"
        destructive
        busy={deletingRule}
      />
    </div>
  );
}

function AutomationRuleModal({
  open,
  rule,
  profiles,
  stages,
  onClose,
}: {
  open: boolean;
  rule: RecordData | null;
  profiles: RecordData[];
  stages: RecordData[];
  onClose: () => void;
}) {
  const { access } = useCrm();
  const initialDelay = splitDelay(Number(rule?.delay_minutes ?? 60));

  const [name, setName] = useState(String(rule?.name ?? ''));
  const [description, setDescription] = useState(String(rule?.description ?? ''));
  const [triggerType, setTriggerType] = useState<AutomationTriggerType>(
    (rule?.trigger_type as AutomationTriggerType) || 'follow_up_reminder',
  );
  const [entityScope, setEntityScope] = useState<AutomationEntityScope>(
    (rule?.entity_scope as AutomationEntityScope) || 'investors',
  );
  const [delayVal, setDelayVal] = useState<number>(rule ? initialDelay.value : 48);
  const [delayUnit, setDelayUnit] = useState<DelayUnit>(rule ? initialDelay.unit : 'hours');
  const [targetChannel, setTargetChannel] = useState<string>(String(rule?.target_channel ?? 'all'));
  const [targetStage, setTargetStage] = useState<string>(String(rule?.target_stage ?? ''));
  const [actionType, setActionType] = useState<AutomationActionType>(
    (rule?.action_type as AutomationActionType) || 'notify_and_alert',
  );
  const [assignmentMode, setAssignmentMode] = useState<AutomationAssignmentMode>(
    (rule?.assignment_mode as AutomationAssignmentMode) || 'entity_owner',
  );
  const [assigneeId, setAssigneeId] = useState<string>(String(rule?.assignee_id ?? ''));
  const [taskTitleTemplate, setTaskTitleTemplate] = useState(
    String(rule?.task_title_template ?? 'Seguimiento comercial: {{entity}}'),
  );
  const [taskPriority, setTaskPriority] = useState<'Alta' | 'Media' | 'Baja'>(
    rule?.task_priority === 'Alta' || rule?.task_priority === 'Baja' ? rule.task_priority : 'Media',
  );
  const [cooldownHours, setCooldownHours] = useState<number>(Number(rule?.cooldown_hours ?? 24));
  const [enabled, setEnabled] = useState<boolean>(rule ? Boolean(rule.enabled) : true);
  const [notifyToast, setNotifyToast] = useState<boolean>(
    rule ? Boolean(rule.notify_toast) : true,
  );
  const [saving, setSaving] = useState(false);

  const stageOptions = useMemo(() => {
    const kind =
      triggerType === 'opportunity_stage_change'
        ? 'opportunity'
        : entityScope === 'brands'
          ? 'brand'
          : entityScope === 'investors' || triggerType === 'lead_assignment'
            ? 'investor'
            : null;
    return stages
      .filter((s) => !kind || s.kind === kind)
      .map((s) => String(s.name || ''))
      .filter(Boolean);
  }, [stages, triggerType, entityScope]);

  const showChannelField =
    triggerType === 'new_message' || triggerType === 'unanswered_contact';
  const showDelayFields =
    triggerType !== 'new_message' && triggerType !== 'opportunity_stage_change';
  const showTaskFields =
    actionType === 'create_task' || actionType === 'notify_and_create_task';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error('Indicá un nombre para la regla.');
      return;
    }
    if (assignmentMode === 'fixed' && !assigneeId) {
      toast.error('Seleccioná un integrante del equipo para la asignación fija.');
      return;
    }
    setSaving(true);
    try {
      await saveAutomationRule(access, rule?.id ?? null, {
        name: name.trim(),
        description: description.trim(),
        trigger_type: triggerType,
        enabled,
        entity_scope: entityScope,
        delay_minutes: showDelayFields ? toMinutes(delayVal, delayUnit) : 0,
        target_stage: targetStage.trim() || null,
        target_channel: showChannelField ? targetChannel || 'all' : null,
        action_type: actionType,
        assignee_id: assignmentMode === 'fixed' ? assigneeId || null : null,
        assignment_mode: assignmentMode,
        task_title_template: taskTitleTemplate.trim(),
        task_priority: taskPriority,
        cooldown_hours: Math.max(1, Math.min(720, Number(cooldownHours) || 24)),
        notify_toast: notifyToast,
      });
      toast.success(rule ? 'Regla actualizada.' : 'Nueva regla creada.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la regla.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title={rule ? 'Configurar regla de automatización' : 'Nueva regla de automatización'}
      description="Definí cuándo se dispara la regla y qué acción ejecuta automáticamente en BELIRA."
      maxWidth="max-w-2xl"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="field-label" htmlFor="rule-name">
              Nombre de la regla *
            </label>
            <input
              id="rule-name"
              className="field"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej: Alerta de seguimiento a leads calificados"
              maxLength={160}
              required
            />
          </div>

          <div>
            <label className="field-label" htmlFor="rule-trigger">
              Disparador
            </label>
            <select
              id="rule-trigger"
              className="field"
              value={triggerType}
              onChange={(e) => {
                const next = e.target.value as AutomationTriggerType;
                setTriggerType(next);
                if (next === 'unanswered_contact' || next === 'new_message') {
                  setEntityScope('conversations');
                } else if (next === 'upcoming_meeting') {
                  setEntityScope('meetings');
                } else if (next === 'overdue_task') {
                  setEntityScope('tasks');
                } else if (next === 'opportunity_stage_change') {
                  setEntityScope('opportunities');
                } else if (next === 'lead_assignment') {
                  setEntityScope('investors');
                  setActionType('assign_owner');
                  setAssignmentMode('round_robin');
                }
              }}
            >
              {Object.entries(automationTriggerLabels).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-muted-foreground mt-1">
              {automationTriggerDescriptions[triggerType]}
            </p>
          </div>

          <div>
            <label className="field-label" htmlFor="rule-scope">
              Módulo / Alcance
            </label>
            <select
              id="rule-scope"
              className="field"
              value={entityScope}
              onChange={(e) => setEntityScope(e.target.value as AutomationEntityScope)}
            >
              {Object.entries(automationScopeLabels).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {showDelayFields && (
            <div>
              <label className="field-label" htmlFor="rule-delay-val">
                {triggerType === 'upcoming_meeting'
                  ? 'Anticipación antes de la reunión'
                  : 'Tiempo de espera / umbral'}
              </label>
              <div className="flex gap-2">
                <input
                  id="rule-delay-val"
                  type="number"
                  min={0}
                  max={365}
                  className="field w-28 tabular-nums"
                  value={delayVal}
                  onChange={(e) => setDelayVal(Number(e.target.value))}
                />
                <select
                  className="field flex-1"
                  aria-label="Unidad de tiempo"
                  value={delayUnit}
                  onChange={(e) => setDelayUnit(e.target.value as DelayUnit)}
                >
                  <option value="minutes">Minutos</option>
                  <option value="hours">Horas</option>
                  <option value="days">Días</option>
                </select>
              </div>
            </div>
          )}

          {showChannelField && (
            <div>
              <label className="field-label" htmlFor="rule-channel">
                Canal de comunicación
              </label>
              <select
                id="rule-channel"
                className="field"
                value={targetChannel}
                onChange={(e) => setTargetChannel(e.target.value)}
              >
                <option value="all">Todos (WhatsApp, Instagram y Email)</option>
                <option value="whatsapp">Solo WhatsApp Business</option>
                <option value="instagram">Solo Instagram Direct</option>
                <option value="email">Solo Correo electrónico</option>
              </select>
            </div>
          )}

          <div>
            <label className="field-label" htmlFor="rule-stage">
              Filtrar por etapa / estado (opcional)
            </label>
            <select
              id="rule-stage"
              className="field"
              value={targetStage}
              onChange={(e) => setTargetStage(e.target.value)}
            >
              <option value="">Cualquier estado o etapa</option>
              {stageOptions.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="field-label" htmlFor="rule-action">
              Acción automática
            </label>
            <select
              id="rule-action"
              className="field"
              value={actionType}
              onChange={(e) => setActionType(e.target.value as AutomationActionType)}
            >
              {Object.entries(automationActionLabels).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="field-label" htmlFor="rule-assign-mode">
              Asignación de responsable
            </label>
            <select
              id="rule-assign-mode"
              className="field"
              value={assignmentMode}
              onChange={(e) => setAssignmentMode(e.target.value as AutomationAssignmentMode)}
            >
              {Object.entries(automationAssignmentLabels).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {assignmentMode === 'fixed' && (
            <div>
              <label className="field-label" htmlFor="rule-assignee">
                Integrante asignado *
              </label>
              <select
                id="rule-assignee"
                className="field"
                value={assigneeId}
                onChange={(e) => setAssigneeId(e.target.value)}
              >
                <option value="">Seleccionar integrante…</option>
                {profiles.map((p) => (
                  <option key={p.uid || p.id} value={p.uid || p.id}>
                    {p.display_name || p.email}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="field-label" htmlFor="rule-cooldown">
              Evitar repetir alerta durante (horas)
            </label>
            <input
              id="rule-cooldown"
              type="number"
              min={1}
              max={720}
              className="field tabular-nums"
              value={cooldownHours}
              onChange={(e) => setCooldownHours(Number(e.target.value))}
            />
          </div>

          {showTaskFields && (
            <>
              <div>
                <label className="field-label" htmlFor="rule-task-tpl">
                  Título de la tarea generada
                </label>
                <input
                  id="rule-task-tpl"
                  className="field"
                  value={taskTitleTemplate}
                  onChange={(e) => setTaskTitleTemplate(e.target.value)}
                  placeholder="Ej: Seguimiento: {{entity}}"
                  maxLength={200}
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Podés usar <code>{'{{entity}}'}</code> para incluir el nombre de la marca o lead.
                </p>
              </div>

              <div>
                <label className="field-label" htmlFor="rule-task-prio">
                  Prioridad de la tarea
                </label>
                <select
                  id="rule-task-prio"
                  className="field"
                  value={taskPriority}
                  onChange={(e) =>
                    setTaskPriority(e.target.value as 'Alta' | 'Media' | 'Baja')
                  }
                >
                  <option value="Alta">Alta</option>
                  <option value="Media">Media</option>
                  <option value="Baja">Baja</option>
                </select>
              </div>
            </>
          )}

          <div className="sm:col-span-2">
            <label className="field-label" htmlFor="rule-desc">
              Descripción interna
            </label>
            <textarea
              id="rule-desc"
              className="field !h-20"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Explicá el criterio comercial de esta regla…"
              maxLength={500}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-6 pt-2">
          <label className="inline-flex items-center gap-2 text-sm text-foreground cursor-pointer">
            <input
              type="checkbox"
              className="rounded border-border accent-primary"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>Regla activa</span>
          </label>

          <label className="inline-flex items-center gap-2 text-sm text-foreground cursor-pointer">
            <input
              type="checkbox"
              className="rounded border-border accent-primary"
              checked={notifyToast}
              onChange={(e) => setNotifyToast(e.target.checked)}
            />
            <span>Mostrar aviso emergente al dispararse</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-4 border-t border-border">
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving && <LoaderCircle size={15} className="animate-spin" />}
            {rule ? 'Guardar cambios' : 'Crear regla'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
