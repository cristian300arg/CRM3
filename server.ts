import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const BOOTSTRAP_ADMIN_EMAILS = new Set([
  'gbeliera.fqc@gmail.com',
  'cristian@300argentina.com',
]);
const DEFAULT_ORGANIZATION_ID = 'org_300_argentina';

function sanitizeOrgId(raw: unknown): string {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (val && /^[a-zA-Z0-9_-]{1,128}$/.test(val)) {
    return val;
  }
  return DEFAULT_ORGANIZATION_ID;
}

function extractRequestedOrgId(req: Request): string {
  const headerVal = req.headers['x-organization-id'];
  const queryVal = req.query.organizationId;
  const bodyVal =
    req.body && typeof req.body === 'object'
      ? (req.body as Record<string, unknown>).organizationId
      : undefined;
  return sanitizeOrgId(headerVal ?? queryVal ?? bodyVal);
}

function recordMatchesOrg(item: Record<string, unknown>, orgId: string): boolean {
  const raw = typeof item.organization_id === 'string' ? item.organization_id.trim() : '';
  return (raw || DEFAULT_ORGANIZATION_ID) === orgId;
}

interface FirebaseAppletConfig {
  apiKey: string;
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();

export interface WebhookAttachment {
  fileName: string;
  mimeType: string;
  mediaKind: 'image' | 'audio' | 'video' | 'file';
  externalUrl: string | null;
}

export interface IncomingWebhookMessage {
  id: string;
  externalId: string;
  organizationId?: string;
  channel: 'whatsapp' | 'instagram';
  direction?: 'received' | 'sent';
  senderAccount: string;
  senderName: string;
  content: string;
  occurredAt: string;
  mediaKind: 'text' | 'image' | 'audio' | 'video' | 'file';
  attachments: WebhookAttachment[];
}

export type WhatsAppDeliveryStatus = 'sent' | 'delivered' | 'read' | 'failed';

export interface IncomingWebhookStatus {
  id: string;
  rawId: string;
  externalId: string;
  organizationId?: string;
  channel: 'whatsapp';
  recipientId: string;
  status: WhatsAppDeliveryStatus;
  errorMessage: string | null;
  occurredAt: string;
}

export interface WhatsAppTemplateComponent {
  type: string;
  text?: string;
  format?: string;
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  components: WhatsAppTemplateComponent[];
}

interface MetaOAuthSession {
  connectedAt: string;
  connectedByEmail: string;
  instagramAccessToken: string | null;
  instagramPageId: string | null;
  instagramBusinessId: string | null;
  instagramUsername: string | null;
  whatsappAccessToken: string | null;
  whatsappPhoneNumberId: string | null;
  whatsappBusinessAccountId: string | null;
  whatsappDisplayNumber: string | null;
}

const metaOAuthStates = new Map<
  string,
  { uid: string; email: string; organizationId: string; redirectUri: string; expiresAt: number }
>();
const metaOAuthSessionsByOrg = new Map<string, MetaOAuthSession>();

function getMetaOAuthSession(orgId = DEFAULT_ORGANIZATION_ID): MetaOAuthSession | null {
  return metaOAuthSessionsByOrg.get(sanitizeOrgId(orgId)) ?? null;
}

function getMetaAppBaseUrl(req?: Request): string {
  const raw = (process.env.APP_URL ?? '').trim();
  if (raw) return raw.replace(/\/+$/, '');
  if (req) {
    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
    const forwardedHost = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim();
    const host = forwardedHost || req.get('host') || '';
    if (host) {
      const proto = forwardedProto || req.protocol || 'https';
      return `${proto}://${host}`.replace(/\/+$/, '');
    }
  }
  return `http://localhost:${PORT}`;
}

function getActiveWhatsAppCreds(orgId = DEFAULT_ORGANIZATION_ID) {
  const cleanOrgId = sanitizeOrgId(orgId);
  const envToken = (process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim();
  const envPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
  const envWabaId = (process.env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '').trim() || null;
  if (cleanOrgId === DEFAULT_ORGANIZATION_ID && envToken && envPhoneId) {
    return {
      token: envToken,
      phoneId: envPhoneId,
      wabaId: envWabaId,
      displayNumber: null as string | null,
      source: 'env' as const,
    };
  }
  const oauthSession = getMetaOAuthSession(cleanOrgId);
  if (oauthSession?.whatsappAccessToken && oauthSession.whatsappPhoneNumberId) {
    return {
      token: oauthSession.whatsappAccessToken,
      phoneId: oauthSession.whatsappPhoneNumberId,
      wabaId: oauthSession.whatsappBusinessAccountId || (cleanOrgId === DEFAULT_ORGANIZATION_ID ? envWabaId : null),
      displayNumber: oauthSession.whatsappDisplayNumber,
      source: 'oauth' as const,
    };
  }
  return null;
}

let cachedWaWaba: { cacheKey: string; wabaId: string; expiresAt: number } | null = null;

async function resolveWhatsAppWabaId(
  token: string,
  phoneId: string,
  presetWabaId: string | null,
): Promise<string | null> {
  if (presetWabaId) return presetWabaId;
  const cacheKey = crypto.createHash('sha256').update(`${phoneId}:${token}`).digest('hex');
  if (cachedWaWaba && cachedWaWaba.cacheKey === cacheKey && cachedWaWaba.expiresAt > Date.now()) {
    return cachedWaWaba.wabaId;
  }

  try {
    const bizRes = await fetch(
      'https://graph.facebook.com/v21.0/me/businesses?fields=owned_whatsapp_business_accounts{id,phone_numbers{id}}',
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (bizRes.ok) {
      const bizData = (await bizRes.json()) as {
        data?: Array<{
          owned_whatsapp_business_accounts?: {
            data?: Array<{
              id?: string;
              phone_numbers?: { data?: Array<{ id?: string }> };
            }>;
          };
        }>;
      };
      for (const biz of bizData.data ?? []) {
        for (const waba of biz.owned_whatsapp_business_accounts?.data ?? []) {
          if (waba.id && (waba.phone_numbers?.data ?? []).some((n) => n.id === phoneId)) {
            cachedWaWaba = { cacheKey, wabaId: waba.id, expiresAt: Date.now() + 5 * 60 * 1000 };
            return waba.id;
          }
        }
      }
    }
  } catch {
    // ignore Graph lookup fallback errors
  }

  return null;
}

function getActiveInstagramCreds(orgId = DEFAULT_ORGANIZATION_ID) {
  const cleanOrgId = sanitizeOrgId(orgId);
  const envToken = (process.env.INSTAGRAM_ACCESS_TOKEN ?? '').trim();
  const envPageId = (process.env.INSTAGRAM_PAGE_ID ?? '').trim();
  if (cleanOrgId === DEFAULT_ORGANIZATION_ID && envToken && envPageId) {
    return {
      token: envToken,
      pageId: envPageId,
      businessId: envPageId.startsWith('1784') ? envPageId : (null as string | null),
      username: null as string | null,
      source: 'env' as const,
    };
  }
  const oauthSession = getMetaOAuthSession(cleanOrgId);
  if (oauthSession?.instagramAccessToken && oauthSession.instagramPageId) {
    return {
      token: oauthSession.instagramAccessToken,
      pageId: oauthSession.instagramPageId,
      businessId: oauthSession.instagramBusinessId,
      username: oauthSession.instagramUsername,
      source: 'oauth' as const,
    };
  }
  return null;
}

interface ResolvedInstagramCreds {
  token: string;
  pageId: string;
  businessId: string | null;
  username: string | null;
  apiHost: 'facebook' | 'instagram';
}

const cachedResolvedIgByOrg = new Map<
  string,
  {
    cacheKey: string;
    expiresAt: number;
    creds: ResolvedInstagramCreds;
  }
>();

async function resolveInstagramCredentials(
  orgId = DEFAULT_ORGANIZATION_ID,
): Promise<ResolvedInstagramCreds | null> {
  const cleanOrgId = sanitizeOrgId(orgId);
  const base = getActiveInstagramCreds(cleanOrgId);
  if (!base) return null;
  if (base.source === 'oauth') {
    return {
      token: base.token,
      pageId: base.pageId,
      businessId: base.businessId,
      username: base.username,
      apiHost: 'facebook',
    };
  }

  const keyHash = crypto
    .createHash('sha256')
    .update(`${cleanOrgId}:${base.pageId}:${base.token}`)
    .digest('hex');
  const cachedResolvedIg = cachedResolvedIgByOrg.get(cleanOrgId);
  if (cachedResolvedIg && cachedResolvedIg.cacheKey === keyHash && cachedResolvedIg.expiresAt > Date.now()) {
    return cachedResolvedIg.creds;
  }

  let resolved: ResolvedInstagramCreds = {
    token: base.token,
    pageId: base.pageId,
    businessId: base.businessId,
    username: base.username,
    apiHost: 'facebook',
  };

  if (base.pageId.startsWith('1784')) {
    // 1784... is an Instagram Business User ID; resolve the linked Facebook Page ID & Page Token when available
    try {
      const accountsRes = await fetch(
        'https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}',
        { headers: { Authorization: `Bearer ${base.token}` } },
      );
      if (accountsRes.ok) {
        const json = (await accountsRes.json()) as {
          data?: Array<{
            id?: string;
            access_token?: string;
            instagram_business_account?: { id?: string; username?: string };
          }>;
        };
        const pages = json.data ?? [];
        const exact = pages.find((p) => p.instagram_business_account?.id === base.pageId);
        const fallback = pages.find((p) => p.instagram_business_account?.id) ?? pages[0];
        const chosen = exact ?? fallback;
        if (chosen?.id) {
          resolved = {
            token: chosen.access_token || base.token,
            pageId: chosen.id,
            businessId: chosen.instagram_business_account?.id ?? base.pageId,
            username: chosen.instagram_business_account?.username ?? null,
            apiHost: 'facebook',
          };
        } else {
          resolved = {
            token: base.token,
            pageId: 'me',
            businessId: base.pageId,
            username: null,
            apiHost: 'instagram',
          };
        }
      } else {
        resolved = {
          token: base.token,
          pageId: 'me',
          businessId: base.pageId,
          username: null,
          apiHost: 'instagram',
        };
      }
    } catch {
      resolved = {
        token: base.token,
        pageId: 'me',
        businessId: base.pageId,
        username: null,
        apiHost: 'instagram',
      };
    }
  }

  cachedResolvedIgByOrg.set(cleanOrgId, {
    cacheKey: keyHash,
    expiresAt: Date.now() + 5 * 60 * 1000,
    creds: resolved,
  });
  return resolved;
}

interface VerifiedSession {
  uid: string;
  email: string;
  expiresAt: number;
}

interface AuthedRequest extends Request {
  crmUser?: { uid: string; email: string; idToken: string };
  organizationId?: string;
  orgRole?: string;
  isSuperAdmin?: boolean;
  rawBody?: Buffer;
}

interface CachedMembership {
  authorized: boolean;
  role: string;
  isSuperAdmin: boolean;
  expiresAt: number;
}

const tokenCache = new Map<string, VerifiedSession>();
const membershipCache = new Map<string, CachedMembership>();
const pendingWebhookMessages: IncomingWebhookMessage[] = [];
const pendingWebhookStatuses: IncomingWebhookStatus[] = [];
const sseClients = new Map<Response, string>();
const MAX_SSE_CLIENTS = 100;
const STATUS_RANK: Record<WhatsAppDeliveryStatus, number> = {
  sent: 1,
  delivered: 2,
  read: 3,
  failed: 4,
};

function emailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function verifyFirebaseToken(idToken: string): Promise<{ uid: string; email: string } | null> {
  if (!idToken || idToken.length > 8192) return null;
  const cacheKey = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { uid: cached.uid, email: cached.email };
  }

  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  );
  if (!lookupRes.ok) return null;

  const lookupData = (await lookupRes.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };
  const user = lookupData.users?.[0];
  const email = user?.email?.trim().toLowerCase() ?? '';
  if (!user?.localId || !email || !user.emailVerified) {
    return null;
  }

  if (tokenCache.size > 200) {
    tokenCache.clear();
  }
  tokenCache.set(cacheKey, {
    uid: user.localId,
    email,
    expiresAt: Date.now() + 45_000,
  });

  return { uid: user.localId, email };
}

async function resolveTenantMembership(
  uid: string,
  email: string,
  idToken: string,
  orgId: string,
): Promise<{ authorized: boolean; role: string; isSuperAdmin: boolean }> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanOrgId = sanitizeOrgId(orgId);
  const memCacheKey = `${uid}:${cleanOrgId}`;
  const cached = membershipCache.get(memCacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { authorized: cached.authorized, role: cached.role, isSuperAdmin: cached.isSuperAdmin };
  }

