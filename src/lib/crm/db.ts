import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  serverTimestamp,
  Timestamp,
  onSnapshot,
  type DocumentData,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, ensureFirestoreOnline, handleFirestoreError, OperationType } from '../firebase';
import { encodeBusySlots, type GoogleCalendarEventItem } from './calendar';
import {
  computeMessageType,
  defaultAttachmentContentPlaceholder,
  MAX_INLINE_DATA_URL_CHARS,
  type PendingAttachment,
} from './media';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_EMAILS,
  isBootstrapAdminEmail,
  brandStages,
  investorStages,
  opportunityStages,
  taskTypes,
  emailToKey,
  generateId,
  safeExternalUrl,
  type Channel,
  type CrmArea,
  type JsonValue,
  type MessageType,
  type OpportunityOutcome,
  type RecordData,
  type UserRole,
} from './model';

export interface CrmSessionAccess {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  isAdmin: boolean;
  isOwner: boolean;
  memberEmails: string[];
}

function toIso(val: unknown): string | undefined {
  if (!val) return undefined;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    const s = (val as { seconds: number }).seconds;
    return new Date(s * 1000).toISOString();
  }
  return undefined;
}

function serializeDoc(id: string, data: DocumentData): RecordData {
  const out: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(data)) {
    if (v instanceof Timestamp) {
      out[k] = v.toDate().toISOString();
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  if (!out.created_at && data.created_at) out.created_at = toIso(data.created_at);
  if (!out.updated_at && data.updated_at) out.updated_at = toIso(data.updated_at);
  if (!out.occurred_at && data.occurred_at) out.occurred_at = toIso(data.occurred_at);
  return out as RecordData;
}

function safeFiniteNumber(val: unknown, max?: number): number {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return max !== undefined ? Math.min(max, n) : n;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

function cleanAuditValue(v: unknown, depth = 0): JsonValue | undefined {
  if (v === undefined) return undefined;
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v instanceof Timestamp) return v.toDate().toISOString();
  if (depth >= 3) return undefined;
  if (Array.isArray(v)) {
    return v
      .slice(0, 50)
      .map((item) => cleanAuditValue(item, depth + 1) ?? null);
  }
  if (isPlainObject(v)) {
    const nested: { [key: string]: JsonValue } = {};
    for (const [nk, nv] of Object.entries(v)) {
      const cleaned = cleanAuditValue(nv, depth + 1);
      if (cleaned !== undefined) {
        nested[nk] = cleaned;
      }
    }
    return nested;
  }
  // Skip Firestore FieldValue sentinels (e.g. serverTimestamp()) or class instances
  return undefined;
}

function cleanAuditData(obj: Record<string, unknown> | null): { [key: string]: JsonValue } | null {
  if (!obj) return null;
  const cleaned: { [key: string]: JsonValue } = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'member_emails' || k === 'visible_to' || v === undefined) continue;
    const sanitized = cleanAuditValue(v, 0);
    if (sanitized !== undefined) {
      cleaned[k] = sanitized;
    }
  }
  return cleaned;
}

async function fetchMemberEmails(currentEmail: string): Promise<string[]> {
  const lower = currentEmail.toLowerCase();
  try {
    const q = isBootstrapAdminEmail(lower)
      ? collection(db, 'authorized_users')
      : query(collection(db, 'authorized_users'), where('visible_to', 'array-contains', lower));
    const snap = await getDocs(q);
    const emails = new Set<string>(BOOTSTRAP_ADMIN_EMAILS);
    snap.forEach((d) => {
      const data = d.data();
      if (data.active && typeof data.email === 'string') {
        emails.add(data.email.toLowerCase());
      }
    });
    emails.add(lower);
    return Array.from(emails).slice(0, 30);
  } catch {
    return Array.from(new Set([...BOOTSTRAP_ADMIN_EMAILS, lower]));
  }
}

function isOfflineLikeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const code = (err as { code?: string })?.code ?? '';
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('unavailable') ||
    msg.includes('network')
  );
}

async function getDocResilient(ref: ReturnType<typeof doc>) {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (attempt > 0) {
        await ensureFirestoreOnline();
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
      return await getDoc(ref);
    } catch (err) {
      lastErr = err;
      if (!isOfflineLikeError(err)) throw err;
    }
  }
  throw lastErr;
}

