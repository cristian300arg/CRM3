import {
  automationTriggerLabels,
  channelNames,
  type AutomationActionType,
  type AutomationAssignmentMode,
  type AutomationEntityKind,
  type AutomationEntityScope,
  type AutomationSeverity,
  type AutomationTriggerType,
  type RecordData,
} from './model';

export interface DefaultAutomationTemplate {
  id: string;
  name: string;
  description: string;
  trigger_type: AutomationTriggerType;
  enabled: boolean;
  entity_scope: AutomationEntityScope;
  delay_minutes: number;
  target_stage: string | null;
  target_channel: string | null;
  action_type: AutomationActionType;
  assignment_mode: AutomationAssignmentMode;
  task_title_template: string;
  task_priority: 'Alta' | 'Media' | 'Baja';
  cooldown_hours: number;
  notify_toast: boolean;
}

export const DEFAULT_AUTOMATION_RULES: DefaultAutomationTemplate[] = [
  {
    id: 'rule_follow_up_reminder',
    name: 'Recordatorio automático de seguimiento',
    description:
      'Detecta leads o marcas activas que llevan más de 48 hs sin una próxima tarea agendada y genera un recordatorio.',
    trigger_type: 'follow_up_reminder',
    enabled: true,
    entity_scope: 'investors',
    delay_minutes: 48 * 60,
    target_stage: null,
    target_channel: null,
    action_type: 'notify_and_alert',
    assignment_mode: 'entity_owner',
    task_title_template: 'Seguimiento comercial: {{entity}}',
    task_priority: 'Media',
    cooldown_hours: 48,
    notify_toast: false,
  },
  {
    id: 'rule_unanswered_contact',
    name: 'Alerta de contactos sin respuesta',
    description:
      'Avisa cuando una conversación abierta tiene un último mensaje entrante sin respuesta del equipo tras 4 horas.',
    trigger_type: 'unanswered_contact',
    enabled: true,
    entity_scope: 'conversations',
    delay_minutes: 4 * 60,
    target_stage: null,
    target_channel: 'all',
    action_type: 'notify_and_alert',
    assignment_mode: 'entity_owner',
    task_title_template: 'Responder consulta pendiente de {{entity}}',
    task_priority: 'Alta',
    cooldown_hours: 12,
    notify_toast: true,
  },
  {
    id: 'rule_upcoming_meeting',
    name: 'Aviso de reuniones próximas',
    description:
      'Genera una alerta anticipada 30 minutos antes de cada reunión pendiente programada en la agenda.',
    trigger_type: 'upcoming_meeting',
    enabled: true,
    entity_scope: 'meetings',
    delay_minutes: 30,
    target_stage: null,
    target_channel: null,
    action_type: 'notify_and_alert',
    assignment_mode: 'entity_owner',
    task_title_template: 'Preparar reunión: {{entity}}',
    task_priority: 'Alta',
    cooldown_hours: 6,
    notify_toast: true,
  },
  {
    id: 'rule_new_message',
    name: 'Notificación de nuevos mensajes',
    description:
      'Registra una alerta en tiempo real cada vez que ingresa un nuevo mensaje por WhatsApp, Instagram o Email.',
    trigger_type: 'new_message',
    enabled: true,
    entity_scope: 'conversations',
    delay_minutes: 0,
    target_stage: null,
    target_channel: 'all',
    action_type: 'notify_and_alert',
    assignment_mode: 'entity_owner',
    task_title_template: 'Atender mensaje entrante de {{entity}}',
    task_priority: 'Media',
    cooldown_hours: 1,
    notify_toast: true,
  },
  {
    id: 'rule_lead_assignment',
    name: 'Asignación automática de leads',
    description:
      'Asigna automáticamente un responsable por rotación o usuario fijo cuando ingresa un lead sin asesor asignado.',
    trigger_type: 'lead_assignment',
    enabled: false,
    entity_scope: 'investors',
    delay_minutes: 0,
    target_stage: null,
    target_channel: null,
    action_type: 'assign_owner',
    assignment_mode: 'round_robin',
    task_title_template: 'Primer contacto con {{entity}}',
    task_priority: 'Alta',
    cooldown_hours: 24,
    notify_toast: true,
  },
  {
    id: 'rule_opportunity_stage_change',
    name: 'Alerta por cambio de etapa en oportunidad',
    description:
      'Notifica inmediatamente al equipo cuando una oportunidad comercial avanza o cambia de estado en el pipeline.',
    trigger_type: 'opportunity_stage_change',
    enabled: true,
    entity_scope: 'opportunities',
    delay_minutes: 0,
    target_stage: null,
    target_channel: null,
    action_type: 'notify_and_alert',
    assignment_mode: 'entity_owner',
    task_title_template: 'Próximo paso tras cambio de etapa: {{entity}}',
    task_priority: 'Media',
    cooldown_hours: 1,
    notify_toast: true,
  },
  {
    id: 'rule_overdue_task',
    name: 'Seguimiento de tareas vencidas',
    description:
      'Detecta tareas pendientes o en curso cuya fecha de vencimiento ya pasó y genera una alerta urgente.',
    trigger_type: 'overdue_task',
    enabled: true,
    entity_scope: 'tasks',
    delay_minutes: 0,
    target_stage: null,
    target_channel: null,
    action_type: 'notify_and_alert',
    assignment_mode: 'entity_owner',
    task_title_template: 'Reprogramar tarea vencida: {{entity}}',
    task_priority: 'Alta',
    cooldown_hours: 24,
    notify_toast: false,
  },
  {
    id: 'rule_inactive_contact',
    name: 'Recordatorio de contactos sin actividad',
    description:
      'Avisa cuando un lead o marca activa lleva más de 7 días sin llamadas, mensajes, notas ni reuniones.',
    trigger_type: 'inactive_contact',
    enabled: true,
    entity_scope: 'all',
    delay_minutes: 7 * 24 * 60,
    target_stage: null,
    target_channel: null,
    action_type: 'notify_and_alert',
    assignment_mode: 'entity_owner',
    task_title_template: 'Reactivar contacto inactivo: {{entity}}',
    task_priority: 'Media',
    cooldown_hours: 72,
    notify_toast: false,
  },
];

