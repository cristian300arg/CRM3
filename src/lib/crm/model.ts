export const BOOTSTRAP_ADMIN_EMAIL = 'gbeliera.fqc@gmail.com';
export const BOOTSTRAP_ADMIN_EMAILS = [
  'gbeliera.fqc@gmail.com',
  'cristian@300argentina.com',
] as const;

export function isBootstrapAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(normalized);
}

export const DEFAULT_ORGANIZATION_ID = 'org_300_argentina';
export const DEFAULT_ORGANIZATION_NAME = '300 Argentina · BELIRA';
export const DEFAULT_ORGANIZATION_SLUG = '300-argentina';

export type OrganizationPlan = 'starter' | 'pro' | 'enterprise';
export type OrganizationStatus = 'active' | 'suspended';
export type MembershipRole = 'owner' | 'admin' | 'invitado';

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  sector?: string;
  plan: OrganizationPlan;
  status: OrganizationStatus;
  timezone?: string;
  role: MembershipRole;
  maxUsers: number;
  ownerUid?: string;
  ownerEmail?: string;
}

export const organizationPlanLabels: Record<OrganizationPlan, string> = {
  starter: 'Starter',
  pro: 'Pro',
  enterprise: 'Enterprise',
};

export const organizationPlanDefaultLimits: Record<OrganizationPlan, number> = {
  starter: 5,
  pro: 25,
  enterprise: 250,
};

export const membershipRoleLabels: Record<MembershipRole, string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  invitado: 'Operador',
};

export function slugifyOrganizationName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return base || 'espacio-belira';
}

export const brandStages = [
  'Nueva candidata',
  'Pendiente de investigar',
  'Contactada',
  'Sin respuesta',
  'Respondió',
  'Interesada',
  'Reunión pendiente',
  'Reunión realizada',
  'En desarrollo',
  'Modelo de franquicia terminado',
  'Derivada al área de Ventas',
  'Descartada',
];

export const investorStages = [
  'Nuevo interesado',
  'Contactado',
  'Respondió',
  'Calificado',
  'Reunión pendiente',
  'Reunión realizada',
  'Propuesta enviada',
  'Negociación',
  'Cerrado',
  'No interesado',
];

export const opportunityStages = [
  'Nueva oportunidad',
  'Calificación',
  'Información enviada',
  'Reunión / Entrevista',
  'Evaluación / Propuesta',
  'Negociación',
  'Ganada',
  'Perdida',
];

export const taskTypes = [
  'Llamada',
  'WhatsApp',
  'Email',
  'Seguimiento',
  'Reunión',
  'Envío de propuesta',
  'Personalizada',
] as const;

export type TaskType = (typeof taskTypes)[number];

export const callOutcomes = [
  'Contestó',
  'No contestó',
  'Ocupado',
  'Buzón de voz',
  'Número incorrecto',
  'Reunión agendada',
  'Interesado',
  'No interesado',
] as const;

export const interestLevels = ['Alto', 'Medio', 'Bajo'] as const;

export const tables = [
  'brands',
  'investors',
  'contacts',
  'conversations',
  'messages',
  'message_attachments',
  'notes',
  'tasks',
  'opportunities',
  'calls',
  'meetings',
  'brand_investors',
  'stages',
  'team_calendars',
  'audit_logs',
  'profiles',
  'authorized_users',
  'document_folders',
  'documents',
  'document_versions',
  'document_chunks',
  'document_logs',
  'automation_rules',
  'automation_alerts',
  'backup_schedules',
  'backup_runs',
  'organizations',
  'memberships',
] as const;

export type Table = (typeof tables)[number];
export type Channel = 'email' | 'instagram' | 'whatsapp';
export type CrmArea = 'formato' | 'ventas';
export type UserRole = 'admin' | 'invitado';
export type MediaKind = 'image' | 'audio' | 'video' | 'file';
export type MessageType = 'text' | 'image' | 'audio' | 'video' | 'file' | 'mixed';
export type OpportunityOutcome = 'Abierta' | 'Ganada' | 'Perdida';
export type DeliveryStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';
export interface NotificationPreferences {
  soundEnabled: boolean;
  desktopEnabled: boolean;
  notifyMessages: boolean;
  notifyReminders: boolean;
  notifyAutomations: boolean;
}
export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  soundEnabled: true,
  desktopEnabled: false,
  notifyMessages: true,
  notifyReminders: true,
  notifyAutomations: true,
};
export type ConversationStatus = 'pendiente' | 'en_gestion' | 'respondido' | 'cerrado';
export type DocumentFolderScope = 'general' | 'brand' | 'investor' | 'contact' | 'project';
export type DocumentAccessMode = 'workspace' | 'restricted' | 'private';
export type DocumentStorageProvider = 'firebase_storage' | 'firestore_chunks';
export type BackupFrequency = 'daily' | 'weekly' | 'monthly';
export type BackupTriggerMode = 'manual' | 'scheduled' | 'api_export';
export type DocumentLogAction =
  | 'UPLOAD'
  | 'NEW_VERSION'
  | 'UPDATE'
  | 'PERMISSIONS'
  | 'DOWNLOAD'
  | 'PREVIEW'
  | 'RESTORE_VERSION'
  | 'ARCHIVE'
  | 'RESTORE_DOC'
  | 'DELETE';