  const isBootAdmin = BOOTSTRAP_ADMIN_EMAILS.has(cleanEmail);
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const key = emailToKey(cleanEmail);
  let authorized = false;
  let role = isBootAdmin
    ? cleanEmail === 'gbeliera.fqc@gmail.com'
      ? 'owner'
      : 'admin'
    : 'invitado';

  const memId = `${cleanOrgId}__${key}`;
  const memUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/memberships/${encodeURIComponent(memId)}`;
  try {
    const memRes = await fetch(memUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (memRes.ok) {
      const memDoc = (await memRes.json()) as {
        fields?: { active?: { booleanValue?: boolean }; role?: { stringValue?: string } };
      };
      if (memDoc.fields?.active?.booleanValue === true) {
        authorized = true;
        role = memDoc.fields?.role?.stringValue || role;
      }
    }
  } catch {
    // fallback below
  }

  if (!authorized && cleanOrgId === DEFAULT_ORGANIZATION_ID && !isBootAdmin) {
    const legacyUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/authorized_users/${encodeURIComponent(key)}`;
    try {
      const authRes = await fetch(legacyUrl, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (authRes.ok) {
        const authDoc = (await authRes.json()) as {
          fields?: { active?: { booleanValue?: boolean }; role?: { stringValue?: string } };
        };
        if (authDoc.fields?.active?.booleanValue === true) {
          authorized = true;
          role = authDoc.fields?.role?.stringValue || 'invitado';
        }
      }
    } catch {
      // unauthorized
    }
  }

  if (isBootAdmin) {
    authorized = true;
  }

  if (membershipCache.size > 300) {
    membershipCache.clear();
  }
  membershipCache.set(memCacheKey, {
    authorized,
    role,
    isSuperAdmin: isBootAdmin,
    expiresAt: Date.now() + 30_000,
  });

  return { authorized, role, isSuperAdmin: isBootAdmin };
}

async function requireCrmUser(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) {
    res.status(401).json({ error: 'Sesión no autenticada.' });
    return;
  }
  const idToken = match[1].trim();
  try {
    const verified = await verifyFirebaseToken(idToken);
    if (!verified) {
      res.status(401).json({ error: 'Sesión inválida o vencida.' });
      return;
    }
    const orgId = extractRequestedOrgId(req);
    const membership = await resolveTenantMembership(verified.uid, verified.email, idToken, orgId);
    if (!membership.authorized) {
      res.status(403).json({ error: 'No pertenecés a este espacio de trabajo o tu acceso fue revocado.' });
      return;
    }
    req.crmUser = { ...verified, idToken };
    req.organizationId = orgId;
    req.orgRole = membership.role;
    req.isSuperAdmin = membership.isSuperAdmin;
    next();
  } catch {
    res.status(401).json({ error: 'No se pudo validar la sesión.' });
  }
}