export interface AutomationCandidate {
  alertId: string;
  dedupeKey: string;
  rule: RecordData;
  triggerType: AutomationTriggerType;
  title: string;
  message: string;
  severity: AutomationSeverity;
  entityKind: AutomationEntityKind;
  entityId: string | null;
  entityName: string;
  brandId: string | null;
  investorId: string | null;
  opportunityId: string | null;
  targetUid: string | null;
  assignInvestorId?: string | null;
  assignConversationId?: string | null;
  createFollowUpTask?: boolean;
  actionTaken: string;
}

function hashKey(input: string): string {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h1 ^= input.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return (h1 >>> 0).toString(36);
}

export function buildDeterministicAlertId(dedupeKey: string): string {
  const cleanPrefix = dedupeKey
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 64);
  return `auto_${cleanPrefix}_${hashKey(dedupeKey)}`.slice(0, 120);
}

export function cooldownBucket(nowMs: number, cooldownHours: number): number {
  const hours = Math.max(1, Math.min(720, Number(cooldownHours) || 24));
  return Math.floor(nowMs / (hours * 3600_000));
}

export function formatDelayLabel(trigger: AutomationTriggerType, delayMinutes: number): string {
  const mins = Math.max(0, Number(delayMinutes) || 0);
  if (trigger === 'new_message' || trigger === 'opportunity_stage_change') {
    return 'Inmediato (tiempo real)';
  }
  if (trigger === 'lead_assignment') {
    return mins === 0 ? 'Al ingresar el lead' : `Tras ${Math.round(mins)} min`;
  }
  if (trigger === 'upcoming_meeting') {
    return mins >= 60
      ? `${Math.round((mins / 60) * 10) / 10} hs antes`
      : `${Math.round(mins)} min antes`;
  }
  if (trigger === 'overdue_task') {
    return mins === 0 ? 'Al vencer la fecha límite' : `${Math.round(mins / 60)} hs después de vencer`;
  }
  if (mins >= 1440) {
    const days = Math.round((mins / 1440) * 10) / 10;
    return `Después de ${days} ${days === 1 ? 'día' : 'días'}`;
  }
  if (mins >= 60) {
    const hrs = Math.round((mins / 60) * 10) / 10;
    return `Después de ${hrs} ${hrs === 1 ? 'hora' : 'horas'}`;
  }
  return `Después de ${Math.round(mins)} min`;
}

