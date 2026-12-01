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
import { deleteObject, ref as storageRef } from 'firebase/storage';
import { db, ensureFirestoreOnline, handleFirestoreError, OperationType, storage } from '../firebase';
import { encodeBusySlots, type GoogleCalendarEventItem } from './calendar';
import { uploadDocumentBinaryToCloud } from './docStorage';
import {
  computeMessageType,
  defaultAttachmentContentPlaceholder,
  MAX_INLINE_DATA_URL_CHARS,
  type PendingAttachment,
} from './media';
import {
  DEFAULT_AUTOMATION_RULES,
  buildDeterministicAlertId,
  cooldownBucket,
  renderTaskTitle,
  resolveAssigneeForRule,
  type AutomationCandidate,
} from './automations';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_EMAILS,
  DEFAULT_ORGANIZATION_ID,
  DEFAULT_ORGANIZATION_NAME,
  DEFAULT_ORGANIZATION_SLUG,
  isBootstrapAdminEmail,
  organizationPlanDefaultLimits,
  slugifyOrganizationName,
  brandStages,
  investorStages,
  opportunityStages,
  taskTypes,
  emailToKey,
  generateId,
  safeExternalUrl,
  type AutomationActionType,
  type AutomationAlertStatus,
  type AutomationAssignmentMode,
  type AutomationEntityScope,
  type AutomationTriggerType,
  type BackupFrequency,
  type BackupTriggerMode,
  type Channel,
  type ConversationStatus,
  type CrmArea,
  type DeliveryStatus,
  type DocumentAccessMode,
  type DocumentFolderScope,
  type DocumentLogAction,
  type JsonValue,
  type MembershipRole,
  type MessageType,
  type NotificationPreferences,
  type OpportunityOutcome,
  type OrganizationPlan,
  type OrganizationStatus,
  type OrganizationSummary,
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
  isSuperAdmin: boolean;
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  organizationPlan: OrganizationPlan;
  organizationRole: MembershipRole;
  organizations: OrganizationSummary[];
  memberEmails: string[];
}

export function getActiveOrgStorageKey(uid: string): string {
  return `belira_active_org_${uid}`;
}

export function getStoredActiveOrganizationId(uid: string): string | null {
  try {
    const val = window.localStorage.getItem(getActiveOrgStorageKey(uid));
    return val && /^[a-zA-Z0-9_-]{1,128}$/.test(val) ? val : null;
  } catch {
    return null;
  }
}

export function setStoredActiveOrganizationId(uid: string, orgId: string): void {
  try {
    window.localStorage.setItem(getActiveOrgStorageKey(uid), orgId);
  } catch {
    // ignore storage errors
  }
}