export const documentCategories = [
  'Contrato',
  'Manual de Franquicia',
  'Presentación',
  'Legal / Societario',
  'Financiero',
  'Marketing',
  'Comprobante',
  'Proyecto / Obra',
  'Otro',
] as const;

export const documentAccessLabels: Record<DocumentAccessMode, string> = {
  workspace: 'Todo el equipo',
  restricted: 'Compartido específico',
  private: 'Solo creador y admin',
};

export const documentFolderScopeLabels: Record<DocumentFolderScope, string> = {
  general: 'General',
  brand: 'Marcas',
  investor: 'Inversores',
  contact: 'Contactos',
  project: 'Proyectos',
};

export const conversationStatuses: readonly ConversationStatus[] = [
  'pendiente',
  'en_gestion',
  'respondido',
  'cerrado',
] as const;

export const conversationStatusLabels: Record<ConversationStatus, string> = {
  pendiente: 'Pendiente',
  en_gestion: 'En gestión',
  respondido: 'Respondido',
  cerrado: 'Cerrado',
};

export type AutomationTriggerType =
  | 'follow_up_reminder'
  | 'unanswered_contact'
  | 'upcoming_meeting'
  | 'new_message'
  | 'lead_assignment'
  | 'opportunity_stage_change'
  | 'overdue_task'
  | 'inactive_contact';

export type AutomationEntityScope =
  | 'all'
  | 'brands'
  | 'investors'
  | 'opportunities'
  | 'conversations'
  | 'tasks'
  | 'meetings';

export type AutomationActionType =
  | 'notify_and_alert'
  | 'create_task'
  | 'assign_owner'
  | 'notify_and_create_task';

export type AutomationAssignmentMode = 'fixed' | 'round_robin' | 'entity_owner';
export type AutomationSeverity = 'info' | 'warning' | 'urgent';
export type AutomationAlertStatus = 'active' | 'acknowledged' | 'resolved' | 'dismissed';
export type AutomationEntityKind =
  | 'brand'
  | 'investor'
  | 'opportunity'
  | 'conversation'
  | 'task'
  | 'meeting'
  | 'system';

export const automationTriggerLabels: Record<AutomationTriggerType, string> = {
  follow_up_reminder: 'Recordatorio automático de seguimiento',
  unanswered_contact: 'Alerta de contacto sin respuesta',
  upcoming_meeting: 'Aviso de reunión próxima',
  new_message: 'Notificación de nuevo mensaje',
  lead_assignment: 'Asignación automática de leads',
  opportunity_stage_change: 'Cambio de estado en oportunidad',
  overdue_task: 'Seguimiento de tareas vencidas',
  inactive_contact: 'Contacto sin actividad reciente',
};

export const automationTriggerDescriptions: Record<AutomationTriggerType, string> = {
  follow_up_reminder: 'Avisa y/o agenda tarea cuando un lead o marca activa no tiene seguimiento programado luego del tiempo definido.',
  unanswered_contact: 'Detecta conversaciones cuyo último mensaje fue del contacto y superó el tiempo límite sin respuesta del equipo.',
  upcoming_meeting: 'Genera un aviso anticipado antes de que comience una reunión pendiente en la agenda.',
  new_message: 'Registra alerta inmediata y notificación ante cada nuevo mensaje entrante por WhatsApp, Instagram o Gmail.',
  lead_assignment: 'Asigna automáticamente un responsable a leads nuevos sin asesor (fijo o rotativo entre el equipo).',
  opportunity_stage_change: 'Notifica cambios de etapa o cierre (Ganada/Perdida) en el pipeline comercial y crea el próximo paso.',
  overdue_task: 'Alerta sobre tareas pendientes o en curso cuya fecha de vencimiento ya fue superada.',
  inactive_contact: 'Detecta leads o marcas activas que llevan determinados días sin llamadas, mensajes, notas ni reuniones.',
};