export function resolveAssigneeForRule(
  rule: RecordData,
  entityOwnerUid: string | null | undefined,
  profiles: RecordData[],
  seedNumber = 0,
): string | null {
  const mode = String(rule.assignment_mode || 'entity_owner');
  if (mode === 'fixed' && rule.assignee_id) {
    return String(rule.assignee_id);
  }
  if (mode === 'round_robin') {
    const candidates = profiles
      .map((p) => String(p.uid || p.id || ''))
      .filter(Boolean)
      .sort();
    if (candidates.length === 0) return entityOwnerUid ?? null;
    const baseIdx = Math.abs(seedNumber + Number(rule.trigger_count ?? 0)) % candidates.length;
    return candidates[baseIdx];
  }
  return entityOwnerUid || (rule.assignee_id ? String(rule.assignee_id) : null);
}

export function renderTaskTitle(template: string | undefined, entityName: string, trigger: AutomationTriggerType): string {
  const fallback = `${automationTriggerLabels[trigger]}: ${entityName}`;
  const raw = (template ?? '').trim() || fallback;
  return raw.replace(/\{\{\s*entity\s*\}\}/gi, entityName).slice(0, 200);
}

function latestTimestampMs(candidates: Array<string | null | undefined>): number | null {
  let maxMs: number | null = null;
  for (const c of candidates) {
    if (!c) continue;
    const parsed = Date.parse(c.length === 10 ? `${c}T12:00:00` : c);
    if (!Number.isNaN(parsed)) {
      if (maxMs === null || parsed > maxMs) maxMs = parsed;
    }
  }
  return maxMs;
}

