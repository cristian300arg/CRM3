import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  Mail,
  MessageCircle,
  Pause,
  Pencil,
  Phone,
  Play,
  Plus,
  SkipForward,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { localDateKey } from '../../lib/crm/availability';
import { normalizeDigits } from '../../lib/crm/channelSync';
import { useCrm } from '../../lib/crm/CrmContext';
import {
  ensureConversation,
  removeRecord,
  saveCall,
  saveMessage,
  saveNote,
  saveTask,
  touchLeadLastContact,
} from '../../lib/crm/db';
import { computeLeadMeta } from '../../lib/crm/leads';
import {
  callOutcomes,
  dateLabel,
  money,
  taskTypes,
  type RecordData,
  type TaskType,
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
import { EditorModal } from './EditorModal';

function priorityWeight(priority?: string): number {
  if (priority === 'Alta') return 0;
  if (priority === 'Media') return 1;
  return 2;
}

function sortTasksForQueue(a: RecordData, b: RecordData): number {
  const dueA = String(a.due_at ?? '9999');
  const dueB = String(b.due_at ?? '9999');
  if (dueA !== dueB) return dueA.localeCompare(dueB);
  const pDiff = priorityWeight(a.priority) - priorityWeight(b.priority);
  if (pDiff !== 0) return pDiff;
  return String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
}

function localDateTimeValue(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 24 * 60 * 60 * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function MyTasks() {
  const { access, data, loading, navigate, authorName, refreshTables } = useCrm();

  const [assigneeFilter, setAssigneeFilter] = useState<string>(access.uid);
  const [queueTab, setQueueTab] = useState<'all_pending' | 'today' | 'overdue' | 'completed'>('all_pending');
  const [statusFilter, setStatusFilter] = useState<string>('active');
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [priorityFilter, setPriorityFilter] = useState<string>('');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [page, setPage] = useState(0);

  const [editor, setEditor] = useState<RecordData | null | false>(false);
  const [removing, setRemoving] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);

  // Sequential focus mode ("Comenzar tareas")
  const [runnerActive, setRunnerActive] = useState(false);
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [completedSessionCount, setCompletedSessionCount] = useState(0);
  const [outcomeInput, setOutcomeInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [rescheduleAt, setRescheduleAt] = useState('');
  const [createFollowUp, setCreateFollowUp] = useState(false);
  const [followUpTitle, setFollowUpTitle] = useState('');
  const [followUpType, setFollowUpType] = useState<TaskType>('Seguimiento');
  const [followUpDue, setFollowUpDue] = useState('');
  const [logCallAlso, setLogCallAlso] = useState(false);
  const [callOutcomeInput, setCallOutcomeInput] = useState<string>('Contestó');

  const nowMs = Date.now();

  const pendingQueue = useMemo(() => {
    return data.tasks
      .filter((t) => {
        if (t.status === 'Completada') return false;
        if (assigneeFilter === 'mine' || assigneeFilter === access.uid) {
          if (t.assignee_id && t.assignee_id !== access.uid) return false;
          if (!t.assignee_id && t.created_by !== access.uid) return false;
        } else if (assigneeFilter && assigneeFilter !== 'all') {
          if (t.assignee_id !== assigneeFilter) return false;
        }
        if (typeFilter && (t.task_type ?? '') !== typeFilter) return false;
        if (priorityFilter && (t.priority ?? '') !== priorityFilter) return false;
        return true;
      })
      .sort(sortTasksForQueue);
  }, [data.tasks, assigneeFilter, access.uid, typeFilter, priorityFilter]);

  const orderedSessionQueue = useMemo(() => {
    const skippedSet = new Set(skippedIds);
    const primary = pendingQueue.filter((t) => !skippedSet.has(t.id));
    const skipped = pendingQueue.filter((t) => skippedSet.has(t.id));
    return [...primary, ...skipped];
  }, [pendingQueue, skippedIds]);

  const currentRunnerTask = runnerActive ? orderedSessionQueue[0] ?? null : null;

  const filteredList = useMemo(() => {
    const todayStr = localDateKey(new Date());
    return data.tasks
      .filter((t) => {
        if (assigneeFilter === access.uid) {
          if (t.assignee_id && t.assignee_id !== access.uid) return false;
          if (!t.assignee_id && t.created_by !== access.uid) return false;
        } else if (assigneeFilter && assigneeFilter !== 'all') {
          if (t.assignee_id !== assigneeFilter) return false;
        }

        if (queueTab === 'completed') {
          if (t.status !== 'Completada') return false;
        } else if (queueTab === 'overdue') {
          const ms = t.due_at ? new Date(t.due_at).getTime() : NaN;
          if (t.status === 'Completada' || Number.isNaN(ms) || ms >= nowMs) return false;
        } else if (queueTab === 'today') {
          if (t.status === 'Completada') return false;
          const dueMs = t.due_at ? new Date(t.due_at).getTime() : NaN;
          const dueDay = !Number.isNaN(dueMs) ? localDateKey(new Date(dueMs)) : '';
          if (dueDay !== todayStr) return false;
        } else {
          if (statusFilter === 'active') {
            if (t.status === 'Completada') return false;
          } else if (statusFilter && t.status !== statusFilter) {
            return false;
          }
        }

        if (typeFilter && (t.task_type ?? '') !== typeFilter) return false;
        if (priorityFilter && (t.priority ?? '') !== priorityFilter) return false;
        if (onlyOverdue && queueTab !== 'overdue') {
          const ms = t.due_at ? new Date(t.due_at).getTime() : NaN;
          if (t.status === 'Completada' || Number.isNaN(ms) || ms >= nowMs) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const doneA = a.status === 'Completada' ? 1 : 0;
        const doneB = b.status === 'Completada' ? 1 : 0;
        if (doneA !== doneB) return doneA - doneB;
        return sortTasksForQueue(a, b);
      });
  }, [
    data.tasks,
    assigneeFilter,
    access.uid,
    queueTab,
    statusFilter,
    typeFilter,
    priorityFilter,
    onlyOverdue,
    nowMs,
  ]);

  const pageRows = filteredList.slice(page * 50, page * 50 + 50);

  const overdueCount = useMemo(
    () =>
      pendingQueue.filter((t) => {
        const ms = t.due_at ? new Date(t.due_at).getTime() : NaN;
        return !Number.isNaN(ms) && ms < nowMs;
      }).length,
    [pendingQueue, nowMs],
  );

  const todayCount = useMemo(() => {
    const todayStr = localDateKey(new Date());
    return pendingQueue.filter((t) => {
      const dueMs = t.due_at ? new Date(t.due_at).getTime() : NaN;
      const dueDay = !Number.isNaN(dueMs) ? localDateKey(new Date(dueMs)) : '';
      return dueDay === todayStr;
    }).length;
  }, [pendingQueue]);

  const completedCount = useMemo(
    () =>
      data.tasks.filter((t) => {
        if (t.status !== 'Completada') return false;
        if (assigneeFilter === access.uid) {
          if (t.assignee_id && t.assignee_id !== access.uid) return false;
          if (!t.assignee_id && t.created_by !== access.uid) return false;
        } else if (assigneeFilter && assigneeFilter !== 'all') {
          if (t.assignee_id !== assigneeFilter) return false;
        }
        return true;
      }).length,
    [data.tasks, assigneeFilter, access.uid],
  );

  function resetRunnerInputs(nextTask?: RecordData | null) {
    setOutcomeInput('');
    setNoteInput('');
    setRescheduleOpen(false);
    setRescheduleAt(localDateTimeValue(nextTask?.due_at));
    setCreateFollowUp(false);
    setFollowUpTitle('');
    setFollowUpType('Seguimiento');
    setFollowUpDue(localDateTimeValue());
    setLogCallAlso(nextTask?.task_type === 'Llamada');
    setCallOutcomeInput('Contestó');
  }

  function startRunner() {
    if (pendingQueue.length === 0) {
      toast.info('No hay tareas pendientes en la cola actual.');
      return;
    }
    setSkippedIds([]);
    setCompletedSessionCount(0);
    resetRunnerInputs(pendingQueue[0]);
    setRunnerActive(true);
  }

  function pauseRunner() {
    setRunnerActive(false);
    toast.info('Sesión de tareas pausada. Podés retomarla cuando quieras.');
  }

  function skipCurrentTask() {
    if (!currentRunnerTask) return;
    setSkippedIds((prev) => [...prev.filter((id) => id !== currentRunnerTask.id), currentRunnerTask.id]);
    const remaining = orderedSessionQueue.slice(1);
    resetRunnerInputs(remaining[0] ?? null);
    toast.info('Tarea salteada y movida al final de la cola.');
  }

  async function completeAndAdvance() {
    if (!currentRunnerTask) return;
    setBusy(true);
    try {
      const outcomeText = outcomeInput.trim();
      const noteText = noteInput.trim();

      await saveTask(access, currentRunnerTask.id, {
        ...currentRunnerTask,
        status: 'Completada',
        outcome: outcomeText || currentRunnerTask.outcome || 'Completada',
        completed_at: new Date().toISOString(),
      });

      if (noteText && (currentRunnerTask.investor_id || currentRunnerTask.brand_id)) {
        await saveNote(access, null, {
          brand_id: currentRunnerTask.brand_id ?? null,
          investor_id: currentRunnerTask.investor_id ?? null,
          parent_id: null,
          content: outcomeText ? `[${currentRunnerTask.title} · ${outcomeText}] ${noteText}` : noteText,
        });
      }

      if (currentRunnerTask.investor_id) {
        await touchLeadLastContact(access, currentRunnerTask.investor_id);
      }

      if (createFollowUp && followUpTitle.trim()) {
        await saveTask(access, null, {
          brand_id: currentRunnerTask.brand_id ?? null,
          investor_id: currentRunnerTask.investor_id ?? null,
          opportunity_id: currentRunnerTask.opportunity_id ?? null,
          title: followUpTitle.trim(),
          description: noteText || outcomeText || '',
          task_type: followUpType,
          due_at: followUpDue ? new Date(followUpDue).toISOString() : new Date().toISOString(),
          priority: currentRunnerTask.priority ?? 'Media',
          status: 'Pendiente',
          assignee_id: currentRunnerTask.assignee_id ?? access.uid,
        });
      }

      if (logCallAlso && (currentRunnerTask.investor_id || currentRunnerTask.brand_id)) {
        await saveCall(access, null, {
          investor_id: currentRunnerTask.investor_id ?? null,
          brand_id: currentRunnerTask.brand_id ?? null,
          opportunity_id: currentRunnerTask.opportunity_id ?? null,
          direction: 'outbound',
          outcome: callOutcomeInput || 'Contestó',
          occurred_at: new Date().toISOString(),
          duration_minutes: 0,
          notes: [outcomeText, noteText].filter(Boolean).join(' — '),
        });
      }

      await refreshTables(['tasks', 'notes', 'calls', 'investors', 'audit_logs']);
      setCompletedSessionCount((c) => c + 1);
      const nextQueue = orderedSessionQueue.filter((t) => t.id !== currentRunnerTask.id);
      if (nextQueue.length === 0) {
        setRunnerActive(false);
        toast.success('¡Completaste todas las tareas pendientes de la cola!');
      } else {
        resetRunnerInputs(nextQueue[0]);
        toast.success('Tarea completada. Avanzando a la siguiente.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo completar la tarea.');
    } finally {
      setBusy(false);
    }
  }

  async function rescheduleAndAdvance() {
    if (!currentRunnerTask || !rescheduleAt) {
      toast.error('Elegí la nueva fecha y hora para reprogramar.');
      return;
    }
    setBusy(true);
    try {
      const noteText = noteInput.trim();
      await saveTask(access, currentRunnerTask.id, {
        ...currentRunnerTask,
        due_at: new Date(rescheduleAt).toISOString(),
        outcome: outcomeInput.trim() || currentRunnerTask.outcome || null,
        status: currentRunnerTask.status === 'Completada' ? 'Pendiente' : currentRunnerTask.status,
      });

      if (noteText && (currentRunnerTask.investor_id || currentRunnerTask.brand_id)) {
        await saveNote(access, null, {
          brand_id: currentRunnerTask.brand_id ?? null,
          investor_id: currentRunnerTask.investor_id ?? null,
          parent_id: null,
          content: `[Reprogramada] ${noteText}`,
        });
      }

      await refreshTables(['tasks', 'notes', 'audit_logs']);
      setSkippedIds((prev) => [...prev.filter((id) => id !== currentRunnerTask.id), currentRunnerTask.id]);
      const nextQueue = orderedSessionQueue.slice(1);
      resetRunnerInputs(nextQueue[0] ?? null);
      toast.success('Tarea reprogramada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo reprogramar.');
    } finally {
      setBusy(false);
    }
  }

  async function quickCompleteRow(t: RecordData) {
    setBusy(true);
    try {
      await saveTask(access, t.id, {
        ...t,
        status: t.status === 'Completada' ? 'Pendiente' : 'Completada',
      });
      await refreshTables(['tasks', 'audit_logs']);
      toast.success(t.status === 'Completada' ? 'Tarea reabierta.' : 'Tarea completada.');
    } catch {
      toast.error('No se pudo actualizar.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!removing) return;
    setBusy(true);
    try {
      await removeRecord(access, 'tasks', removing.id);
      await refreshTables(['tasks', 'audit_logs']);
      setRemoving(null);
      toast.success('Tarea eliminada.');
    } catch {
      toast.error('No se pudo eliminar.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading />;

  // Focus Mode Runner View
  if (runnerActive && currentRunnerTask) {
    const lead = currentRunnerTask.investor_id
      ? data.investors.find((i) => i.id === currentRunnerTask.investor_id) ?? null
      : null;
    const brand = currentRunnerTask.brand_id
      ? data.brands.find((b) => b.id === currentRunnerTask.brand_id) ?? null
      : null;
    const opportunity = currentRunnerTask.opportunity_id
      ? data.opportunities.find((o) => o.id === currentRunnerTask.opportunity_id) ?? null
      : null;

    const leadMeta = lead
      ? computeLeadMeta(lead, {
          contacts: data.contacts,
          brands: data.brands,
          brandInvestors: data.brand_investors,
          opportunities: data.opportunities,
          calls: data.calls,
          messages: data.messages,
          tasks: data.tasks,
        })
      : null;

    const recentNotes = data.notes
      .filter((n) =>
        lead
          ? n.investor_id === lead.id
          : brand
            ? n.brand_id === brand.id
            : false,
      )
      .slice(0, 3);

    const waDigits = normalizeDigits(leadMeta?.whatsapp || leadMeta?.phone || String(brand?.details?.whatsapp ?? ''));
    const isTaskOverdue =
      currentRunnerTask.due_at && new Date(currentRunnerTask.due_at).getTime() < Date.now();
    const totalInSession = orderedSessionQueue.length + completedSessionCount;
    const currentStepNumber = completedSessionCount + 1;

    return (
      <div className="space-y-5">
        <div className="panel p-5 flex flex-wrap items-center justify-between gap-4 bg-card">
          <div>
            <p className="eyebrow">MODO DE TRABAJO SECUENCIAL</p>
            <h1 className="text-xl font-bold mt-1">
              Tarea {currentStepNumber} de {totalInSession} · Quedan {orderedSessionQueue.length} pendientes
            </h1>
            <progress
              className="crm-progress mt-2 max-w-md"
              value={completedSessionCount}
              max={Math.max(1, totalInSession)}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={skipCurrentTask} disabled={busy || orderedSessionQueue.length <= 1}>
              <SkipForward size={15} />
              Saltear
            </Button>
            <Button variant="outline" onClick={pauseRunner} disabled={busy}>
              <Pause size={15} />
              Pausar sesión
            </Button>
          </div>
        </div>

        <div className="grid lg:grid-cols-12 gap-5">
          {/* Left: Lead / Entity Summary */}
          <section className="panel p-6 lg:col-span-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <EntityMark name={lead?.name || brand?.name || 'Sin ficha'} />
                <div>
                  <p className="eyebrow">{lead ? 'LEAD / INVERSOR' : brand ? 'MARCA' : 'TAREA INTERNA'}</p>
                  <h2 className="text-lg font-bold mt-0.5">
                    {lead?.name || brand?.name || 'Sin contacto vinculado'}
                  </h2>
                  {(lead?.status || brand?.status) && (
                    <div className="mt-1.5">
                      <Status value={lead?.status || brand?.status} />
                    </div>
                  )}
                </div>
              </div>
              {lead ? (
                <Button size="sm" variant="outline" onClick={() => navigate(`/leads/${lead.id}`)}>
                  <ExternalLink size={14} />
                  Abrir ficha
                </Button>
              ) : brand ? (
                <Button size="sm" variant="outline" onClick={() => navigate(`/marcas/${brand.id}`)}>
                  <ExternalLink size={14} />
                  Abrir ficha
                </Button>
              ) : null}
            </div>

            {lead && leadMeta && (
              <div className="space-y-3 pt-3 border-t text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className="eyebrow">Teléfono / WhatsApp</p>
                    <p className="font-semibold mt-0.5 flex items-center gap-1.5">
                      <Phone size={13} className="text-muted-foreground" />
                      {leadMeta.phone || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="eyebrow">Capital disponible</p>
                    <p className="font-semibold mt-0.5">{lead.capital ? money(lead.capital) : '—'}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="eyebrow">Email</p>
                    <p className="mt-0.5 flex items-center gap-1.5 break-all">
                      <Mail size={13} className="text-muted-foreground shrink-0" />
                      {leadMeta.email || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="eyebrow">Localidad</p>
                    <p className="mt-0.5">
                      {[lead.city, lead.province].filter(Boolean).join(', ') || '—'}
                    </p>
                  </div>
                  <div>
                    <p className="eyebrow">Último contacto</p>
                    <p className="mt-0.5">
                      {leadMeta.lastContactAt ? dateLabel(leadMeta.lastContactAt) : 'Sin registro'}
                    </p>
                  </div>
                </div>

                {leadMeta.franchises.length > 0 && (
                  <div>
                    <p className="eyebrow mb-1">Franquicias de interés</p>
                    <div className="flex flex-wrap gap-1.5">
                      {leadMeta.franchises.map((f) => (
                        <span key={f} className="badge text-xs">
                          {f}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-2">
                  {waDigits && (
                    <button
                      type="button"
                      onClick={async () => {
                        window.open(`https://wa.me/${waDigits}`, '_blank', 'noopener,noreferrer');
                        try {
                          const convId = await ensureConversation(access, 'investors', lead.id, 'whatsapp');
                          await saveMessage(access, null, {
                            conversation_id: convId,
                            brand_id: null,
                            investor_id: lead.id,
                            channel: 'whatsapp',
                            contact_id: null,
                            direction: 'sent',
                            subject: '',
                            content: `Contacto por WhatsApp desde tarea: ${currentRunnerTask.title}`,
                            external_id: null,
                            occurred_at: new Date().toISOString(),
                            area: 'ventas',
                            sender_account: access.email,
                          });
                          await touchLeadLastContact(access, lead.id);
                          await refreshTables(['conversations', 'messages', 'investors', 'audit_logs']);
                          toast.success('WhatsApp abierto y registrado en el historial.');
                        } catch {
                          // non-fatal
                        }
                      }}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border bg-card text-xs font-semibold hover:bg-secondary"
                    >
                      <MessageCircle size={14} />
                      Abrir WhatsApp y registrar
                    </button>
                  )}
                  {leadMeta.email && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/leads/${lead.id}?tab=comunicaciones`)}
                    >
                      <Mail size={14} />
                      Ir a Email / Canal
                    </Button>
                  )}
                </div>
              </div>
            )}

            {opportunity && (
              <div className="p-3 rounded-md bg-secondary/50 border text-xs space-y-1">
                <p className="font-semibold">Oportunidad: {opportunity.title}</p>
                <p className="text-muted-foreground">
                  {opportunity.franchise_name} · Etapa: {opportunity.stage} · {opportunity.probability ?? 0}%
                </p>
              </div>
            )}

            {recentNotes.length > 0 && (
              <div className="pt-3 border-t space-y-2">
                <p className="eyebrow">Últimas notas</p>
                <div className="space-y-2">
                  {recentNotes.map((n) => (
                    <div key={n.id} className="text-xs p-2.5 rounded bg-secondary/40">
                      <p className="text-muted-foreground">
                        {authorName(n.created_by)} · {dateLabel(n.created_at, true)}
                      </p>
                      <p className="mt-1 whitespace-pre-wrap">{n.content}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Right: Action & Outcome Form */}
          <section className="panel p-6 lg:col-span-7 space-y-5">
            <div className="space-y-2 pb-4 border-b">
              <div className="flex flex-wrap items-center gap-2">
                {currentRunnerTask.task_type && (
                  <span className="badge" data-tone="primary">
                    {currentRunnerTask.task_type}
                  </span>
                )}
                <span
                  className="badge"
                  data-tone={currentRunnerTask.priority === 'Alta' ? 'warning' : ''}
                >
                  Prioridad {currentRunnerTask.priority ?? 'Media'}
                </span>
                {isTaskOverdue && (
                  <span className="badge" data-tone="primary">
                    <AlertTriangle size={12} />
                    Vencida
                  </span>
                )}
              </div>
              <h2 className="text-xl font-bold">{currentRunnerTask.title}</h2>
              <p className="text-xs text-muted-foreground">
                Vence: <strong>{dateLabel(currentRunnerTask.due_at, true)}</strong> · Responsable:{' '}
                {authorName(currentRunnerTask.assignee_id)}
              </p>
              {currentRunnerTask.description && (
                <div className="mt-3 p-3.5 rounded-md bg-secondary/40 text-sm whitespace-pre-wrap">
                  {currentRunnerTask.description}
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div>
                <label className="field-label" htmlFor="runner-outcome">
                  Resultado de la gestión
                </label>
                <input
                  id="runner-outcome"
                  className="field"
                  value={outcomeInput}
                  onChange={(e) => setOutcomeInput(e.target.value)}
                  placeholder="Ej: Contestó, interesado en recibir dossier / No contestó, reintentar mañana"
                />
              </div>

              <div>
                <label className="field-label" htmlFor="runner-note">
                  Agregar nota comercial en la ficha (opcional)
                </label>
                <textarea
                  id="runner-note"
                  className="field"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Anotá observaciones clave de esta interacción…"
                />
              </div>

              {(lead || brand) && (
                <div className="rounded-md border p-3.5 bg-secondary/20 space-y-2.5">
                  <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      className="accent-primary size-4"
                      checked={logCallAlso}
                      onChange={(e) => setLogCallAlso(e.target.checked)}
                    />
                    Registrar también como llamada en el historial
                  </label>
                  {logCallAlso && (
                    <select
                      aria-label="Resultado de llamada"
                      className="field"
                      value={callOutcomeInput}
                      onChange={(e) => setCallOutcomeInput(e.target.value)}
                    >
                      {callOutcomes.map((co) => (
                        <option key={co} value={co}>
                          {co}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              <div className="rounded-md border p-3.5 bg-secondary/20 space-y-3">
                <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-primary size-4"
                    checked={createFollowUp}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setCreateFollowUp(next);
                      if (next && !followUpTitle) {
                        setFollowUpTitle(
                          lead?.name ? `Seguimiento a ${lead.name}` : 'Próximo seguimiento',
                        );
                      }
                    }}
                  />
                  Programar próxima tarea al completar
                </label>
                {createFollowUp && (
                  <div className="grid sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-3">
                      <input
                        className="field"
                        placeholder="Título de la próxima tarea"
                        value={followUpTitle}
                        onChange={(e) => setFollowUpTitle(e.target.value)}
                      />
                    </div>
                    <select
                      className="field"
                      value={followUpType}
                      onChange={(e) => setFollowUpType(e.target.value as TaskType)}
                    >
                      {taskTypes.map((tt) => (
                        <option key={tt} value={tt}>
                          {tt}
                        </option>
                      ))}
                    </select>
                    <input
                      type="datetime-local"
                      className="field sm:col-span-2"
                      value={followUpDue}
                      onChange={(e) => setFollowUpDue(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {rescheduleOpen && (
                <div className="rounded-md border p-4 bg-secondary/30 space-y-3">
                  <p className="text-sm font-semibold">Reprogramar vencimiento de esta tarea</p>
                  <div className="flex flex-wrap gap-2 items-center">
                    <input
                      type="datetime-local"
                      className="field w-auto flex-1 min-w-[220px]"
                      value={rescheduleAt}
                      onChange={(e) => setRescheduleAt(e.target.value)}
                    />
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => void rescheduleAndAdvance()}
                    >
                      Guardar nueva fecha y avanzar
                    </Button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t">
                <Button
                  variant="outline"
                  onClick={() => setRescheduleOpen((v) => !v)}
                  disabled={busy}
                >
                  <CalendarClock size={15} />
                  {rescheduleOpen ? 'Ocultar reprogramación' : 'Reprogramar'}
                </Button>

                <Button onClick={() => void completeAndAdvance()} disabled={busy}>
                  {busy ? (
                    <LoaderCircle size={16} className="animate-spin" />
                  ) : (
                    <CheckCircle2 size={16} />
                  )}
                  Completar y avanzar
                  <ArrowRight size={15} />
                </Button>
              </div>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <>
      <PageTitle
        eyebrow="TAREAS Y SEGUIMIENTOS"
        title="Cola de tareas"
        description="Cola secuencial ordenada por vencimiento y prioridad. Trabajá contacto por contacto sin perder seguimiento."
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setEditor(null)}
            >
              <Plus size={16} />
              Nueva tarea
            </Button>
            <Button
              onClick={startRunner}
              disabled={pendingQueue.length === 0}
            >
              <Play size={16} />
              Comenzar tareas ({pendingQueue.length})
            </Button>
          </>
        }
      />

      <WorkspaceTabs
        activePath="/mis-tareas"
        onNavigate={navigate}
        items={[
          { path: '/mis-tareas', label: 'Cola de tareas' },
          { path: '/tareas', label: 'Tareas generales' },
        ]}
      />

      {/* Solapas superiores de Cola de tareas */}
      <div className="flex gap-6 border-b mb-5 overflow-x-auto">
        {(
          [
            { id: 'all_pending', label: 'Todas pendientes', count: pendingQueue.length },
            { id: 'today', label: 'Para hoy', count: todayCount },
            { id: 'overdue', label: 'Vencidas', count: overdueCount },
            { id: 'completed', label: 'Completadas', count: completedCount },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            className="detail-tab text-sm font-semibold text-muted-foreground hover:text-foreground flex items-center gap-2 whitespace-nowrap"
            data-active={queueTab === tab.id}
            onClick={() => {
              setQueueTab(tab.id);
              setOnlyOverdue(tab.id === 'overdue');
              setStatusFilter(tab.id === 'completed' ? 'Completada' : 'active');
              setPage(0);
            }}
          >
            <span>{tab.label}</span>
            <span
              className={`text-[11px] px-1.5 py-0.5 rounded tabular-nums ${
                queueTab === tab.id
                  ? 'bg-accent text-primary font-bold'
                  : 'bg-secondary text-muted-foreground'
              }`}
            >
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* Resumen cola + filtros */}
      <div className="panel p-4 mb-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filtrar responsable"
              className="field w-auto"
              value={assigneeFilter}
              onChange={(e) => {
                setAssigneeFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value={access.uid}>Mis tareas ({authorName(access.uid)})</option>
              <option value="all">Todo el equipo</option>
              {data.profiles
                .filter((p) => (p.uid ?? p.id) !== access.uid)
                .map((p) => {
                  const uid = p.uid ?? p.id;
                  return (
                    <option key={uid} value={uid}>
                      {p.display_name || p.email}
                    </option>
                  );
                })}
            </select>

            <select
              aria-label="Filtrar estado"
              className="field w-auto"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setQueueTab(e.target.value === 'Completada' ? 'completed' : 'all_pending');
                setPage(0);
              }}
            >
              <option value="active">Pendientes y en curso</option>
              <option value="">Todas (incl. completadas)</option>
              <option value="Pendiente">Solo Pendiente</option>
              <option value="En curso">Solo En curso</option>
              <option value="Completada">Solo Completadas</option>
            </select>

            <select
              aria-label="Filtrar tipo de tarea"
              className="field w-auto"
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="">Todos los tipos</option>
              {taskTypes.map((tt) => (
                <option key={tt} value={tt}>
                  {tt}
                </option>
              ))}
            </select>

            <select
              aria-label="Filtrar prioridad"
              className="field w-auto"
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="">Todas las prioridades</option>
              <option value="Alta">Alta</option>
              <option value="Media">Media</option>
              <option value="Baja">Baja</option>
            </select>

            <Button
              size="sm"
              variant={onlyOverdue ? 'primary' : 'outline'}
              onClick={() => {
                setOnlyOverdue((v) => !v);
                setPage(0);
              }}
            >
              <AlertTriangle size={14} />
              Vencidas ({overdueCount})
            </Button>
          </div>
        </div>
      </div>

      <div className="panel overflow-hidden">
        {!filteredList.length ? (
          <Empty
            title="No hay tareas con estos filtros"
            action={() => setEditor(null)}
            actionLabel="Crear tarea"
          />
        ) : (
          <div className="divide-y">
            {pageRows.map((t) => {
              const done = t.status === 'Completada';
              const isOverdue = !done && t.due_at && new Date(t.due_at).getTime() < nowMs;
              const inv = t.investor_id
                ? data.investors.find((i) => i.id === t.investor_id)
                : null;
              const brand = t.brand_id
                ? data.brands.find((b) => b.id === t.brand_id)
                : null;

              return (
                <div key={t.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p
                        className={`font-semibold text-sm ${
                          done ? 'line-through text-muted-foreground' : ''
                        }`}
                      >
                        {t.title}
                      </p>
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
                      Vencimiento: <strong>{dateLabel(t.due_at, true)}</strong> · Responsable:{' '}
                      {authorName(t.assignee_id)}
                    </p>

                    {(inv || brand) && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {inv && (
                          <button
                            type="button"
                            onClick={() => navigate(`/leads/${inv.id}`)}
                            className="text-xs text-primary font-semibold hover:underline"
                          >
                            Lead: {inv.name}
                          </button>
                        )}
                        {brand && (
                          <button
                            type="button"
                            onClick={() => navigate(`/marcas/${brand.id}`)}
                            className="text-xs text-primary font-semibold hover:underline"
                          >
                            Marca: {brand.name}
                          </button>
                        )}
                      </div>
                    )}

                    {t.outcome && (
                      <p className="text-xs text-success font-medium">Resultado: {t.outcome}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <Status value={t.status} />
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => void quickCompleteRow(t)}
                    >
                      <Check size={14} />
                      {done ? 'Reabrir' : 'Completar'}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Editar tarea"
                      onClick={() => setEditor(t)}
                    >
                      <Pencil size={15} />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label="Eliminar tarea"
                      onClick={() => setRemoving(t)}
                    >
                      <Trash2 size={15} />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <Pager page={page} count={filteredList.length} onChange={setPage} />
      </div>

      {editor !== false && (
        <EditorModal
          table="tasks"
          {...(editor ? { record: editor } : {})}
          open
          onClose={() => setEditor(false)}
        />
      )}

      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={() => void confirmDelete()}
        title="¿Eliminar tarea?"
        description="Se conservará el registro en el historial de auditoría."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />
    </>
  );
}