export const automationScopeLabels: Record<AutomationEntityScope, string> = {
  all: 'Todo el CRM',
  brands: 'Marcas',
  investors: 'Contactos y Leads',
  opportunities: 'Oportunidades',
  conversations: 'Conversaciones',
  tasks: 'Tareas',
  meetings: 'Reuniones',
};

export const automationActionLabels: Record<AutomationActionType, string> = {
  notify_and_alert: 'Solo alerta y notificación',
  create_task: 'Crear tarea automática',
  assign_owner: 'Asignar responsable automáticamente',
  notify_and_create_task: 'Alerta + crear tarea automática',
};

export const automationAssignmentLabels: Record<AutomationAssignmentMode, string> = {
  fixed: 'Usuario específico',
  round_robin: 'Rotación automática del equipo',
  entity_owner: 'Responsable actual de la ficha',
};

export const automationAlertStatusLabels: Record<AutomationAlertStatus, string> = {
  active: 'Activa',
  acknowledged: 'Vista',
  resolved: 'Resuelta',
  dismissed: 'Descartada',
};

export const automationSeverityLabels: Record<AutomationSeverity, string> = {
  info: 'Informativa',
  warning: 'Atención',
  urgent: 'Urgente',
};

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type Details = Record<string, string | number | boolean | null>;