export function evaluateAutomationSweep(params: {
  rules: RecordData[];
  existingAlerts: RecordData[];
  brands: RecordData[];
  investors: RecordData[];
  conversations: RecordData[];
  messages: RecordData[];
  tasks: RecordData[];
  meetings: RecordData[];
  calls: RecordData[];
  notes: RecordData[];
  opportunities: RecordData[];
  profiles: RecordData[];
  nowMs?: number;
  maxPerRule?: number;
}): AutomationCandidate[] {
  const nowMs = params.nowMs ?? Date.now();
  const maxPerRule = params.maxPerRule ?? 10;
  const existingIds = new Set(params.existingAlerts.map((a) => a.id));
  const existingDedupe = new Set(
    params.existingAlerts
      .filter((a) => a.status === 'active' || a.status === 'acknowledged')
      .map((a) => a.dedupe_key)
      .filter((x): x is string => Boolean(x)),
  );

  const brandMap = new Map(params.brands.map((b) => [b.id, b]));
  const investorMap = new Map(params.investors.map((i) => [i.id, i]));
  const out: AutomationCandidate[] = [];

  for (const rule of params.rules) {
    if (!rule.enabled) continue;
    const trigger = rule.trigger_type as AutomationTriggerType;
    if (trigger === 'new_message' || trigger === 'opportunity_stage_change') continue;

    const cooldownHours = Math.max(1, Number(rule.cooldown_hours ?? 24));
    const bucket = cooldownBucket(nowMs, cooldownHours);
    const delayMs = Math.max(0, Number(rule.delay_minutes ?? 0)) * 60_000;
    const scope = String(rule.entity_scope || 'all');
    const actionType = (rule.action_type || 'notify_and_alert') as AutomationActionType;
    const wantsTask = actionType === 'create_task' || actionType === 'notify_and_create_task';
    let countForRule = 0;

    const pushCandidate = (cand: Omit<AutomationCandidate, 'alertId' | 'rule' | 'triggerType'>) => {
      if (countForRule >= maxPerRule) return;
      const alertId = buildDeterministicAlertId(cand.dedupeKey);
      if (existingIds.has(alertId) || existingDedupe.has(cand.dedupeKey)) return;
      existingIds.add(alertId);
      existingDedupe.add(cand.dedupeKey);
      countForRule++;
      out.push({
        ...cand,
        alertId,
        rule,
        triggerType: trigger,
      });
    };

    if (trigger === 'overdue_task') {
      for (const task of params.tasks) {
        if (task.status === 'Completada' || !task.due_at) continue;
        const dueMs = Date.parse(task.due_at);
        if (Number.isNaN(dueMs) || nowMs < dueMs + delayMs) continue;
        const brand = task.brand_id ? brandMap.get(task.brand_id) : null;
        const inv = task.investor_id ? investorMap.get(task.investor_id) : null;
        const entityName = brand?.name || inv?.name || task.title || 'Tarea';
        const dedupeKey = `${rule.id}__task_${task.id}__${bucket}`;
        const targetUid = resolveAssigneeForRule(rule, task.assignee_id || task.created_by, params.profiles);
        pushCandidate({
          dedupeKey,
          title: `Tarea vencida: ${task.title || entityName}`,
          message: `Venció el ${new Date(dueMs).toLocaleDateString('es-AR')} (${entityName}). Prioridad ${task.priority || 'Media'}.`,
          severity: task.priority === 'Alta' ? 'urgent' : 'warning',
          entityKind: 'task',
          entityId: task.id,
          entityName,
          brandId: task.brand_id ?? null,
          investorId: task.investor_id ?? null,
          opportunityId: task.opportunity_id ?? null,
          targetUid,
          createFollowUpTask: false,
          actionTaken: 'Alerta de tarea vencida generada',
        });
      }
      continue;
    }

    if (trigger === 'upcoming_meeting') {
      const leadWindowMs = Math.max(5 * 60_000, delayMs || 30 * 60_000);
      for (const m of params.meetings) {
        if (m.status !== 'Pendiente' || !m.starts_at) continue;
        const startMs = Date.parse(m.starts_at);
        if (Number.isNaN(startMs)) continue;
        if (startMs < nowMs - 5 * 60_000 || startMs > nowMs + leadWindowMs) continue;
        const brand = m.brand_id ? brandMap.get(m.brand_id) : null;
        const inv = m.investor_id ? investorMap.get(m.investor_id) : null;
        const entityName = brand?.name || inv?.name || m.title || 'Reunión';
        const minsLeft = Math.max(0, Math.round((startMs - nowMs) / 60_000));
        const dedupeKey = `${rule.id}__meeting_${m.id}__${bucket}`;
        const targetUid = resolveAssigneeForRule(rule, m.assignee_id || m.created_by, params.profiles);
        pushCandidate({
          dedupeKey,
          title: minsLeft === 0 ? `Reunión comenzando ahora: ${m.title}` : `Reunión en ${minsLeft} min: ${m.title}`,
          message: `${entityName}${m.location ? ` · ${m.location}` : ''}`,
          severity: minsLeft <= 15 ? 'urgent' : 'warning',
          entityKind: 'meeting',
          entityId: m.id,
          entityName: m.title || entityName,
          brandId: m.brand_id ?? null,
          investorId: m.investor_id ?? null,
          opportunityId: null,
          targetUid,
          createFollowUpTask: wantsTask,
          actionTaken: wantsTask ? 'Aviso de reunión + tarea preparatoria' : 'Aviso de reunión próxima',
        });
      }
      continue;
    }

    if (trigger === 'unanswered_contact') {
      const targetChannel = rule.target_channel && rule.target_channel !== 'all' ? rule.target_channel : null;
      for (const conv of params.conversations) {
        if (conv.status === 'cerrado') continue;
        if (targetChannel && conv.channel !== targetChannel) continue;

        const convMsgs = params.messages
          .filter((m) => m.conversation_id === conv.id)
          .sort((a, b) => String(b.occurred_at || b.created_at || '').localeCompare(String(a.occurred_at || a.created_at || '')));
        const lastMsg = convMsgs[0];
        const lastDir = conv.last_message_direction || lastMsg?.direction;
        const lastAt = conv.last_message_at || lastMsg?.occurred_at || lastMsg?.created_at;
        if (lastDir !== 'received' || !lastAt) continue;

        const lastMs = Date.parse(lastAt);
        if (Number.isNaN(lastMs) || nowMs - lastMs < delayMs) continue;

        const brand = conv.brand_id ? brandMap.get(conv.brand_id) : null;
        const inv = conv.investor_id ? investorMap.get(conv.investor_id) : null;
        const entityName = brand?.name || inv?.name || conv.external_account || 'Contacto';
        const hoursAgo = Math.max(1, Math.round((nowMs - lastMs) / 3600_000));
        const chLabel = channelNames[String(conv.channel || 'email')] || String(conv.channel || 'Canal');
        const dedupeKey = `${rule.id}__conv_${conv.id}__${bucket}`;
        const targetUid = resolveAssigneeForRule(rule, conv.assignee_id || inv?.advisor_id || conv.created_by, params.profiles);

        pushCandidate({
          dedupeKey,
          title: `Sin respuesta (${chLabel}): ${entityName}`,
          message: `Último mensaje recibido hace ${hoursAgo} hs sin respuesta del equipo.`,
          severity: hoursAgo >= 24 ? 'urgent' : 'warning',
          entityKind: 'conversation',
          entityId: conv.id,
          entityName,
          brandId: conv.brand_id ?? null,
          investorId: conv.investor_id ?? null,
          opportunityId: null,
          targetUid,
          createFollowUpTask: wantsTask,
          actionTaken: wantsTask ? 'Alerta SLA + tarea de respuesta' : 'Alerta de conversación sin respuesta',
        });
      }
      continue;
    }

    if (trigger === 'lead_assignment') {
      let seedIdx = 0;
      for (const inv of params.investors) {
        if (inv.advisor_id) continue;
        if (inv.status === 'Cerrado' || inv.status === 'No interesado') continue;
        if (rule.target_stage && inv.status !== rule.target_stage) continue;

        const targetUid = resolveAssigneeForRule(rule, null, params.profiles, seedIdx++);
        if (!targetUid) continue;
        const dedupeKey = `${rule.id}__assign_inv_${inv.id}__${bucket}`;
        pushCandidate({
          dedupeKey,
          title: `Lead asignado automáticamente: ${inv.name}`,
          message: `Lead sin asesor (${inv.status || 'Nuevo interesado'}) asignado por regla "${rule.name}".`,
          severity: 'info',
          entityKind: 'investor',
          entityId: inv.id,
          entityName: inv.name || 'Lead',
          brandId: null,
          investorId: inv.id,
          opportunityId: null,
          targetUid,
          assignInvestorId: inv.id,
          createFollowUpTask: wantsTask,
          actionTaken: wantsTask ? 'Responsable asignado + tarea inicial' : 'Responsable asignado automáticamente',
        });
      }
      continue;
    }

    if (trigger === 'follow_up_reminder' || trigger === 'inactive_contact') {
      const checkInvestors = scope === 'all' || scope === 'investors';
      const checkBrands = scope === 'all' || scope === 'brands';

      if (checkInvestors) {
        for (const inv of params.investors) {
          if (inv.status === 'Cerrado' || inv.status === 'No interesado') continue;
          if (rule.target_stage && inv.status !== rule.target_stage) continue;

          const pendingTask = params.tasks.find((t) => t.investor_id === inv.id && t.status !== 'Completada');
          if (trigger === 'follow_up_reminder' && pendingTask) continue;

          const lastActMs = latestTimestampMs([
            inv.details?.last_contact_at ? String(inv.details.last_contact_at) : null,
            inv.updated_at,
            inv.created_at,
            ...params.calls.filter((c) => c.investor_id === inv.id).map((c) => c.occurred_at || c.created_at),
            ...params.messages.filter((m) => m.investor_id === inv.id).map((m) => m.occurred_at || m.created_at),
            ...params.notes.filter((n) => n.investor_id === inv.id).map((n) => n.created_at),
            ...params.meetings.filter((m) => m.investor_id === inv.id).map((m) => m.starts_at),
            ...(trigger === 'inactive_contact'
              ? params.tasks.filter((t) => t.investor_id === inv.id).map((t) => t.completed_at || t.updated_at)
              : []),
          ]);

          if (lastActMs === null || nowMs - lastActMs < delayMs) continue;
          const daysAgo = Math.max(1, Math.round((nowMs - lastActMs) / 86_400_000));
          const dedupeKey = `${rule.id}__inv_${inv.id}__${bucket}`;
          const targetUid = resolveAssigneeForRule(rule, inv.advisor_id || inv.created_by, params.profiles);

          pushCandidate({
            dedupeKey,
            title:
              trigger === 'inactive_contact'
                ? `Lead sin actividad (${daysAgo}d): ${inv.name}`
                : `Seguimiento pendiente: ${inv.name}`,
            message:
              trigger === 'inactive_contact'
                ? `${inv.name} (${inv.status}) lleva ${daysAgo} días sin interacciones registradas.`
                : `${inv.name} (${inv.status}) no tiene próxima tarea agendada desde hace ${daysAgo} días.`,
            severity: daysAgo >= 14 ? 'urgent' : 'warning',
            entityKind: 'investor',
            entityId: inv.id,
            entityName: inv.name || 'Lead',
            brandId: null,
            investorId: inv.id,
            opportunityId: null,
            targetUid,
            createFollowUpTask: wantsTask,
            actionTaken: wantsTask ? 'Recordatorio + tarea automática creada' : 'Recordatorio comercial registrado',
          });
        }
      }

      if (checkBrands) {
        for (const brand of params.brands) {
          if (brand.status === 'Descartada') continue;
          if (rule.target_stage && brand.status !== rule.target_stage) continue;

          const pendingTask = params.tasks.find((t) => t.brand_id === brand.id && t.status !== 'Completada');
          if (trigger === 'follow_up_reminder' && pendingTask) continue;

          const lastActMs = latestTimestampMs([
            brand.first_contact ?? null,
            brand.updated_at,
            brand.created_at,
            ...params.calls.filter((c) => c.brand_id === brand.id).map((c) => c.occurred_at || c.created_at),
            ...params.messages.filter((m) => m.brand_id === brand.id).map((m) => m.occurred_at || m.created_at),
            ...params.notes.filter((n) => n.brand_id === brand.id).map((n) => n.created_at),
            ...params.meetings.filter((m) => m.brand_id === brand.id).map((m) => m.starts_at),
          ]);

          if (lastActMs === null || nowMs - lastActMs < delayMs) continue;
          const daysAgo = Math.max(1, Math.round((nowMs - lastActMs) / 86_400_000));
          const dedupeKey = `${rule.id}__brand_${brand.id}__${bucket}`;
          const targetUid = resolveAssigneeForRule(rule, brand.updated_by || brand.created_by, params.profiles);

          pushCandidate({
            dedupeKey,
            title:
              trigger === 'inactive_contact'
                ? `Marca sin actividad (${daysAgo}d): ${brand.name}`
                : `Seguimiento pendiente: ${brand.name}`,
            message:
              trigger === 'inactive_contact'
                ? `${brand.name} (${brand.status}) lleva ${daysAgo} días sin actividad registrada.`
                : `${brand.name} (${brand.status}) no tiene próxima tarea agendada.`,
            severity: daysAgo >= 14 ? 'urgent' : 'warning',
            entityKind: 'brand',
            entityId: brand.id,
            entityName: brand.name || 'Marca',
            brandId: brand.id,
            investorId: null,
            opportunityId: null,
            targetUid,
            createFollowUpTask: wantsTask,
            actionTaken: wantsTask ? 'Recordatorio + tarea automática creada' : 'Recordatorio comercial registrado',
          });
        }
      }
    }
  }

  return out;
}