export function recordOrgId(rec: Pick<RecordData, 'organization_id'> | Record<string, unknown>): string {
  const raw = rec.organization_id;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : DEFAULT_ORGANIZATION_ID;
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

async function fetchMemberEmails(
  currentEmail: string,
  organizationId: string = DEFAULT_ORGANIZATION_ID,
): Promise<string[]> {
  const lower = currentEmail.toLowerCase();
  const isDefaultOrg = organizationId === DEFAULT_ORGANIZATION_ID;
  try {
    const membershipQ = isBootstrapAdminEmail(lower)
      ? collection(db, 'memberships')
      : query(collection(db, 'memberships'), where('member_emails', 'array-contains', lower));
    const membershipSnap = await getDocs(membershipQ);
    const emails = new Set<string>(isDefaultOrg ? BOOTSTRAP_ADMIN_EMAILS : []);

    membershipSnap.forEach((d) => {
      const data = d.data();
      if (data.organization_id === organizationId && data.active && typeof data.email === 'string') {
        emails.add(data.email.toLowerCase());
      }
    });

    if (isDefaultOrg) {
      const authQ = isBootstrapAdminEmail(lower)
        ? collection(db, 'authorized_users')
        : query(collection(db, 'authorized_users'), where('visible_to', 'array-contains', lower));
      const authSnap = await getDocs(authQ).catch(() => null);
      authSnap?.forEach((d) => {
        const data = d.data();
        if (data.active && typeof data.email === 'string') {
          emails.add(data.email.toLowerCase());
        }
      });
    }

    emails.add(lower);
    return Array.from(emails).slice(0, 30);
  } catch {
    return Array.from(
      new Set([...(isDefaultOrg ? BOOTSTRAP_ADMIN_EMAILS : []), lower]),
    ).slice(0, 30);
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

async function seedDefaultOrgResources(
  organizationId: string,
  userUid: string,
  userEmail: string,
  memberEmails: string[],
): Promise<void> {
  const isDefaultOrg = organizationId === DEFAULT_ORGANIZATION_ID;
  const stageIdFor = (kind: 'brand' | 'investor' | 'opportunity', idx: number) =>
    isDefaultOrg ? `stage_${kind}_${idx + 1}` : `${organizationId}__stage_${kind}_${idx + 1}`;
  const ruleIdFor = (tplId: string) => (isDefaultOrg ? tplId : `${organizationId}__${tplId}`);

  // Seed default stages if none exist for this org
  try {
    const stagesSnap = await listCollectionRaw('stages', userEmail, organizationId);
    const hasBrandOrInvestor = stagesSnap.some((s) => s.kind === 'brand' || s.kind === 'investor');
    const hasOpportunityStages = stagesSnap.some((s) => s.kind === 'opportunity');
    if (!hasBrandOrInvestor || !hasOpportunityStages) {
      const batch = writeBatch(db);
      if (!hasBrandOrInvestor) {
        brandStages.forEach((name, idx) => {
          const id = stageIdFor('brand', idx);
          batch.set(doc(db, 'stages', id), {
            id,
            organization_id: organizationId,
            kind: 'brand',
            name,
            position: idx + 1,
            member_emails: memberEmails,
            created_by: userUid,
            created_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
        });
        investorStages.forEach((name, idx) => {
          const id = stageIdFor('investor', idx);
          batch.set(doc(db, 'stages', id), {
            id,
            organization_id: organizationId,
            kind: 'investor',
            name,
            position: idx + 1,
            member_emails: memberEmails,
            created_by: userUid,
            created_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          });
        });
      }
      if (!hasOpportunityStages) {
        opportunityStages.forEach((name, idx) => {
          const id = stageIdFor('opportunity', idx);
          batch.set(doc(db, 'stages', id), {
            id,
            organization_id: organizationId,
            kind: 'opportunity',
            name,
            position: idx + 1,
            member_emails: memberEmails,
            created_by: userUid,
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

  // Seed default automation rules if empty for this org
  try {
    const existingRules = await listCollectionRaw('automation_rules', userEmail, organizationId);
    if (existingRules.length === 0) {
      const batch = writeBatch(db);
      DEFAULT_AUTOMATION_RULES.forEach((tpl) => {
        const rid = ruleIdFor(tpl.id);
        batch.set(doc(db, 'automation_rules', rid), {
          id: rid,
          organization_id: organizationId,
          name: tpl.name,
          description: tpl.description,
          trigger_type: tpl.trigger_type,
          enabled: tpl.enabled,
          entity_scope: tpl.entity_scope,
          delay_minutes: tpl.delay_minutes,
          target_stage: tpl.target_stage,
          target_channel: tpl.target_channel,
          action_type: tpl.action_type,
          assignee_id: null,
          assignment_mode: tpl.assignment_mode,
          task_title_template: tpl.task_title_template,
          task_priority: tpl.task_priority,
          cooldown_hours: tpl.cooldown_hours,
          notify_toast: tpl.notify_toast,
          last_run_at: null,
          trigger_count: 0,
          member_emails: memberEmails,
          created_by: userUid,
          updated_by: userUid,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'automation_rules');
  }
}

export async function authorizeAndBootstrap(
  user: User,
  requestedOrgId?: string,
): Promise<CrmSessionAccess> {
  const email = user.email?.trim().toLowerCase() ?? '';
  if (!email || !user.emailVerified) {
    throw new Error('Tu cuenta debe tener el correo electrónico verificado para ingresar.');
  }

  const isBootstrapOwner = email === BOOTSTRAP_ADMIN_EMAIL;
  const isBootstrap = isBootstrapAdminEmail(email);
  const authKey = emailToKey(email);
  const authRef = doc(db, 'authorized_users', authKey);

  let authSnap;
  try {
    authSnap = await getDocResilient(authRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `authorized_users/${authKey}`);
  }

  let myMembershipsSnap;
  try {
    myMembershipsSnap = await getDocs(
      query(collection(db, 'memberships'), where('email', '==', email)),
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'memberships');
  }

  const myMemberships = myMembershipsSnap.docs.map((d) => serializeDoc(d.id, d.data()));
  const activeMemberships = myMemberships.filter((m) => m.active !== false);

  let displayName = user.displayName?.trim() || email.split('@')[0] || 'Usuario';
  const authData = authSnap.exists() ? authSnap.data() : null;
  const authActive = Boolean(authData && authData.active);

  if (isBootstrap) {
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
    } else if (typeof authData?.display_name === 'string' && authData.display_name.trim()) {
      displayName = authData.display_name;
    }

    // Provision default Tenant #1 (300 Argentina · BELIRA) idempotently
    const defaultOrgRef = doc(db, 'organizations', DEFAULT_ORGANIZATION_ID);
    const defaultOrgSnap = await getDocResilient(defaultOrgRef).catch(() => null);
    const initialMemberEmails = Array.from(new Set([...BOOTSTRAP_ADMIN_EMAILS, email])).slice(0, 30);

    if (!defaultOrgSnap || !defaultOrgSnap.exists()) {
      await setDoc(defaultOrgRef, {
        id: DEFAULT_ORGANIZATION_ID,
        name: DEFAULT_ORGANIZATION_NAME,
        slug: DEFAULT_ORGANIZATION_SLUG,
        sector: 'Franquicias y Expansión',
        plan: 'enterprise',
        status: 'active',
        timezone: 'America/Argentina/Buenos_Aires',
        owner_uid: user.uid,
        owner_email: email,
        max_users: 250,
        member_emails: initialMemberEmails,
        created_by: user.uid,
        updated_by: user.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    }

    const defaultMemId = `${DEFAULT_ORGANIZATION_ID}__${authKey}`;
    const defaultMemRef = doc(db, 'memberships', defaultMemId);
    const defaultMemSnap = await getDocResilient(defaultMemRef).catch(() => null);
    const desiredBootstrapRole: MembershipRole = isBootstrapOwner ? 'owner' : 'admin';

    if (!defaultMemSnap || !defaultMemSnap.exists()) {
      await setDoc(defaultMemRef, {
        id: defaultMemId,
        organization_id: DEFAULT_ORGANIZATION_ID,
        email,
        uid: user.uid,
        display_name: displayName,
        role: desiredBootstrapRole,
        active: true,
        invited_by: user.uid,
        member_emails: initialMemberEmails,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } else {
      const mData = defaultMemSnap.data();
      if (mData.uid !== user.uid || !mData.active) {
        await updateDoc(defaultMemRef, {
          uid: user.uid,
          display_name: displayName,
          role: desiredBootstrapRole,
          active: true,
          updated_at: serverTimestamp(),
        }).catch(() => undefined);
      }
    }
  } else {
    if (!authActive && activeMemberships.length === 0) {
      if ((authSnap.exists() && authData && !authData.active) || myMemberships.length > 0) {
        throw new Error('Tu cuenta fue desactivada por el administrador.');
      }
      throw new Error('UNAUTHORIZED_CRM_USER');
    }

    if (authActive && authData) {
      displayName = (authData.display_name as string) || displayName;
      const hasDefaultMem = myMemberships.some((m) => m.organization_id === DEFAULT_ORGANIZATION_ID);
      if (!hasDefaultMem) {
        const defaultMemId = `${DEFAULT_ORGANIZATION_ID}__${authKey}`;
        const defaultRole: MembershipRole = authData.role === 'admin' ? 'admin' : 'invitado';
        await setDoc(doc(db, 'memberships', defaultMemId), {
          id: defaultMemId,
          organization_id: DEFAULT_ORGANIZATION_ID,
          email,
          uid: user.uid,
          display_name: displayName,
          role: defaultRole,
          active: true,
          invited_by: user.uid,
          member_emails: Array.from(new Set([...BOOTSTRAP_ADMIN_EMAILS, email])).slice(0, 30),
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        }).catch(() => undefined);
      }
    }

    // Bind UID on any invited memberships matching this email
    for (const mem of activeMemberships) {
      if (!mem.uid || mem.uid !== user.uid) {
        await updateDoc(doc(db, 'memberships', mem.id), {
          uid: user.uid,
          display_name: mem.display_name || displayName,
          updated_at: serverTimestamp(),
        }).catch(() => undefined);
      }
    }
  }

  // Re-fetch memberships & organizations after provisioning
  const [freshMembershipsSnap, orgsSnap] = await Promise.all([
    getDocs(query(collection(db, 'memberships'), where('email', '==', email))),
    getDocs(
      isBootstrap
        ? collection(db, 'organizations')
        : query(collection(db, 'organizations'), where('member_emails', 'array-contains', email)),
    ),
  ]);

  const freshMemberships = freshMembershipsSnap.docs
    .map((d) => serializeDoc(d.id, d.data()))
    .filter((m) => m.active !== false);

  const memByOrg = new Map<string, RecordData>();
  freshMemberships.forEach((m) => {
    if (typeof m.organization_id === 'string' && m.organization_id) {
      memByOrg.set(m.organization_id, m);
    }
  });

  const orgMap = new Map<string, OrganizationSummary>();
  orgsSnap.docs.forEach((d) => {
    const o = serializeDoc(d.id, d.data());
    if (o.status === 'suspended' && !isBootstrap) return;
    const mem = memByOrg.get(o.id);
    if (!mem && !isBootstrap) return;
    const memRole: MembershipRole =
      mem?.role === 'owner' || mem?.role === 'admin' || mem?.role === 'invitado'
        ? mem.role
        : isBootstrapOwner
          ? 'owner'
          : isBootstrap
            ? 'admin'
            : 'invitado';
    const plan: OrganizationPlan =
      o.plan === 'starter' || o.plan === 'pro' || o.plan === 'enterprise' ? o.plan : 'pro';
    const status: OrganizationStatus = o.status === 'suspended' ? 'suspended' : 'active';
    orgMap.set(o.id, {
      id: o.id,
      name: String(o.name || DEFAULT_ORGANIZATION_NAME),
      slug: String(o.slug || o.id),
      sector: typeof o.sector === 'string' ? o.sector : undefined,
      plan,
      status,
      timezone: typeof o.timezone === 'string' ? o.timezone : 'America/Argentina/Buenos_Aires',
      role: memRole,
      maxUsers: Number(o.max_users ?? organizationPlanDefaultLimits[plan]),
      ownerUid: typeof o.owner_uid === 'string' ? o.owner_uid : undefined,
      ownerEmail: typeof o.owner_email === 'string' ? o.owner_email : undefined,
    });
  });

  if ((isBootstrap || authActive) && !orgMap.has(DEFAULT_ORGANIZATION_ID)) {
    const mem = memByOrg.get(DEFAULT_ORGANIZATION_ID);
    const memRole: MembershipRole =
      mem?.role === 'owner' || mem?.role === 'admin' || mem?.role === 'invitado'
        ? mem.role
        : isBootstrapOwner
          ? 'owner'
          : isBootstrap || authData?.role === 'admin'
            ? 'admin'
            : 'invitado';
    orgMap.set(DEFAULT_ORGANIZATION_ID, {
      id: DEFAULT_ORGANIZATION_ID,
      name: DEFAULT_ORGANIZATION_NAME,
      slug: DEFAULT_ORGANIZATION_SLUG,
      sector: 'Franquicias y Expansión',
      plan: 'enterprise',
      status: 'active',
      timezone: 'America/Argentina/Buenos_Aires',
      role: memRole,
      maxUsers: 250,
    });
  }

  const organizations = Array.from(orgMap.values()).sort((a, b) => {
    if (a.id === DEFAULT_ORGANIZATION_ID) return -1;
    if (b.id === DEFAULT_ORGANIZATION_ID) return 1;
    return a.name.localeCompare(b.name, 'es');
  });

  if (organizations.length === 0) {
    throw new Error('UNAUTHORIZED_CRM_USER');
  }

  const storedOrgId = getStoredActiveOrganizationId(user.uid);
  const selectedOrg =
    (requestedOrgId ? organizations.find((o) => o.id === requestedOrgId) : undefined) ??
    (storedOrgId ? organizations.find((o) => o.id === storedOrgId) : undefined) ??
    organizations.find((o) => o.id === DEFAULT_ORGANIZATION_ID) ??
    organizations[0];

  setStoredActiveOrganizationId(user.uid, selectedOrg.id);

  const organizationRole: MembershipRole = selectedOrg.role;
  const role: UserRole =
    isBootstrap || organizationRole === 'owner' || organizationRole === 'admin'
      ? 'admin'
      : 'invitado';
  const isOwner = isBootstrapOwner || organizationRole === 'owner';

  const memberEmails = await fetchMemberEmails(email, selectedOrg.id);

  // Sync profile with active organization context
  const profileRef = doc(db, 'profiles', user.uid);
  try {
    const profileSnap = await getDocResilient(profileRef);
    if (!profileSnap.exists()) {
      await setDoc(profileRef, {
        uid: user.uid,
        organization_id: selectedOrg.id,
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
      const orgChanged = existingProfile.organization_id !== selectedOrg.id;
      if (membersChanged || emailChanged || orgChanged) {
        await updateDoc(profileRef, {
          organization_id: selectedOrg.id,
          ...(emailChanged ? { email } : {}),
          member_emails: memberEmails,
          updated_at: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `profiles/${user.uid}`);
  }

  await seedDefaultOrgResources(selectedOrg.id, user.uid, email, memberEmails);

  return {
    uid: user.uid,
    email,
    displayName,
    role,
    isAdmin: role === 'admin',
    isOwner,
    isSuperAdmin: isBootstrap,
    organizationId: selectedOrg.id,
    organizationName: selectedOrg.name,
    organizationSlug: selectedOrg.slug,
    organizationPlan: selectedOrg.plan,
    organizationRole,
    organizations,
    memberEmails,
  };
}

const NON_ORG_FILTERED_TABLES = new Set(['organizations', 'authorized_users']);

async function listCollectionRaw(
  table: string,
  userEmail: string,
  organizationId?: string,
): Promise<RecordData[]> {
  const lower = userEmail.toLowerCase();
  try {
    const q = isBootstrapAdminEmail(lower)
      ? collection(db, table)
      : table === 'authorized_users'
          ? query(collection(db, table), where('visible_to', 'array-contains', lower))
          : query(collection(db, table), where('member_emails', 'array-contains', lower));
    const snap = await getDocs(q);
    const rows = snap.docs.map((d) => serializeDoc(d.id, d.data()));
    if (!organizationId || NON_ORG_FILTERED_TABLES.has(table)) {
      return rows;
    }
    return rows.filter((row) => recordOrgId(row) === organizationId);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, table);
  }
}

function canAccessDocLocally(
  row: RecordData,
  access: CrmSessionAccess,
  isVersion = false,
): boolean {
  if (access.isAdmin) return true;
  if (row.created_by === access.uid) return true;
  if (isVersion && (row.doc_owner_uid === access.uid || row.uploaded_by === access.uid)) {
    return true;
  }
  if (row.access_mode === 'workspace' || !row.access_mode) return true;
  if (
    row.access_mode === 'restricted' &&
    Array.isArray(row.shared_with) &&
    row.shared_with.includes(access.uid)
  ) {
    return true;
  }
  return false;
}

async function listAccessibleDocCollectionRaw(
  table: 'document_folders' | 'documents' | 'document_versions',
  access: CrmSessionAccess,
): Promise<RecordData[]> {
  const rows = await listCollectionRaw(table, access.email, access.organizationId);
  const isVersion = table === 'document_versions';
  return rows.filter((row) => canAccessDocLocally(row, access, isVersion));
}

export async function listTable(table: string, access: CrmSessionAccess): Promise<RecordData[]> {
  let rows: RecordData[];
  if (table === 'document_folders' || table === 'documents' || table === 'document_versions') {
    rows = await listAccessibleDocCollectionRaw(table, access);
  } else if (table === 'profiles') {
    const allProfiles = await listCollectionRaw('profiles', access.email);
    const allowedSet = new Set(access.memberEmails.map((e) => e.toLowerCase()));
    rows = allProfiles.filter(
      (p) =>
        p.uid === access.uid ||
        (typeof p.email === 'string' && allowedSet.has(p.email.trim().toLowerCase())),
    );
  } else if (table === 'team_calendars') {
    const allCals = await listCollectionRaw('team_calendars', access.email);
    const allowedSet = new Set(access.memberEmails.map((e) => e.toLowerCase()));
    rows = allCals.filter(
      (c) =>
        c.uid === access.uid ||
        (typeof c.email === 'string' && allowedSet.has(c.email.trim().toLowerCase())),
    );
  } else {
    rows = await listCollectionRaw(table, access.email, access.organizationId);
  }

  if (table === 'stages') {
    return rows.sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
  }
  if (table === 'tasks') {
    return rows.sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));
  }
  if (table === 'meetings') {
    return rows.sort((a, b) => String(a.starts_at ?? '').localeCompare(String(b.starts_at ?? '')));
  }
  if (
    table === 'messages' ||
    table === 'audit_logs' ||
    table === 'calls' ||
    table === 'document_logs' ||
    table === 'backup_runs'
  ) {
    return rows.sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
  }
  if (table === 'opportunities' || table === 'documents') {
    return rows.sort((a, b) =>
      String(b.updated_at ?? b.created_at ?? '').localeCompare(String(a.updated_at ?? a.created_at ?? '')),
    );
  }
  if (table === 'document_folders') {
    return rows.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'es'));
  }
  if (table === 'document_versions') {
    return rows.sort((a, b) => Number(b.version_number ?? 0) - Number(a.version_number ?? 0));
  }
  if (table === 'profiles' || table === 'organizations' || table === 'memberships') {
    return rows.sort((a, b) =>
      String(a.name ?? a.display_name ?? a.email ?? '').localeCompare(
        String(b.name ?? b.display_name ?? b.email ?? ''),
        'es',
      ),
    );
  }
  if (table === 'automation_alerts') {
    return rows.sort((a, b) =>
      String(b.triggered_at ?? b.created_at ?? '').localeCompare(String(a.triggered_at ?? a.created_at ?? '')),
    );
  }
  if (table === 'automation_rules') {
    return rows.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'es'));
  }
  return rows.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
}

export function subscribeCollection(
  table:
    | 'brands'
    | 'investors'
    | 'contacts'
    | 'conversations'
    | 'notes'
    | 'tasks'
    | 'opportunities'
    | 'calls'
    | 'meetings'
    | 'team_calendars'
    | 'messages'
    | 'message_attachments'
    | 'document_logs'
    | 'automation_rules'
    | 'automation_alerts'
    | 'backup_schedules'
    | 'backup_runs'
    | 'organizations'
    | 'memberships',
  access: CrmSessionAccess,
  onData: (rows: RecordData[]) => void,
): () => void {
  const lower = access.email.toLowerCase();
  const q = isBootstrapAdminEmail(lower)
    ? collection(db, table)
    : query(collection(db, table), where('member_emails', 'array-contains', lower));
  const allowedMemberSet = new Set(access.memberEmails.map((e) => e.toLowerCase()));

  return onSnapshot(
    q,
    (snap) => {
      let rows = snap.docs.map((d) => serializeDoc(d.id, d.data()));
      if (table === 'team_calendars') {
        rows = rows.filter(
          (c) =>
            c.uid === access.uid ||
            (typeof c.email === 'string' && allowedMemberSet.has(c.email.trim().toLowerCase())),
        );
      } else if (!NON_ORG_FILTERED_TABLES.has(table)) {
        rows = rows.filter((r) => recordOrgId(r) === access.organizationId);
      }

      if (table === 'meetings') {
        rows.sort((a, b) => String(a.starts_at ?? '').localeCompare(String(b.starts_at ?? '')));
      } else if (table === 'tasks') {
        rows.sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));
      } else if (
        table === 'messages' ||
        table === 'calls' ||
        table === 'document_logs' ||
        table === 'backup_runs'
      ) {
        rows.sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
      } else if (table === 'conversations') {
        rows.sort((a, b) =>
          String(b.last_message_at ?? b.updated_at ?? b.created_at ?? '').localeCompare(
            String(a.last_message_at ?? a.updated_at ?? a.created_at ?? ''),
          ),
        );
      } else if (table === 'opportunities') {
        rows.sort((a, b) =>
          String(b.updated_at ?? b.created_at ?? '').localeCompare(String(a.updated_at ?? a.created_at ?? '')),
        );
      } else if (table === 'automation_alerts') {
        rows.sort((a, b) =>
          String(b.triggered_at ?? b.created_at ?? '').localeCompare(String(a.triggered_at ?? a.created_at ?? '')),
        );
      } else if (table === 'automation_rules') {
        rows.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'es'));
      } else if (table === 'organizations' || table === 'memberships') {
        rows.sort((a, b) =>
          String(a.name ?? a.display_name ?? a.email ?? '').localeCompare(
            String(b.name ?? b.display_name ?? b.email ?? ''),
            'es',
          ),
        );
      } else if (table === 'brands' || table === 'investors' || table === 'contacts' || table === 'notes') {
        rows.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
      }
      onData(rows);
    },
    (err) => {
      console.error(`Realtime listener error on ${table}:`, err);
    },
  );
}

export function subscribeAccessibleDocCollection(
  table: 'document_folders' | 'documents' | 'document_versions',
  access: CrmSessionAccess,
  onData: (rows: RecordData[]) => void,
): () => void {
  const sortRows = (rows: RecordData[]) => {
    if (table === 'document_folders') {
      rows.sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'es'));
    } else if (table === 'documents') {
      rows.sort((a, b) =>
        String(b.updated_at ?? b.created_at ?? '').localeCompare(String(a.updated_at ?? a.created_at ?? '')),
      );
    } else {
      rows.sort((a, b) => Number(b.version_number ?? 0) - Number(a.version_number ?? 0));
    }
    return rows;
  };

  const lower = access.email.toLowerCase();
  const isVersion = table === 'document_versions';
  const q = isBootstrapAdminEmail(lower)
    ? collection(db, table)
    : query(collection(db, table), where('member_emails', 'array-contains', lower));

  return onSnapshot(
    q,
    (snap) => {
      const filtered = snap.docs
        .map((d) => serializeDoc(d.id, d.data()))
        .filter((row) => recordOrgId(row) === access.organizationId && canAccessDocLocally(row, access, isVersion));
      onData(sortRows(filtered));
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
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);
  const busySlots = encodeBusySlots(events);
  const syncedAt = new Date().toISOString();

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        uid: access.uid,
        organization_id: access.organizationId,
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
        organization_id: access.organizationId,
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
      organization_id: access.organizationId,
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
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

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
      organization_id: access.organizationId,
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
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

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
        organization_id: access.organizationId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `investors/${docId}`);
    }
    await writeAuditLog(access, 'investors', docId, 'INSERT', null, { id: docId, ...normalized });
    if (!normalized.advisor_id) {
      await fireNewLeadAssignmentHook(access, docId, normalized).catch(() => undefined);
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
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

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
        organization_id: access.organizationId,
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
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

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
        organization_id: access.organizationId,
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
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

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
        organization_id: access.organizationId,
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
  if (
    prevData &&
    (prevData.stage !== normalized.stage || prevData.outcome_status !== normalized.outcome_status)
  ) {
    await fireOpportunityStageChangeHooks(access, docId, prevData, normalized).catch(() => undefined);
  }
  return docId;
}

export async function saveCall(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'calls', docId);
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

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
        organization_id: access.organizationId,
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
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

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
        organization_id: access.organizationId,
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
  defaults?: {
    contact_id?: string | null;
    status?: ConversationStatus;
    assignee_id?: string | null;
    external_account?: string | null;
  },
): Promise<string> {
  const convId = `conv_${kind}_${entityId}_${channel}`;
  const ref = doc(db, 'conversations', convId);
  const snap = await getDoc(ref);
  if (snap.exists()) return convId;

  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);
  const status: ConversationStatus =
    defaults?.status && ['pendiente', 'en_gestion', 'respondido', 'cerrado'].includes(defaults.status)
      ? defaults.status
      : 'pendiente';
  try {
    await setDoc(ref, {
      id: convId,
      organization_id: access.organizationId,
      brand_id: kind === 'brands' ? entityId : null,
      investor_id: kind === 'investors' ? entityId : null,
      contact_id: defaults?.contact_id ?? null,
      channel,
      status,
      assignee_id: defaults?.assignee_id ?? null,
      tags: [],
      shared_with: [],
      unread_count: 0,
      read_by: {},
      external_account: defaults?.external_account ? defaults.external_account.slice(0, 200) : null,
      updated_by: access.uid,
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

function sanitizeConversationTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const clean = raw.trim().slice(0, 40);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 15) break;
  }
  return out;
}

function sanitizeSharedWith(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const clean = raw.trim().toLowerCase().slice(0, 200);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 30) break;
  }
  return out;
}

export async function updateConversationMeta(
  access: CrmSessionAccess,
  convId: string,
  patch: {
    contact_id?: string | null;
    status?: ConversationStatus;
    assignee_id?: string | null;
    tags?: string[];
    shared_with?: string[];
    external_account?: string | null;
    unread_count?: number;
    read_by?: Record<string, string>;
  },
): Promise<void> {
  const ref = doc(db, 'conversations', convId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    throw new Error('La conversación no existe.');
  }
  const prevData = serializeDoc(snap.id, snap.data());
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

  const updatePayload: Record<string, unknown> = {
    member_emails: memberEmails,
    updated_by: access.uid,
    updated_at: serverTimestamp(),
  };

  if (patch.contact_id !== undefined) {
    updatePayload.contact_id = patch.contact_id ? String(patch.contact_id).trim() || null : null;
  }
  if (patch.status !== undefined) {
    updatePayload.status = ['pendiente', 'en_gestion', 'respondido', 'cerrado'].includes(patch.status)
      ? patch.status
      : 'pendiente';
  }
  if (patch.assignee_id !== undefined) {
    updatePayload.assignee_id = patch.assignee_id ? String(patch.assignee_id).trim() || null : null;
  }
  if (patch.tags !== undefined) {
    updatePayload.tags = sanitizeConversationTags(patch.tags);
  }
  if (patch.shared_with !== undefined) {
    updatePayload.shared_with = sanitizeSharedWith(patch.shared_with);
  }
  if (patch.external_account !== undefined) {
    updatePayload.external_account = patch.external_account
      ? patch.external_account.trim().slice(0, 200)
      : null;
  }
  if (patch.unread_count !== undefined) {
    updatePayload.unread_count = Math.max(0, Math.min(9999, Math.round(patch.unread_count)));
  }
  if (patch.read_by !== undefined) {
    const entries = Object.entries(patch.read_by).slice(0, 30);
    updatePayload.read_by = Object.fromEntries(entries);
  }

  try {
    await updateDoc(ref, updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `conversations/${convId}`);
  }

  const hasAuditableChange =
    patch.status !== undefined ||
    patch.assignee_id !== undefined ||
    patch.tags !== undefined ||
    patch.shared_with !== undefined ||
    patch.contact_id !== undefined;

  if (hasAuditableChange) {
    await writeAuditLog(access, 'conversations', convId, 'UPDATE', prevData, {
      id: convId,
      ...patch,
    });
  }
}

export async function markConversationRead(
  access: CrmSessionAccess,
  convId: string,
): Promise<void> {
  const ref = doc(db, 'conversations', convId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data();
    const prevReadBy =
      data.read_by && typeof data.read_by === 'object' && !Array.isArray(data.read_by)
        ? (data.read_by as Record<string, string>)
        : {};
    const nextReadBy: Record<string, string> = {};
    for (const [k, v] of Object.entries(prevReadBy).slice(-29)) {
      if (typeof v === 'string') nextReadBy[k] = v;
    }
    nextReadBy[access.uid] = new Date().toISOString();

    await updateDoc(ref, {
      unread_count: 0,
      read_by: nextReadBy,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch {
    // non-fatal best-effort read ack
  }
}

export async function markConversationUnread(
  access: CrmSessionAccess,
  convId: string,
): Promise<void> {
  const ref = doc(db, 'conversations', convId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data();
    const prevReadBy =
      data.read_by && typeof data.read_by === 'object' && !Array.isArray(data.read_by)
        ? { ...(data.read_by as Record<string, string>) }
        : {};
    delete prevReadBy[access.uid];
    const nextCount = Math.max(1, Number(data.unread_count ?? 0) || 1);
    await updateDoc(ref, {
      unread_count: nextCount,
      read_by: prevReadBy,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch {
    // non-fatal
  }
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
      organization_id: access.organizationId,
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
    delivery_status?: DeliveryStatus | null;
    delivery_error?: string | null;
    template_name?: string | null;
  },
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'messages', docId);
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);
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
    const initialDeliveryStatus: DeliveryStatus | null =
      params.delivery_status ??
      (params.direction === 'sent' && params.channel === 'whatsapp' && params.external_id
        ? 'sent'
        : null);
    const newDoc = {
      id: docId,
      organization_id: access.organizationId,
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
      delivery_status: initialDeliveryStatus,
      delivery_error: params.delivery_error ? params.delivery_error.slice(0, 300) : null,
      template_name: params.template_name ? params.template_name.slice(0, 160) : null,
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

    // Sync parent conversation summary, unread counter, status, and reply audit fields
    try {
      const convRef = doc(db, 'conversations', params.conversation_id);
      const convSnap = await getDoc(convRef);
      if (convSnap.exists()) {
        const conv = convSnap.data();
        const prevLastAt = typeof conv.last_message_at === 'string' ? conv.last_message_at : '';
        const isLatest = !prevLastAt || newDoc.occurred_at >= prevLastAt;
        const rawPreview = params.subject.trim()
          ? `${params.subject.trim()} — ${content}`
          : content;
        const preview = rawPreview.replace(/\s+/g, ' ').trim().slice(0, 280);

        const prevReadBy =
          conv.read_by && typeof conv.read_by === 'object' && !Array.isArray(conv.read_by)
            ? (conv.read_by as Record<string, string>)
            : {};

        const convPatch: Record<string, unknown> = {
          member_emails: memberEmails,
          updated_by: access.uid,
          updated_at: serverTimestamp(),
        };

        if (isLatest) {
          convPatch.last_message_at = newDoc.occurred_at.slice(0, 64);
          convPatch.last_message_preview = preview;
          convPatch.last_message_direction = params.direction;
        }
        if (params.contact_id && !conv.contact_id) {
          convPatch.contact_id = params.contact_id;
        }
        if (params.direction === 'received' && senderAccount && !conv.external_account) {
          convPatch.external_account = senderAccount.slice(0, 200);
        }

        if (params.direction === 'sent') {
          if (conv.status !== 'cerrado') {
            convPatch.status = 'respondido';
          }
          convPatch.last_replied_by = access.uid;
          convPatch.last_replied_at = newDoc.occurred_at.slice(0, 64);
          convPatch.unread_count = 0;
          convPatch.read_by = {
            ...Object.fromEntries(Object.entries(prevReadBy).slice(-29)),
            [access.uid]: new Date().toISOString(),
          };
        } else {
          convPatch.unread_count = Math.min(9999, (Number(conv.unread_count ?? 0) || 0) + 1);
          if (!conv.status || conv.status === 'respondido' || conv.status === 'cerrado') {
            convPatch.status = 'pendiente';
          }
        }

        await updateDoc(convRef, convPatch);
      }
    } catch {
      // non-fatal conversation metadata rollup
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
    conversation_id?: string | null;
    parent_id: string | null;
    content: string;
  },
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'notes', docId);
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);
  const content = params.content.trim().slice(0, 10000);
  if (!content) throw new Error('La nota no puede estar vacía.');

  if (!id) {
    const data: Record<string, unknown> = {
      id: docId,
      organization_id: access.organizationId,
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
    if (params.conversation_id) {
      data.conversation_id = params.conversation_id;
    }
    try {
      await setDoc(ref, data);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `notes/${docId}`);
    }
    await writeAuditLog(access, 'notes', docId, 'INSERT', null, {
      id: docId,
      brand_id: params.brand_id,
      investor_id: params.investor_id,
      conversation_id: params.conversation_id ?? null,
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
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);
  try {
    await setDoc(ref, {
      id: linkId,
      organization_id: access.organizationId,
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
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);
  const name = params.name.trim();
  if (!name) throw new Error('El nombre de la etapa es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        organization_id: access.organizationId,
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
    const records = await listCollectionRaw(targetTable, access.email, access.organizationId);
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
  const records = await listCollectionRaw(targetTable, access.email, access.organizationId);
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
    const allNotes = await listCollectionRaw('notes', access.email, access.organizationId);
    const children = allNotes.filter((n) => n.parent_id === id);
    for (const child of children) {
      await deleteDoc(doc(db, 'notes', child.id));
    }
  }

  if (table === 'messages') {
    const allAtts = await listCollectionRaw('message_attachments', access.email, access.organizationId);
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
  const existing = await listCollectionRaw(table, access.email, access.organizationId);
  const byName = new Map<string, RecordData>();
  const byEmail = new Map<string, RecordData>();
  existing.forEach((r) => {
    if (r.name) byName.set(r.name.trim().toLowerCase(), r);
    const email = String(r.details?.email ?? r.email ?? '').trim().toLowerCase();
    if (email) byEmail.set(email, r);
  });

  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);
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
        const created = {
          id: newId,
          organization_id: access.organizationId,
          ...payload,
          created_by: access.uid,
        };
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
          data: {
            id: newId,
            organization_id: access.organizationId,
            ...payload,
            created_by: access.uid,
          },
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
  if (!access.isAdmin) {
    throw new Error('Solo una cuenta administradora puede vaciar todos los leads e inversores.');
  }
  const investors = await listCollectionRaw('investors', access.email, access.organizationId);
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
    listCollectionRaw('contacts', access.email, access.organizationId),
    listCollectionRaw('brand_investors', access.email, access.organizationId),
    listCollectionRaw('notes', access.email, access.organizationId),
    listCollectionRaw('opportunities', access.email, access.organizationId),
    listCollectionRaw('conversations', access.email, access.organizationId),
    listCollectionRaw('messages', access.email, access.organizationId),
    listCollectionRaw('message_attachments', access.email, access.organizationId),
    listCollectionRaw('calls', access.email, access.organizationId),
    listCollectionRaw('tasks', access.email, access.organizationId),
    listCollectionRaw('meetings', access.email, access.organizationId),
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

const DELIVERY_RANK: Record<DeliveryStatus, number> = {
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
  failed: 4,
};

export async function updateMessageDeliveryStatus(
  access: CrmSessionAccess,
  messageId: string,
  status: DeliveryStatus,
  errorMessage?: string | null,
): Promise<boolean> {
  if (!messageId) return false;
  const ref = doc(db, 'messages', messageId);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return false;
    const prevStatus = snap.data().delivery_status as DeliveryStatus | undefined;
    if (prevStatus && DELIVERY_RANK[prevStatus] > DELIVERY_RANK[status]) {
      return false;
    }
    if (prevStatus === status && !errorMessage) {
      return false;
    }
    await updateDoc(ref, {
      delivery_status: status,
      delivery_error: errorMessage ? errorMessage.slice(0, 300) : null,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function updateMyNotificationPreferences(
  access: CrmSessionAccess,
  prefs: NotificationPreferences,
): Promise<void> {
  const sanitized: NotificationPreferences = {
    soundEnabled: Boolean(prefs.soundEnabled),
    desktopEnabled: Boolean(prefs.desktopEnabled),
    notifyMessages: Boolean(prefs.notifyMessages),
    notifyReminders: Boolean(prefs.notifyReminders),
    notifyAutomations: Boolean(prefs.notifyAutomations),
  };
  try {
    await updateDoc(doc(db, 'profiles', access.uid), {
      notification_prefs: sanitized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `profiles/${access.uid}`);
  }
}

async function syncWorkspaceMemberEmails(
  access: CrmSessionAccess,
  organizationId: string = access.organizationId,
) {
  const memberEmails = await fetchMemberEmails(access.email, organizationId);
  const memberSet = new Set(memberEmails.map((e) => e.toLowerCase()));

  // Update organization member_emails if present
  try {
    const orgRef = doc(db, 'organizations', organizationId);
    const orgSnap = await getDoc(orgRef);
    if (orgSnap.exists()) {
      await updateDoc(orgRef, {
        member_emails: memberEmails,
        updated_by: access.uid,
        updated_at: serverTimestamp(),
      });
    }
  } catch {
    // non-fatal
  }

  // Update memberships member_emails for this organization
  try {
    const memRows = await listCollectionRaw('memberships', access.email, organizationId);
    for (let i = 0; i < memRows.length; i += 200) {
      const batch = writeBatch(db);
      memRows.slice(i, i + 200).forEach((row) => {
        batch.update(doc(db, 'memberships', row.id), {
          member_emails: memberEmails,
          updated_at: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch {
    // non-fatal
  }

  if (organizationId === DEFAULT_ORGANIZATION_ID) {
    const authRows = await listCollectionRaw('authorized_users', access.email);
    for (let i = 0; i < authRows.length; i += 200) {
      const batch = writeBatch(db);
      authRows.slice(i, i + 200).forEach((row) => {
        batch.update(doc(db, 'authorized_users', row.id), {
          visible_to: memberEmails,
          updated_at: serverTimestamp(),
        });
      });
      await batch.commit().catch(() => undefined);
    }
  }

  // Profiles & team calendars belonging to members of this organization
  for (const userScopedCol of ['profiles', 'team_calendars'] as const) {
    try {
      const allDocs = await listCollectionRaw(userScopedCol, access.email);
      const matching = allDocs.filter(
        (d) =>
          (typeof d.email === 'string' && memberSet.has(d.email.trim().toLowerCase())) ||
          d.organization_id === organizationId,
      );
      for (let i = 0; i < matching.length; i += 200) {
        const batch = writeBatch(db);
        matching.slice(i, i + 200).forEach((d) => {
          batch.update(doc(db, userScopedCol, d.id), {
            member_emails: memberEmails,
            updated_at: serverTimestamp(),
          });
        });
        await batch.commit();
      }
    } catch {
      // non-fatal
    }
  }

  const sharedCollections = [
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
    'document_folders',
    'documents',
    'document_versions',
    'document_chunks',
    'automation_rules',
    'automation_alerts',
    'backup_schedules',
  ];

  const collectionsWithUpdatedBy = new Set([
    'brands',
    'investors',
    'contacts',
    'conversations',
    'messages',
    'notes',
    'tasks',
    'opportunities',
    'calls',
    'meetings',
    'document_folders',
    'documents',
    'automation_rules',
    'automation_alerts',
    'backup_schedules',
  ]);

  for (const colName of sharedCollections) {
    try {
      const docs = await listCollectionRaw(colName, access.email, organizationId);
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
    } catch {
      // non-fatal partial sync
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
    new Set([
      ...(await fetchMemberEmails(access.email, DEFAULT_ORGANIZATION_ID)),
      ...(params.active ? [email] : []),
    ]),
  ).slice(0, 30);

  if (prevEmail && prevEmail !== email) {
    if (isBootstrapAdminEmail(prevEmail)) {
      throw new Error('El correo de una cuenta administradora principal no puede modificarse.');
    }
    const prevKey = emailToKey(prevEmail);
    try {
      await deleteDoc(doc(db, 'authorized_users', prevKey));
      await deleteDoc(doc(db, 'memberships', `${DEFAULT_ORGANIZATION_ID}__${prevKey}`)).catch(
        () => undefined,
      );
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

  // Keep Tenant #1 membership synced
  const memId = `${DEFAULT_ORGANIZATION_ID}__${key}`;
  const memRef = doc(db, 'memberships', memId);
  const memSnap = await getDoc(memRef).catch(() => null);
  const memRole: MembershipRole =
    email === BOOTSTRAP_ADMIN_EMAIL ? 'owner' : params.role === 'admin' ? 'admin' : 'invitado';
  if (!memSnap || !memSnap.exists()) {
    await setDoc(memRef, {
      id: memId,
      organization_id: DEFAULT_ORGANIZATION_ID,
      email,
      uid: null,
      display_name: displayName,
      role: memRole,
      active: params.active,
      invited_by: access.uid,
      member_emails: memberEmails,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    }).catch(() => undefined);
  } else {
    await updateDoc(memRef, {
      display_name: displayName,
      role: memRole,
      active: params.active,
      member_emails: memberEmails,
      updated_at: serverTimestamp(),
    }).catch(() => undefined);
  }

  await syncWorkspaceMemberEmails(access, DEFAULT_ORGANIZATION_ID);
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
    await deleteDoc(doc(db, 'memberships', `${DEFAULT_ORGANIZATION_ID}__${row.id}`)).catch(
      () => undefined,
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `authorized_users/${row.id}`);
  }
  await syncWorkspaceMemberEmails(access, DEFAULT_ORGANIZATION_ID);
}

// --- Document Center (Etapa 3) ---

function cleanUidList(val: unknown, max = 30): string[] {
  if (!Array.isArray(val)) return [];
  return Array.from(
    new Set(
      val
        .map((x) => String(x ?? '').trim().slice(0, 128))
        .filter((x) => /^[a-zA-Z0-9_-]+$/.test(x)),
    ),
  ).slice(0, max);
}

function cleanTagsList(val: unknown, max = 15): string[] {
  if (!Array.isArray(val)) return [];
  return Array.from(
    new Set(
      val
        .map((x) => String(x ?? '').trim().slice(0, 40))
        .filter(Boolean),
    ),
  ).slice(0, max);
}

async function writeDocumentLog(
  access: CrmSessionAccess,
  params: {
    documentId: string;
    action: DocumentLogAction;
    versionNumber?: number;
    fileName?: string;
    details?: string;
  },
): Promise<void> {
  const logId = generateId();
  try {
    await setDoc(doc(db, 'document_logs', logId), {
      id: logId,
      organization_id: access.organizationId,
      document_id: params.documentId,
      action: params.action,
      ...(params.versionNumber ? { version_number: params.versionNumber } : {}),
      ...(params.fileName ? { file_name: params.fileName.slice(0, 255) } : {}),
      ...(params.details ? { details: params.details.slice(0, 500) } : {}),
      actor_id: access.uid,
      actor_email: access.email,
      actor_name: access.displayName.slice(0, 120) || access.email,
      member_emails: access.memberEmails,
      occurred_at: serverTimestamp(),
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `document_logs/${logId}`);
  }
}

export async function fetchDocumentLogs(documentId: string): Promise<RecordData[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'document_logs'), where('document_id', '==', documentId)),
    );
    return snap.docs
      .map((d) => serializeDoc(d.id, d.data()))
      .sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `document_logs?document_id=${documentId}`);
  }
}

export async function saveDocumentFolder(
  access: CrmSessionAccess,
  id: string | null,
  payload: {
    name: string;
    parent_folder_id?: string | null;
    scope: DocumentFolderScope;
    brand_id?: string | null;
    investor_id?: string | null;
    contact_id?: string | null;
    project_name?: string | null;
    access_mode?: DocumentAccessMode;
    shared_with?: string[];
  },
): Promise<string> {
  const name = payload.name.trim().slice(0, 120);
  if (!name) throw new Error('Indicá un nombre para la carpeta.');

  const folderId = id || generateId();
  if (id && payload.parent_folder_id === id) {
    throw new Error('Una carpeta no puede ser subcarpeta de sí misma.');
  }

  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);
  const accessMode: DocumentAccessMode =
    payload.access_mode === 'restricted' || payload.access_mode === 'private'
      ? payload.access_mode
      : 'workspace';

  const normalized = {
    name,
    parent_folder_id: payload.parent_folder_id ? String(payload.parent_folder_id).trim() || null : null,
    scope: payload.scope,
    brand_id: payload.brand_id ? String(payload.brand_id).trim() || null : null,
    investor_id: payload.investor_id ? String(payload.investor_id).trim() || null : null,
    contact_id: payload.contact_id ? String(payload.contact_id).trim() || null : null,
    project_name: payload.project_name ? payload.project_name.trim().slice(0, 120) || null : null,
    access_mode: accessMode,
    shared_with: accessMode === 'restricted' ? cleanUidList(payload.shared_with) : [],
    archived: false,
    archived_at: null,
    archived_by: null,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  const ref = doc(db, 'document_folders', folderId);
  if (!id) {
    try {
      await setDoc(ref, {
        id: folderId,
        organization_id: access.organizationId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `document_folders/${folderId}`);
    }
    await writeAuditLog(access, 'document_folders', folderId, 'INSERT', null, { id: folderId, ...normalized });
    return folderId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      archived: Boolean(prevData?.archived),
      archived_at: prevData?.archived_at ?? null,
      archived_by: prevData?.archived_by ?? null,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `document_folders/${folderId}`);
  }
  await writeAuditLog(access, 'document_folders', folderId, 'UPDATE', prevData, { id: folderId, ...normalized });
  return folderId;
}

export async function archiveDocumentFolder(
  access: CrmSessionAccess,
  folder: RecordData,
  archived: boolean,
): Promise<void> {
  const ref = doc(db, 'document_folders', folder.id);
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(ref, {
      archived,
      archived_at: archived ? nowIso : null,
      archived_by: archived ? access.uid : null,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `document_folders/${folder.id}`);
  }
  await writeAuditLog(access, 'document_folders', folder.id, 'UPDATE', folder, { archived });
}

export async function uploadNewDocument(
  access: CrmSessionAccess,
  params: {
    file: File;
    title?: string;
    description?: string;
    category: string;
    folder_id?: string | null;
    brand_id?: string | null;
    investor_id?: string | null;
    contact_id?: string | null;
    opportunity_id?: string | null;
    conversation_id?: string | null;
    project_name?: string | null;
    tags?: string[];
    access_mode?: DocumentAccessMode;
    allow_team_edit?: boolean;
    shared_with?: string[];
    edit_uids?: string[];
    change_note?: string;
  },
): Promise<{ docId: string; versionId: string; storageProvider: string }> {
  const docId = generateId();
  const versionId = generateId();
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

  const uploaded = await uploadDocumentBinaryToCloud({
    docId,
    versionId,
    versionNumber: 1,
    file: params.file,
    uploadedByUid: access.uid,
  });

  const accessMode: DocumentAccessMode =
    params.access_mode === 'restricted' || params.access_mode === 'private'
      ? params.access_mode
      : 'workspace';
  const sharedWith = accessMode === 'restricted' ? cleanUidList(params.shared_with) : [];
  const editUids = cleanUidList(params.edit_uids);
  const allowTeamEdit = params.allow_team_edit ?? accessMode !== 'private';
  const title = (params.title || uploaded.fileName.replace(/\.[^.]+$/, '') || uploaded.fileName)
    .trim()
    .slice(0, 200);
  const category = (params.category || 'Otro').trim().slice(0, 60) || 'Otro';

  const batch = writeBatch(db);
  batch.set(doc(db, 'documents', docId), {
    id: docId,
    organization_id: access.organizationId,
    title,
    description: (params.description ?? '').trim().slice(0, 2000),
    category,
    folder_id: params.folder_id || null,
    brand_id: params.brand_id || null,
    investor_id: params.investor_id || null,
    contact_id: params.contact_id || null,
    opportunity_id: params.opportunity_id || null,
    conversation_id: params.conversation_id || null,
    project_name: params.project_name ? params.project_name.trim().slice(0, 120) || null : null,
    tags: cleanTagsList(params.tags),
    file_name: uploaded.fileName,
    mime_type: uploaded.mimeType,
    file_size: uploaded.fileSize,
    current_version: 1,
    current_version_id: versionId,
    storage_provider: uploaded.provider,
    checksum: uploaded.checksum || null,
    access_mode: accessMode,
    allow_team_edit: Boolean(allowTeamEdit),
    shared_with: sharedWith,
    edit_uids: editUids,
    retention_policy: 'manual',
    archived: false,
    archived_at: null,
    archived_by: null,
    last_downloaded_by: null,
    last_downloaded_at: null,
    download_count: 0,
    member_emails: memberEmails,
    created_by: access.uid,
    updated_by: access.uid,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'document_versions', versionId), {
    id: versionId,
    organization_id: access.organizationId,
    document_id: docId,
    version_number: 1,
    file_name: uploaded.fileName,
    mime_type: uploaded.mimeType,
    file_size: uploaded.fileSize,
    checksum: uploaded.checksum || null,
    change_note: (params.change_note ?? 'Subida inicial').trim().slice(0, 500),
    storage_provider: uploaded.provider,
    storage_path: uploaded.storagePath,
    storage_url: uploaded.storageUrl,
    chunk_count: uploaded.chunkCount,
    uploaded_by: access.uid,
    access_mode: accessMode,
    shared_with: sharedWith,
    doc_owner_uid: access.uid,
    member_emails: memberEmails,
    created_by: access.uid,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  if (uploaded.provider === 'firestore_chunks') {
    uploaded.chunks.forEach((chunkData, idx) => {
      const chunkId = `${versionId}_${idx}`;
      batch.set(doc(db, 'document_chunks', chunkId), {
        id: chunkId,
        organization_id: access.organizationId,
        document_id: docId,
        version_id: versionId,
        chunk_index: idx,
        data: chunkData,
        member_emails: memberEmails,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `documents/${docId}`);
  }

  await writeDocumentLog(access, {
    documentId: docId,
    action: 'UPLOAD',
    versionNumber: 1,
    fileName: uploaded.fileName,
    details: (params.change_note ?? `Subido en ${uploaded.provider === 'firebase_storage' ? 'Firebase Storage' : 'Cloud Firestore'}`).slice(0, 500),
  });
  await writeAuditLog(access, 'documents', docId, 'INSERT', null, {
    id: docId,
    title,
    file_name: uploaded.fileName,
    category,
    storage_provider: uploaded.provider,
  });

  return { docId, versionId, storageProvider: uploaded.provider };
}

export async function uploadDocumentNewVersion(
  access: CrmSessionAccess,
  existingDoc: RecordData,
  existingVersions: RecordData[],
  params: { file: File; change_note?: string },
): Promise<{ versionId: string; versionNumber: number }> {
  const maxVer = existingVersions.reduce(
    (max, v) => Math.max(max, Number(v.version_number ?? 0)),
    Number(existingDoc.current_version ?? 1),
  );
  const nextVersion = maxVer + 1;
  const versionId = generateId();
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

  const uploaded = await uploadDocumentBinaryToCloud({
    docId: existingDoc.id,
    versionId,
    versionNumber: nextVersion,
    file: params.file,
    uploadedByUid: access.uid,
  });

  const accessMode: DocumentAccessMode =
    existingDoc.access_mode === 'restricted' || existingDoc.access_mode === 'private'
      ? existingDoc.access_mode
      : 'workspace';
  const sharedWith = accessMode === 'restricted' ? cleanUidList(existingDoc.shared_with) : [];
  const docOwnerUid = String(existingDoc.created_by || access.uid);

  const batch = writeBatch(db);
  batch.update(doc(db, 'documents', existingDoc.id), {
    file_name: uploaded.fileName,
    mime_type: uploaded.mimeType,
    file_size: uploaded.fileSize,
    current_version: nextVersion,
    current_version_id: versionId,
    storage_provider: uploaded.provider,
    checksum: uploaded.checksum || null,
    updated_by: access.uid,
    updated_at: serverTimestamp(),
  });

  batch.set(doc(db, 'document_versions', versionId), {
    id: versionId,
    organization_id: access.organizationId,
    document_id: existingDoc.id,
    version_number: nextVersion,
    file_name: uploaded.fileName,
    mime_type: uploaded.mimeType,
    file_size: uploaded.fileSize,
    checksum: uploaded.checksum || null,
    change_note: (params.change_note ?? `Actualización v${nextVersion}`).trim().slice(0, 500),
    storage_provider: uploaded.provider,
    storage_path: uploaded.storagePath,
    storage_url: uploaded.storageUrl,
    chunk_count: uploaded.chunkCount,
    uploaded_by: access.uid,
    access_mode: accessMode,
    shared_with: sharedWith,
    doc_owner_uid: docOwnerUid,
    member_emails: memberEmails,
    created_by: access.uid,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  if (uploaded.provider === 'firestore_chunks') {
    uploaded.chunks.forEach((chunkData, idx) => {
      const chunkId = `${versionId}_${idx}`;
      batch.set(doc(db, 'document_chunks', chunkId), {
        id: chunkId,
        organization_id: access.organizationId,
        document_id: existingDoc.id,
        version_id: versionId,
        chunk_index: idx,
        data: chunkData,
        member_emails: memberEmails,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `documents/${existingDoc.id}`);
  }

  await writeDocumentLog(access, {
    documentId: existingDoc.id,
    action: 'NEW_VERSION',
    versionNumber: nextVersion,
    fileName: uploaded.fileName,
    details: (params.change_note ?? `Nueva versión v${nextVersion}`).slice(0, 500),
  });
  await writeAuditLog(access, 'documents', existingDoc.id, 'UPDATE', existingDoc, {
    current_version: nextVersion,
    file_name: uploaded.fileName,
  });

  return { versionId, versionNumber: nextVersion };
}

export async function updateDocumentDetailsAndPermissions(
  access: CrmSessionAccess,
  existingDoc: RecordData,
  versions: RecordData[],
  payload: {
    title: string;
    description?: string;
    category: string;
    folder_id?: string | null;
    brand_id?: string | null;
    investor_id?: string | null;
    contact_id?: string | null;
    opportunity_id?: string | null;
    conversation_id?: string | null;
    project_name?: string | null;
    tags?: string[];
    access_mode?: DocumentAccessMode;
    allow_team_edit?: boolean;
    shared_with?: string[];
    edit_uids?: string[];
  },
): Promise<void> {
  const title = payload.title.trim().slice(0, 200);
  if (!title) throw new Error('El título del documento es obligatorio.');

  const canManagePerms = access.isAdmin || existingDoc.created_by === access.uid;
  const nextAccessMode: DocumentAccessMode =
    payload.access_mode === 'restricted' || payload.access_mode === 'private'
      ? payload.access_mode
      : 'workspace';
  const nextSharedWith =
    nextAccessMode === 'restricted' ? cleanUidList(payload.shared_with) : [];

  const updateBody: Record<string, unknown> = {
    title,
    description: (payload.description ?? '').trim().slice(0, 2000),
    category: (payload.category || 'Otro').trim().slice(0, 60) || 'Otro',
    folder_id: payload.folder_id || null,
    brand_id: payload.brand_id || null,
    investor_id: payload.investor_id || null,
    contact_id: payload.contact_id || null,
    opportunity_id: payload.opportunity_id || null,
    conversation_id: payload.conversation_id || null,
    project_name: payload.project_name ? payload.project_name.trim().slice(0, 120) || null : null,
    tags: cleanTagsList(payload.tags),
    updated_by: access.uid,
    updated_at: serverTimestamp(),
  };

  let permsChanged = false;
  if (canManagePerms && payload.access_mode) {
    permsChanged =
      existingDoc.access_mode !== nextAccessMode ||
      JSON.stringify(existingDoc.shared_with ?? []) !== JSON.stringify(nextSharedWith) ||
      Boolean(existingDoc.allow_team_edit) !== Boolean(payload.allow_team_edit) ||
      JSON.stringify(existingDoc.edit_uids ?? []) !== JSON.stringify(cleanUidList(payload.edit_uids));

    updateBody.access_mode = nextAccessMode;
    updateBody.allow_team_edit = Boolean(payload.allow_team_edit);
    updateBody.shared_with = nextSharedWith;
    updateBody.edit_uids = cleanUidList(payload.edit_uids);
  }

  try {
    await updateDoc(doc(db, 'documents', existingDoc.id), updateBody);
    if (canManagePerms && permsChanged && versions.length > 0) {
      const batch = writeBatch(db);
      versions.forEach((v) => {
        batch.update(doc(db, 'document_versions', v.id), {
          access_mode: nextAccessMode,
          shared_with: nextSharedWith,
          updated_at: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `documents/${existingDoc.id}`);
  }

  await writeDocumentLog(access, {
    documentId: existingDoc.id,
    action: permsChanged ? 'PERMISSIONS' : 'UPDATE',
    versionNumber: Number(existingDoc.current_version ?? 1),
    fileName: existingDoc.file_name,
    details: permsChanged
      ? `Permisos actualizados (${nextAccessMode})`
      : 'Metadatos / vínculos actualizados',
  });
  await writeAuditLog(access, 'documents', existingDoc.id, 'UPDATE', existingDoc, updateBody);
}

export async function restoreDocumentVersion(
  access: CrmSessionAccess,
  existingDoc: RecordData,
  targetVersion: RecordData,
): Promise<void> {
  const versionNum = Number(targetVersion.version_number ?? 1);
  try {
    await updateDoc(doc(db, 'documents', existingDoc.id), {
      file_name: targetVersion.file_name,
      mime_type: targetVersion.mime_type,
      file_size: Number(targetVersion.file_size ?? 0),
      current_version: versionNum,
      current_version_id: targetVersion.id,
      storage_provider: targetVersion.storage_provider,
      checksum: targetVersion.checksum ?? null,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `documents/${existingDoc.id}`);
  }

  await writeDocumentLog(access, {
    documentId: existingDoc.id,
    action: 'RESTORE_VERSION',
    versionNumber: versionNum,
    fileName: targetVersion.file_name,
    details: `Versión v${versionNum} restaurada como activa`,
  });
  await writeAuditLog(access, 'documents', existingDoc.id, 'UPDATE', existingDoc, {
    current_version: versionNum,
    current_version_id: targetVersion.id,
  });
}

export async function recordDocumentTransferEvent(
  access: CrmSessionAccess,
  docRecord: RecordData,
  versionRecord: RecordData | null,
  kind: 'DOWNLOAD' | 'PREVIEW',
): Promise<void> {
  const versionNumber = Number(versionRecord?.version_number ?? docRecord.current_version ?? 1);
  const fileName = versionRecord?.file_name || docRecord.file_name;

  if (kind === 'DOWNLOAD') {
    try {
      await updateDoc(doc(db, 'documents', docRecord.id), {
        last_downloaded_by: access.uid,
        last_downloaded_at: new Date().toISOString(),
        download_count: Number(docRecord.download_count ?? 0) + 1,
        updated_at: serverTimestamp(),
      });
    } catch {
      // ignore counter collision if concurrent, still log event below
    }
  }

  await writeDocumentLog(access, {
    documentId: docRecord.id,
    action: kind,
    versionNumber,
    fileName,
    details:
      kind === 'DOWNLOAD'
        ? `Descarga de versión v${versionNumber}`
        : `Vista previa en línea de versión v${versionNumber}`,
  });
}

export async function archiveDocument(
  access: CrmSessionAccess,
  docRecord: RecordData,
  archived: boolean,
): Promise<void> {
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'documents', docRecord.id), {
      archived,
      archived_at: archived ? nowIso : null,
      archived_by: archived ? access.uid : null,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `documents/${docRecord.id}`);
  }

  await writeDocumentLog(access, {
    documentId: docRecord.id,
    action: archived ? 'ARCHIVE' : 'RESTORE_DOC',
    versionNumber: Number(docRecord.current_version ?? 1),
    fileName: docRecord.file_name,
    details: archived
      ? 'Enviado a papelera de recuperación (conservación manual)'
      : 'Restaurado desde papelera de recuperación',
  });
  await writeAuditLog(access, 'documents', docRecord.id, 'UPDATE', docRecord, { archived });
}

export async function permanentlyDeleteDocument(
  access: CrmSessionAccess,
  docRecord: RecordData,
  versions: RecordData[],
): Promise<void> {
  if (!access.isAdmin && docRecord.created_by !== access.uid) {
    throw new Error('Solo la persona que subió el documento o una cuenta administradora puede eliminarlo definitivamente.');
  }

  for (const v of versions) {
    if (v.storage_provider === 'firebase_storage' && storage && v.storage_path) {
      await deleteObject(storageRef(storage, v.storage_path)).catch(() => undefined);
    }
    const chunkCount = Number(v.chunk_count ?? 0);
    for (let i = 0; i < chunkCount; i++) {
      await deleteDoc(doc(db, 'document_chunks', `${v.id}_${i}`)).catch(() => undefined);
    }
    await deleteDoc(doc(db, 'document_versions', v.id)).catch(() => undefined);
  }

  try {
    await deleteDoc(doc(db, 'documents', docRecord.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `documents/${docRecord.id}`);
  }

  await writeDocumentLog(access, {
    documentId: docRecord.id,
    action: 'DELETE',
    versionNumber: Number(docRecord.current_version ?? 1),
    fileName: docRecord.file_name,
    details: 'Eliminación definitiva ejecutada manualmente',
  });
  await writeAuditLog(access, 'documents', docRecord.id, 'DELETE', docRecord, null);
}

// --- Commercial Automations (Etapa 4) ---

const validTriggerTypes = new Set<AutomationTriggerType>([
  'follow_up_reminder',
  'unanswered_contact',
  'upcoming_meeting',
  'new_message',
  'lead_assignment',
  'opportunity_stage_change',
  'overdue_task',
  'inactive_contact',
]);

const validEntityScopes = new Set<AutomationEntityScope>([
  'all',
  'brands',
  'investors',
  'opportunities',
  'conversations',
  'tasks',
  'meetings',
]);

const validActionTypes = new Set<AutomationActionType>([
  'notify_and_alert',
  'create_task',
  'assign_owner',
  'notify_and_create_task',
]);

const validAssignmentModes = new Set<AutomationAssignmentMode>([
  'fixed',
  'round_robin',
  'entity_owner',
]);

export async function saveAutomationRule(
  access: CrmSessionAccess,
  id: string | null,
  payload: {
    name: string;
    description?: string;
    trigger_type: AutomationTriggerType;
    enabled: boolean;
    entity_scope: AutomationEntityScope;
    delay_minutes: number;
    target_stage?: string | null;
    target_channel?: string | null;
    action_type: AutomationActionType;
    assignee_id?: string | null;
    assignment_mode: AutomationAssignmentMode;
    task_title_template?: string;
    task_priority?: 'Alta' | 'Media' | 'Baja';
    cooldown_hours?: number;
    notify_toast?: boolean;
  },
): Promise<string> {
  const name = payload.name.trim().slice(0, 160);
  if (!name) throw new Error('Indicá un nombre para la regla de automatización.');

  const ruleId = id || generateId();
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

  const triggerType: AutomationTriggerType = validTriggerTypes.has(payload.trigger_type)
    ? payload.trigger_type
    : 'follow_up_reminder';
  const entityScope: AutomationEntityScope = validEntityScopes.has(payload.entity_scope)
    ? payload.entity_scope
    : 'all';
  const actionType: AutomationActionType = validActionTypes.has(payload.action_type)
    ? payload.action_type
    : 'notify_and_alert';
  const assignmentMode: AutomationAssignmentMode = validAssignmentModes.has(payload.assignment_mode)
    ? payload.assignment_mode
    : 'entity_owner';

  const targetChannel =
    payload.target_channel && ['all', 'whatsapp', 'instagram', 'email'].includes(payload.target_channel)
      ? payload.target_channel
      : null;

  const taskPriority: 'Alta' | 'Media' | 'Baja' =
    payload.task_priority === 'Alta' || payload.task_priority === 'Baja' ? payload.task_priority : 'Media';

  const normalized = {
    name,
    description: (payload.description ?? '').trim().slice(0, 500),
    trigger_type: triggerType,
    enabled: Boolean(payload.enabled),
    entity_scope: entityScope,
    delay_minutes: Math.max(0, Math.min(525600, Math.round(Number(payload.delay_minutes) || 0))),
    target_stage: payload.target_stage ? payload.target_stage.trim().slice(0, 120) || null : null,
    target_channel: targetChannel,
    action_type: actionType,
    assignee_id: payload.assignee_id ? String(payload.assignee_id).trim().slice(0, 128) || null : null,
    assignment_mode: assignmentMode,
    task_title_template: (payload.task_title_template ?? '').trim().slice(0, 200),
    task_priority: taskPriority,
    cooldown_hours: Math.max(1, Math.min(720, Math.round(Number(payload.cooldown_hours) || 24))),
    notify_toast: Boolean(payload.notify_toast),
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  const ref = doc(db, 'automation_rules', ruleId);
  if (!id) {
    try {
      await setDoc(ref, {
        id: ruleId,
        organization_id: access.organizationId,
        ...normalized,
        last_run_at: null,
        trigger_count: 0,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `automation_rules/${ruleId}`);
    }
    await writeAuditLog(access, 'automation_rules', ruleId, 'INSERT', null, { id: ruleId, ...normalized });
    return ruleId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `automation_rules/${ruleId}`);
  }
  await writeAuditLog(access, 'automation_rules', ruleId, 'UPDATE', prevData, { id: ruleId, ...normalized });
  return ruleId;
}

export async function toggleAutomationRule(
  access: CrmSessionAccess,
  rule: RecordData,
  enabled: boolean,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'automation_rules', rule.id), {
      enabled,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `automation_rules/${rule.id}`);
  }
  await writeAuditLog(access, 'automation_rules', rule.id, 'UPDATE', rule, { enabled });
}

export async function deleteAutomationRule(
  access: CrmSessionAccess,
  rule: RecordData,
): Promise<void> {
  if (!access.isAdmin && rule.created_by !== access.uid) {
    throw new Error('Solo la persona que creó la regla o una cuenta administradora puede eliminarla.');
  }
  try {
    await deleteDoc(doc(db, 'automation_rules', rule.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `automation_rules/${rule.id}`);
  }
  await writeAuditLog(access, 'automation_rules', rule.id, 'DELETE', rule, null);
}

export async function restoreDefaultAutomationRules(access: CrmSessionAccess): Promise<number> {
  const existing = await listCollectionRaw('automation_rules', access.email, access.organizationId);
  const existingIds = new Set(existing.map((r) => r.id));
  const isDefaultOrg = access.organizationId === DEFAULT_ORGANIZATION_ID;
  const targetId = (tplId: string) => (isDefaultOrg ? tplId : `${access.organizationId}__${tplId}`);
  const missing = DEFAULT_AUTOMATION_RULES.filter((tpl) => !existingIds.has(targetId(tpl.id)));
  if (missing.length === 0) return 0;

  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);
  const batch = writeBatch(db);
  missing.forEach((tpl) => {
    const rid = targetId(tpl.id);
    batch.set(doc(db, 'automation_rules', rid), {
      id: rid,
      organization_id: access.organizationId,
      name: tpl.name,
      description: tpl.description,
      trigger_type: tpl.trigger_type,
      enabled: tpl.enabled,
      entity_scope: tpl.entity_scope,
      delay_minutes: tpl.delay_minutes,
      target_stage: tpl.target_stage,
      target_channel: tpl.target_channel,
      action_type: tpl.action_type,
      assignee_id: null,
      assignment_mode: tpl.assignment_mode,
      task_title_template: tpl.task_title_template,
      task_priority: tpl.task_priority,
      cooldown_hours: tpl.cooldown_hours,
      notify_toast: tpl.notify_toast,
      last_run_at: null,
      trigger_count: 0,
      member_emails: memberEmails,
      created_by: access.uid,
      updated_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'automation_rules/restore_defaults');
  }
  return missing.length;
}

export async function executeAutomationCandidate(
  access: CrmSessionAccess,
  candidate: AutomationCandidate,
): Promise<{ created: boolean; taskId: string | null; assignedLead: boolean }> {
  const alertRef = doc(db, 'automation_alerts', candidate.alertId);
  try {
    const existing = await getDoc(alertRef);
    if (existing.exists()) {
      return { created: false, taskId: null, assignedLead: false };
    }
  } catch {
    return { created: false, taskId: null, assignedLead: false };
  }

  let assignedLead = false;
  if (candidate.assignInvestorId && candidate.targetUid) {
    try {
      const invRef = doc(db, 'investors', candidate.assignInvestorId);
      const invSnap = await getDoc(invRef);
      if (invSnap.exists() && !invSnap.data()?.advisor_id) {
        await updateDoc(invRef, {
          advisor_id: candidate.targetUid,
          updated_by: access.uid,
          updated_at: serverTimestamp(),
        });
        assignedLead = true;
      }
    } catch {
      // non-fatal lead auto-assignment
    }
  }

  let createdTaskId: string | null = null;
  if (candidate.createFollowUpTask) {
    try {
      const hoursAhead = candidate.severity === 'urgent' ? 3 : 24;
      const dueIso = new Date(Date.now() + hoursAhead * 3600_000).toISOString();
      const rawPriority = candidate.rule.task_priority;
      const priority: 'Alta' | 'Media' | 'Baja' =
        rawPriority === 'Alta' || rawPriority === 'Baja' ? rawPriority : 'Media';
      createdTaskId = await saveTask(access, null, {
        brand_id: candidate.brandId,
        investor_id: candidate.investorId,
        opportunity_id: candidate.opportunityId,
        title: renderTaskTitle(candidate.rule.task_title_template, candidate.entityName, candidate.triggerType),
        description: `${candidate.title}\n${candidate.message}`.slice(0, 3500),
        due_at: dueIso,
        remind_at: dueIso,
        priority,
        status: 'Pendiente',
        task_type: 'Seguimiento',
        assignee_id: candidate.targetUid || access.uid,
      });
    } catch {
      // non-fatal task creation
    }
  }

  const nowIso = new Date().toISOString();
  const memberEmails =
    access.memberEmails.length > 0
      ? access.memberEmails
      : await fetchMemberEmails(access.email, access.organizationId);

  try {
    await setDoc(alertRef, {
      id: candidate.alertId,
      organization_id: access.organizationId,
      rule_id: candidate.rule.id,
      rule_name: String(candidate.rule.name || 'Automatización').slice(0, 160),
      trigger_type: candidate.triggerType,
      dedupe_key: candidate.dedupeKey.slice(0, 200),
      title: candidate.title.slice(0, 200),
      message: candidate.message.slice(0, 600),
      severity: candidate.severity,
      status: 'active',
      entity_kind: candidate.entityKind,
      entity_id: candidate.entityId || null,
      brand_id: candidate.brandId || null,
      investor_id: candidate.investorId || null,
      opportunity_id: candidate.opportunityId || null,
      task_id: createdTaskId,
      target_uid: candidate.targetUid || null,
      action_taken: candidate.actionTaken.slice(0, 300),
      triggered_at: nowIso,
      resolved_at: null,
      resolved_by: null,
      member_emails: memberEmails,
      created_by: access.uid,
      updated_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch {
    // Graceful no-op on multi-tab race where another session already wrote the deterministic alertId
    return { created: false, taskId: createdTaskId, assignedLead };
  }

  try {
    const ruleRef = doc(db, 'automation_rules', candidate.rule.id);
    const ruleSnap = await getDoc(ruleRef);
    const prevCount = ruleSnap.exists() ? Number(ruleSnap.data()?.trigger_count ?? 0) : Number(candidate.rule.trigger_count ?? 0);
    await updateDoc(ruleRef, {
      last_run_at: nowIso,
      trigger_count: Math.min(1_000_000, prevCount + 1),
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch {
    // non-fatal metric increment
  }

  return { created: true, taskId: createdTaskId, assignedLead };
}

export async function updateAutomationAlertStatus(
  access: CrmSessionAccess,
  alert: RecordData,
  nextStatus: AutomationAlertStatus,
): Promise<void> {
  const nowIso = new Date().toISOString();
  const isFinal = nextStatus === 'resolved' || nextStatus === 'dismissed';
  try {
    await updateDoc(doc(db, 'automation_alerts', alert.id), {
      status: nextStatus,
      resolved_at: isFinal ? nowIso : null,
      resolved_by: isFinal ? access.uid : null,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `automation_alerts/${alert.id}`);
  }
}

export async function bulkUpdateAutomationAlertStatus(
  access: CrmSessionAccess,
  alerts: RecordData[],
  nextStatus: AutomationAlertStatus,
): Promise<number> {
  const targets = alerts.filter((a) => access.isAdmin || a.status !== 'resolved');
  if (targets.length === 0) return 0;

  const nowIso = new Date().toISOString();
  const isFinal = nextStatus === 'resolved' || nextStatus === 'dismissed';

  for (let i = 0; i < targets.length; i += 200) {
    const batch = writeBatch(db);
    targets.slice(i, i + 200).forEach((alert) => {
      batch.update(doc(db, 'automation_alerts', alert.id), {
        status: nextStatus,
        resolved_at: isFinal ? nowIso : null,
        resolved_by: isFinal ? access.uid : null,
        updated_by: access.uid,
        updated_at: serverTimestamp(),
      });
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, 'automation_alerts/bulk_status');
    }
  }
  return targets.length;
}

export async function createTaskFromAutomationAlert(
  access: CrmSessionAccess,
  alert: RecordData,
  assigneeId?: string | null,
): Promise<string> {
  const dueIso = new Date(Date.now() + 24 * 3600_000).toISOString();
  const taskId = await saveTask(access, null, {
    brand_id: alert.brand_id ?? null,
    investor_id: alert.investor_id ?? null,
    opportunity_id: alert.opportunity_id ?? null,
    title: String(alert.title || 'Seguimiento automático').slice(0, 200),
    description: String(alert.message || '').slice(0, 3500),
    due_at: dueIso,
    remind_at: dueIso,
    priority: alert.severity === 'urgent' ? 'Alta' : 'Media',
    status: 'Pendiente',
    task_type: 'Seguimiento',
    assignee_id: assigneeId || alert.target_uid || access.uid,
  });

  try {
    await updateDoc(doc(db, 'automation_alerts', alert.id), {
      task_id: taskId,
      status: alert.status === 'active' ? 'acknowledged' : alert.status,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch {
    // non-fatal link back to alert
  }

  return taskId;
}

async function fireOpportunityStageChangeHooks(
  access: CrmSessionAccess,
  oppId: string,
  prevData: RecordData,
  nextData: {
    investor_id: string;
    brand_id: string | null;
    franchise_name: string;
    title: string;
    stage: string;
    outcome_status: OpportunityOutcome;
    owner_id: string | null;
  },
): Promise<void> {
  const [rules, profiles, invSnap] = await Promise.all([
    listCollectionRaw('automation_rules', access.email, access.organizationId),
    listTable('profiles', access),
    getDoc(doc(db, 'investors', nextData.investor_id)).catch(() => null),
  ]);

  const stageRules = rules.filter(
    (r) =>
      r.enabled &&
      r.trigger_type === 'opportunity_stage_change' &&
      (!r.target_stage || r.target_stage === nextData.stage),
  );
  if (stageRules.length === 0) return;

  const investorName = invSnap?.exists() ? String(invSnap.data()?.name || '') : '';
  const entityLabel = investorName || nextData.franchise_name || nextData.title;
  const nowMs = Date.now();

  for (const rule of stageRules) {
    const wantsTask =
      rule.action_type === 'create_task' || rule.action_type === 'notify_and_create_task';
    const targetUid = resolveAssigneeForRule(rule, nextData.owner_id || access.uid, profiles);
    const bucket = cooldownBucket(nowMs, Number(rule.cooldown_hours ?? 1));
    const dedupeKey = `${rule.id}__opp_${oppId}_${nextData.stage}_${nextData.outcome_status}__${bucket}`;
    const alertId = buildDeterministicAlertId(dedupeKey);
    const severity =
      nextData.outcome_status === 'Ganada'
        ? 'info'
        : nextData.outcome_status === 'Perdida'
          ? 'urgent'
          : 'warning';

    await executeAutomationCandidate(access, {
      alertId,
      dedupeKey,
      rule,
      triggerType: 'opportunity_stage_change',
      title: `Oportunidad en "${nextData.stage}": ${nextData.title}`,
      message: `${entityLabel} cambió de "${prevData.stage || 'Inicial'}" a "${nextData.stage}" (${nextData.outcome_status}).`,
      severity,
      entityKind: 'opportunity',
      entityId: oppId,
      entityName: entityLabel,
      brandId: nextData.brand_id,
      investorId: nextData.investor_id,
      opportunityId: oppId,
      targetUid,
      createFollowUpTask: wantsTask,
      actionTaken: wantsTask
        ? `Cambio a ${nextData.stage} notificado + tarea creada`
        : `Alerta de cambio de estado (${nextData.stage})`,
    });
  }
}

async function fireNewLeadAssignmentHook(
  access: CrmSessionAccess,
  investorId: string,
  normalized: { name: string; status: string },
): Promise<void> {
  const [rules, profiles] = await Promise.all([
    listCollectionRaw('automation_rules', access.email, access.organizationId),
    listTable('profiles', access),
  ]);

  const assignRules = rules.filter(
    (r) =>
      r.enabled &&
      r.trigger_type === 'lead_assignment' &&
      (!r.target_stage || r.target_stage === normalized.status),
  );
  if (assignRules.length === 0) return;

  const rule = assignRules[0];
  const targetUid = resolveAssigneeForRule(rule, null, profiles);
  if (!targetUid) return;

  const wantsTask =
    rule.action_type === 'create_task' || rule.action_type === 'notify_and_create_task';
  const dedupeKey = `${rule.id}__assign_inv_${investorId}`;
  const alertId = buildDeterministicAlertId(dedupeKey);

  await executeAutomationCandidate(access, {
    alertId,
    dedupeKey,
    rule,
    triggerType: 'lead_assignment',
    title: `Lead asignado automáticamente: ${normalized.name}`,
    message: `Nuevo lead ingresado (${normalized.status}) asignado por la regla "${rule.name}".`,
    severity: 'info',
    entityKind: 'investor',
    entityId: investorId,
    entityName: normalized.name,
    brandId: null,
    investorId,
    opportunityId: null,
    targetUid,
    assignInvestorId: investorId,
    createFollowUpTask: wantsTask,
    actionTaken: wantsTask ? 'Asesor asignado + tarea inicial' : 'Asesor asignado automáticamente',
  });
}

export async function fireNewMessageAutomationHook(
  access: CrmSessionAccess,
  msg: RecordData,
  brands: RecordData[],
  investors: RecordData[],
  profiles: RecordData[],
  rules: RecordData[],
  existingAlerts: RecordData[],
): Promise<void> {
  if (msg.direction !== 'received') return;
  const matchingRules = rules.filter(
    (r) =>
      r.enabled &&
      r.trigger_type === 'new_message' &&
      (!r.target_channel || r.target_channel === 'all' || r.target_channel === msg.channel),
  );
  if (matchingRules.length === 0) return;

  const brand = msg.brand_id ? brands.find((b) => b.id === msg.brand_id) : null;
  const inv = msg.investor_id ? investors.find((i) => i.id === msg.investor_id) : null;
  const who = brand?.name || inv?.name || msg.sender_account || 'Contacto';
  const channelLabel =
    msg.channel === 'whatsapp'
      ? 'WhatsApp'
      : msg.channel === 'instagram'
        ? 'Instagram'
        : 'Email';

  for (const rule of matchingRules) {
    const dedupeKey = `${rule.id}__msg_${msg.id}`;
    const alertId = buildDeterministicAlertId(dedupeKey);
    if (existingAlerts.some((a) => a.id === alertId || a.dedupe_key === dedupeKey)) continue;

    const wantsTask =
      rule.action_type === 'create_task' || rule.action_type === 'notify_and_create_task';
    const targetUid = resolveAssigneeForRule(rule, inv?.advisor_id || null, profiles);

    await executeAutomationCandidate(access, {
      alertId,
      dedupeKey,
      rule,
      triggerType: 'new_message',
      title: `Nuevo ${channelLabel} de ${who}`,
      message: (msg.content ?? msg.subject ?? 'Mensaje entrante registrado en el CRM').slice(0, 240),
      severity: 'info',
      entityKind: msg.conversation_id ? 'conversation' : msg.brand_id ? 'brand' : 'investor',
      entityId: msg.conversation_id || msg.brand_id || msg.investor_id || msg.id,
      entityName: who,
      brandId: msg.brand_id ?? null,
      investorId: msg.investor_id ?? null,
      opportunityId: null,
      targetUid,
      createFollowUpTask: wantsTask,
      actionTaken: wantsTask
        ? `Mensaje ${channelLabel} registrado + tarea creada`
        : `Alerta de nuevo mensaje (${channelLabel})`,
    });
  }
}

// --- Programmable Backups & Integrity Runs (Etapa 6) ---

export function computeNextBackupDueAt(params: {
  enabled: boolean;
  frequency: BackupFrequency;
  hourUtc: number;
  dayOfWeek?: number | null;
  dayOfMonth?: number | null;
  fromDate?: Date;
}): string | null {
  if (!params.enabled) return null;
  const base = params.fromDate ? new Date(params.fromDate.getTime()) : new Date();
  const hour = Math.max(0, Math.min(23, Math.round(params.hourUtc || 9)));

  const next = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), hour, 0, 0, 0));
  if (params.frequency === 'daily') {
    if (next.getTime() <= base.getTime()) {
      next.setUTCDate(next.getUTCDate() + 1);
    }
    return next.toISOString();
  }

  if (params.frequency === 'weekly') {
    const targetDow = Math.max(0, Math.min(6, Math.round(params.dayOfWeek ?? 1)));
    const diff = (targetDow - next.getUTCDay() + 7) % 7;
    next.setUTCDate(next.getUTCDate() + diff);
    if (next.getTime() <= base.getTime()) {
      next.setUTCDate(next.getUTCDate() + 7);
    }
    return next.toISOString();
  }

  // monthly (days 1..28)
  const targetDom = Math.max(1, Math.min(28, Math.round(params.dayOfMonth ?? 1)));
  next.setUTCDate(targetDom);
  if (next.getTime() <= base.getTime()) {
    next.setUTCMonth(next.getUTCMonth() + 1);
    next.setUTCDate(targetDom);
  }
  return next.toISOString();
}

export async function saveBackupSchedule(
  access: CrmSessionAccess,
  payload: {
    enabled: boolean;
    frequency: BackupFrequency;
    hour_utc: number;
    day_of_week?: number | null;
    day_of_month?: number | null;
    include_attachments: boolean;
    include_documents: boolean;
    auto_download: boolean;
    retention_days: number;
  },
): Promise<void> {
  if (!access.isAdmin) {
    throw new Error('Solo una cuenta administradora puede configurar los respaldos programados.');
  }

  const scheduleId =
    access.organizationId === DEFAULT_ORGANIZATION_ID
      ? 'workspace'
      : `${access.organizationId}__workspace`;
  const ref = doc(db, 'backup_schedules', scheduleId);
  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  const memberEmails = await fetchMemberEmails(access.email, access.organizationId);

  const frequency: BackupFrequency =
    payload.frequency === 'daily' || payload.frequency === 'monthly' ? payload.frequency : 'weekly';
  const hourUtc = Math.max(0, Math.min(23, Math.round(Number(payload.hour_utc) || 0)));
  const dayOfWeek =
    payload.day_of_week === null || payload.day_of_week === undefined
      ? 1
      : Math.max(0, Math.min(6, Math.round(Number(payload.day_of_week))));
  const dayOfMonth =
    payload.day_of_month === null || payload.day_of_month === undefined
      ? 1
      : Math.max(1, Math.min(28, Math.round(Number(payload.day_of_month))));

  const nextDueAt = computeNextBackupDueAt({
    enabled: Boolean(payload.enabled),
    frequency,
    hourUtc,
    dayOfWeek,
    dayOfMonth,
  });

  const normalized = {
    enabled: Boolean(payload.enabled),
    frequency,
    hour_utc: hourUtc,
    day_of_week: frequency === 'weekly' ? dayOfWeek : null,
    day_of_month: frequency === 'monthly' ? dayOfMonth : null,
    include_attachments: Boolean(payload.include_attachments),
    include_documents: Boolean(payload.include_documents),
    auto_download: Boolean(payload.auto_download),
    retention_days: Math.max(1, Math.min(3650, Math.round(Number(payload.retention_days) || 90))),
    last_run_at: prevData?.last_run_at ?? null,
    last_run_by: prevData?.last_run_by ?? null,
    next_due_at: nextDueAt,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!prevSnap.exists()) {
    try {
      await setDoc(ref, {
        id: scheduleId,
        organization_id: access.organizationId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `backup_schedules/${scheduleId}`);
    }
    await writeAuditLog(access, 'backup_schedules', scheduleId, 'INSERT', null, { id: scheduleId, ...normalized });
    return;
  }

  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `backup_schedules/${scheduleId}`);
  }
  await writeAuditLog(access, 'backup_schedules', scheduleId, 'UPDATE', prevData, { id: scheduleId, ...normalized });
}

export async function markBackupScheduleExecuted(
  access: CrmSessionAccess,
  schedule: RecordData,
): Promise<void> {
  if (!access.isAdmin || !schedule?.id) return;
  const freq =
    schedule.frequency === 'daily' || schedule.frequency === 'monthly'
      ? (schedule.frequency as BackupFrequency)
      : 'weekly';
  const nextDueAt = computeNextBackupDueAt({
    enabled: Boolean(schedule.enabled),
    frequency: freq,
    hourUtc: Number(schedule.hour_utc ?? 9),
    dayOfWeek: schedule.day_of_week !== undefined ? Number(schedule.day_of_week) : 1,
    dayOfMonth: schedule.day_of_month !== undefined ? Number(schedule.day_of_month) : 1,
  });
  try {
    await updateDoc(doc(db, 'backup_schedules', schedule.id), {
      last_run_at: new Date().toISOString(),
      last_run_by: access.email,
      next_due_at: nextDueAt,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch {
    // non-fatal schedule timestamp update
  }
}

export async function recordBackupRun(
  access: CrmSessionAccess,
  params: {
    triggerMode: BackupTriggerMode;
    format: 'zip' | 'json';
    scopeSummary: string;
    totalRecords: number;
    fileSizeBytes: number;
    checksumSha256: string;
    collectionsIncluded: string[];
  },
): Promise<string> {
  const runId = generateId();
  const memberEmails =
    access.memberEmails.length > 0
      ? access.memberEmails
      : await fetchMemberEmails(access.email, access.organizationId);

  try {
    await setDoc(doc(db, 'backup_runs', runId), {
      id: runId,
      organization_id: access.organizationId,
      trigger_mode: params.triggerMode,
      format: params.format,
      scope_summary: params.scopeSummary.slice(0, 300) || 'Respaldo completo BELIRA',
      total_records: Math.max(0, Math.round(params.totalRecords)),
      file_size_bytes: Math.max(0, Math.round(params.fileSizeBytes)),
      checksum_sha256: (params.checksumSha256 || '').slice(0, 128),
      collections_included: params.collectionsIncluded.slice(0, 40),
      actor_id: access.uid,
      actor_email: access.email,
      actor_name: (access.displayName || access.email).slice(0, 120),
      member_emails: memberEmails,
      occurred_at: serverTimestamp(),
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `backup_runs/${runId}`);
  }
  return runId;
}

// --- Multi-Tenant SaaS Organizations & Non-Destructive Migration (Etapa 7) ---

export async function createOrganization(
  access: CrmSessionAccess,
  params: {
    name: string;
    sector?: string;
    plan?: OrganizationPlan;
    timezone?: string;
  },
): Promise<string> {
  const name = params.name.trim().slice(0, 120);
  if (!name) throw new Error('Indicá el nombre de la empresa o espacio de trabajo.');

  const slugBase = slugifyOrganizationName(name);
  const shortCode = generateId().slice(0, 6);
  const slug = `${slugBase}-${shortCode}`.slice(0, 80);
  const orgId = `org_${slugBase.replace(/-/g, '_').slice(0, 32)}_${shortCode}`;
  const plan: OrganizationPlan =
    params.plan === 'starter' || params.plan === 'enterprise' ? params.plan : 'pro';
  const maxUsers = organizationPlanDefaultLimits[plan];
  const timezone =
    params.timezone?.trim().slice(0, 64) || 'America/Argentina/Buenos_Aires';
  const ownerEmail = access.email.trim().toLowerCase();
  const memberEmails = [ownerEmail];

  try {
    await setDoc(doc(db, 'organizations', orgId), {
      id: orgId,
      name,
      slug,
      sector: (params.sector ?? '').trim().slice(0, 120),
      plan,
      status: 'active',
      timezone,
      owner_uid: access.uid,
      owner_email: ownerEmail,
      max_users: maxUsers,
      member_emails: memberEmails,
      created_by: access.uid,
      updated_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `organizations/${orgId}`);
  }

  const memId = `${orgId}__${emailToKey(ownerEmail)}`;
  try {
    await setDoc(doc(db, 'memberships', memId), {
      id: memId,
      organization_id: orgId,
      email: ownerEmail,
      uid: access.uid,
      display_name: access.displayName.trim().slice(0, 120) || ownerEmail.split('@')[0],
      role: 'owner',
      active: true,
      invited_by: access.uid,
      member_emails: memberEmails,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `memberships/${memId}`);
  }

  await seedDefaultOrgResources(orgId, access.uid, ownerEmail, memberEmails);
  return orgId;
}

export async function updateOrganizationSettings(
  access: CrmSessionAccess,
  orgId: string,
  params: {
    name: string;
    sector?: string;
    plan?: OrganizationPlan;
    status?: OrganizationStatus;
    timezone?: string;
    max_users?: number;
  },
): Promise<void> {
  if (!access.isAdmin && !access.isSuperAdmin) {
    throw new Error('Solo la propietaria o una cuenta administradora puede editar el espacio.');
  }
  const name = params.name.trim().slice(0, 120);
  if (!name) throw new Error('Indicá un nombre válido para el espacio de trabajo.');
  const plan: OrganizationPlan =
    params.plan === 'starter' || params.plan === 'enterprise' ? params.plan : 'pro';
  const status: OrganizationStatus = params.status === 'suspended' ? 'suspended' : 'active';
  const maxUsers = Math.max(
    1,
    Math.min(500, Math.round(Number(params.max_users ?? organizationPlanDefaultLimits[plan]))),
  );

  try {
    await updateDoc(doc(db, 'organizations', orgId), {
      name,
      sector: (params.sector ?? '').trim().slice(0, 120),
      plan,
      status: orgId === DEFAULT_ORGANIZATION_ID ? 'active' : status,
      timezone: params.timezone?.trim().slice(0, 64) || 'America/Argentina/Buenos_Aires',
      max_users: maxUsers,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `organizations/${orgId}`);
  }
}

export async function upsertOrganizationMember(
  access: CrmSessionAccess,
  params: {
    organizationId: string;
    email: string;
    displayName: string;
    role: MembershipRole;
    active: boolean;
  },
): Promise<void> {
  if (!access.isAdmin && !access.isSuperAdmin) {
    throw new Error('Solo la propietaria o una cuenta administradora puede gestionar miembros.');
  }
  const email = params.email.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new Error('Ingresá un correo electrónico válido.');
  }
  const displayName = (params.displayName.trim() || email.split('@')[0]).slice(0, 120);
  const orgId = params.organizationId || access.organizationId;

  if (orgId === DEFAULT_ORGANIZATION_ID) {
    const legacyRole: UserRole = params.role === 'invitado' ? 'invitado' : 'admin';
    await upsertAuthorizedAccount(access, {
      email,
      displayName,
      role: legacyRole,
      active: params.active,
    });
    return;
  }

  const key = emailToKey(email);
  const memId = `${orgId}__${key}`;
  const memRef = doc(db, 'memberships', memId);
  const existing = await getDoc(memRef);
  const currentMembers = await fetchMemberEmails(access.email, orgId);
  const nextMembers = Array.from(
    new Set([
      ...currentMembers.filter((m) => params.active || m !== email),
      ...(params.active ? [email] : []),
    ]),
  ).slice(0, 30);

  if (!existing.exists()) {
    const safeRole: MembershipRole =
      params.role === 'owner' && !access.isSuperAdmin ? 'admin' : params.role;
    try {
      await setDoc(memRef, {
        id: memId,
        organization_id: orgId,
        email,
        uid: email === access.email.toLowerCase() ? access.uid : null,
        display_name: displayName,
        role: safeRole,
        active: params.active,
        invited_by: access.uid,
        member_emails: nextMembers,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `memberships/${memId}`);
    }
  } else {
    const existingData = existing.data();
    const isExistingOwner = existingData.role === 'owner';
    if (isExistingOwner && (!params.active || params.role !== 'owner') && !access.isSuperAdmin) {
      throw new Error('La cuenta propietaria del espacio no puede perder su rol ni desactivarse.');
    }
    const nextRole: MembershipRole = isExistingOwner
      ? 'owner'
      : params.role === 'owner' && !access.isSuperAdmin
        ? 'admin'
        : params.role;
    try {
      await updateDoc(memRef, {
        display_name: displayName,
        role: nextRole,
        active: params.active,
        member_emails: nextMembers,
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `memberships/${memId}`);
    }
  }

  await syncWorkspaceMemberEmails(access, orgId);
}

export async function removeOrganizationMember(
  access: CrmSessionAccess,
  membership: RecordData,
): Promise<void> {
  if (!access.isAdmin && !access.isSuperAdmin) {
    throw new Error('Solo una cuenta administradora puede revocar miembros.');
  }
  const orgId = String(membership.organization_id || access.organizationId);
  if (isBootstrapAdminEmail(membership.email) && orgId === DEFAULT_ORGANIZATION_ID) {
    throw new Error('La cuenta administradora principal no se puede eliminar.');
  }
  if (membership.role === 'owner' && !access.isSuperAdmin) {
    throw new Error('La cuenta propietaria del espacio no puede eliminarse.');
  }

  try {
    await deleteDoc(doc(db, 'memberships', membership.id));
    if (orgId === DEFAULT_ORGANIZATION_ID && typeof membership.email === 'string') {
      await deleteDoc(doc(db, 'authorized_users', emailToKey(membership.email))).catch(
        () => undefined,
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `memberships/${membership.id}`);
  }

  await syncWorkspaceMemberEmails(access, orgId);
}

const MIGRATABLE_COLLECTIONS: ReadonlyArray<{
  name: string;
  label: string;
  hasUpdatedBy: boolean;
}> = [
  { name: 'stages', label: 'Etapas de pipeline', hasUpdatedBy: false },
  { name: 'brands', label: 'Marcas', hasUpdatedBy: true },
  { name: 'investors', label: 'Leads / Inversores', hasUpdatedBy: true },
  { name: 'brand_investors', label: 'Vínculos marca-lead', hasUpdatedBy: false },
  { name: 'contacts', label: 'Contactos', hasUpdatedBy: true },
  { name: 'conversations', label: 'Conversaciones', hasUpdatedBy: true },
  { name: 'messages', label: 'Mensajes', hasUpdatedBy: true },
  { name: 'message_attachments', label: 'Adjuntos de mensajes', hasUpdatedBy: false },
  { name: 'notes', label: 'Notas', hasUpdatedBy: true },
  { name: 'tasks', label: 'Tareas', hasUpdatedBy: true },
  { name: 'opportunities', label: 'Oportunidades', hasUpdatedBy: true },
  { name: 'calls', label: 'Llamadas', hasUpdatedBy: true },
  { name: 'meetings', label: 'Reuniones', hasUpdatedBy: true },
  { name: 'document_folders', label: 'Carpetas documentales', hasUpdatedBy: true },
  { name: 'documents', label: 'Documentos', hasUpdatedBy: true },
  { name: 'document_versions', label: 'Versiones de documentos', hasUpdatedBy: false },
  { name: 'document_chunks', label: 'Fragmentos documentales', hasUpdatedBy: false },
  { name: 'automation_rules', label: 'Reglas de automatización', hasUpdatedBy: true },
  { name: 'automation_alerts', label: 'Alertas de automatización', hasUpdatedBy: true },
  { name: 'backup_schedules', label: 'Políticas de respaldo', hasUpdatedBy: true },
];

export interface LegacyCollectionStat {
  collection: string;
  label: string;
  total: number;
  stamped: number;
  pending: number;
}

export interface LegacyMigrationReport {
  total: number;
  stamped: number;
  pending: number;
  byCollection: LegacyCollectionStat[];
}

export async function getLegacyMigrationStats(
  access: CrmSessionAccess,
): Promise<LegacyMigrationReport> {
  const byCollection: LegacyCollectionStat[] = [];
  let total = 0;
  let stamped = 0;
  let pending = 0;

  for (const col of MIGRATABLE_COLLECTIONS) {
    try {
      const rows = await listCollectionRaw(col.name, access.email);
      let colPending = 0;
      let colStamped = 0;
      rows.forEach((r) => {
        if (typeof r.organization_id === 'string' && r.organization_id.trim()) {
          colStamped++;
        } else {
          colPending++;
        }
      });
      total += rows.length;
      stamped += colStamped;
      pending += colPending;
      if (rows.length > 0 || colPending > 0) {
        byCollection.push({
          collection: col.name,
          label: col.label,
          total: rows.length,
          stamped: colStamped,
          pending: colPending,
        });
      }
    } catch {
      // Skip collections inaccessible to caller
    }
  }

  return { total, stamped, pending, byCollection };
}

export async function migrateLegacyDataToOrganization(
  access: CrmSessionAccess,
  onProgress?: (status: { collection: string; migrated: number }) => void,
): Promise<{ migrated: number; skippedErrors: number; details: Record<string, number> }> {
  if (!access.isAdmin && !access.isSuperAdmin) {
    throw new Error('Solo una cuenta administradora puede ejecutar la migración multi-tenant.');
  }

  let migrated = 0;
  let skippedErrors = 0;
  const details: Record<string, number> = {};

  for (const col of MIGRATABLE_COLLECTIONS) {
    let rows: RecordData[] = [];
    try {
      rows = await listCollectionRaw(col.name, access.email);
    } catch {
      continue;
    }

    const pendingRows = rows.filter(
      (r) => !(typeof r.organization_id === 'string' && r.organization_id.trim()),
    );
    if (pendingRows.length === 0) continue;

    let colCount = 0;
    for (let i = 0; i < pendingRows.length; i += 150) {
      const chunk = pendingRows.slice(i, i + 150);
      const batch = writeBatch(db);
      chunk.forEach((r) => {
        batch.update(doc(db, col.name, r.id), {
          organization_id: DEFAULT_ORGANIZATION_ID,
          ...(col.hasUpdatedBy ? { updated_by: access.uid } : {}),
          updated_at: serverTimestamp(),
        });
      });

      try {
        await batch.commit();
        colCount += chunk.length;
        migrated += chunk.length;
      } catch {
        // Fallback per-doc so an isolated orphan reference never aborts valid docs
        for (const r of chunk) {
          try {
            await updateDoc(doc(db, col.name, r.id), {
              organization_id: DEFAULT_ORGANIZATION_ID,
              ...(col.hasUpdatedBy ? { updated_by: access.uid } : {}),
              updated_at: serverTimestamp(),
            });
            colCount++;
            migrated++;
          } catch {
            skippedErrors++;
          }
        }
      }
      onProgress?.({ collection: col.label, migrated });
    }

    if (colCount > 0) {
      details[col.name] = colCount;
    }
  }

  if (migrated > 0) {
    await writeAuditLog(access, 'organizations', DEFAULT_ORGANIZATION_ID, 'UPDATE', null, {
      legacy_migration_completed: true,
      migrated_records: migrated,
      skipped_errors: skippedErrors,
      details,
    });
  }

  return { migrated, skippedErrors, details };
}