export type RecordData = {
  id: string;
  organization_id?: string | null;
  name?: string;
  title?: string;
  sector?: string;
  province?: string;
  city?: string;
  status?: string;
  capital?: number;
  own_branches?: number;
  franchises?: number;
  first_contact?: string | null;
  in_sales?: boolean;
  details?: Details;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
  updated_by?: string | null;
  brand_id?: string | null;
  investor_id?: string | null;
  parent_id?: string | null;
  content?: string;
  subject?: string;
  external_id?: string | null;
  channel?: Channel | string;
  direction?: 'sent' | 'received' | string;
  conversation_id?: string;
  contact_id?: string | null;
  occurred_at?: string;
  attachment_name?: string | null;
  message_type?: MessageType | string;
  attachment_count?: number;
  message_id?: string;
  media_kind?: MediaKind | string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
  data_url?: string | null;
  external_url?: string | null;
  gmail_message_id?: string | null;
  gmail_attachment_id?: string | null;
  area?: CrmArea | string;
  sender_account?: string;
  delivery_status?: DeliveryStatus | null;
  delivery_error?: string | null;
  template_name?: string | null;
  due_at?: string;
  remind_at?: string | null;
  starts_at?: string;
  ends_at?: string | null;
  description?: string;
  priority?: 'Alta' | 'Media' | 'Baja' | string;
  task_type?: TaskType | string | null;
  opportunity_id?: string | null;
  outcome?: string | null;
  completed_at?: string | null;
  assignee_id?: string | null;
  advisor_id?: string | null;
  owner_id?: string | null;
  franchise_name?: string;
  estimated_investment?: number;
  franchise_fee?: number;
  stage?: string;
  outcome_status?: OpportunityOutcome | string;
  probability?: number;
  expected_close_date?: string | null;
  next_action?: string;
  observations?: string;
  duration_minutes?: number;
  notes?: string;
  follow_up_task_id?: string | null;
  location?: string;
  google_event_id?: string | null;
  google_calendar_email?: string | null;
  busy_slots?: string[];
  window_start?: string;
  window_end?: string;
  synced_at?: string;
  position?: number | string;
  email?: string;
  phone?: string;
  display_name?: string;
  uid?: string;
  role?: UserRole | MembershipRole;
  default_area?: CrmArea;
  whatsapp_number?: string;
  instagram_handle?: string;
  avatar_url?: string | null;
  notification_prefs?: NotificationPreferences;
  active?: boolean;
  added_by?: string;
  kind?: 'brand' | 'investor' | 'opportunity' | string;
  table_name?: string;
  record_id?: string;
  action?: 'INSERT' | 'UPDATE' | 'DELETE' | string;
  actor_id?: string | null;
  actor_email?: string;
  actor_name?: string;
  before_data?: { [key: string]: JsonValue } | null;
  after_data?: { [key: string]: JsonValue } | null;
  tags?: string[];
  shared_with?: string[];
  unread_count?: number;
  read_by?: Record<string, string>;
  last_message_at?: string | null;
  last_message_preview?: string | null;
  last_message_direction?: 'sent' | 'received' | null;
  last_replied_by?: string | null;
  last_replied_at?: string | null;
  external_account?: string | null;
  // Document Center fields
  parent_folder_id?: string | null;
  scope?: DocumentFolderScope | string;
  project_name?: string | null;
  category?: string;
  folder_id?: string | null;
  current_version?: number;
  current_version_id?: string;
  storage_provider?: DocumentStorageProvider | string;
  checksum?: string | null;
  access_mode?: DocumentAccessMode | string;
  allow_team_edit?: boolean;
  edit_uids?: string[];
  retention_policy?: 'manual' | string;
  archived?: boolean;
  archived_at?: string | null;
  archived_by?: string | null;
  last_downloaded_by?: string | null;
  last_downloaded_at?: string | null;
  download_count?: number;
  document_id?: string;
  version_number?: number;
  change_note?: string | null;
  storage_path?: string | null;
  storage_url?: string | null;
  chunk_count?: number;
  uploaded_by?: string | null;
  doc_owner_uid?: string | null;
  // Automations fields
  trigger_type?: AutomationTriggerType | string;
  enabled?: boolean;
  entity_scope?: AutomationEntityScope | string;
  delay_minutes?: number;
  target_stage?: string | null;
  target_channel?: string | null;
  action_type?: AutomationActionType | string;
  assignment_mode?: AutomationAssignmentMode | string;
  task_title_template?: string;
  task_priority?: 'Alta' | 'Media' | 'Baja' | string;
  cooldown_hours?: number;
  notify_toast?: boolean;
  last_run_at?: string | null;
  trigger_count?: number;
  rule_id?: string;
  rule_name?: string;
  dedupe_key?: string;
  message?: string;
  severity?: AutomationSeverity | string;
  entity_kind?: AutomationEntityKind | string;
  entity_id?: string | null;
  task_id?: string | null;
  target_uid?: string | null;
  action_taken?: string;
  triggered_at?: string;
  resolved_at?: string | null;
  resolved_by?: string | null;
  // Backup schedule & run fields (Etapa 6)
  frequency?: BackupFrequency | string;
  hour_utc?: number;
  day_of_week?: number | null;
  day_of_month?: number | null;
  include_attachments?: boolean;
  include_documents?: boolean;
  auto_download?: boolean;
  retention_days?: number;
  last_run_by?: string | null;
  next_due_at?: string | null;
  trigger_mode?: BackupTriggerMode | string;
  format?: 'zip' | 'json' | string;
  scope_summary?: string;
  total_records?: number;
  file_size_bytes?: number;
  checksum_sha256?: string;
  collections_included?: string[];
  // Multi-Tenant SaaS (Etapa 7)
  slug?: string;
  plan?: OrganizationPlan | string;
  timezone?: string;
  owner_uid?: string;
  owner_email?: string;
  max_users?: number;
  invited_by?: string | null;
  member_emails?: string[];
  visible_to?: string[];
};

export type Field = {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'email' | 'url' | 'textarea' | 'select';
  required?: boolean;
  main?: boolean;
  options?: string[];
  placeholder?: string;
};