export async function authorizeAndBootstrap(user: User): Promise<CrmSessionAccess> {
  const email = user.email?.trim().toLowerCase() ?? '';
  if (!email || !user.emailVerified) {
    throw new Error('Tu cuenta debe tener el correo electrónico verificado para ingresar.');
  }

  const isOwner = email === BOOTSTRAP_ADMIN_EMAIL;
  const isBootstrap = isBootstrapAdminEmail(email);
  const authKey = emailToKey(email);
  const authRef = doc(db, 'authorized_users', authKey);

  let authSnap;
  try {
    authSnap = await getDocResilient(authRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `authorized_users/${authKey}`);
  }

  let role: UserRole = 'invitado';
  let displayName = user.displayName?.trim() || email.split('@')[0] || 'Usuario';

  if (isBootstrap) {
    role = 'admin';
    if (!authSnap.exists()) {
      try {
        await setDoc(authRef, {
          email,
          display_name: displayName,
          role: 'admin',
          active: true,
          added_by: user.uid,
          visible_to: [...BOOTSTRAP_ADMIN_EMAILS],
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `authorized_users/${authKey}`);
      }
    } else {
      const data = authSnap.data();
      displayName = (data.display_name as string) || displayName;
    }
  } else {
    if (!authSnap.exists()) {
      throw new Error('UNAUTHORIZED_CRM_USER');
    }
    const data = authSnap.data();
    if (!data.active) {
      throw new Error('Tu cuenta fue desactivada por el administrador.');
    }
    role = data.role === 'admin' ? 'admin' : 'invitado';
    displayName = (data.display_name as string) || displayName;
  }

  const memberEmails = await fetchMemberEmails(email);

  // Sync profile
  const profileRef = doc(db, 'profiles', user.uid);
  try {
    const profileSnap = await getDocResilient(profileRef);
    if (!profileSnap.exists()) {
      await setDoc(profileRef, {
        uid: user.uid,
        email,
        display_name: displayName,
        role,
        default_area: 'formato',
        whatsapp_number: '',
        instagram_handle: '',
        member_emails: memberEmails,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } else {
      const existingProfile = profileSnap.data();
      displayName = (existingProfile.display_name as string) || displayName;
      const prevMembers = Array.isArray(existingProfile.member_emails)
        ? (existingProfile.member_emails as string[])
        : [];
      const membersChanged =
        prevMembers.length !== memberEmails.length ||
        memberEmails.some((m) => !prevMembers.includes(m));
      const emailChanged =
        typeof existingProfile.email !== 'string' ||
        existingProfile.email.trim().toLowerCase() !== email;
      if (membersChanged || emailChanged) {
        await updateDoc(profileRef, {
          ...(emailChanged ? { email } : {}),
          member_emails: memberEmails,
          updated_at: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `profiles/${user.uid}`);
  }

  // Seed default stages if none exist (and seed opportunity stages if missing)
  try {
    const stagesSnap = await listCollectionRaw('stages', email);
    const hasBrandOrInvestor = stagesSnap.some((s) => s.kind === 'brand' || s.kind === 'investor');
    const hasOpportunityStages = stagesSnap.some((s) => s.kind === 'opportunity');
    if (!hasBrandOrInvestor || !hasOpportunityStages) {
      const batch = writeBatch(db);
      if (!hasBrandOrInvestor) {
        brandStages.forEach((name, idx) => {
          const id = `stage_brand_${idx + 1}`;
          batch.set(doc(db, 'stages', id), {
            id,
            kind: 'brand',
            name,
            position: idx + 1,
            member_emails: memberEmails,
            created_by: user.uid,
            created_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
        });
        investorStages.forEach((name, idx) => {
          const id = `stage_investor_${idx + 1}`;
          batch.set(doc(db, 'stages', id), {
            id,
            kind: 'investor',
            name,
            position: idx + 1,
            member_emails: memberEmails,
            created_by: user.uid,
            created_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
        });
      }
      if (!hasOpportunityStages) {
        opportunityStages.forEach((name, idx) => {
          const id = `stage_opportunity_${idx + 1}`;
          batch.set(doc(db, 'stages', id), {
            id,
            kind: 'opportunity',
            name,
            position: idx + 1,
            member_emails: memberEmails,
            created_by: user.uid,
            created_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'stages');
  }

  return {
    uid: user.uid,
    email,
    displayName,
    role,
    isAdmin: role === 'admin',
    isOwner,
    memberEmails,
  };
}

async function listCollectionRaw(table: string, userEmail: string): Promise<RecordData[]> {
  const lower = userEmail.toLowerCase();
  try {
    const q = isBootstrapAdminEmail(lower)
      ? collection(db, table)
      : table === 'authorized_users'
          ? query(collection(db, table), where('visible_to', 'array-contains', lower))
          : query(collection(db, table), where('member_emails', 'array-contains', lower));
    const snap = await getDocs(q);
    return snap.docs.map((d) => serializeDoc(d.id, d.data()));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, table);
  }
}

export async function listTable(table: string, access: CrmSessionAccess): Promise<RecordData[]> {
  const rows = await listCollectionRaw(table, access.email);
  if (table === 'stages') {
    return rows.sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
  }
  if (table === 'tasks') {
    return rows.sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));
  }
  if (table === 'meetings') {
    return rows.sort((a, b) => String(a.starts_at ?? '').localeCompare(String(b.starts_at ?? '')));
  }
  if (table === 'messages' || table === 'audit_logs' || table === 'calls') {
    return rows.sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
  }
  if (table === 'opportunities') {
    return rows.sort((a, b) =>
      String(b.updated_at ?? b.created_at ?? '').localeCompare(String(a.updated_at ?? a.created_at ?? '')),
    );
  }
  if (table === 'profiles') {
    return rows.sort((a, b) => String(a.display_name ?? '').localeCompare(String(b.display_name ?? '')));
  }
  return rows.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
}

export function subscribeCollection(
  table:
    | 'brands'
    | 'investors'
    | 'contacts'
    | 'tasks'
    | 'opportunities'
    | 'calls'
    | 'meetings'
    | 'team_calendars'
    | 'messages'
    | 'message_attachments',
  access: CrmSessionAccess,
  onData: (rows: RecordData[]) => void,
): () => void {
  const lower = access.email.toLowerCase();
  const q = isBootstrapAdminEmail(lower)
    ? collection(db, table)
    : query(collection(db, table), where('member_emails', 'array-contains', lower));

  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => serializeDoc(d.id, d.data()));
      if (table === 'meetings') {
        rows.sort((a, b) => String(a.starts_at ?? '').localeCompare(String(b.starts_at ?? '')));
      } else if (table === 'tasks') {
        rows.sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));
      } else if (table === 'messages' || table === 'calls') {
        rows.sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
      } else if (table === 'opportunities') {
        rows.sort((a, b) =>
          String(b.updated_at ?? b.created_at ?? '').localeCompare(String(a.updated_at ?? a.created_at ?? '')),
        );
      } else if (table === 'brands' || table === 'investors' || table === 'contacts') {
        rows.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
      }
      onData(rows);
    },
    (err) => {
      console.error(`Realtime listener error on ${table}:`, err);
    },
  );
}

export async function publishMyGoogleCalendarSnapshot(
  access: CrmSessionAccess,
  events: GoogleCalendarEventItem[],
  windowStart: string,
  windowEnd: string,
): Promise<void> {
  const ref = doc(db, 'team_calendars', access.uid);
  const memberEmails = await fetchMemberEmails(access.email);
  const busySlots = encodeBusySlots(events);
  const syncedAt = new Date().toISOString();

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        uid: access.uid,
        email: access.email.toLowerCase(),
        display_name: access.displayName.trim().slice(0, 120) || access.email,
        busy_slots: busySlots,
        window_start: windowStart.slice(0, 64),
        window_end: windowEnd.slice(0, 64),
        synced_at: syncedAt,
        member_emails: memberEmails,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } else {
      const existingData = existing.data();
      const lowerEmail = access.email.toLowerCase();
      const emailChanged =
        typeof existingData.email !== 'string' ||
        existingData.email.trim().toLowerCase() !== lowerEmail;
      await updateDoc(ref, {
        ...(emailChanged ? { email: lowerEmail } : {}),
        display_name: access.displayName.trim().slice(0, 120) || access.email,
        busy_slots: busySlots,
        window_start: windowStart.slice(0, 64),
        window_end: windowEnd.slice(0, 64),
        synced_at: syncedAt,
        member_emails: memberEmails,
        updated_at: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `team_calendars/${access.uid}`);
  }
}

export async function getSingleRecord(
  table: 'brands' | 'investors',
  id: string,
): Promise<RecordData | null> {
  try {
    const snap = await getDoc(doc(db, table, id));
    if (!snap.exists()) return null;
    return serializeDoc(snap.id, snap.data());
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${table}/${id}`);
  }
}

async function writeAuditLog(
  access: CrmSessionAccess,
  tableName: string,
  recordId: string,
  action: 'INSERT' | 'UPDATE' | 'DELETE',
  beforeData: Record<string, unknown> | null,
  afterData: Record<string, unknown> | null,
) {
  const logId = generateId();
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      id: logId,
      table_name: tableName,
      record_id: recordId,
      action,
      actor_id: access.uid,
      actor_email: access.email,
      actor_name: access.displayName,
      before_data: cleanAuditData(beforeData),
      after_data: cleanAuditData(afterData),
      member_emails: access.memberEmails,
      occurred_at: serverTimestamp(),
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `audit_logs/${logId}`);
  }
}

function sanitizeDetails(raw: unknown): Record<string, JsonValue> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, JsonValue> = {};
  Object.entries(raw as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .slice(0, 40)
    .forEach(([k, v]) => {
      if (typeof v === 'string') result[k] = v.slice(0, 2000);
      else if (typeof v === 'number' || typeof v === 'boolean' || v === null) result[k] = v;
      else result[k] = String(v).slice(0, 2000);
    });
  return result;
}

export async function saveBrand(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'brands', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const normalized = {
    name: String(payload.name ?? '').trim().slice(0, 200),
    sector: String(payload.sector ?? '').trim().slice(0, 120),
    province: String(payload.province ?? '').trim().slice(0, 120),
    status: String(payload.status ?? 'Nueva candidata').trim().slice(0, 120) || 'Nueva candidata',
    own_branches: safeFiniteNumber(payload.own_branches, 100000),
    franchises: safeFiniteNumber(payload.franchises, 100000),
    first_contact: payload.first_contact ? String(payload.first_contact).slice(0, 32) : null,
    in_sales: Boolean(payload.in_sales),
    details: sanitizeDetails(payload.details),
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.name) throw new Error('El nombre de la marca es obligatorio.');

  if (!id) {
    const docData = {
      id: docId,
      ...normalized,
      created_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    try {
      await setDoc(ref, docData);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `brands/${docId}`);
    }
    await writeAuditLog(access, 'brands', docId, 'INSERT', null, { id: docId, ...normalized });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `brands/${docId}`);
  }
  await writeAuditLog(access, 'brands', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function saveInvestor(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'investors', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const normalized = {
    name: String(payload.name ?? '').trim().slice(0, 200),
    city: String(payload.city ?? '').trim().slice(0, 120),
    province: String(payload.province ?? '').trim().slice(0, 120),
    status: String(payload.status ?? 'Nuevo interesado').trim().slice(0, 120) || 'Nuevo interesado',
    capital: safeFiniteNumber(payload.capital),
    advisor_id: payload.advisor_id ? String(payload.advisor_id).trim().slice(0, 128) || null : null,
    details: sanitizeDetails(payload.details),
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.name) throw new Error('El nombre del inversor es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `investors/${docId}`);
    }
    await writeAuditLog(access, 'investors', docId, 'INSERT', null, { id: docId, ...normalized });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `investors/${docId}`);
  }
  await writeAuditLog(access, 'investors', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function saveContact(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'contacts', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const normalized = {
    name: String(payload.name ?? '').trim().slice(0, 160),
    position: String(payload.position ?? '').trim().slice(0, 120),
    email: String(payload.email ?? '').trim().slice(0, 200),
    phone: String(payload.phone ?? '').trim().slice(0, 80),
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.name) throw new Error('El nombre del contacto es obligatorio.');

  if (!id) {
    const brandId = payload.brand_id ? String(payload.brand_id) : null;
    const investorId = payload.investor_id ? String(payload.investor_id) : null;
    try {
      await setDoc(ref, {
        id: docId,
        brand_id: brandId,
        investor_id: investorId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `contacts/${docId}`);
    }
    await writeAuditLog(access, 'contacts', docId, 'INSERT', null, {
      id: docId,
      brand_id: brandId,
      investor_id: investorId,
      ...normalized,
    });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `contacts/${docId}`);
  }
  await writeAuditLog(access, 'contacts', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function saveTask(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'tasks', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const rawType = payload.task_type ? String(payload.task_type).trim() : '';
  const taskType = (taskTypes as readonly string[]).includes(rawType) ? rawType : null;
  const status = (['Pendiente', 'En curso', 'Completada'].includes(String(payload.status))
    ? String(payload.status)
    : 'Pendiente') as 'Pendiente' | 'En curso' | 'Completada';
  const completedAt =
    status === 'Completada'
      ? payload.completed_at
        ? String(payload.completed_at).slice(0, 64)
        : new Date().toISOString()
      : null;

  const normalized = {
    brand_id: payload.brand_id ? String(payload.brand_id).trim() || null : null,
    investor_id: payload.investor_id ? String(payload.investor_id).trim() || null : null,
    title: String(payload.title ?? '').trim().slice(0, 200),
    description: String(payload.description ?? '').trim().slice(0, 4000),
    due_at: String(payload.due_at || new Date().toISOString()).slice(0, 64),
    remind_at: payload.remind_at ? String(payload.remind_at).slice(0, 64) : null,
    priority: (['Alta', 'Media', 'Baja'].includes(String(payload.priority))
      ? String(payload.priority)
      : 'Media') as 'Alta' | 'Media' | 'Baja',
    status,
    task_type: taskType,
    opportunity_id: payload.opportunity_id ? String(payload.opportunity_id).trim() || null : null,
    outcome: payload.outcome ? String(payload.outcome).trim().slice(0, 1000) : null,
    completed_at: completedAt,
    assignee_id: payload.assignee_id ? String(payload.assignee_id).trim() || null : null,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.title) throw new Error('El título de la tarea es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `tasks/${docId}`);
    }
    await writeAuditLog(access, 'tasks', docId, 'INSERT', null, { id: docId, ...normalized });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tasks/${docId}`);
  }
  await writeAuditLog(access, 'tasks', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function saveOpportunity(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'opportunities', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const investorId = String(payload.investor_id ?? '').trim();
  if (!investorId) throw new Error('La oportunidad debe estar vinculada a un lead.');

  const stage = String(payload.stage ?? 'Nueva oportunidad').trim().slice(0, 120) || 'Nueva oportunidad';
  const rawOutcome = String(payload.outcome_status ?? '');
  const outcomeStatus: OpportunityOutcome =
    rawOutcome === 'Ganada' || rawOutcome === 'Perdida' || rawOutcome === 'Abierta'
      ? rawOutcome
      : stage.toLowerCase().includes('ganad')
        ? 'Ganada'
        : stage.toLowerCase().includes('perdid')
          ? 'Perdida'
          : 'Abierta';

  const normalized = {
    investor_id: investorId,
    brand_id: payload.brand_id ? String(payload.brand_id).trim() : null,
    franchise_name: String(payload.franchise_name ?? '').trim().slice(0, 200),
    title: String(payload.title ?? '').trim().slice(0, 200),
    estimated_investment: safeFiniteNumber(payload.estimated_investment),
    franchise_fee: safeFiniteNumber(payload.franchise_fee),
    stage,
    outcome_status: outcomeStatus,
    probability: safeFiniteNumber(payload.probability, 100),
    expected_close_date: payload.expected_close_date
      ? String(payload.expected_close_date).trim().slice(0, 32)
      : null,
    next_action: String(payload.next_action ?? '').trim().slice(0, 400),
    observations: String(payload.observations ?? '').trim().slice(0, 4000),
    owner_id: payload.owner_id ? String(payload.owner_id).trim() || null : null,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.title) throw new Error('El nombre de la oportunidad es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `opportunities/${docId}`);
    }
    await writeAuditLog(access, 'opportunities', docId, 'INSERT', null, { id: docId, ...normalized });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `opportunities/${docId}`);
  }
  await writeAuditLog(access, 'opportunities', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function saveCall(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'calls', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const investorId = payload.investor_id ? String(payload.investor_id).trim() : null;
  const brandId = payload.brand_id ? String(payload.brand_id).trim() : null;
  if (!investorId && !brandId) {
    throw new Error('La llamada debe estar vinculada a un lead o marca.');
  }

  const normalized = {
    investor_id: investorId,
    brand_id: brandId,
    opportunity_id: payload.opportunity_id ? String(payload.opportunity_id).trim() : null,
    contact_id: payload.contact_id ? String(payload.contact_id).trim() : null,
    phone: String(payload.phone ?? '').trim().slice(0, 80),
    direction: (payload.direction === 'inbound' ? 'inbound' : 'outbound') as 'outbound' | 'inbound',
    outcome: String(payload.outcome ?? 'Contestó').trim().slice(0, 120) || 'Contestó',
    occurred_at: String(payload.occurred_at || new Date().toISOString()).slice(0, 64),
    duration_minutes: safeFiniteNumber(payload.duration_minutes, 600),
    notes: String(payload.notes ?? '').trim().slice(0, 4000),
    follow_up_task_id: payload.follow_up_task_id ? String(payload.follow_up_task_id).trim() || null : null,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `calls/${docId}`);
    }
    await writeAuditLog(access, 'calls', docId, 'INSERT', null, { id: docId, ...normalized });
    if (investorId) {
      await touchLeadLastContact(access, investorId, normalized.occurred_at);
    }
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `calls/${docId}`);
  }
  await writeAuditLog(access, 'calls', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function touchLeadLastContact(
  access: CrmSessionAccess,
  investorId: string,
  isoAt?: string,
): Promise<void> {
  if (!investorId) return;
  const ref = doc(db, 'investors', investorId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const prev = snap.data();
    const prevDetails =
      prev.details && typeof prev.details === 'object' ? (prev.details as Record<string, unknown>) : {};
    const targetDate = isoAt ? new Date(isoAt) : new Date();
    const d = Number.isNaN(targetDate.getTime()) ? new Date() : targetDate;
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const nextDetails = sanitizeDetails({
      ...prevDetails,
      last_contact_at: stamp,
    });
    await updateDoc(ref, {
      details: nextDetails,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch {
    // non-fatal best-effort touch
  }
}

export async function saveMeeting(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'meetings', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const brandId = payload.brand_id ? String(payload.brand_id) : null;
  const investorId = payload.investor_id ? String(payload.investor_id) : null;
  const area: CrmArea =
    payload.area === 'ventas' || payload.area === 'formato'
      ? payload.area
      : investorId && !brandId
        ? 'ventas'
        : 'formato';

  const normalized = {
    brand_id: brandId,
    investor_id: investorId,
    title: String(payload.title ?? '').trim().slice(0, 200),
    description: String(payload.description ?? '').trim().slice(0, 4000),
    starts_at: String(payload.starts_at || new Date().toISOString()).slice(0, 64),
    ends_at: payload.ends_at ? String(payload.ends_at).slice(0, 64) : null,
    location: String(payload.location ?? '').trim().slice(0, 240),
    status: (['Pendiente', 'Realizada', 'Cancelada'].includes(String(payload.status))
      ? String(payload.status)
      : 'Pendiente') as 'Pendiente' | 'Realizada' | 'Cancelada',
    area,
    assignee_id: payload.assignee_id ? String(payload.assignee_id).trim() || null : null,
    google_event_id: payload.google_event_id
      ? String(payload.google_event_id).trim().slice(0, 200)
      : null,
    google_calendar_email: payload.google_calendar_email
      ? String(payload.google_calendar_email).trim().toLowerCase().slice(0, 200)
      : null,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.title) throw new Error('El título de la reunión es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `meetings/${docId}`);
    }
    await writeAuditLog(access, 'meetings', docId, 'INSERT', null, { id: docId, ...normalized });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `meetings/${docId}`);
  }
  await writeAuditLog(access, 'meetings', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function syncImportedCalendarMeetings(
  access: CrmSessionAccess,
  existingMeetings: RecordData[],
  items: Array<{
    googleEventId: string;
    crmMeetingId?: string;
    title: string;
    description: string;
    location: string;
    startsAt: string;
    endsAt?: string | null;
    status: 'Pendiente' | 'Realizada' | 'Cancelada';
    area: CrmArea;
    brandId: string | null;
    investorId: string | null;
    assigneeId: string | null;
  }>,
): Promise<{ inserted: number; updated: number }> {
  const myLower = access.email.toLowerCase();
  let inserted = 0;
  let updated = 0;

  for (const item of items) {
    const match = existingMeetings.find(
      (m) =>
        (item.crmMeetingId && m.id === item.crmMeetingId) ||
        (m.google_event_id === item.googleEventId &&
          (!m.google_calendar_email || m.google_calendar_email.toLowerCase() === myLower)),
    );

    if (match) {
      await saveMeeting(access, match.id, {
        brand_id: item.brandId ?? match.brand_id ?? null,
        investor_id: item.investorId ?? match.investor_id ?? null,
        title: item.title,
        description: item.description,
        starts_at: item.startsAt,
        ends_at: item.endsAt ?? match.ends_at ?? null,
        location: item.location,
        status: match.status === 'Realizada' ? 'Realizada' : item.status,
        area: item.area,
        assignee_id: item.assigneeId ?? match.assignee_id ?? access.uid,
        google_event_id: item.googleEventId,
        google_calendar_email: myLower,
      });
      updated++;
    } else {
      await saveMeeting(access, null, {
        brand_id: item.brandId,
        investor_id: item.investorId,
        title: item.title,
        description: item.description,
        starts_at: item.startsAt,
        ends_at: item.endsAt ?? null,
        location: item.location,
        status: item.status,
        area: item.area,
        assignee_id: item.assigneeId ?? access.uid,
        google_event_id: item.googleEventId,
        google_calendar_email: myLower,
      });
      inserted++;
    }
  }

  return { inserted, updated };
}

export async function ensureConversation(
  access: CrmSessionAccess,
  kind: 'brands' | 'investors',
  entityId: string,
  channel: Channel,
): Promise<string> {
  const convId = `conv_${kind}_${entityId}_${channel}`;
  const ref = doc(db, 'conversations', convId);
  const snap = await getDoc(ref);
  if (snap.exists()) return convId;

  const memberEmails = await fetchMemberEmails(access.email);
  try {
    await setDoc(ref, {
      id: convId,
      brand_id: kind === 'brands' ? entityId : null,
      investor_id: kind === 'investors' ? entityId : null,
      channel,
      member_emails: memberEmails,
      created_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `conversations/${convId}`);
  }
  return convId;
}

async function persistMessageAttachments(
  access: CrmSessionAccess,
  messageId: string,
  brandId: string | null,
  investorId: string | null,
  channel: Channel,
  attachments: PendingAttachment[],
  memberEmails: string[],
) {
  for (const att of attachments.slice(0, 20)) {
    const attId = att.id && /^[a-zA-Z0-9_-]{1,128}$/.test(att.id) ? att.id : generateId();
    const safeUrl = att.externalUrl ? safeExternalUrl(att.externalUrl) : null;
    const safeDataUrl =
      att.dataUrl && att.dataUrl.length <= MAX_INLINE_DATA_URL_CHARS ? att.dataUrl : null;
    const payload: Record<string, unknown> = {
      id: attId,
      message_id: messageId,
      brand_id: brandId,
      investor_id: investorId,
      channel,
      media_kind: att.mediaKind,
      file_name: (att.fileName || 'adjunto').trim().slice(0, 255),
      mime_type: (att.mimeType || 'application/octet-stream').trim().slice(0, 120),
      file_size: Math.max(0, Math.min(50_000_000, Number(att.fileSize) || 0)),
      data_url: safeDataUrl,
      external_url: safeUrl ? safeUrl.slice(0, 1000) : null,
      gmail_message_id: att.gmailMessageId ? att.gmailMessageId.slice(0, 200) : null,
      gmail_attachment_id: att.gmailAttachmentId ? att.gmailAttachmentId.slice(0, 400) : null,
      member_emails: memberEmails,
      created_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'message_attachments', attId), payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `message_attachments/${attId}`);
    }
  }
}

export async function deleteMessageAttachment(
  _access: CrmSessionAccess,
  attachmentId: string,
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'message_attachments', attachmentId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `message_attachments/${attachmentId}`);
  }
}

export async function saveMessage(
  access: CrmSessionAccess,
  id: string | null,
  params: {
    conversation_id: string;
    brand_id: string | null;
    investor_id: string | null;
    channel: Channel;
    contact_id: string | null;
    direction: 'sent' | 'received';
    subject: string;
    content: string;
    external_id?: string | null;
    occurred_at: string;
    attachment_name?: string | null;
    message_type?: MessageType;
    attachments?: PendingAttachment[];
    existing_attachment_count?: number;
    area?: CrmArea;
    sender_account?: string;
  },
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'messages', docId);
  const memberEmails = await fetchMemberEmails(access.email);
  const newAttachments = params.attachments ?? [];
  const rawContent = params.content.trim();
  const content = (
    rawContent || defaultAttachmentContentPlaceholder(newAttachments)
  ).slice(0, 10000);
  if (!content) throw new Error('El contenido del mensaje o un adjunto es obligatorio.');

  const area: CrmArea =
    params.area === 'ventas' || params.area === 'formato'
      ? params.area
      : params.investor_id && !params.brand_id
        ? 'ventas'
        : 'formato';
  const senderAccount = (params.sender_account ?? '').trim().slice(0, 200);
  const derivedAttachmentName =
    params.attachment_name?.trim() ||
    (newAttachments.length > 0 ? newAttachments.map((a) => a.fileName).join(', ') : '');
  const totalAttachmentCount = Math.min(
    20,
    (params.existing_attachment_count ?? 0) + newAttachments.length,
  );
  const messageType: MessageType =
    params.message_type ??
    (newAttachments.length > 0 ? computeMessageType(newAttachments) : 'text');

  if (!id) {
    const newDoc = {
      id: docId,
      conversation_id: params.conversation_id,
      brand_id: params.brand_id,
      investor_id: params.investor_id,
      channel: params.channel,
      contact_id: params.contact_id || null,
      direction: params.direction,
      subject: params.subject.trim().slice(0, 300),
      content,
      external_id: params.external_id ?? null,
      occurred_at: params.occurred_at || new Date().toISOString(),
      attachment_name: derivedAttachmentName ? derivedAttachmentName.slice(0, 255) : null,
      message_type: messageType,
      attachment_count: totalAttachmentCount,
      area,
      sender_account: senderAccount,
      member_emails: memberEmails,
      created_by: access.uid,
      updated_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    try {
      await setDoc(ref, newDoc);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `messages/${docId}`);
    }

    if (newAttachments.length > 0) {
      await persistMessageAttachments(
        access,
        docId,
        params.brand_id,
        params.investor_id,
        params.channel,
        newAttachments,
        memberEmails,
      );
    }

    await writeAuditLog(access, 'messages', docId, 'INSERT', null, {
      ...newDoc,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  const effectiveCount =
    params.existing_attachment_count !== undefined
      ? totalAttachmentCount
      : Math.min(20, Number(prevData?.attachment_count ?? 0) + newAttachments.length);
  const occurredAt = params.occurred_at || prevData?.occurred_at || new Date().toISOString();
  const updatePayload = {
    brand_id: params.brand_id,
    investor_id: params.investor_id,
    contact_id: params.contact_id || null,
    direction: params.direction,
    subject: params.subject.trim().slice(0, 300),
    content,
    occurred_at: occurredAt,
    attachment_name: derivedAttachmentName ? derivedAttachmentName.slice(0, 255) : null,
    message_type:
      newAttachments.length > 0
        ? messageType
        : ((prevData?.message_type as MessageType | undefined) ?? 'text'),
    attachment_count: effectiveCount,
    area,
    sender_account: senderAccount,
    member_emails: memberEmails,
    updated_by: access.uid,
    updated_at: serverTimestamp(),
  };
  try {
    await updateDoc(ref, updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `messages/${docId}`);
  }

  if (newAttachments.length > 0) {
    await persistMessageAttachments(
      access,
      docId,
      params.brand_id,
      params.investor_id,
      params.channel,
      newAttachments,
      memberEmails,
    );
  }

  await writeAuditLog(access, 'messages', docId, 'UPDATE', prevData, {
    id: docId,
    ...updatePayload,
    updated_at: new Date().toISOString(),
  });
  return docId;
}

export async function saveNote(
  access: CrmSessionAccess,
  id: string | null,
  params: {
    brand_id: string | null;
    investor_id: string | null;
    parent_id: string | null;
    content: string;
  },
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'notes', docId);
  const memberEmails = await fetchMemberEmails(access.email);
  const content = params.content.trim().slice(0, 10000);
  if (!content) throw new Error('La nota no puede estar vacía.');

  if (!id) {
    const data = {
      id: docId,
      brand_id: params.brand_id,
      investor_id: params.investor_id,
      parent_id: params.parent_id,
      content,
      member_emails: memberEmails,
      created_by: access.uid,
      updated_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    try {
      await setDoc(ref, data);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `notes/${docId}`);
    }
    await writeAuditLog(access, 'notes', docId, 'INSERT', null, {
      id: docId,
      brand_id: params.brand_id,
      investor_id: params.investor_id,
      parent_id: params.parent_id,
      content,
    });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      content,
      member_emails: memberEmails,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notes/${docId}`);
  }
  await writeAuditLog(access, 'notes', docId, 'UPDATE', prevData, { id: docId, content });
  return docId;
}

export async function linkBrandInvestor(
  access: CrmSessionAccess,
  brandId: string,
  investorId: string,
): Promise<string> {
  const linkId = `link_${brandId}_${investorId}`;
  const ref = doc(db, 'brand_investors', linkId);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    throw new Error('Esta marca y este inversor ya están vinculados.');
  }
  const memberEmails = await fetchMemberEmails(access.email);
  try {
    await setDoc(ref, {
      id: linkId,
      brand_id: brandId,
      investor_id: investorId,
      member_emails: memberEmails,
      created_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `brand_investors/${linkId}`);
  }
  await writeAuditLog(access, 'brand_investors', linkId, 'INSERT', null, {
    id: linkId,
    brand_id: brandId,
    investor_id: investorId,
  });
  return linkId;
}

export async function saveStage(
  access: CrmSessionAccess,
  id: string | null,
  params: { kind: 'brand' | 'investor' | 'opportunity'; name: string; position: number },
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'stages', docId);
  const memberEmails = await fetchMemberEmails(access.email);
  const name = params.name.trim();
  if (!name) throw new Error('El nombre de la etapa es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        kind: params.kind,
        name,
        position: params.position,
        member_emails: memberEmails,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `stages/${docId}`);
    }
    await writeAuditLog(access, 'stages', docId, 'INSERT', null, { id: docId, ...params, name });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  const oldName = prevData?.name;

  try {
    await updateDoc(ref, {
      name,
      position: params.position,
      member_emails: memberEmails,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stages/${docId}`);
  }

  if (oldName && oldName !== name) {
    const targetTable =
      params.kind === 'brand'
        ? 'brands'
        : params.kind === 'investor'
          ? 'investors'
          : 'opportunities';
    const fieldName = params.kind === 'opportunity' ? 'stage' : 'status';
    const records = await listCollectionRaw(targetTable, access.email);
    const affected = records.filter((r) => (params.kind === 'opportunity' ? r.stage : r.status) === oldName);
    for (let i = 0; i < affected.length; i += 200) {
      const batch = writeBatch(db);
      affected.slice(i, i + 200).forEach((rec) => {
        batch.update(doc(db, targetTable, rec.id), {
          [fieldName]: name,
          updated_by: access.uid,
          updated_at: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  }

  await writeAuditLog(access, 'stages', docId, 'UPDATE', prevData, { id: docId, name, position: params.position });
  return docId;
}

export async function deleteStageRecord(access: CrmSessionAccess, stage: RecordData) {
  const targetTable =
    stage.kind === 'brand'
      ? 'brands'
      : stage.kind === 'investor'
        ? 'investors'
        : 'opportunities';
  const records = await listCollectionRaw(targetTable, access.email);
  const hasMatches = records.some(
    (r) => (stage.kind === 'opportunity' ? r.stage : r.status) === stage.name,
  );
  if (hasMatches) {
    throw new Error('No se puede eliminar una etapa que tiene registros asociados.');
  }
  await removeRecord(access, 'stages', stage.id);
}

export async function removeRecord(
  access: CrmSessionAccess,
  table: string,
  id: string,
): Promise<void> {
  const ref = doc(db, table, id);
  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;

  if (table === 'notes') {
    const allNotes = await listCollectionRaw('notes', access.email);
    const children = allNotes.filter((n) => n.parent_id === id);
    for (const child of children) {
      await deleteDoc(doc(db, 'notes', child.id));
    }
  }

  if (table === 'messages') {
    const allAtts = await listCollectionRaw('message_attachments', access.email);
    const linked = allAtts.filter((a) => a.message_id === id);
    for (const att of linked) {
      await deleteDoc(doc(db, 'message_attachments', att.id)).catch(() => undefined);
    }
  }

  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${table}/${id}`);
  }
  await writeAuditLog(access, table, id, 'DELETE', prevData, null);
}

export async function importBatchRecords(
  access: CrmSessionAccess,
  table: 'brands' | 'investors',
  rows: Record<string, JsonValue>[],
  mode: 'skip' | 'update',
  options?: { defaultAdvisorId?: string | null },
): Promise<{ inserted: number; updated: number; skipped: number }> {
  const existing = await listCollectionRaw(table, access.email);
  const byName = new Map<string, RecordData>();
  const byEmail = new Map<string, RecordData>();
  existing.forEach((r) => {
    if (r.name) byName.set(r.name.trim().toLowerCase(), r);
    const email = String(r.details?.email ?? r.email ?? '').trim().toLowerCase();
    if (email) byEmail.set(email, r);
  });

  const memberEmails = await fetchMemberEmails(access.email);
  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  const operations: Array<{ type: 'insert' | 'update'; id: string; data: Record<string, unknown> }> = [];

  for (const row of rows.slice(0, 2000)) {
    const name = String(row.name ?? '').trim().slice(0, 200);
    if (!name) {
      skipped++;
      continue;
    }
    const key = name.toLowerCase();
    const mappedKeys = Array.isArray(row._mappedKeys)
      ? new Set(row._mappedKeys.map((k) => String(k)))
      : null;
    const rawDetails =
      row.details && typeof row.details === 'object' && !Array.isArray(row.details)
        ? (row.details as Record<string, JsonValue>)
        : {};
    const rowEmail = String(rawDetails.email ?? '').trim().toLowerCase();
    const match = byName.get(key) ?? (table === 'investors' && rowEmail ? byEmail.get(rowEmail) : undefined);

    if (match && mode === 'skip') {
      skipped++;
      continue;
    }

    const mergedDetails: Record<string, JsonValue> = {
      ...(match?.details ?? {}),
    };
    Object.entries(rawDetails).forEach(([k, v]) => {
      if (v !== '' && v !== null && v !== undefined) {
        mergedDetails[k] = v;
      }
    });

    const cappedDetails: Record<string, JsonValue> = {};
    Object.entries(mergedDetails)
      .slice(0, 40)
      .forEach(([k, v]) => {
        if (v === '' || v === null || v === undefined) return;
        cappedDetails[k] = typeof v === 'string' ? v.slice(0, 2000) : v;
      });

    const pickStr = (incoming: JsonValue | undefined, existingVal: unknown, fallback = ''): string => {
      const inc = typeof incoming === 'string' ? incoming.trim() : '';
      if (inc) return inc;
      const ex = typeof existingVal === 'string' ? existingVal.trim() : '';
      return ex || fallback;
    };

    const pickNum = (
      fieldKey: string,
      incoming: JsonValue | undefined,
      existingVal: unknown,
      maxVal?: number,
    ): number => {
      const incNum = safeFiniteNumber(incoming);
      const exNum = safeFiniteNumber(existingVal);
      const wasMapped = mappedKeys ? mappedKeys.has(fieldKey) : incoming !== undefined;
      const chosen = !match ? incNum : wasMapped && incNum > 0 ? incNum : exNum || incNum;
      const bounded = safeFiniteNumber(chosen, maxVal);
      return bounded;
    };

    if (table === 'brands') {
      const statusVal = pickStr(row.status, match?.status, 'Nueva candidata').slice(0, 120) || 'Nueva candidata';
      const payload = {
        name,
        sector: pickStr(row.sector, match?.sector).slice(0, 120),
        province: pickStr(row.province, match?.province).slice(0, 120),
        status: statusVal,
        own_branches: pickNum('own_branches', row.own_branches, match?.own_branches, 100000),
        franchises: pickNum('franchises', row.franchises, match?.franchises, 100000),
        first_contact: row.first_contact
          ? String(row.first_contact).slice(0, 32)
          : (match?.first_contact ? String(match.first_contact).slice(0, 32) : null),
        in_sales: Boolean(row.in_sales || match?.in_sales || statusVal === 'Derivada al área de Ventas'),
        details: cappedDetails,
        member_emails: memberEmails,
        updated_by: access.uid,
      };
      if (match) {
        operations.push({ type: 'update', id: match.id, data: payload });
        updated++;
      } else {
        const newId = generateId();
        const created = { id: newId, ...payload, created_by: access.uid };
        operations.push({ type: 'insert', id: newId, data: created });
        byName.set(key, { id: newId, name } as RecordData);
        inserted++;
      }
    } else {
      const statusVal = pickStr(row.status, match?.status, 'Nuevo interesado').slice(0, 120) || 'Nuevo interesado';
      const advisorId =
        row.advisor_id && typeof row.advisor_id === 'string'
          ? row.advisor_id.trim()
          : (match?.advisor_id ?? options?.defaultAdvisorId ?? null);

      const payload = {
        name,
        city: pickStr(row.city, match?.city).slice(0, 120),
        province: pickStr(row.province, match?.province).slice(0, 120),
        status: statusVal,
        capital: pickNum('capital', row.capital, match?.capital),
        advisor_id: advisorId || null,
        details: cappedDetails,
        member_emails: memberEmails,
        updated_by: access.uid,
      };
      if (match) {
        operations.push({ type: 'update', id: match.id, data: payload });
        updated++;
      } else {
        const newId = generateId();
        operations.push({
          type: 'insert',
          id: newId,
          data: { id: newId, ...payload, created_by: access.uid },
        });
        const stub = { id: newId, name, details: cappedDetails } as RecordData;
        byName.set(key, stub);
        if (rowEmail) byEmail.set(rowEmail, stub);
        inserted++;
      }
    }
  }

  for (let i = 0; i < operations.length; i += 200) {
    const batch = writeBatch(db);
    operations.slice(i, i + 200).forEach((op) => {
      const ref = doc(db, table, op.id);
      if (op.type === 'insert') {
        batch.set(ref, {
          ...op.data,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      } else {
        batch.update(ref, {
          ...op.data,
          updated_at: serverTimestamp(),
        });
      }
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `${table}/batch_import`);
    }
  }

  await writeAuditLog(access, table, `import_${generateId().slice(0, 8)}`, 'INSERT', null, {
    import_summary: true,
    inserted,
    updated,
    skipped,
  });

  return { inserted, updated, skipped };
}

export async function applyRecordCleanupBatch(
  access: CrmSessionAccess,
  table: 'brands' | 'investors',
  updates: Array<{ id: string; cleaned: Record<string, JsonValue> }>,
): Promise<number> {
  if (updates.length === 0) return 0;
  let applied = 0;

  for (let i = 0; i < updates.length; i += 200) {
    const chunk = updates.slice(i, i + 200);
    const batch = writeBatch(db);

    chunk.forEach(({ id, cleaned }) => {
      const rawDetails =
        cleaned.details && typeof cleaned.details === 'object' && !Array.isArray(cleaned.details)
          ? (cleaned.details as Record<string, JsonValue>)
          : {};
      const cappedDetails: Record<string, JsonValue> = {};
      Object.entries(rawDetails)
        .slice(0, 40)
        .forEach(([k, v]) => {
          if (v === '' || v === null || v === undefined) return;
          cappedDetails[k] = typeof v === 'string' ? v.slice(0, 2000) : v;
        });

      const name = String(cleaned.name ?? '').trim().slice(0, 200);
      if (!name) return;

      if (table === 'brands') {
        const statusVal = String(cleaned.status ?? 'Nueva candidata').trim().slice(0, 120) || 'Nueva candidata';
        batch.update(doc(db, 'brands', id), {
          name,
          sector: String(cleaned.sector ?? '').trim().slice(0, 120),
          province: String(cleaned.province ?? '').trim().slice(0, 120),
          status: statusVal,
          own_branches: safeFiniteNumber(cleaned.own_branches, 100000),
          franchises: safeFiniteNumber(cleaned.franchises, 100000),
          first_contact: cleaned.first_contact ? String(cleaned.first_contact).slice(0, 32) : null,
          in_sales: Boolean(cleaned.in_sales || statusVal === 'Derivada al área de Ventas'),
          details: cappedDetails,
          updated_by: access.uid,
          updated_at: serverTimestamp(),
        });
      } else {
        const statusVal = String(cleaned.status ?? 'Nuevo interesado').trim().slice(0, 120) || 'Nuevo interesado';
        batch.update(doc(db, 'investors', id), {
          name,
          city: String(cleaned.city ?? '').trim().slice(0, 120),
          province: String(cleaned.province ?? '').trim().slice(0, 120),
          status: statusVal,
          capital: safeFiniteNumber(cleaned.capital),
          details: cappedDetails,
          updated_by: access.uid,
          updated_at: serverTimestamp(),
        });
      }
      applied++;
    });

    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `${table}/cleanup_batch`);
    }
  }

  await writeAuditLog(access, table, `cleanup_${generateId().slice(0, 8)}`, 'UPDATE', null, {
    cleanup_summary: true,
    updated: applied,
  });

  return applied;
}

export async function clearAllInvestors(
  access: CrmSessionAccess,
): Promise<{ deletedInvestors: number; deletedRelated: number }> {
  const investors = await listCollectionRaw('investors', access.email);
  if (investors.length === 0) {
    return { deletedInvestors: 0, deletedRelated: 0 };
  }

  const investorIds = new Set(investors.map((i) => i.id));
  const [
    contacts,
    brandInvestors,
    notes,
    opportunities,
    conversations,
    messages,
    attachments,
    calls,
    tasks,
    meetings,
  ] = await Promise.all([
    listCollectionRaw('contacts', access.email),
    listCollectionRaw('brand_investors', access.email),
    listCollectionRaw('notes', access.email),
    listCollectionRaw('opportunities', access.email),
    listCollectionRaw('conversations', access.email),
    listCollectionRaw('messages', access.email),
    listCollectionRaw('message_attachments', access.email),
    listCollectionRaw('calls', access.email),
    listCollectionRaw('tasks', access.email),
    listCollectionRaw('meetings', access.email),
  ]);

  const investorConvIds = new Set(
    conversations
      .filter((c) => c.investor_id && investorIds.has(c.investor_id) && !c.brand_id)
      .map((c) => c.id),
  );
  const investorMsgIds = new Set(
    messages
      .filter(
        (m) =>
          (m.conversation_id && investorConvIds.has(m.conversation_id)) ||
          (!m.brand_id && m.investor_id && investorIds.has(m.investor_id)),
      )
      .map((m) => m.id),
  );

  const ops: Array<{ kind: 'delete' | 'unlink'; col: string; id: string }> = [];

  attachments.forEach((a) => {
    if (
      (a.message_id && investorMsgIds.has(a.message_id)) ||
      (!a.brand_id && a.investor_id && investorIds.has(a.investor_id))
    ) {
      ops.push({ kind: 'delete', col: 'message_attachments', id: a.id });
    }
  });
  messages.forEach((m) => {
    if (investorMsgIds.has(m.id)) {
      ops.push({ kind: 'delete', col: 'messages', id: m.id });
    }
  });
  conversations.forEach((c) => {
    if (investorConvIds.has(c.id)) {
      ops.push({ kind: 'delete', col: 'conversations', id: c.id });
    }
  });
  contacts.forEach((c) => {
    if (c.investor_id && investorIds.has(c.investor_id) && !c.brand_id) {
      ops.push({ kind: 'delete', col: 'contacts', id: c.id });
    }
  });
  brandInvestors.forEach((link) => {
    if (link.investor_id && investorIds.has(link.investor_id)) {
      ops.push({ kind: 'delete', col: 'brand_investors', id: link.id });
    }
  });
  notes.forEach((n) => {
    if (n.investor_id && investorIds.has(n.investor_id) && !n.brand_id) {
      ops.push({ kind: 'delete', col: 'notes', id: n.id });
    }
  });
  opportunities.forEach((o) => {
    if (o.investor_id && investorIds.has(o.investor_id)) {
      ops.push({ kind: 'delete', col: 'opportunities', id: o.id });
    }
  });
  calls.forEach((c) => {
    if (c.investor_id && investorIds.has(c.investor_id) && !c.brand_id) {
      ops.push({ kind: 'delete', col: 'calls', id: c.id });
    }
  });
  tasks.forEach((t) => {
    if (t.investor_id && investorIds.has(t.investor_id)) {
      if (t.brand_id) ops.push({ kind: 'unlink', col: 'tasks', id: t.id });
      else ops.push({ kind: 'delete', col: 'tasks', id: t.id });
    }
  });
  meetings.forEach((m) => {
    if (m.investor_id && investorIds.has(m.investor_id)) {
      if (m.brand_id) ops.push({ kind: 'unlink', col: 'meetings', id: m.id });
      else ops.push({ kind: 'delete', col: 'meetings', id: m.id });
    }
  });

  const deletedRelated = ops.filter((o) => o.kind === 'delete').length;

  // Delete investors last (keeps rules referencing parent docs satisfied if evaluated)
  investors.forEach((inv) => {
    ops.push({ kind: 'delete', col: 'investors', id: inv.id });
  });

  for (let i = 0; i < ops.length; i += 200) {
    const batch = writeBatch(db);
    ops.slice(i, i + 200).forEach((op) => {
      const ref = doc(db, op.col, op.id);
      if (op.kind === 'unlink') {
        batch.update(ref, {
          investor_id: null,
          updated_by: access.uid,
          updated_at: serverTimestamp(),
        });
      } else {
        batch.delete(ref);
      }
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'investors/bulk_clear');
    }
  }

  await writeAuditLog(access, 'investors', `clear_${generateId().slice(0, 8)}`, 'DELETE', null, {
    bulk_clear: true,
    deleted_investors: investors.length,
    deleted_related: deletedRelated,
  });

  return { deletedInvestors: investors.length, deletedRelated };
}

export async function updateMyDisplayName(access: CrmSessionAccess, displayName: string) {
  const clean = displayName.trim().slice(0, 120);
  if (!clean) throw new Error('Indicá un nombre válido.');
  try {
    await updateDoc(doc(db, 'profiles', access.uid), {
      display_name: clean,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `profiles/${access.uid}`);
  }
}

export async function updateMyProfileChannels(
  access: CrmSessionAccess,
  params: {
    displayName: string;
    defaultArea: CrmArea;
    whatsappNumber: string;
    instagramHandle: string;
  },
) {
  const cleanName = params.displayName.trim().slice(0, 120);
  if (!cleanName) throw new Error('Indicá un nombre válido.');
  const cleanWa = params.whatsappNumber.trim().slice(0, 40);
  const cleanIg = params.instagramHandle.trim().replace(/^@/, '').slice(0, 100);
  const defaultArea: CrmArea = params.defaultArea === 'ventas' ? 'ventas' : 'formato';

  try {
    await updateDoc(doc(db, 'profiles', access.uid), {
      display_name: cleanName,
      default_area: defaultArea,
      whatsapp_number: cleanWa,
      instagram_handle: cleanIg,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `profiles/${access.uid}`);
  }
}

export async function updateMyAvatar(
  access: CrmSessionAccess,
  avatarUrl: string | null,
): Promise<void> {
  const clean = avatarUrl ? avatarUrl.trim() : '';
  if (
    clean &&
    (clean.length > 200_000 ||
      !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(clean))
  ) {
    throw new Error('La imagen de perfil no cumple con el formato o tamaño permitido.');
  }

  try {
    await updateDoc(doc(db, 'profiles', access.uid), {
      avatar_url: clean || null,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `profiles/${access.uid}`);
  }
}

async function syncWorkspaceMemberEmails(access: CrmSessionAccess) {
  const memberEmails = await fetchMemberEmails(access.email);
  const authRows = await listCollectionRaw('authorized_users', access.email);

  // Update visible_to on authorized_users
  for (let i = 0; i < authRows.length; i += 200) {
    const batch = writeBatch(db);
    authRows.slice(i, i + 200).forEach((row) => {
      batch.update(doc(db, 'authorized_users', row.id), {
        visible_to: memberEmails,
        updated_at: serverTimestamp(),
      });
    });
    await batch.commit();
  }

  const sharedCollections = [
    'profiles',
    'stages',
    'brands',
    'investors',
    'brand_investors',
    'contacts',
    'conversations',
    'messages',
    'message_attachments',
    'notes',
    'tasks',
    'opportunities',
    'calls',
    'meetings',
    'team_calendars',
  ];

  const collectionsWithUpdatedBy = new Set([
    'brands',
    'investors',
    'contacts',
    'messages',
    'notes',
    'tasks',
    'opportunities',
    'calls',
    'meetings',
  ]);

  for (const colName of sharedCollections) {
    const docs = await listCollectionRaw(colName, access.email);
    for (let i = 0; i < docs.length; i += 200) {
      const batch = writeBatch(db);
      docs.slice(i, i + 200).forEach((d) => {
        batch.update(doc(db, colName, d.id), {
          member_emails: memberEmails,
          ...(collectionsWithUpdatedBy.has(colName) ? { updated_by: access.uid } : {}),
          updated_at: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  }
}

export async function upsertAuthorizedAccount(
  access: CrmSessionAccess,
  params: {
    email: string;
    previousEmail?: string;
    displayName: string;
    role: UserRole;
    active: boolean;
  },
) {
  if (!access.isAdmin) {
    throw new Error('Solo la propietaria o una cuenta administradora puede gestionar cuentas.');
  }
  const email = params.email.trim().toLowerCase();
  const prevEmail = params.previousEmail?.trim().toLowerCase() || '';
  if (!email || !email.includes('@')) throw new Error('Ingresá un correo válido.');
  const displayName = params.displayName.trim() || email.split('@')[0];
  const key = emailToKey(email);
  const ref = doc(db, 'authorized_users', key);
  const existing = await getDoc(ref);
  const memberEmails = Array.from(
    new Set([...(await fetchMemberEmails(access.email)), ...(params.active ? [email] : [])]),
  ).slice(0, 30);

  if (prevEmail && prevEmail !== email) {
    if (isBootstrapAdminEmail(prevEmail)) {
      throw new Error('El correo de una cuenta administradora principal no puede modificarse.');
    }
    const prevKey = emailToKey(prevEmail);
    try {
      await deleteDoc(doc(db, 'authorized_users', prevKey));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `authorized_users/${prevKey}`);
    }
  }

  if (!existing.exists()) {
    try {
      await setDoc(ref, {
        email,
        display_name: displayName,
        role: params.role,
        active: params.active,
        added_by: access.uid,
        visible_to: memberEmails,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `authorized_users/${key}`);
    }
  } else {
    if (isBootstrapAdminEmail(email) && (!params.active || params.role !== 'admin')) {
      throw new Error('La cuenta administradora principal no puede desactivarse ni perder su rol.');
    }
    try {
      await updateDoc(ref, {
        display_name: displayName,
        role: params.role,
        active: params.active,
        visible_to: memberEmails,
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `authorized_users/${key}`);
    }
  }

  await syncWorkspaceMemberEmails(access);
}

export async function checkEmailChangeEligibility(
  access: CrmSessionAccess,
  newEmail: string,
): Promise<string> {
  const cleanEmail = newEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 200) {
    throw new Error('Ingresá un correo electrónico válido.');
  }
  if (cleanEmail === access.email.trim().toLowerCase()) {
    throw new Error('El nuevo correo debe ser distinto al correo actual.');
  }

  const key = emailToKey(cleanEmail);
  const ref = doc(db, 'authorized_users', key);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `authorized_users/${key}`);
  }

  if (!access.isAdmin) {
    if (!snap.exists() || !snap.data()?.active) {
      throw new Error(
        'Tu cuenta tiene rol Invitado. Pedile primero a una cuenta administradora que agregue tu nuevo correo en "Administración de usuarios" antes de cambiarlo.',
      );
    }
    return cleanEmail;
  }

  if (!snap.exists()) {
    const currentMembers = await fetchMemberEmails(access.email);
    if (!currentMembers.includes(cleanEmail) && currentMembers.length >= 30) {
      throw new Error(
        'Se alcanzó el límite de 30 cuentas activas en el espacio de trabajo. Revocá una cuenta antes de agregar un nuevo correo.',
      );
    }
  }

  return cleanEmail;
}

export async function prepareOwnEmailChange(
  access: CrmSessionAccess,
  newEmail: string,
): Promise<{ createdAuthDocKey: string | null }> {
  const cleanEmail = await checkEmailChangeEligibility(access, newEmail);
  const key = emailToKey(cleanEmail);

  if (!access.isAdmin) {
    return { createdAuthDocKey: null };
  }

  const ref = doc(db, 'authorized_users', key);
  const existing = await getDoc(ref);
  const memberEmails = Array.from(
    new Set([...(await fetchMemberEmails(access.email)), cleanEmail]),
  ).slice(0, 30);

  let createdAuthDocKey: string | null = null;
  if (!existing.exists()) {
    try {
      await setDoc(ref, {
        email: cleanEmail,
        display_name: access.displayName.trim().slice(0, 120) || cleanEmail.split('@')[0],
        role: access.role,
        active: true,
        added_by: access.uid,
        visible_to: memberEmails,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      createdAuthDocKey = key;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `authorized_users/${key}`);
    }
  } else {
    const existingData = existing.data();
    const needsReactivation = !existingData.active || existingData.role !== access.role;
    if (needsReactivation) {
      try {
        await updateDoc(ref, {
          role: access.role,
          active: true,
          visible_to: memberEmails,
          updated_at: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `authorized_users/${key}`);
      }
    }
  }

  await syncWorkspaceMemberEmails(access);
  await writeAuditLog(
    access,
    'authorized_users',
    key,
    createdAuthDocKey ? 'INSERT' : 'UPDATE',
    { email: access.email },
    { email: cleanEmail, role: access.role, self_email_change_prepared: true },
  );

  return { createdAuthDocKey };
}

export async function rollbackPreparedEmailChange(
  access: CrmSessionAccess,
  createdAuthDocKey: string | null,
): Promise<void> {
  if (!createdAuthDocKey || !access.isAdmin) return;
  try {
    await deleteDoc(doc(db, 'authorized_users', createdAuthDocKey));
    await syncWorkspaceMemberEmails(access);
  } catch {
    // best-effort rollback
  }
}

export async function removeAuthorizedAccount(access: CrmSessionAccess, row: RecordData) {
  if (!access.isAdmin) {
    throw new Error('Solo una cuenta administradora puede eliminar cuentas.');
  }
  if (isBootstrapAdminEmail(row.email)) {
    throw new Error('La cuenta administradora principal no se puede eliminar.');
  }
  try {
    await deleteDoc(doc(db, 'authorized_users', row.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `authorized_users/${row.id}`);
  }
  await syncWorkspaceMemberEmails(access);
}