function enqueueIncomingMessage(msg: IncomingWebhookMessage, organizationId = DEFAULT_ORGANIZATION_ID) {
  const orgId = sanitizeOrgId(organizationId);
  if (
    pendingWebhookMessages.some(
      (m) => (m.organizationId || DEFAULT_ORGANIZATION_ID) === orgId && m.externalId === msg.externalId,
    )
  ) {
    return;
  }
  const stamped: IncomingWebhookMessage = { ...msg, organizationId: orgId };
  pendingWebhookMessages.unshift(stamped);
  if (pendingWebhookMessages.length > 250) {
    pendingWebhookMessages.length = 250;
  }
  const payload = `event: incoming_message\ndata: ${JSON.stringify(stamped)}\n\n`;
  for (const [client, clientOrgId] of sseClients.entries()) {
    if (clientOrgId !== orgId) continue;
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function enqueueMessageStatus(st: IncomingWebhookStatus, organizationId = DEFAULT_ORGANIZATION_ID) {
  const orgId = sanitizeOrgId(organizationId);
  const stamped: IncomingWebhookStatus = { ...st, organizationId: orgId };
  const existingIdx = pendingWebhookStatuses.findIndex(
    (s) => (s.organizationId || DEFAULT_ORGANIZATION_ID) === orgId && s.rawId === st.rawId,
  );
  if (existingIdx >= 0) {
    const existing = pendingWebhookStatuses[existingIdx];
    if (STATUS_RANK[st.status] >= STATUS_RANK[existing.status]) {
      pendingWebhookStatuses[existingIdx] = stamped;
    }
  } else {
    pendingWebhookStatuses.unshift(stamped);
    if (pendingWebhookStatuses.length > 250) {
      pendingWebhookStatuses.length = 250;
    }
  }
  const payload = `event: message_status\ndata: ${JSON.stringify(stamped)}\n\n`;
  for (const [client, clientOrgId] of sseClients.entries()) {
    if (clientOrgId !== orgId) continue;
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function resolveWebhookOrganizationId(body: Record<string, unknown>): string {
  const entries = Array.isArray(body.entry) ? body.entry : [];
  if (body.object === 'whatsapp_business_account') {
    for (const rawEntry of entries) {
      const entry = rawEntry as Record<string, unknown>;
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const rawChange of changes) {
        const value = ((rawChange as Record<string, unknown>).value ?? {}) as Record<string, unknown>;
        const meta = (value.metadata ?? {}) as Record<string, unknown>;
        const phoneId = String(meta.phone_number_id ?? '').trim();
        if (phoneId) {
          for (const [orgId, session] of metaOAuthSessionsByOrg.entries()) {
            if (session.whatsappPhoneNumberId === phoneId) return orgId;
          }
          if ((process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim() === phoneId) {
            return DEFAULT_ORGANIZATION_ID;
          }
        }
      }
    }
  } else if (body.object === 'instagram') {
    for (const rawEntry of entries) {
      const entry = rawEntry as Record<string, unknown>;
      const entryId = String(entry.id ?? '').trim();
      const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
      const recipientId = String(
        ((messaging[0] as Record<string, unknown> | undefined)?.recipient as Record<string, unknown> | undefined)?.id ?? '',
      ).trim();
      const candidateIds = [entryId, recipientId].filter(Boolean);
      for (const cid of candidateIds) {
        for (const [orgId, session] of metaOAuthSessionsByOrg.entries()) {
          if (session.instagramPageId === cid || session.instagramBusinessId === cid) {
            return orgId;
          }
        }
        if ((process.env.INSTAGRAM_PAGE_ID ?? '').trim() === cid) {
          return DEFAULT_ORGANIZATION_ID;
        }
      }
    }
  }
  return DEFAULT_ORGANIZATION_ID;
}

function parseMetaStatusUpdates(body: Record<string, unknown>): IncomingWebhookStatus[] {
  if (body.object !== 'whatsapp_business_account') return [];
  const out: IncomingWebhookStatus[] = [];
  const entries = Array.isArray(body.entry) ? body.entry : [];
  for (const rawEntry of entries) {
    const entry = rawEntry as Record<string, unknown>;
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const rawChange of changes) {
      const change = rawChange as Record<string, unknown>;
      const value = (change.value ?? {}) as Record<string, unknown>;
      const statuses = Array.isArray(value.statuses)
        ? (value.statuses as Array<Record<string, unknown>>)
        : [];
      for (const st of statuses) {
        const rawStatus = String(st.status ?? '').trim().toLowerCase();
        if (
          rawStatus !== 'sent' &&
          rawStatus !== 'delivered' &&
          rawStatus !== 'read' &&
          rawStatus !== 'failed'
        ) {
          continue;
        }
        const rawId = String(st.id ?? '').trim().slice(0, 180);
        if (!rawId) continue;
        const recipientId = String(st.recipient_id ?? '').trim().slice(0, 64);
        const tsSec = Number(st.timestamp ?? 0);
        const occurredAt =
          tsSec > 0 ? new Date(tsSec * 1000).toISOString() : new Date().toISOString();

        let errorMessage: string | null = null;
        if (rawStatus === 'failed' && Array.isArray(st.errors) && st.errors.length > 0) {
          const firstErr = st.errors[0] as Record<string, unknown>;
          const code = firstErr.code ? `[${String(firstErr.code)}] ` : '';
          const errData = (firstErr.error_data ?? {}) as Record<string, unknown>;
          const detail = String(
            errData.details || firstErr.message || firstErr.title || 'No entregado por Meta',
          ).trim();
          errorMessage = `${code}${detail}`.slice(0, 300);
        }

        out.push({
          id: `wast_${crypto.randomBytes(6).toString('hex')}`,
          rawId,
          externalId: `wa_${rawId}`,
          channel: 'whatsapp',
          recipientId,
          status: rawStatus,
          errorMessage,
          occurredAt,
        });
      }
    }
  }
  return out;
}

function sanitizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 1000);
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

function parseMetaWebhookPayload(body: Record<string, unknown>): IncomingWebhookMessage[] {
  const out: IncomingWebhookMessage[] = [];
  const entries = Array.isArray(body.entry) ? body.entry : [];

  if (body.object === 'whatsapp_business_account') {
    for (const rawEntry of entries) {
      const entry = rawEntry as Record<string, unknown>;
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const rawChange of changes) {
        const change = rawChange as Record<string, unknown>;
        const value = (change.value ?? {}) as Record<string, unknown>;
        const contacts = Array.isArray(value.contacts)
          ? (value.contacts as Array<Record<string, unknown>>)
          : [];
        const messages = Array.isArray(value.messages)
          ? (value.messages as Array<Record<string, unknown>>)
          : [];

        for (const msg of messages) {
          const from = String(msg.from ?? '').trim().slice(0, 64);
          const extId = String(msg.id ?? '').trim().slice(0, 180);
          if (!from || !extId) continue;

          const contactMatch = contacts.find((c) => String(c.wa_id ?? '') === from);
          const profileObj = (contactMatch?.profile ?? {}) as Record<string, unknown>;
          const senderName = String(profileObj.name ?? from).trim().slice(0, 120);
          const tsSec = Number(msg.timestamp ?? 0);
          const occurredAt =
            tsSec > 0 ? new Date(tsSec * 1000).toISOString() : new Date().toISOString();

          const msgType = String(msg.type ?? 'text');
          const attachments: WebhookAttachment[] = [];
          let content = '';
          let mediaKind: IncomingWebhookMessage['mediaKind'] = 'text';

          if (msgType === 'text') {
            const textObj = (msg.text ?? {}) as Record<string, unknown>;
            content = String(textObj.body ?? '').trim();
          } else if (msgType === 'image' || msgType === 'audio' || msgType === 'video' || msgType === 'document') {
            const mediaObj = (msg[msgType] ?? {}) as Record<string, unknown>;
            const mimeType = String(
              mediaObj.mime_type ??
                (msgType === 'image'
                  ? 'image/jpeg'
                  : msgType === 'audio'
                    ? 'audio/ogg'
                    : msgType === 'video'
                      ? 'video/mp4'
                      : 'application/octet-stream'),
            ).slice(0, 120);
            const mappedKind = msgType === 'document' ? 'file' : msgType;
            mediaKind = mappedKind;
            const fileName = String(
              mediaObj.filename ??
                `whatsapp_${msgType}_${extId.slice(-6)}.${mimeType.split('/')[1]?.split(';')[0] || 'bin'}`,
            ).slice(0, 255);
            const caption = String(mediaObj.caption ?? '').trim();
            const waMediaId = String(mediaObj.id ?? '').trim();
            const resolvedUrl =
              sanitizeHttpUrl(mediaObj.url) ??
              (waMediaId && /^[a-zA-Z0-9_-]{4,120}$/.test(waMediaId)
                ? `/api/channels/whatsapp-media/${encodeURIComponent(waMediaId)}`
                : null);
            content = caption || `[${mappedKind.toUpperCase()} recibido por WhatsApp: ${fileName}]`;
            attachments.push({
              fileName,
              mimeType,
              mediaKind: mappedKind,
              externalUrl: resolvedUrl,
            });
          } else {
            content = `[Mensaje WhatsApp (${msgType})]`;
          }

          if (!content) continue;
          out.push({
            id: `wa_${crypto.randomBytes(8).toString('hex')}`,
            externalId: `wa_${extId}`,
            channel: 'whatsapp',
            senderAccount: from.startsWith('+') ? from : `+${from}`,
            senderName,
            content: content.slice(0, 9500),
            occurredAt,
            mediaKind,
            attachments,
          });
        }
      }
    }
  } else if (body.object === 'instagram') {
    for (const rawEntry of entries) {
      const entry = rawEntry as Record<string, unknown>;
      const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
      for (const rawEv of messaging) {
        const ev = rawEv as Record<string, unknown>;
        const messageObj = (ev.message ?? {}) as Record<string, unknown>;
        if (messageObj.is_echo === true) continue;
        const senderObj = (ev.sender ?? {}) as Record<string, unknown>;
        const senderId = String(senderObj.id ?? '').trim().slice(0, 120);
        const mid = String(messageObj.mid ?? '').trim().slice(0, 180);
        if (!senderId || !mid) continue;

        const ts = Number(ev.timestamp ?? 0);
        const occurredAt =
          ts > 0 ? new Date(ts).toISOString() : new Date().toISOString();
        const rawAttachments = Array.isArray(messageObj.attachments)
          ? (messageObj.attachments as Array<Record<string, unknown>>)
          : [];
        const attachments: WebhookAttachment[] = [];
        let mediaKind: IncomingWebhookMessage['mediaKind'] = 'text';

        for (const rawAtt of rawAttachments.slice(0, 10)) {
          const type = String(rawAtt.type ?? 'file');
          const payload = (rawAtt.payload ?? {}) as Record<string, unknown>;
          const mapped =
            type === 'image' || type === 'audio' || type === 'video' ? type : 'file';
          if (mediaKind === 'text') mediaKind = mapped;
          attachments.push({
            fileName: `instagram_${mapped}_${mid.slice(-6)}`,
            mimeType:
              mapped === 'image'
                ? 'image/jpeg'
                : mapped === 'audio'
                  ? 'audio/mpeg'
                  : mapped === 'video'
                    ? 'video/mp4'
                    : 'application/octet-stream',
            mediaKind: mapped,
            externalUrl: sanitizeHttpUrl(payload.url),
          });
        }

        const text = String(messageObj.text ?? '').trim();
        const content =
          text ||
          (attachments.length > 0
            ? `[Adjunto recibido por Instagram (${attachments.map((a) => a.mediaKind).join(', ')})]`
            : '');
        if (!content) continue;

        out.push({
          id: `ig_${crypto.randomBytes(8).toString('hex')}`,
          externalId: `ig_${mid}`,
          channel: 'instagram',
          senderAccount: senderId,
          senderName: `Instagram ${senderId}`,
          content: content.slice(0, 9500),
          occurredAt,
          mediaKind,
          attachments,
        });
      }
    }
  }

  return out;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Origin-Agent-Cluster', '?1');
    if (req.path.startsWith('/api/') && !req.path.startsWith('/api/channels/whatsapp-media/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  const rateLimitBuckets = new Map<string, { count: number; resetAt: number }>();
  function rateLimit(bucketName: string, maxRequests: number, windowMs: number) {
    return (req: Request, res: Response, next: NextFunction) => {
      const now = Date.now();
      if (rateLimitBuckets.size > 1500) {
        for (const [k, v] of rateLimitBuckets.entries()) {
          if (v.resetAt <= now) rateLimitBuckets.delete(k);
        }
      }
      const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
      const ip = forwarded || req.ip || 'unknown';
      const key = `${bucketName}:${ip}`;
      const existing = rateLimitBuckets.get(key);
      if (!existing || existing.resetAt <= now) {
        rateLimitBuckets.set(key, { count: 1, resetAt: now + windowMs });
        next();
        return;
      }
      if (existing.count >= maxRequests) {
        res.status(429).json({ error: 'Demasiadas solicitudes. Intentá nuevamente en unos segundos.' });
        return;
      }
      existing.count += 1;
      next();
    };
  }

  app.use('/api/webhooks/meta', rateLimit('meta_webhook', 180, 60_000));
  app.use('/api/auth/meta', rateLimit('meta_oauth', 40, 60_000));
  app.use('/api/channels', rateLimit('channels_api', 180, 60_000));
  app.use('/api/audit', rateLimit('audit_api', 90, 60_000));
  app.use('/api/backups', rateLimit('backups_api', 30, 60_000));

  app.use(
    express.json({
      limit: '4mb',
      verify: (req, _res, buf) => {
        (req as AuthedRequest).rawBody = buf;
      },
    }),
  );

  // Meta WhatsApp Business & Instagram Webhook verification
  app.get('/api/webhooks/meta', (req: Request, res: Response) => {
    const mode = String(req.query['hub.mode'] ?? '');
    const token = String(req.query['hub.verify_token'] ?? '');
    const challenge = String(req.query['hub.challenge'] ?? '');
    const expected = (process.env.META_WEBHOOK_VERIFY_TOKEN ?? '').trim();

    if (!expected || mode !== 'subscribe' || !safeCompare(token, expected)) {
      res.status(403).send('Forbidden');
      return;
    }
    res.status(200).type('text/plain').send(challenge);
  });

  // Meta WhatsApp Business & Instagram Webhook incoming event receiver
  app.post('/api/webhooks/meta', (req: AuthedRequest, res: Response) => {
    const appSecret = (process.env.META_APP_SECRET ?? '').trim();
    if (!appSecret) {
      res.status(503).json({ error: 'META_APP_SECRET not configured' });
      return;
    }

    const sigHeader = String(req.headers['x-hub-signature-256'] ?? '');
    const raw = req.rawBody ?? Buffer.from('');
    const expectedSig = `sha256=${crypto.createHmac('sha256', appSecret).update(raw).digest('hex')}`;
    if (!sigHeader || !safeCompare(sigHeader, expectedSig)) {
      res.status(401).json({ error: 'Invalid signature' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const targetOrgId = resolveWebhookOrganizationId(body);
    const parsed = parseMetaWebhookPayload(body);
    for (const item of parsed) {
      enqueueIncomingMessage(item, targetOrgId);
    }
    const statusUpdates = parseMetaStatusUpdates(body);
    for (const st of statusUpdates) {
      enqueueMessageStatus(st, targetOrgId);
    }

    res.status(200).json({ received: parsed.length, statuses: statusUpdates.length });
  });

  app.get('/api/tenant/context', requireCrmUser, (req: AuthedRequest, res: Response) => {
    res.json({
      organizationId: req.organizationId || DEFAULT_ORGANIZATION_ID,
      role: req.orgRole || 'invitado',
      email: req.crmUser!.email,
      uid: req.crmUser!.uid,
      isSuperAdmin: Boolean(req.isSuperAdmin),
    });
  });

  // Meta 3P OAuth Popup Flow (Instagram Messaging + WhatsApp Business)
  app.get('/api/auth/meta/url', requireCrmUser, (req: AuthedRequest, res: Response) => {
    const appId = (process.env.META_APP_ID ?? '').trim();
    const appSecret = (process.env.META_APP_SECRET ?? '').trim();
    if (!appId || !appSecret) {
      res.status(400).json({
        error: 'META_APP_NOT_CONFIGURED',
        message: 'Falta configurar META_APP_ID y META_APP_SECRET en los Secrets del servidor.',
      });
      return;
    }

    const now = Date.now();
    for (const [k, v] of metaOAuthStates.entries()) {
      if (v.expiresAt <= now) metaOAuthStates.delete(k);
    }

    const redirectUri = `${getMetaAppBaseUrl(req)}/auth/meta/callback`;
    const state = crypto.randomBytes(24).toString('hex');
    metaOAuthStates.set(state, {
      uid: req.crmUser!.uid,
      email: req.crmUser!.email,
      organizationId: req.organizationId || DEFAULT_ORGANIZATION_ID,
      redirectUri,
      expiresAt: now + 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      state,
      response_type: 'code',
      scope: [
        'instagram_basic',
        'instagram_manage_messages',
        'pages_show_list',
        'pages_messaging',
        'pages_read_engagement',
        'whatsapp_business_management',
        'whatsapp_business_messaging',
        'business_management',
      ].join(','),
    });

    res.json({
      url: `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`,
      redirectUri,
    });
  });

  app.get(['/auth/meta/callback', '/auth/meta/callback/'], async (req: Request, res: Response) => {
    const fallbackOrigin = (() => {
      try {
        return new URL(getMetaAppBaseUrl(req)).origin;
      } catch {
        return 'https://localhost:3000';
      }
    })();

    const sendPopupResult = (ok: boolean, message: string, targetOrigin = fallbackOrigin) => {
      const payloadJson = JSON.stringify({
        type: ok ? 'META_OAUTH_SUCCESS' : 'META_OAUTH_ERROR',
        message,
      }).replace(/</g, '\\u003c');
      const originJson = JSON.stringify(targetOrigin).replace(/</g, '\\u003c');
      res
        .status(ok ? 200 : 400)
        .type('html')
        .send(
          `<!doctype html><html><body style="font-family:sans-serif;padding:24px;text-align:center;">
            <script>
              if (window.opener) {
                window.opener.postMessage(${payloadJson}, ${originJson});
                window.close();
              }
            </script>
            <p>${ok ? 'Meta conectado correctamente. Ya podés cerrar esta ventana.' : 'No se pudo completar la conexión con Meta. Cerrá esta ventana y volvé a intentar.'}</p>
          </body></html>`,
        );
    };

    const code = String(req.query.code ?? '').trim();
    const state = String(req.query.state ?? '').trim();
    const oauthErr = String(req.query.error ?? '').trim();

    const storedState = state ? metaOAuthStates.get(state) : undefined;
    if (state) metaOAuthStates.delete(state);
    const popupTargetOrigin = (() => {
      if (!storedState?.redirectUri) return fallbackOrigin;
      try {
        return new URL(storedState.redirectUri).origin;
      } catch {
        return fallbackOrigin;
      }
    })();

    if (oauthErr) {
      sendPopupResult(false, 'Autorización cancelada en Meta.', popupTargetOrigin);
      return;
    }

    if (!storedState || storedState.expiresAt <= Date.now() || !code) {
      sendPopupResult(false, 'La sesión de autorización venció. Volvé a intentarlo.', popupTargetOrigin);
      return;
    }

    const appId = (process.env.META_APP_ID ?? '').trim();
    const appSecret = (process.env.META_APP_SECRET ?? '').trim();
    if (!appId || !appSecret) {
      sendPopupResult(false, 'Credenciales de Meta App no configuradas.', popupTargetOrigin);
      return;
    }

    try {
      const tokenParams = new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: storedState.redirectUri,
        code,
      });
      const tokenRes = await fetch(
        `https://graph.facebook.com/v21.0/oauth/access_token?${tokenParams.toString()}`,
      );
      if (!tokenRes.ok) {
        sendPopupResult(false, 'Meta rechazó el intercambio de código.');
        return;
      }
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      let userToken = (tokenJson.access_token ?? '').trim();
      if (!userToken) {
        sendPopupResult(false, 'Meta no devolvió token de acceso.');
        return;
      }

      // Exchange for long-lived user token when supported
      try {
        const longParams = new URLSearchParams({
          grant_type: 'fb_exchange_token',
          client_id: appId,
          client_secret: appSecret,
          fb_exchange_token: userToken,
        });
        const longRes = await fetch(
          `https://graph.facebook.com/v21.0/oauth/access_token?${longParams.toString()}`,
        );
        if (longRes.ok) {
          const longJson = (await longRes.json()) as { access_token?: string };
          if (longJson.access_token) userToken = longJson.access_token.trim();
        }
      } catch {
        // fallback to short-lived token
      }

      // Discover connected Pages + Instagram Business Account
      let instagramAccessToken: string | null = null;
      let instagramPageId: string | null = null;
      let instagramBusinessId: string | null = null;
      let instagramUsername: string | null = null;

      try {
        const accountsRes = await fetch(
          `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}`,
          { headers: { Authorization: `Bearer ${userToken}` } },
        );
        if (accountsRes.ok) {
          const accountsData = (await accountsRes.json()) as {
            data?: Array<{
              id?: string;
              access_token?: string;
              instagram_business_account?: { id?: string; username?: string };
            }>;
          };
          const pages = accountsData.data ?? [];
          const preferredPage = pages.find((p) => p.instagram_business_account?.id) ?? pages[0];
          if (preferredPage?.id && preferredPage.access_token) {
            instagramPageId = preferredPage.id;
            instagramAccessToken = preferredPage.access_token;
            instagramBusinessId = preferredPage.instagram_business_account?.id ?? null;
            instagramUsername = preferredPage.instagram_business_account?.username ?? null;

            // Subscribe Page to receive incoming messaging webhooks automatically
            await fetch(
              `https://graph.facebook.com/v21.0/${encodeURIComponent(preferredPage.id)}/subscribed_apps?subscribed_fields=messages`,
              {
                method: 'POST',
                headers: { Authorization: `Bearer ${preferredPage.access_token}` },
              },
            ).catch(() => undefined);
          }
        }
      } catch {
        // non-fatal if only WhatsApp was granted
      }

      // Discover WhatsApp Business Account & Phone Number
      let whatsappAccessToken: string | null = null;
      let whatsappPhoneNumberId: string | null = null;
      let whatsappBusinessAccountId: string | null = null;
      let whatsappDisplayNumber: string | null = null;

      try {
        const bizRes = await fetch(
          `https://graph.facebook.com/v21.0/me/businesses?fields=id,name,owned_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number}}`,
          { headers: { Authorization: `Bearer ${userToken}` } },
        );
        if (bizRes.ok) {
          const bizData = (await bizRes.json()) as {
            data?: Array<{
              owned_whatsapp_business_accounts?: {
                data?: Array<{
                  id?: string;
                  phone_numbers?: {
                    data?: Array<{ id?: string; display_phone_number?: string }>;
                  };
                }>;
              };
            }>;
          };
          for (const biz of bizData.data ?? []) {
            for (const waba of biz.owned_whatsapp_business_accounts?.data ?? []) {
              const num = waba.phone_numbers?.data?.[0];
              if (num?.id) {
                whatsappPhoneNumberId = num.id;
                whatsappBusinessAccountId = waba.id ?? null;
                whatsappDisplayNumber = num.display_phone_number ?? null;
                whatsappAccessToken = userToken;
                break;
              }
            }
            if (whatsappPhoneNumberId) break;
          }
        }
      } catch {
        // non-fatal if only Instagram was granted
      }

      const stateOrgId = sanitizeOrgId(storedState.organizationId);
      metaOAuthSessionsByOrg.set(stateOrgId, {
        connectedAt: new Date().toISOString(),
        connectedByEmail: storedState.email,
        instagramAccessToken,
        instagramPageId,
        instagramBusinessId,
        instagramUsername,
        whatsappAccessToken,
        whatsappPhoneNumberId,
        whatsappBusinessAccountId,
        whatsappDisplayNumber,
      });
      cachedResolvedIgByOrg.delete(stateOrgId);

      sendPopupResult(true, 'Meta conectado correctamente.', popupTargetOrigin);
    } catch {
      sendPopupResult(false, 'Error interno al conectar con Meta.', popupTargetOrigin);
    }
  });

  app.post('/api/auth/meta/disconnect', requireCrmUser, (req: AuthedRequest, res: Response) => {
    const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
    metaOAuthSessionsByOrg.delete(orgId);
    cachedResolvedIgByOrg.delete(orgId);
    res.json({ ok: true });
  });

  // Authenticated CRM Channel APIs
  app.get('/api/channels/status', requireCrmUser, (req: AuthedRequest, res: Response) => {
    const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
    const waCreds = getActiveWhatsAppCreds(orgId);
    const igCreds = getActiveInstagramCreds(orgId);
    const webhookReady = Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN?.trim());
    const metaOAuthReady = Boolean(
      process.env.META_APP_ID?.trim() && process.env.META_APP_SECRET?.trim(),
    );

    res.json({
      whatsappApiReady: Boolean(waCreds),
      instagramApiReady: Boolean(igCreds),
      webhookReady,
      metaOAuthReady,
      metaConnectedViaOAuth: Boolean(getMetaOAuthSession(orgId)),
      instagramUsername: igCreds?.username ?? null,
      whatsappDisplayNumber: waCreds?.displayNumber ?? null,
      webhookPath: '/api/webhooks/meta',
      metaCallbackPath: '/auth/meta/callback',
      appUrl: getMetaAppBaseUrl(req),
    });
  });

  app.get(
    '/api/channels/instagram/sync',
    requireCrmUser,
    async (req: AuthedRequest, res: Response) => {
      const igCreds = await resolveInstagramCredentials(req.organizationId || DEFAULT_ORGANIZATION_ID);
      if (!igCreds) {
        res.json({ configured: false, items: [] });
        return;
      }
      try {
        const fields = encodeURIComponent(
          'id,updated_time,participants,messages.limit(10){id,created_time,from,to,message,attachments{mime_type,name,file_url,image_data,video_data}}',
        );
        const convUrl =
          igCreds.apiHost === 'instagram'
            ? `https://graph.instagram.com/v21.0/me/conversations?fields=${fields}&limit=15`
            : `https://graph.facebook.com/v21.0/${encodeURIComponent(igCreds.pageId)}/conversations?platform=instagram&fields=${fields}&limit=15`;
        const convRes = await fetch(convUrl, {
          headers: { Authorization: `Bearer ${igCreds.token}` },
        });
        if (!convRes.ok) {
          const errText = await convRes.text().catch(() => '');
          res.status(502).json({
            error: `Instagram Graph API error (${convRes.status}). ${errText.slice(0, 180)}`,
          });
          return;
        }
        const convJson = (await convRes.json()) as {
          data?: Array<{
            id?: string;
            participants?: {
              data?: Array<{ id?: string; username?: string; name?: string }>;
            };
            messages?: {
              data?: Array<{
                id?: string;
                created_time?: string;
                from?: { id?: string; username?: string; name?: string };
                message?: string;
                attachments?: {
                  data?: Array<{
                    mime_type?: string;
                    name?: string;
                    file_url?: string;
                    image_data?: { url?: string };
                    video_data?: { url?: string };
                  }>;
                };
              }>;
            };
          }>;
        };

        const items: IncomingWebhookMessage[] = [];
        for (const conv of convJson.data ?? []) {
          const participants = conv.participants?.data ?? [];
          const otherParticipant = participants.find(
            (p) =>
              p.id &&
              p.id !== igCreds.pageId &&
              p.id !== igCreds.businessId,
          );

          for (const msg of conv.messages?.data ?? []) {
            if (!msg.id) continue;
            const fromId = String(msg.from?.id ?? '').trim();
            const isSentByUs =
              Boolean(fromId) &&
              (fromId === igCreds.pageId || (igCreds.businessId && fromId === igCreds.businessId));

            const rawAtts = msg.attachments?.data ?? [];
            const attachments: WebhookAttachment[] = [];
            let mediaKind: IncomingWebhookMessage['mediaKind'] = 'text';

            for (const att of rawAtts.slice(0, 10)) {
              const mime = String(att.mime_type ?? 'application/octet-stream').slice(0, 120);
              const kind: WebhookAttachment['mediaKind'] = mime.startsWith('image/')
                ? 'image'
                : mime.startsWith('audio/')
                  ? 'audio'
                  : mime.startsWith('video/')
                    ? 'video'
                    : 'file';
              if (mediaKind === 'text') mediaKind = kind;
              const externalUrl = sanitizeHttpUrl(
                att.image_data?.url ?? att.video_data?.url ?? att.file_url,
              );
              attachments.push({
                fileName: String(att.name ?? `instagram_${kind}_${msg.id.slice(-6)}`).slice(0, 200),
                mimeType: mime,
                mediaKind: kind,
                externalUrl,
              });
            }

            const text = String(msg.message ?? '').trim();
            const content =
              text ||
              (attachments.length > 0
                ? `[Adjunto en Instagram (${attachments.map((a) => a.mediaKind).join(', ')})]`
                : '');
            if (!content) continue;

            const contactHandle =
              otherParticipant?.username ||
              msg.from?.username ||
              otherParticipant?.name ||
              otherParticipant?.id ||
              fromId;

            if (!contactHandle) continue;

            items.push({
              id: `ig_sync_${msg.id}`,
              externalId: `ig_${msg.id}`,
              channel: 'instagram',
              direction: isSentByUs ? 'sent' : 'received',
              senderAccount: contactHandle,
              senderName:
                otherParticipant?.username
                  ? `@${otherParticipant.username}`
                  : otherParticipant?.name || `Instagram ${contactHandle}`,
              content: content.slice(0, 9500),
              occurredAt: msg.created_time || new Date().toISOString(),
              mediaKind,
              attachments,
            });
          }
        }

        res.json({ configured: true, items });
      } catch {
        res.status(502).json({ error: 'No se pudieron sincronizar los mensajes de Instagram.' });
      }
    },
  );

  app.get('/api/channels/pending', requireCrmUser, (req: AuthedRequest, res: Response) => {
    const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
    res.json({
      items: pendingWebhookMessages.filter(
        (m) => (m.organizationId || DEFAULT_ORGANIZATION_ID) === orgId,
      ),
      statuses: pendingWebhookStatuses.filter(
        (s) => (s.organizationId || DEFAULT_ORGANIZATION_ID) === orgId,
      ),
    });
  });

  app.post('/api/channels/ack', requireCrmUser, (req: AuthedRequest, res: Response) => {
    const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.filter((v: unknown): v is string => typeof v === 'string').slice(0, 200)
      : [];
    if (ids.length > 0) {
      const idSet = new Set(ids);
      for (let i = pendingWebhookMessages.length - 1; i >= 0; i--) {
        const item = pendingWebhookMessages[i];
        if (
          (item.organizationId || DEFAULT_ORGANIZATION_ID) === orgId &&
          (idSet.has(item.id) || idSet.has(item.externalId))
        ) {
          pendingWebhookMessages.splice(i, 1);
        }
      }
    }
    const statusIds = Array.isArray(req.body?.statusIds)
      ? req.body.statusIds.filter((v: unknown): v is string => typeof v === 'string').slice(0, 200)
      : [];
    if (statusIds.length > 0) {
      const statusSet = new Set(statusIds);
      for (let i = pendingWebhookStatuses.length - 1; i >= 0; i--) {
        const st = pendingWebhookStatuses[i];
        if (
          (st.organizationId || DEFAULT_ORGANIZATION_ID) === orgId &&
          (statusSet.has(st.id) || statusSet.has(st.rawId))
        ) {
          pendingWebhookStatuses.splice(i, 1);
        }
      }
    }
    res.json({ ok: true });
  });

  app.get('/api/channels/stream', requireCrmUser, (req: AuthedRequest, res: Response) => {
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      res.status(503).json({ error: 'Límite de conexiones en vivo alcanzado. Intentá en unos instantes.' });
      return;
    }
    const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, organizationId: orgId })}\n\n`);
    sseClients.set(res, orgId);

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  async function fetchMetaWithRetry(url: string, init: RequestInit, retries = 1): Promise<globalThis.Response> {
    let lastRes: globalThis.Response | null = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      try {
        const res = await fetch(url, { ...init, signal: controller.signal });
        clearTimeout(timeout);
        if (res.ok || (res.status !== 429 && res.status < 500) || attempt === retries) {
          return res;
        }
        lastRes = res;
      } catch (err) {
        clearTimeout(timeout);
        if (attempt === retries) throw err;
      }
      await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
    }
    return lastRes!;
  }

  function formatMetaGraphError(channelLabel: string, status: number, rawText: string): string {
    try {
      const parsed = JSON.parse(rawText) as {
        error?: { code?: number; message?: string; error_data?: { details?: string } };
      };
      const code = parsed.error?.code;
      const details = parsed.error?.error_data?.details || parsed.error?.message || '';
      if (code === 131047) {
        return 'Pasaron más de 24 horas desde el último mensaje del contacto. Usá una plantilla aprobada de WhatsApp para retomar la conversación.';
      }
      if (code === 190) {
        return 'El token de Meta venció o fue revocado. Volvé a conectar tu cuenta en Configuración.';
      }
      if (code === 131030) {
        return 'El número destino no está habilitado en WhatsApp Business o tiene formato inválido.';
      }
      if (code === 132000 || code === 132001 || code === 132012) {
        return 'Los parámetros de la plantilla no coinciden con la versión aprobada en Meta.';
      }
      if (details) {
        return `${channelLabel} rechazó el envío (${status}): ${details.slice(0, 180)}`;
      }
    } catch {
      // plain text fallback
    }
    return `${channelLabel} rechazó el envío (${status}). ${rawText.slice(0, 160)}`;
  }

  app.get(
    '/api/channels/whatsapp/templates',
    requireCrmUser,
    async (req: AuthedRequest, res: Response) => {
      const waCreds = getActiveWhatsAppCreds(req.organizationId || DEFAULT_ORGANIZATION_ID);
      if (!waCreds) {
        res.json({ configured: false, wabaId: null, templates: [] });
        return;
      }
      const wabaId = await resolveWhatsAppWabaId(waCreds.token, waCreds.phoneId, waCreds.wabaId);
      if (!wabaId) {
        res.json({
          configured: true,
          wabaId: null,
          templates: [],
          warning:
            'No se detectó el ID de cuenta WhatsApp Business (WABA). Configurá WHATSAPP_BUSINESS_ACCOUNT_ID o conectá con Meta OAuth.',
        });
        return;
      }
      try {
        const tplRes = await fetchMetaWithRetry(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(wabaId)}/message_templates?fields=id,name,language,status,category,components&limit=100`,
          { headers: { Authorization: `Bearer ${waCreds.token}` } },
        );
        if (!tplRes.ok) {
          const errText = await tplRes.text().catch(() => '');
          res.status(502).json({
            error: formatMetaGraphError('Meta Templates API', tplRes.status, errText),
          });
          return;
        }
        const tplJson = (await tplRes.json()) as {
          data?: Array<{
            id?: string;
            name?: string;
            language?: string;
            status?: string;
            category?: string;
            components?: Array<{ type?: string; text?: string; format?: string }>;
          }>;
        };
        const templates: WhatsAppTemplate[] = (tplJson.data ?? [])
          .filter((t) => Boolean(t.name))
          .map((t) => ({
            id: String(t.id ?? t.name),
            name: String(t.name).slice(0, 160),
            language: String(t.language ?? 'es').slice(0, 20),
            status: String(t.status ?? 'UNKNOWN').slice(0, 40),
            category: String(t.category ?? 'UTILITY').slice(0, 40),
            components: Array.isArray(t.components)
              ? t.components.map((c) => ({
                  type: String(c.type ?? 'BODY').slice(0, 40),
                  ...(typeof c.text === 'string' ? { text: c.text.slice(0, 2000) } : {}),
                  ...(typeof c.format === 'string' ? { format: c.format.slice(0, 40) } : {}),
                }))
              : [],
          }))
          .sort((a, b) => {
            if (a.status === 'APPROVED' && b.status !== 'APPROVED') return -1;
            if (b.status === 'APPROVED' && a.status !== 'APPROVED') return 1;
            return a.name.localeCompare(b.name, 'es');
          });
        res.json({ configured: true, wabaId, templates });
      } catch {
        res.status(502).json({ error: 'No se pudieron consultar las plantillas en Meta.' });
      }
    },
  );

  app.get(
    '/api/channels/whatsapp-media/:mediaId',
    requireCrmUser,
    async (req: AuthedRequest, res: Response) => {
      const mediaId = String(req.params.mediaId ?? '').trim();
      if (!/^[a-zA-Z0-9_-]{4,120}$/.test(mediaId)) {
        res.status(400).json({ error: 'ID de archivo inválido.' });
        return;
      }
      const waCreds = getActiveWhatsAppCreds(req.organizationId || DEFAULT_ORGANIZATION_ID);
      const token = waCreds?.token;
      if (!token) {
        res.status(503).json({ error: 'WHATSAPP_ACCESS_TOKEN no configurado en el servidor.' });
        return;
      }
      try {
        const metaRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(mediaId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!metaRes.ok) {
          res.status(502).json({ error: 'No se pudo obtener la URL de descarga desde Meta.' });
          return;
        }
        const metaJson = (await metaRes.json()) as { url?: string; mime_type?: string };
        const downloadUrl = sanitizeHttpUrl(metaJson.url);
        if (!downloadUrl) {
          res.status(404).json({ error: 'Archivo no disponible en Meta.' });
          return;
        }
        const parsed = new URL(downloadUrl);
        if (
          parsed.protocol !== 'https:' ||
          !(
            parsed.hostname.endsWith('.fbsbx.com') ||
            parsed.hostname.endsWith('.fbcdn.net') ||
            parsed.hostname.endsWith('.whatsapp.net') ||
            parsed.hostname.endsWith('.facebook.com')
          )
        ) {
          res.status(403).json({ error: 'Origen de descarga no permitido.' });
          return;
        }
        const fileRes = await fetch(downloadUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!fileRes.ok) {
          res.status(502).json({ error: 'Error descargando el archivo desde Meta.' });
          return;
        }
        const buf = Buffer.from(await fileRes.arrayBuffer());
        res.setHeader(
          'Content-Type',
          fileRes.headers.get('content-type') || metaJson.mime_type || 'application/octet-stream',
        );
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.send(buf);
      } catch {
        res.status(502).json({ error: 'No se pudo descargar el archivo de WhatsApp.' });
      }
    },
  );

  app.post('/api/channels/reply', requireCrmUser, async (req: AuthedRequest, res: Response) => {
    const channel = String(req.body?.channel ?? '');
    const recipient = String(req.body?.recipient ?? '').trim();
    const message = String(req.body?.message ?? '').trim();
    const templateInput = req.body?.template as
      | { name?: unknown; languageCode?: unknown; parameters?: unknown }
      | undefined;
    const attachment = req.body?.attachment as
      | {
          fileName?: unknown;
          mimeType?: unknown;
          mediaKind?: unknown;
          dataUrl?: unknown;
        }
      | undefined;

    const hasAttachment = Boolean(
      attachment && typeof attachment.dataUrl === 'string' && attachment.dataUrl.startsWith('data:'),
    );
    const tplName =
      templateInput && typeof templateInput.name === 'string' ? templateInput.name.trim() : '';
    const tplLang =
      templateInput && typeof templateInput.languageCode === 'string'
        ? templateInput.languageCode.trim()
        : 'es';
    const tplParams =
      templateInput && Array.isArray(templateInput.parameters)
        ? templateInput.parameters
            .filter((p): p is string => typeof p === 'string')
            .slice(0, 10)
            .map((p) => p.trim().slice(0, 500))
        : [];
    const hasTemplate = Boolean(tplName);

    if ((!message && !hasAttachment && !hasTemplate) || message.length > 4096) {
      res.status(400).json({ error: 'El mensaje debe tener entre 1 y 4096 caracteres.' });
      return;
    }

    if (channel === 'whatsapp') {
      const waCreds = getActiveWhatsAppCreds(req.organizationId || DEFAULT_ORGANIZATION_ID);
      const token = waCreds?.token;
      const phoneId = waCreds?.phoneId;
      if (!token || !phoneId) {
        res.json({ sentViaApi: false, reason: 'NOT_CONFIGURED' });
        return;
      }
      const digits = recipient.replace(/\D/g, '');
      if (!digits || digits.length < 7 || digits.length > 20) {
        res.status(400).json({ error: 'Número de WhatsApp destino inválido.' });
        return;
      }

      let waPayload: Record<string, unknown> = {
        messaging_product: 'whatsapp',
        to: digits,
        type: 'text',
        text: { body: message },
      };

      if (hasTemplate) {
        if (!/^[a-zA-Z0-9_.-]{1,160}$/.test(tplName) || !/^[a-zA-Z0-9_-]{2,20}$/.test(tplLang)) {
          res.status(400).json({ error: 'Nombre o idioma de plantilla inválido.' });
          return;
        }
        waPayload = {
          messaging_product: 'whatsapp',
          to: digits,
          type: 'template',
          template: {
            name: tplName,
            language: { code: tplLang },
            ...(tplParams.length > 0
              ? {
                  components: [
                    {
                      type: 'body',
                      parameters: tplParams.map((p) => ({ type: 'text', text: p })),
                    },
                  ],
                }
              : {}),
          },
        };
      } else if (hasAttachment && attachment && typeof attachment.dataUrl === 'string') {
        const dataMatch = /^data:([^;]+);base64,(.+)$/.exec(attachment.dataUrl);
        if (!dataMatch) {
          res.status(400).json({ error: 'Formato de adjunto inválido.' });
          return;
        }
        const mimeType = String(attachment.mimeType || dataMatch[1] || 'application/octet-stream')
          .split(';')[0]
          .trim()
          .toLowerCase();
        const allowedMime =
          mimeType.startsWith('image/') ||
          mimeType.startsWith('audio/') ||
          mimeType.startsWith('video/') ||
          mimeType === 'application/pdf' ||
          mimeType === 'text/plain' ||
          mimeType === 'text/csv' ||
          mimeType === 'application/msword' ||
          mimeType.startsWith('application/vnd.openxmlformats-officedocument.');
        if (!allowedMime) {
          res.status(400).json({ error: 'Tipo de archivo no permitido para envío por WhatsApp.' });
          return;
        }
        const fileBuf = Buffer.from(dataMatch[2], 'base64');
        if (fileBuf.byteLength === 0 || fileBuf.byteLength > 16 * 1024 * 1024) {
          res.status(400).json({ error: 'El adjunto excede el tamaño máximo permitido (16 MB).' });
          return;
        }
        const fileName = String(attachment.fileName || 'archivo').slice(0, 180);
        const form = new FormData();
        form.append('messaging_product', 'whatsapp');
        form.append('type', mimeType);
        form.append('file', new Blob([fileBuf], { type: mimeType }), fileName);

        const uploadRes = await fetchMetaWithRetry(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/media`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: form,
          },
        );
        if (!uploadRes.ok) {
          const errText = await uploadRes.text().catch(() => '');
          res.status(502).json({
            error: formatMetaGraphError('WhatsApp Media API', uploadRes.status, errText),
          });
          return;
        }
        const uploadData = (await uploadRes.json()) as { id?: string };
        if (!uploadData.id) {
          res.status(502).json({ error: 'WhatsApp no devolvió el ID del archivo.' });
          return;
        }
        const kind =
          attachment.mediaKind === 'image' ||
          attachment.mediaKind === 'audio' ||
          attachment.mediaKind === 'video'
            ? attachment.mediaKind
            : 'document';
        const mediaBody: Record<string, unknown> = { id: uploadData.id };
        if (kind === 'document') mediaBody.filename = fileName;
        if (message && (kind === 'image' || kind === 'video' || kind === 'document')) {
          mediaBody.caption = message;
        }
        waPayload = {
          messaging_product: 'whatsapp',
          to: digits,
          type: kind,
          [kind]: mediaBody,
        };
      }

      const graphRes = await fetchMetaWithRetry(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(waPayload),
        },
      );
      if (!graphRes.ok) {
        const errText = await graphRes.text().catch(() => '');
        res.status(502).json({
          error: formatMetaGraphError('WhatsApp Cloud API', graphRes.status, errText),
        });
        return;
      }
      const data = (await graphRes.json()) as { messages?: Array<{ id?: string }> };
      res.json({ sentViaApi: true, externalId: data.messages?.[0]?.id ?? null });
      return;
    }

    if (channel === 'instagram') {
      const igCreds = await resolveInstagramCredentials(req.organizationId || DEFAULT_ORGANIZATION_ID);
      const token = igCreds?.token;
      const pageId = igCreds?.pageId;
      if (!token || !pageId) {
        res.json({ sentViaApi: false, reason: 'NOT_CONFIGURED' });
        return;
      }
      if (!/^[a-zA-Z0-9_.-]{3,120}$/.test(recipient)) {
        res.status(400).json({ error: 'ID de destinatario de Instagram inválido para la API.' });
        return;
      }
      if (!message) {
        res.status(400).json({
          error: 'Instagram API requiere escribir un mensaje de texto (los adjuntos directos en Instagram aún no están soportados).',
        });
        return;
      }
      const sendUrl =
        igCreds.apiHost === 'instagram'
          ? 'https://graph.instagram.com/v21.0/me/messages'
          : `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/messages`;
      const graphRes = await fetchMetaWithRetry(sendUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          recipient: { id: recipient },
          message: { text: message },
        }),
      });
      if (!graphRes.ok) {
        const errText = await graphRes.text().catch(() => '');
        res.status(502).json({
          error: formatMetaGraphError('Instagram API', graphRes.status, errText),
        });
        return;
      }
      const data = (await graphRes.json()) as { message_id?: string };
      res.json({ sentViaApi: true, externalId: data.message_id ?? null });
      return;
    }

    res.status(400).json({ error: 'Canal no compatible con envío directo por servidor.' });
  });

  // --- Etapa 6: Server-Side Audit & Backup Endpoints (Firestore REST scoped by caller's verified token) ---

  type FirestoreRestVal =
    | { nullValue: null }
    | { booleanValue: boolean }
    | { integerValue: string }
    | { doubleValue: number }
    | { timestampValue: string }
    | { stringValue: string }
    | { arrayValue: { values?: FirestoreRestVal[] } }
    | { mapValue: { fields?: Record<string, FirestoreRestVal> } };

  function decodeFirestoreValue(val: FirestoreRestVal | undefined): unknown {
    if (!val || 'nullValue' in val) return null;
    if ('booleanValue' in val) return val.booleanValue;
    if ('integerValue' in val) return Number(val.integerValue);
    if ('doubleValue' in val) return Number(val.doubleValue);
    if ('timestampValue' in val) return val.timestampValue;
    if ('stringValue' in val) return val.stringValue;
    if ('arrayValue' in val) {
      return (val.arrayValue.values ?? []).map((item) => decodeFirestoreValue(item));
    }
    if ('mapValue' in val) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
        out[k] = decodeFirestoreValue(v);
      }
      return out;
    }
    return null;
  }

  function decodeFirestoreDoc(docObj: { name?: string; fields?: Record<string, FirestoreRestVal> }): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(docObj.fields ?? {})) {
      out[k] = decodeFirestoreValue(v);
    }
    if (!out.id && docObj.name) {
      const parts = docObj.name.split('/');
      out.id = parts[parts.length - 1] || '';
    }
    return out;
  }

  function encodeFirestoreValue(val: unknown): FirestoreRestVal {
    if (val === null || val === undefined) return { nullValue: null };
    if (typeof val === 'boolean') return { booleanValue: val };
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) return { integerValue: '0' };
      return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
    }
    if (typeof val === 'string') return { stringValue: val };
    if (Array.isArray(val)) {
      return { arrayValue: { values: val.map((item) => encodeFirestoreValue(item)) } };
    }
    if (typeof val === 'object') {
      const fields: Record<string, FirestoreRestVal> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (v !== undefined) fields[k] = encodeFirestoreValue(v);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(val) };
  }

  function firestoreBaseUrl(): string {
    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
    return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}`;
  }

  async function firestoreRunQueryCollection(
    collectionId: string,
    idToken: string,
    userEmail: string,
    limitCount = 1000,
  ): Promise<Array<Record<string, unknown>>> {
    const isBootAdmin = BOOTSTRAP_ADMIN_EMAILS.has(userEmail.toLowerCase());
    const structuredQuery: Record<string, unknown> = {
      from: [{ collectionId }],
      limit: limitCount,
    };
    if (!isBootAdmin && collectionId !== 'authorized_users') {
      structuredQuery.where = {
        fieldFilter: {
          field: { fieldPath: 'member_emails' },
          op: 'ARRAY_CONTAINS',
          value: { stringValue: userEmail.toLowerCase() },
        },
      };
    }

    const res = await fetch(`${firestoreBaseUrl()}/documents:runQuery`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ structuredQuery }),
    });
    if (!res.ok) {
      throw new Error(`Firestore query ${collectionId} failed (${res.status})`);
    }
    const rows = (await res.json()) as Array<{
      document?: { name?: string; fields?: Record<string, FirestoreRestVal> };
    }>;
    return rows.filter((r) => Boolean(r.document)).map((r) => decodeFirestoreDoc(r.document!));
  }

  async function firestoreGetSingleDoc(
    docPath: string,
    idToken: string,
  ): Promise<Record<string, unknown> | null> {
    const res = await fetch(`${firestoreBaseUrl()}/documents/${docPath}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Firestore get ${docPath} failed (${res.status})`);
    const raw = (await res.json()) as { name?: string; fields?: Record<string, FirestoreRestVal> };
    return decodeFirestoreDoc(raw);
  }

  async function firestoreCommitCreateWithTimestamps(
    docPath: string,
    fields: Record<string, unknown>,
    timestampFields: string[],
    idToken: string,
  ): Promise<void> {
    const encodedFields: Record<string, FirestoreRestVal> = {};
    for (const [k, v] of Object.entries(fields)) {
      if (v !== undefined) encodedFields[k] = encodeFirestoreValue(v);
    }
    const fullDocName = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || '(default)'}/documents/${docPath}`;
    const res = await fetch(`${firestoreBaseUrl()}/documents:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: fullDocName,
              fields: encodedFields,
            },
            currentDocument: { exists: false },
            updateTransforms: timestampFields.map((fieldPath) => ({
              fieldPath,
              setToServerValue: 'REQUEST_TIME',
            })),
          },
        ],
      }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Firestore commit ${docPath} failed (${res.status}): ${text.slice(0, 140)}`);
    }
  }

  function escapeCsvCell(raw: unknown): string {
    let s = String(raw ?? '').replace(/\r\n/g, ' ').replace(/\n/g, ' ');
    if (/^[=+\-@]/.test(s)) {
      s = `'${s}`;
    }
    if (s.includes(',') || s.includes('"') || s.includes(';')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function buildCsvBuffer(headers: string[], rows: unknown[][]): string {
    const lines = [headers.map(escapeCsvCell).join(',')];
    for (const row of rows) {
      lines.push(row.map(escapeCsvCell).join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  app.get('/api/audit/activity', requireCrmUser, async (req: AuthedRequest, res: Response) => {
    try {
      const tableFilter = String(req.query.table ?? '').trim();
      const actionFilter = String(req.query.action ?? '').trim().toUpperCase();
      const actorFilter = String(req.query.actor ?? '').trim().toLowerCase();
      const fromFilter = String(req.query.from ?? '').trim();
      const toFilter = String(req.query.to ?? '').trim();
      const qFilter = String(req.query.q ?? '').trim().toLowerCase();
      const format = String(req.query.format ?? 'json').trim().toLowerCase();
      const limit = Math.max(1, Math.min(2000, Number(req.query.limit ?? 500) || 500));

      const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
      const raw = await firestoreRunQueryCollection(
        'audit_logs',
        req.crmUser!.idToken,
        req.crmUser!.email,
        2000,
      );

      const filtered = raw
        .filter((item) => {
          if (!recordMatchesOrg(item, orgId)) return false;
          if (tableFilter && tableFilter !== 'all' && String(item.table_name ?? '') !== tableFilter) {
            return false;
          }
          if (actionFilter && actionFilter !== 'ALL' && String(item.action ?? '') !== actionFilter) {
            return false;
          }
          if (actorFilter) {
            const actorStr = `${String(item.actor_email ?? '')} ${String(item.actor_name ?? '')} ${String(item.actor_id ?? '')}`.toLowerCase();
            if (!actorStr.includes(actorFilter)) return false;
          }
          const occurred = String(item.occurred_at ?? '');
          if (fromFilter && occurred && occurred.slice(0, 10) < fromFilter) return false;
          if (toFilter && occurred && occurred.slice(0, 10) > toFilter) return false;
          if (qFilter) {
            const hay = JSON.stringify(item).toLowerCase();
            if (!hay.includes(qFilter)) return false;
          }
          return true;
        })
        .sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')))
        .slice(0, limit);

      if (format === 'csv') {
        const csv = buildCsvBuffer(
          ['ID', 'Fecha y hora', 'Módulo', 'Acción', 'ID Registro', 'Actor', 'Email', 'Resumen'],
          filtered.map((r) => {
            const afterObj = (r.after_data ?? {}) as Record<string, unknown> | null;
            const beforeObj = (r.before_data ?? {}) as Record<string, unknown> | null;
            const label = String(
              afterObj?.name ?? afterObj?.title ?? beforeObj?.name ?? beforeObj?.title ?? r.record_id ?? '',
            );
            return [
              r.id,
              r.occurred_at,
              r.table_name,
              r.action,
              r.record_id,
              r.actor_name,
              r.actor_email,
              label,
            ];
          }),
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="belira-auditoria-${new Date().toISOString().slice(0, 10)}.csv"`,
        );
        res.send(csv);
        return;
      }

      res.json({ count: filtered.length, items: filtered });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'No se pudo consultar la auditoría general.',
      });
    }
  });

  app.get('/api/audit/documents', requireCrmUser, async (req: AuthedRequest, res: Response) => {
    try {
      const docIdFilter = String(req.query.documentId ?? '').trim();
      const actionFilter = String(req.query.action ?? '').trim().toUpperCase();
      const actorFilter = String(req.query.actor ?? '').trim().toLowerCase();
      const fromFilter = String(req.query.from ?? '').trim();
      const toFilter = String(req.query.to ?? '').trim();
      const qFilter = String(req.query.q ?? '').trim().toLowerCase();
      const format = String(req.query.format ?? 'json').trim().toLowerCase();
      const limit = Math.max(1, Math.min(2000, Number(req.query.limit ?? 500) || 500));

      const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
      const [logsRaw, docsRaw] = await Promise.all([
        firestoreRunQueryCollection('document_logs', req.crmUser!.idToken, req.crmUser!.email, 2000),
        firestoreRunQueryCollection('documents', req.crmUser!.idToken, req.crmUser!.email, 1000).catch(
          (): Array<Record<string, unknown>> => [],
        ),
      ]);
      const logs = logsRaw.filter((item) => recordMatchesOrg(item, orgId));
      const docs = docsRaw.filter((item) => recordMatchesOrg(item, orgId));

      const docTitleMap = new Map<string, string>();
      docs.forEach((d) => {
        if (d.id) docTitleMap.set(String(d.id), String(d.title ?? d.file_name ?? ''));
      });

      const filtered = logs
        .map((item): Record<string, unknown> => ({
          ...item,
          document_title: docTitleMap.get(String(item.document_id ?? '')) || null,
        }))
        .filter((item) => {
          if (docIdFilter && String(item.document_id ?? '') !== docIdFilter) return false;
          if (actionFilter && actionFilter !== 'ALL' && String(item.action ?? '') !== actionFilter) {
            return false;
          }
          if (actorFilter) {
            const actorStr = `${String(item.actor_email ?? '')} ${String(item.actor_name ?? '')}`.toLowerCase();
            if (!actorStr.includes(actorFilter)) return false;
          }
          const occurred = String(item.occurred_at ?? '');
          if (fromFilter && occurred && occurred.slice(0, 10) < fromFilter) return false;
          if (toFilter && occurred && occurred.slice(0, 10) > toFilter) return false;
          if (qFilter) {
            const hay = `${String(item.document_title ?? '')} ${String(item.file_name ?? '')} ${String(item.details ?? '')} ${String(item.actor_name ?? '')} ${String(item.actor_email ?? '')}`.toLowerCase();
            if (!hay.includes(qFilter)) return false;
          }
          return true;
        })
        .sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')))
        .slice(0, limit);

      if (format === 'csv') {
        const csv = buildCsvBuffer(
          ['ID', 'Fecha y hora', 'Acción', 'Documento', 'Archivo', 'Versión', 'Actor', 'Email', 'Detalle'],
          filtered.map((r) => [
            r.id,
            r.occurred_at,
            r.action,
            r.document_title || r.document_id,
            r.file_name,
            r.version_number ?? '',
            r.actor_name,
            r.actor_email,
            r.details ?? '',
          ]),
        );
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="belira-auditoria-documental-${new Date().toISOString().slice(0, 10)}.csv"`,
        );
        res.send(csv);
        return;
      }

      res.json({ count: filtered.length, items: filtered });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'No se pudo consultar la auditoría documental.',
      });
    }
  });

  app.get('/api/backups/schedule', requireCrmUser, async (req: AuthedRequest, res: Response) => {
    try {
      const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
      const docId = orgId === DEFAULT_ORGANIZATION_ID ? 'workspace' : `${orgId}__workspace`;
      const schedule = await firestoreGetSingleDoc(`backup_schedules/${docId}`, req.crmUser!.idToken);
      res.json({ configured: Boolean(schedule), schedule });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'No se pudo leer la programación de respaldos.',
      });
    }
  });

  app.get('/api/backups/runs', requireCrmUser, async (req: AuthedRequest, res: Response) => {
    try {
      const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
      const runsRaw = await firestoreRunQueryCollection(
        'backup_runs',
        req.crmUser!.idToken,
        req.crmUser!.email,
        200,
      );
      const runs = runsRaw
        .filter((item) => recordMatchesOrg(item, orgId))
        .sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
      res.json({ count: runs.length, items: runs });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'No se pudo consultar el historial de respaldos.',
      });
    }
  });

  app.post('/api/backups/export', requireCrmUser, async (req: AuthedRequest, res: Response) => {
    try {
      const orgId = req.organizationId || DEFAULT_ORGANIZATION_ID;
      const includeAttachments = req.body?.includeAttachments !== false;
      const includeDocuments = req.body?.includeDocuments !== false;
      const triggerMode =
        req.body?.triggerMode === 'manual' || req.body?.triggerMode === 'scheduled'
          ? (req.body.triggerMode as 'manual' | 'scheduled')
          : 'api_export';

      const baseCollections = [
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
        'brand_investors',
        'stages',
        'profiles',
        'team_calendars',
        'automation_rules',
        'automation_alerts',
        'audit_logs',
      ];
      if (includeAttachments) baseCollections.push('message_attachments');
      if (includeDocuments) {
        baseCollections.push('document_folders', 'documents', 'document_versions', 'document_logs');
      }

      const entries = await Promise.all(
        baseCollections.map(async (colName) => {
          const items = await firestoreRunQueryCollection(
            colName,
            req.crmUser!.idToken,
            req.crmUser!.email,
            2000,
          ).catch(() => []);
          const scoped = items.filter((item) => recordMatchesOrg(item, orgId));
          return [colName, scoped] as const;
        }),
      );

      const collectionsData = Object.fromEntries(entries);
      const counts = Object.fromEntries(entries.map(([k, v]) => [k, v.length]));
      const totalRecords = entries.reduce((sum, [, v]) => sum + v.length, 0);

      const snapshotPayload = {
        app: 'BELIRA',
        version: 'etapa-7',
        organization_id: orgId,
        exported_at: new Date().toISOString(),
        exported_by: req.crmUser!.email,
        include_attachments: includeAttachments,
        include_documents: includeDocuments,
        total_records: totalRecords,
        counts,
        collections: collectionsData,
      };
      const jsonText = JSON.stringify(snapshotPayload, null, 2);
      const checksumSha256 = crypto.createHash('sha256').update(jsonText, 'utf8').digest('hex');
      const fileSizeBytes = Buffer.byteLength(jsonText, 'utf8');

      // Record immutable backup run audit log via caller token
      try {
        const memberships = await firestoreRunQueryCollection(
          'memberships',
          req.crmUser!.idToken,
          req.crmUser!.email,
          100,
        ).catch(() => []);
        const authUsers =
          orgId === DEFAULT_ORGANIZATION_ID
            ? await firestoreRunQueryCollection(
                'authorized_users',
                req.crmUser!.idToken,
                req.crmUser!.email,
                50,
              ).catch(() => [])
            : [];
        const memberEmails = Array.from(
          new Set([
            ...BOOTSTRAP_ADMIN_EMAILS,
            req.crmUser!.email.toLowerCase(),
            ...memberships
              .filter(
                (m) =>
                  recordMatchesOrg(m, orgId) &&
                  m.active === true &&
                  typeof m.email === 'string',
              )
              .map((m) => String(m.email).toLowerCase()),
            ...authUsers
              .filter((u) => u.active === true && typeof u.email === 'string')
              .map((u) => String(u.email).toLowerCase()),
          ]),
        ).slice(0, 30);
        const runId = `bkp_${crypto.randomBytes(8).toString('hex')}`;
        await firestoreCommitCreateWithTimestamps(
          `backup_runs/${runId}`,
          {
            id: runId,
            organization_id: orgId,
            trigger_mode: triggerMode,
            format: 'json',
            scope_summary: `Exportación API (${baseCollections.length} colecciones${includeAttachments ? ', con adjuntos' : ''}${includeDocuments ? ', con documentos' : ''})`.slice(0, 300),
            total_records: totalRecords,
            file_size_bytes: fileSizeBytes,
            checksum_sha256: checksumSha256,
            collections_included: baseCollections,
            actor_id: req.crmUser!.uid,
            actor_email: req.crmUser!.email,
            actor_name: req.crmUser!.email.split('@')[0] || req.crmUser!.email,
            member_emails: memberEmails,
          },
          ['occurred_at', 'created_at', 'updated_at'],
          req.crmUser!.idToken,
        );
      } catch {
        // non-fatal run log if rules/membership list unavailable
      }

      if (req.body?.download === true || req.query.download === '1') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="respaldo-belira-${new Date().toISOString().slice(0, 10)}.json"`,
        );
        res.setHeader('X-Backup-Sha256', checksumSha256);
        res.send(jsonText);
        return;
      }

      res.json({
        ok: true,
        checksumSha256,
        fileSizeBytes,
        totalRecords,
        counts,
        snapshot: snapshotPayload,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'No se pudo generar la exportación de respaldo.',
      });
    }
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`BELIRA CRM server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