export const brandFields: Field[] = [
  { key: 'name', label: 'Nombre de la marca', required: true, main: true },
  { key: 'sector', label: 'Rubro', main: true },
  { key: 'subsector', label: 'Subrubro' },
  { key: 'first_contact', label: '1er contacto', type: 'date', main: true },
  { key: 'owner', label: 'Nombre del responsable' },
  { key: 'contact_position', label: 'Cargo del contacto' },
  { key: 'prospected_by', label: 'Prospectada por', placeholder: 'Ej: Cristian / Sofía' },
  { key: 'phone', label: 'Teléfono' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: 'Mail / Correo electrónico', type: 'email' },
  { key: 'approx_start_date', label: 'Fecha de inicio aprox.', placeholder: 'Ej: 2018 o Marzo 2020' },
  { key: 'start_year', label: 'Año de inicio', type: 'number' },
  { key: 'total_stores', label: 'Cantidad de locales', type: 'number' },
  { key: 'own_branches', label: 'Sucursales propias', type: 'number', main: true },
  { key: 'franchises', label: 'Franquicias', type: 'number', main: true },
  { key: 'locations', label: 'Localización de sucursales', type: 'textarea' },
  { key: 'province', label: 'Provincia', main: true },
  { key: 'instagram', label: 'Link de Instagram', placeholder: 'https://instagram.com/... o @usuario' },
  { key: 'ig_followers', label: 'Seguidores', placeholder: 'Ej: 15.000 o 25k' },
  {
    key: 'qualifies',
    label: 'Califica',
    type: 'select',
    options: ['Sí', 'No', 'A revisar', 'Pendiente de evaluar'],
  },
  {
    key: 'contacted',
    label: 'Contactado',
    type: 'select',
    options: ['Sí', 'No', 'En proceso'],
  },
  {
    key: 'contact_status',
    label: 'Estado de contacto',
    placeholder: 'Ej: Respondió, Sin respuesta, Reunión agendada',
  },
  { key: 'next_step', label: 'Próximo paso', placeholder: 'Ej: Enviar presentación o llamar el martes' },
  { key: 'description', label: 'Descripción de la actividad', type: 'textarea' },
  { key: 'trajectory', label: 'Trayectoria', type: 'textarea' },
  { key: 'premises', label: 'Tipo de local' },
  { key: 'website', label: 'Página web', type: 'url' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'contact_channel', label: 'Medio de contacto' },
  { key: 'contact_result', label: 'Resultado del contacto', type: 'textarea' },
  { key: 'meeting_date', label: 'Fecha de reunión', type: 'date' },
  { key: 'observations', label: 'Observaciones', type: 'textarea' },
];

export const investorFields: Field[] = [
  { key: 'name', label: 'Nombre y apellido', required: true, main: true },
  { key: 'phone', label: 'Teléfono' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: 'Correo electrónico', type: 'email' },
  { key: 'city', label: 'Localidad / Ciudad', main: true },
  { key: 'province', label: 'Provincia', main: true },
  { key: 'activity', label: 'Actividad laboral o empresarial' },
  { key: 'capital', label: 'Capital disponible (ARS)', type: 'number', main: true },
  { key: 'estimated_investment', label: 'Inversión estimada (ARS)', type: 'number' },
  { key: 'investment_range', label: 'Rango de inversión' },
  { key: 'experience', label: 'Experiencia comercial' },
  { key: 'interests', label: 'Rubros de interés' },
  { key: 'franchise_interests', label: 'Franquicias de interés' },
  { key: 'interest_level', label: 'Nivel de interés' },
  { key: 'source', label: 'Origen del contacto' },
  { key: 'entry_date', label: 'Fecha de ingreso', type: 'date' },
  { key: 'last_contact_at', label: 'Último contacto', type: 'date' },
  { key: 'next_action', label: 'Próxima acción' },
  { key: 'observations', label: 'Observaciones', type: 'textarea' },
];

export const channelNames: Record<string, string> = {
  email: 'Correo electrónico',
  instagram: 'Instagram',
  whatsapp: 'WhatsApp Business',
};

export const areaNames: Record<CrmArea, string> = {
  formato: 'Formato',
  ventas: 'Ventas',
};

export const messageTypeLabels: Record<string, string> = {
  text: 'Texto',
  image: 'Imagen',
  audio: 'Audio',
  video: 'Video',
  file: 'Archivo',
  mixed: 'Multimedia',
};

export function emailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '_');
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function entityRelation(kind: 'brands' | 'investors', id: string) {
  return kind === 'brands'
    ? { brand_id: id, investor_id: null }
    : { investor_id: id, brand_id: null };
}

export function belongsTo(record: RecordData, kind: 'brands' | 'investors', id: string) {
  return kind === 'brands' ? record.brand_id === id : record.investor_id === id;
}

export function safeCell(value: unknown) {
  const s = String(value ?? '');
  return /^[\s]*[=+@\-\t\r]/.test(s) ? `'${s}` : s;
}

export function safeExternalUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function safeAvatarUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 200_000) return null;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^https:\/\/.+/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:') return parsed.toString();
    } catch {
      return null;
    }
  }
  return null;
}

export function userInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'GM';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function fieldValue(record: RecordData, key: string): string {
  const main = record[key as keyof RecordData];
  if (main !== undefined && main !== null && typeof main !== 'object') {
    return String(main);
  }
  const detail = record.details?.[key];
  return detail !== undefined && detail !== null ? String(detail) : '';
}

export function dateLabel(value: string | undefined | null, time = false) {
  if (!value) return 'Sin fecha';
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  if (Number.isNaN(date.getTime())) return 'Sin fecha';
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: 'short',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : { year: 'numeric' }),
  }).format(date);
}

export function money(value: number | undefined) {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0,
  }).format(value ?? 0);
}
