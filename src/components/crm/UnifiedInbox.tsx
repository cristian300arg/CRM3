import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookmarkPlus,
  CalendarDays,
  Check,
  CheckCheck,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderOpen,
  Inbox,
  Link2,
  LoaderCircle,
  Lock,
  MailOpen,
  MessageSquarePlus,
  PanelRightOpen,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  Share2,
  Tag,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  fetchWhatsAppTemplates,
  normalizeDigits,
  sendChannelApiReply,
  type IncomingWebhookMessage,
  type WhatsAppTemplate,
} from '../../lib/crm/channelSync';
import { useCrm } from '../../lib/crm/CrmContext';
import {
  ensureConversation,
  markConversationRead,
  markConversationUnread,
  recordDocumentTransferEvent,
  removeRecord,
  saveMessage,
  saveNote,
  updateConversationMeta,
  updateDocumentDetailsAndPermissions,
} from '../../lib/crm/db';
import { loadDocumentVersionBlob } from '../../lib/crm/docStorage';
import { extractEmailAddress, sendGmailEmail, type GmailMessageSummary } from '../../lib/crm/gmail';
import {
  classifyMediaKind,
  computeMessageType,
  type PendingAttachment,
} from '../../lib/crm/media';
import {
  areaNames,
  channelNames,
  conversationStatuses,
  conversationStatusLabels,
  dateLabel,
  generateId,
  safeExternalUrl,
  userInitials,
  type Channel,
  type ConversationStatus,
  type CrmArea,
  type DeliveryStatus,
  type RecordData,
} from '../../lib/crm/model';
import { EmailChannelIcon, InstagramBrandIcon, WhatsAppBrandIcon } from './BrandIcons';
import { Button, ConfirmDialog, Empty } from './Common';
import { MediaAttachmentPicker } from './MediaAttachmentPicker';
import {
  AttachmentRenderer,
  mapStoredAttachments,
  type DisplayAttachment,
} from './MessageItemCard';
import {
  DocumentPreviewModal,
  formatFileSize,
  triggerBlobDownload,
} from './DocumentPreviewModal';

interface UnifiedInboxProps {
  onNewMessageModal: (channel?: Channel, entityKey?: string) => void;
  onEditMessageModal: (msg: RecordData) => void;
  onDeleteMessageModal: (msg: RecordData) => void;
}

interface UnifiedThreadMessage {
  id: string;
  occurredAt: string;
  direction: 'sent' | 'received';
  subject: string;
  content: string;
  authorUid: string | null;
  authorLabel: string;
  senderAccount: string;
  area: CrmArea | null;
  verifiedExternal: boolean;
  attachments: DisplayAttachment[];
  legacyAttachmentName?: string | null;
  deliveryStatus?: DeliveryStatus | null;
  deliveryError?: string | null;
  templateName?: string | null;
  crmRecord?: RecordData;
}

interface UnifiedThread {
  key: string;
  source: 'crm' | 'live_webhook' | 'live_gmail';
  channel: Channel;
  convRecord: RecordData | null;
  entityKind: 'brands' | 'investors' | null;
  entityId: string | null;
  brand: RecordData | null;
  investor: RecordData | null;
  contact: RecordData | null;
  title: string;
  subtitle: string;
  contactPhone: string;
  contactEmail: string;
  contactInstagram: string;
  status: ConversationStatus;
  assigneeId: string | null;
  tags: string[];
  sharedWith: string[];
  unread: boolean;
  unreadCount: number;
  lastMessageAt: string;
  lastReceivedAt: string | null;
  lastMessagePreview: string;
  lastMessageDirection: 'sent' | 'received';
  lastRepliedBy: string | null;
  lastRepliedAt: string | null;
  area: CrmArea;
  messages: UnifiedThreadMessage[];
  liveWebhooks?: IncomingWebhookMessage[];
  liveGmail?: GmailMessageSummary;
  searchableText: string;
}

const PRESET_TAGS = ['Urgente', 'Seguimiento', 'Propuesta', 'VIP', 'Calificado'];

function ChannelIcon({ channel, size = 16 }: { channel: Channel; size?: number }) {
  if (channel === 'whatsapp') return <WhatsAppBrandIcon size={size} />;
  if (channel === 'instagram') return <InstagramBrandIcon size={size} />;
  return <EmailChannelIcon size={size} />;
}

function statusBadgeStyle(status: ConversationStatus): string {
  switch (status) {
    case 'pendiente':
      return 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30';
    case 'en_gestion':
      return 'bg-blue-500/15 text-blue-600 dark:text-blue-300 border-blue-500/30';
    case 'respondido':
      return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30';
    case 'cerrado':
      return 'bg-secondary text-muted-foreground border-border';
  }
}

function dayDividerLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Sin fecha';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfMsg) / 86_400_000);
  if (diffDays === 0) return 'Hoy';
  if (diffDays === 1) return 'Ayer';
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: 'short',
    year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  }).format(d);
}

export function UnifiedInbox({
  onNewMessageModal,
  onEditMessageModal,
  onDeleteMessageModal,
}: UnifiedInboxProps) {
  const {
    access,
    data,
    gmailToken,
    connectGmail,
    clearWorkspaceToken,
    serverChannelStatus,
    syncAllNow,
    syncingLive,
    authorName,
    myChannels,
    navigate,
    refreshTables,
    liveInboxEmails,
    liveWebhookMessages,
    dismissWebhookMessage,
  } = useCrm();

  // Left-column filters
  const [channelFilter, setChannelFilter] = useState<'all' | Channel>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ConversationStatus>('all');
  const [scopeFilter, setScopeFilter] = useState<
    'all' | 'mine' | 'unassigned' | 'shared' | 'unread'
  >('all');
  const [sectorFilter, setSectorFilter] = useState<'all' | CrmArea>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  // Selection & responsive panes
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'thread'>('list');
  const [detailsDrawerOpen, setDetailsDrawerOpen] = useState(false);

  // Composer state
  const [replyRecipient, setReplyRecipient] = useState('');
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [replyArea, setReplyArea] = useState<CrmArea>(myChannels.defaultArea);
  const [replyAttachments, setReplyAttachments] = useState<PendingAttachment[]>([]);
  const [sendingReply, setSendingReply] = useState(false);
  const [waComposeMode, setWaComposeMode] = useState<'text' | 'template'>('text');
  const [waTemplates, setWaTemplates] = useState<WhatsAppTemplate[]>([]);
  const [waTemplatesLoaded, setWaTemplatesLoaded] = useState(false);
  const [waTemplatesLoading, setWaTemplatesLoading] = useState(false);
  const [waTemplatesError, setWaTemplatesError] = useState<string | null>(null);
  const [waTemplatesWarning, setWaTemplatesWarning] = useState<string | null>(null);
  const [selectedTemplateKey, setSelectedTemplateKey] = useState('');
  const [templateParams, setTemplateParams] = useState<string[]>([]);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [pendingGmailConfirm, setPendingGmailConfirm] = useState<{
    to: string;
    subject: string;
    body: string;
    area: CrmArea;
    threadId?: string;
    inReplyTo?: string;
    attachments: PendingAttachment[];
    thread: UnifiedThread;
  } | null>(null);

  // Right-panel controls state
  const [newTagInput, setNewTagInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [showEntityNotes, setShowEntityNotes] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [sharePickerOpen, setSharePickerOpen] = useState(false);
  const [linkTarget, setLinkTarget] = useState('');
  const [linkArea, setLinkArea] = useState<CrmArea>(myChannels.defaultArea);
  const [linkingBusy, setLinkingBusy] = useState(false);
  const [linkDocId, setLinkDocId] = useState('');
  const [linkingDocBusy, setLinkingDocBusy] = useState(false);
  const [previewDocTarget, setPreviewDocTarget] = useState<{
    doc: RecordData;
    version: RecordData | null;
  } | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);

  const threadScrollRef = useRef<HTMLDivElement>(null);

  // Team directory (profiles + authorized active users)
  const teamMembers = useMemo(() => {
    const byUid = new Map<string, { uid: string; email: string; displayName: string }>();
    for (const p of data.profiles) {
      const uid = String(p.uid || p.id || '').trim();
      const email = String(p.email ?? '').trim().toLowerCase();
      if (!uid) continue;
      byUid.set(uid, {
        uid,
        email,
        displayName: String(p.display_name || email || 'Equipo'),
      });
    }
    if (!byUid.has(access.uid)) {
      byUid.set(access.uid, {
        uid: access.uid,
        email: access.email.toLowerCase(),
        displayName: access.displayName,
      });
    }
    return Array.from(byUid.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName, 'es'),
    );
  }, [data.profiles, access.uid, access.email, access.displayName]);

  const authorizedRoster = useMemo(() => {
    const byEmail = new Map<string, { email: string; displayName: string; uid: string | null }>();
    for (const au of data.authorized_users) {
      if (au.active === false) continue;
      const email = String(au.email ?? '').trim().toLowerCase();
      if (!email) continue;
      const prof = data.profiles.find((p) => String(p.email ?? '').trim().toLowerCase() === email);
      byEmail.set(email, {
        email,
        displayName: String(prof?.display_name || au.display_name || email),
        uid: prof ? String(prof.uid || prof.id) : null,
      });
    }
    for (const m of teamMembers) {
      if (m.email && !byEmail.has(m.email)) {
        byEmail.set(m.email, { email: m.email, displayName: m.displayName, uid: m.uid });
      }
    }
    return Array.from(byEmail.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName, 'es'),
    );
  }, [data.authorized_users, data.profiles, teamMembers]);

  // Build unified threads (CRM conversations + unmatched live webhook/gmail items)
  const threads = useMemo<UnifiedThread[]>(() => {
    const brandMap = new Map(data.brands.map((b) => [b.id, b]));
    const investorMap = new Map(data.investors.map((i) => [i.id, i]));
    const contactMap = new Map(data.contacts.map((c) => [c.id, c]));
    const convMap = new Map(data.conversations.map((c) => [c.id, c]));

    const groupedMsgs = new Map<string, RecordData[]>();
    for (const m of data.messages) {
      const convId =
        m.conversation_id ||
        (m.brand_id
          ? `conv_brands_${m.brand_id}_${m.channel || 'email'}`
          : m.investor_id
            ? `conv_investors_${m.investor_id}_${m.channel || 'email'}`
            : `orphan_${m.id}`);
      const list = groupedMsgs.get(convId) ?? [];
      list.push(m);
      groupedMsgs.set(convId, list);
    }

    // Ensure conversations without messages yet are still represented if present in Firestore
    for (const c of data.conversations) {
      if (!groupedMsgs.has(c.id)) {
        groupedMsgs.set(c.id, []);
      }
    }

    const out: UnifiedThread[] = [];

    for (const [convId, rawMsgs] of groupedMsgs.entries()) {
      const convRecord = convMap.get(convId) ?? null;
      const sortedMsgs = [...rawMsgs].sort((a, b) =>
        String(a.occurred_at ?? a.created_at ?? '').localeCompare(
          String(b.occurred_at ?? b.created_at ?? ''),
        ),
      );
      const latestMsg = sortedMsgs[sortedMsgs.length - 1] ?? null;

      const rawCh = convRecord?.channel ?? latestMsg?.channel ?? 'email';
      const channel: Channel =
        rawCh === 'whatsapp' || rawCh === 'instagram' ? rawCh : 'email';

      const brandId = convRecord?.brand_id ?? latestMsg?.brand_id ?? null;
      const investorId = convRecord?.investor_id ?? latestMsg?.investor_id ?? null;
      const brand = brandId ? brandMap.get(brandId) ?? null : null;
      const investor = investorId ? investorMap.get(investorId) ?? null : null;
      const entityKind: 'brands' | 'investors' | null = brand
        ? 'brands'
        : investor
          ? 'investors'
          : null;
      const entityId = brand?.id ?? investor?.id ?? null;

      const explicitContactId =
        convRecord?.contact_id ??
        [...sortedMsgs].reverse().find((m) => m.contact_id)?.contact_id ??
        null;
      const contact =
        (explicitContactId ? contactMap.get(explicitContactId) ?? null : null) ||
        data.contacts.find(
          (c) => (brand && c.brand_id === brand.id) || (investor && c.investor_id === investor.id),
        ) ||
        null;

      const latestReceived = [...sortedMsgs].reverse().find((m) => m.direction === 'received') ?? null;
      const latestSent = [...sortedMsgs].reverse().find((m) => m.direction === 'sent') ?? null;

      const contactEmail =
        contact?.email?.trim() ||
        String(brand?.details?.email ?? investor?.details?.email ?? '').trim() ||
        (channel === 'email'
          ? extractEmailAddress(latestReceived?.sender_account ?? convRecord?.external_account ?? '')
          : '') ||
        '';
      const contactPhone =
        contact?.phone?.trim() ||
        String(
          brand?.details?.whatsapp ??
            brand?.details?.phone ??
            investor?.details?.whatsapp ??
            investor?.details?.phone ??
            '',
        ).trim() ||
        (channel === 'whatsapp'
          ? String(latestReceived?.sender_account ?? convRecord?.external_account ?? '').trim()
          : '');
      const contactInstagram =
        String(brand?.details?.instagram ?? investor?.details?.instagram ?? '').trim() ||
        (channel === 'instagram'
          ? String(latestReceived?.sender_account ?? convRecord?.external_account ?? '').trim()
          : '');

      const title =
        brand?.name ||
        investor?.name ||
        contact?.name ||
        convRecord?.external_account ||
        latestReceived?.sender_account ||
        channelNames[channel];

      const subtitle =
        (contact?.name && (brand || investor) ? `${contact.name} · ` : '') +
        (channel === 'whatsapp'
          ? contactPhone || 'WhatsApp Business'
          : channel === 'instagram'
            ? contactInstagram
              ? contactInstagram.startsWith('@') || /^\d+$/.test(contactInstagram)
                ? contactInstagram
                : `@${contactInstagram}`
              : 'Instagram Direct'
            : contactEmail || 'Correo electrónico');

      const rawStatus = convRecord?.status;
      const status: ConversationStatus =
        rawStatus === 'pendiente' ||
        rawStatus === 'en_gestion' ||
        rawStatus === 'respondido' ||
        rawStatus === 'cerrado'
          ? rawStatus
          : latestMsg?.direction === 'sent'
            ? 'respondido'
            : 'pendiente';

      const lastMessageAt =
        String(
          convRecord?.last_message_at ||
            latestMsg?.occurred_at ||
            convRecord?.updated_at ||
            convRecord?.created_at ||
            '',
        ) || new Date().toISOString();

      const lastMessageDirection: 'sent' | 'received' =
        convRecord?.last_message_direction === 'sent' ||
        latestMsg?.direction === 'sent'
          ? 'sent'
          : 'received';

      const lastMessagePreview =
        String(
          convRecord?.last_message_preview ||
            (latestMsg
              ? latestMsg.subject
                ? `${latestMsg.subject} — ${latestMsg.content ?? ''}`
                : latestMsg.content ?? ''
              : 'Conversación creada'),
        ).slice(0, 200);

      const unreadCountRaw = typeof convRecord?.unread_count === 'number' ? convRecord.unread_count : null;
      const readByMap = convRecord?.read_by ?? {};
      const myReadAt = typeof readByMap[access.uid] === 'string' ? readByMap[access.uid] : null;
      const unread =
        unreadCountRaw !== null
          ? unreadCountRaw > 0
          : Boolean(latestMsg?.direction === 'received' && !myReadAt && status === 'pendiente');
      const unreadCount = unread ? Math.max(1, unreadCountRaw ?? 1) : 0;

      const area: CrmArea =
        latestMsg?.area === 'ventas' || (!brand && investor) ? 'ventas' : 'formato';

      const threadMsgs: UnifiedThreadMessage[] = sortedMsgs.map((m) => ({
        id: m.id,
        occurredAt: m.occurred_at || m.created_at || new Date().toISOString(),
        direction: m.direction === 'received' ? 'received' : 'sent',
        subject: m.subject ?? '',
        content: m.content ?? '',
        authorUid: m.created_by ?? null,
        authorLabel:
          m.direction === 'sent'
            ? authorName(m.created_by)
            : contact?.name || m.sender_account || title,
        senderAccount: m.sender_account ?? '',
        area: m.area === 'ventas' ? 'ventas' : m.area === 'formato' ? 'formato' : null,
        verifiedExternal: Boolean(m.external_id),
        attachments: mapStoredAttachments(data.message_attachments, m.id),
        legacyAttachmentName: m.attachment_name,
        deliveryStatus: m.delivery_status ?? null,
        deliveryError: m.delivery_error ?? null,
        templateName: m.template_name ?? null,
        crmRecord: m,
      }));

      const tags = Array.isArray(convRecord?.tags)
        ? convRecord.tags.filter((t): t is string => typeof t === 'string')
        : [];
      const sharedWith = Array.isArray(convRecord?.shared_with)
        ? convRecord.shared_with.filter((s): s is string => typeof s === 'string')
        : [];

      const searchableText = [
        title,
        contact?.name,
        contactPhone,
        normalizeDigits(contactPhone),
        contactEmail,
        contactInstagram,
        brand?.sector,
        investor?.city,
        ...tags,
        ...threadMsgs.map((m) => `${m.subject} ${m.content} ${m.senderAccount}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      out.push({
        key: convRecord?.id ?? convId,
        source: 'crm',
        channel,
        convRecord,
        entityKind,
        entityId,
        brand,
        investor,
        contact,
        title,
        subtitle,
        contactPhone,
        contactEmail,
        contactInstagram,
        status,
        assigneeId: convRecord?.assignee_id ?? null,
        tags,
        sharedWith,
        unread: unread,
        unreadCount,
        lastMessageAt,
        lastReceivedAt: latestReceived?.occurred_at ?? latestReceived?.created_at ?? null,
        lastMessagePreview,
        lastMessageDirection,
        lastRepliedBy: convRecord?.last_replied_by ?? latestSent?.created_by ?? null,
        lastRepliedAt: convRecord?.last_replied_at ?? latestSent?.occurred_at ?? null,
        area,
        messages: threadMsgs,
        searchableText,
      });
    }

    // 2. Unmatched live WhatsApp / Instagram webhooks grouped by channel+senderAccount
    const webhookGroups = new Map<string, IncomingWebhookMessage[]>();
    for (const w of liveWebhookMessages) {
      if (data.messages.some((m) => m.external_id === w.externalId)) continue;
      const gKey = `wh:${w.channel}:${w.senderAccount}`;
      const list = webhookGroups.get(gKey) ?? [];
      list.push(w);
      webhookGroups.set(gKey, list);
    }
    for (const [gKey, items] of webhookGroups.entries()) {
      const sorted = [...items].sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
      const latest = sorted[sorted.length - 1];
      out.push({
        key: gKey,
        source: 'live_webhook',
        channel: latest.channel,
        convRecord: null,
        entityKind: null,
        entityId: null,
        brand: null,
        investor: null,
        contact: null,
        title: latest.senderName || latest.senderAccount,
        subtitle: `${channelNames[latest.channel]} · Sin vincular (${latest.senderAccount})`,
        contactPhone: latest.channel === 'whatsapp' ? latest.senderAccount : '',
        contactEmail: '',
        contactInstagram: latest.channel === 'instagram' ? latest.senderAccount : '',
        status: 'pendiente',
        assigneeId: null,
        tags: ['Sin vincular'],
        sharedWith: [],
        unread: true,
        unreadCount: sorted.length,
        lastMessageAt: latest.occurredAt,
        lastReceivedAt: latest.occurredAt,
        lastMessagePreview: latest.content.slice(0, 200),
        lastMessageDirection: 'received',
        lastRepliedBy: null,
        lastRepliedAt: null,
        area: myChannels.defaultArea,
        messages: sorted.map((w) => ({
          id: w.id,
          occurredAt: w.occurredAt,
          direction: 'received',
          subject: '',
          content: w.content,
          authorUid: null,
          authorLabel: w.senderName || w.senderAccount,
          senderAccount: w.senderAccount,
          area: null,
          verifiedExternal: true,
          attachments: w.attachments.map((att, idx) => ({
            id: `${w.id}_${idx}`,
            fileName: att.fileName,
            mimeType: att.mimeType,
            fileSize: 0,
            mediaKind: att.mediaKind,
            externalUrl: att.externalUrl,
          })),
        })),
        liveWebhooks: sorted,
        searchableText: [
          latest.senderName,
          latest.senderAccount,
          normalizeDigits(latest.senderAccount),
          ...sorted.map((i) => i.content),
        ]
          .join(' ')
          .toLowerCase(),
      });
    }

    // 3. Unmatched live Gmail messages
    for (const g of liveInboxEmails) {
      if (data.messages.some((m) => m.external_id === g.externalId)) continue;
      out.push({
        key: `gmail:${g.externalId}`,
        source: 'live_gmail',
        channel: 'email',
        convRecord: null,
        entityKind: null,
        entityId: null,
        brand: null,
        investor: null,
        contact: null,
        title: g.from || g.fromEmail,
        subtitle: `Gmail sin vincular · ${g.fromEmail}`,
        contactPhone: '',
        contactEmail: g.fromEmail,
        contactInstagram: '',
        status: 'pendiente',
        assigneeId: null,
        tags: ['Sin vincular'],
        sharedWith: [],
        unread: true,
        unreadCount: 1,
        lastMessageAt: g.occurredAt,
        lastReceivedAt: g.occurredAt,
        lastMessagePreview: `${g.subject} — ${g.content}`.slice(0, 200),
        lastMessageDirection: 'received',
        lastRepliedBy: null,
        lastRepliedAt: null,
        area: myChannels.defaultArea,
        messages: [
          {
            id: g.externalId,
            occurredAt: g.occurredAt,
            direction: 'received',
            subject: g.subject,
            content: g.content,
            authorUid: null,
            authorLabel: g.from || g.fromEmail,
            senderAccount: g.fromEmail,
            area: null,
            verifiedExternal: true,
            attachments: g.attachments.map((att) => ({
              id: `${g.externalId}_${att.attachmentId}`,
              fileName: att.fileName,
              mimeType: att.mimeType,
              fileSize: att.size,
              mediaKind: att.mediaKind,
              gmailMessageId: g.externalId,
              gmailAttachmentId: att.attachmentId,
            })),
          },
        ],
        liveGmail: g,
        searchableText: `${g.from} ${g.fromEmail} ${g.subject} ${g.content}`.toLowerCase(),
      });
    }

    return out.sort((a, b) => String(b.lastMessageAt).localeCompare(String(a.lastMessageAt)));
  }, [
    data.brands,
    data.investors,
    data.contacts,
    data.conversations,
    data.messages,
    data.message_attachments,
    liveWebhookMessages,
    liveInboxEmails,
    access.uid,
    authorName,
    myChannels.defaultArea,
  ]);

  const allAvailableTags = useMemo(() => {
    const set = new Set<string>();
    for (const t of threads) {
      for (const tag of t.tags) set.add(tag);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [threads]);

  const channelCounts = useMemo(() => {
    const counts = { all: 0, whatsapp: 0, instagram: 0, email: 0, unread: 0 };
    for (const t of threads) {
      counts.all++;
      counts[t.channel]++;
      if (t.unread) counts.unread++;
    }
    return counts;
  }, [threads]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    const myEmail = access.email.trim().toLowerCase();
    return threads.filter((t) => {
      if (channelFilter !== 'all' && t.channel !== channelFilter) return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (sectorFilter !== 'all' && t.area !== sectorFilter) return false;
      if (tagFilter !== 'all' && !t.tags.includes(tagFilter)) return false;
      if (scopeFilter === 'mine' && t.assigneeId !== access.uid) return false;
      if (scopeFilter === 'unassigned' && t.assigneeId) return false;
      if (
        scopeFilter === 'shared' &&
        !t.sharedWith.includes(myEmail) &&
        !t.sharedWith.includes(access.uid)
      ) {
        return false;
      }
      if (scopeFilter === 'unread' && !t.unread) return false;
      if (q && !t.searchableText.includes(q)) return false;
      return true;
    });
  }, [
    threads,
    channelFilter,
    statusFilter,
    sectorFilter,
    tagFilter,
    scopeFilter,
    search,
    access.uid,
    access.email,
  ]);

  // Keep active selection valid
  const selectedThread = useMemo(() => {
    if (!selectedKey) return filteredThreads[0] ?? null;
    return (
      filteredThreads.find((t) => t.key === selectedKey) ??
      threads.find((t) => t.key === selectedKey) ??
      filteredThreads[0] ??
      null
    );
  }, [selectedKey, filteredThreads, threads]);

  useEffect(() => {
    if (!selectedKey && filteredThreads.length > 0) {
      setSelectedKey(filteredThreads[0].key);
    }
  }, [selectedKey, filteredThreads]);

  // Reset composer fields when switching conversation
  useEffect(() => {
    if (!selectedThread) return;
    setReplyBody('');
    setReplyAttachments([]);
    setNoteInput('');
    setNewTagInput('');
    setReplyArea(selectedThread.area);
    setLinkArea(selectedThread.area);
    setWaComposeMode('text');
    setTemplateParams([]);

    if (selectedThread.channel === 'email') {
      setReplyRecipient(selectedThread.contactEmail);
      const lastSubj =
        [...selectedThread.messages].reverse().find((m) => m.subject)?.subject ||
        `Seguimiento ${selectedThread.title}`;
      setReplySubject(/^re:/i.test(lastSubj) ? lastSubj : `Re: ${lastSubj}`);
    } else if (selectedThread.channel === 'whatsapp') {
      setReplyRecipient(selectedThread.contactPhone);
      setReplySubject('');
    } else {
      setReplyRecipient(selectedThread.contactInstagram);
      setReplySubject('');
    }

    if (!selectedThread.entityId) {
      const firstB = data.brands[0]?.id ? `b:${data.brands[0].id}` : '';
      const firstI = data.investors[0]?.id ? `i:${data.investors[0].id}` : '';
      setLinkTarget(firstB || firstI);
    }

    // Mark conversation read when opened if CRM conversation and currently unread
    if (selectedThread.source === 'crm' && selectedThread.convRecord && selectedThread.unread) {
      void markConversationRead(access, selectedThread.convRecord.id);
    }

    // Scroll thread to newest message
    window.setTimeout(() => {
      const el = threadScrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, 60);
  }, [selectedThread?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep 24h WhatsApp customer service window countdown ticking every minute
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  async function loadWhatsAppTemplates() {
    setWaTemplatesLoading(true);
    setWaTemplatesError(null);
    setWaTemplatesWarning(null);
    try {
      const res = await fetchWhatsAppTemplates();
      setWaTemplates(res.templates);
      setWaTemplatesLoaded(true);
      setWaTemplatesWarning(res.warning ?? null);
      setWaTemplatesError(res.error ?? null);
      if (res.templates.length > 0 && !selectedTemplateKey) {
        const firstApproved =
          res.templates.find((t) => t.status === 'APPROVED') ?? res.templates[0];
        setSelectedTemplateKey(`${firstApproved.name}::${firstApproved.language}`);
      }
    } finally {
      setWaTemplatesLoading(false);
    }
  }

  useEffect(() => {
    if (
      selectedThread?.channel === 'whatsapp' &&
      serverChannelStatus?.whatsappApiReady &&
      !waTemplatesLoaded &&
      !waTemplatesLoading
    ) {
      void loadWhatsAppTemplates();
    }
  }, [selectedThread?.channel, serverChannelStatus?.whatsappApiReady, waTemplatesLoaded, waTemplatesLoading]); // eslint-disable-line react-hooks/exhaustive-deps

  const waWindowStatus = useMemo(() => {
    if (!selectedThread || selectedThread.channel !== 'whatsapp') return null;
    if (!selectedThread.lastReceivedAt) {
      return {
        open: false,
        remainingLabel: null as string | null,
        detail: 'Sin mensaje entrante previo: Meta exige plantilla aprobada para iniciar.',
      };
    }
    const lastMs = Date.parse(selectedThread.lastReceivedAt);
    if (Number.isNaN(lastMs)) {
      return {
        open: false,
        remainingLabel: null,
        detail: 'Sin fecha de último mensaje entrante.',
      };
    }
    const remainingMs = lastMs + 24 * 60 * 60 * 1000 - nowTick;
    if (remainingMs <= 0) {
      return {
        open: false,
        remainingLabel: null,
        detail: 'Ventana de 24 hs cerrada: usá una plantilla aprobada para reabrir la conversación.',
      };
    }
    const totalMins = Math.floor(remainingMs / 60_000);
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    return {
      open: true,
      remainingLabel: `${hours}h ${mins}m restantes`,
      detail: 'Dentro de la ventana de atención de 24 hs: podés enviar mensajes libres y adjuntos.',
    };
  }, [selectedThread, nowTick]);

  const activeWaTemplate = useMemo(() => {
    if (!selectedTemplateKey) return null;
    return (
      waTemplates.find((t) => `${t.name}::${t.language}` === selectedTemplateKey) ?? null
    );
  }, [waTemplates, selectedTemplateKey]);

  const activeWaTemplateBody = useMemo(() => {
    if (!activeWaTemplate) return '';
    return activeWaTemplate.components.find((c) => c.type === 'BODY')?.text ?? '';
  }, [activeWaTemplate]);

  const activeWaParamCount = useMemo(() => {
    if (!activeWaTemplateBody) return 0;
    let maxIdx = 0;
    const regex = /\{\{(\d+)\}\}/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(activeWaTemplateBody)) !== null) {
      const idx = Number(match[1]);
      if (Number.isFinite(idx) && idx > maxIdx) maxIdx = idx;
    }
    return Math.min(10, maxIdx);
  }, [activeWaTemplateBody]);

  const activeWaPreview = useMemo(() => {
    if (!activeWaTemplateBody) {
      return activeWaTemplate ? `[Plantilla WhatsApp: ${activeWaTemplate.name}]` : '';
    }
    return activeWaTemplateBody.replace(/\{\{(\d+)\}\}/g, (_full, numStr: string) => {
      const idx = Number(numStr) - 1;
      const val = (templateParams[idx] ?? '').trim();
      return val || `{{${numStr}}}`;
    });
  }, [activeWaTemplate, activeWaTemplateBody, templateParams]);

  // Related contacts, internal notes, and commercial activities for the right panel
  const entityContacts = useMemo(() => {
    if (!selectedThread?.entityId || !selectedThread.entityKind) return [];
    return data.contacts.filter((c) =>
      selectedThread.entityKind === 'brands'
        ? c.brand_id === selectedThread.entityId
        : c.investor_id === selectedThread.entityId,
    );
  }, [data.contacts, selectedThread?.entityId, selectedThread?.entityKind]);

  const internalNotes = useMemo(() => {
    if (!selectedThread || selectedThread.source !== 'crm') return [];
    const convId = selectedThread.convRecord?.id ?? selectedThread.key;
    return data.notes
      .filter((n) => {
        if (n.conversation_id === convId) return true;
        if (showEntityNotes && selectedThread.entityId) {
          return selectedThread.entityKind === 'brands'
            ? n.brand_id === selectedThread.entityId
            : n.investor_id === selectedThread.entityId;
        }
        return false;
      })
      .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  }, [data.notes, selectedThread, showEntityNotes]);

  const relatedActivities = useMemo(() => {
    if (!selectedThread?.entityId || !selectedThread.entityKind) {
      return { tasks: [], meetings: [], calls: [] };
    }
    const matches = (r: RecordData) =>
      selectedThread.entityKind === 'brands'
        ? r.brand_id === selectedThread.entityId
        : r.investor_id === selectedThread.entityId;
    return {
      tasks: data.tasks.filter((t) => matches(t) && t.status !== 'Completada').slice(0, 4),
      meetings: data.meetings.filter((m) => matches(m) && m.status !== 'Cancelada').slice(0, 4),
      calls: data.calls.filter(matches).slice(0, 3),
    };
  }, [data.tasks, data.meetings, data.calls, selectedThread?.entityId, selectedThread?.entityKind]);

  const linkedDocuments = useMemo(() => {
    if (!selectedThread) return [];
    const convId = selectedThread.convRecord?.id ?? null;
    return data.documents
      .filter((d) => {
        if (d.archived) return false;
        if (convId && d.conversation_id === convId) return true;
        if (selectedThread.entityKind === 'brands' && selectedThread.entityId && d.brand_id === selectedThread.entityId) {
          return true;
        }
        if (
          selectedThread.entityKind === 'investors' &&
          selectedThread.entityId &&
          d.investor_id === selectedThread.entityId
        ) {
          return true;
        }
        return false;
      })
      .slice(0, 12);
  }, [data.documents, selectedThread]);

  const linkableDocuments = useMemo(() => {
    if (!selectedThread || selectedThread.source !== 'crm') return [];
    const convId = selectedThread.convRecord?.id ?? null;
    return data.documents
      .filter((d) => {
        if (d.archived) return false;
        if (convId && d.conversation_id === convId) return false;
        const canEdit =
          access.isAdmin ||
          d.created_by === access.uid ||
          Boolean(d.allow_team_edit) ||
          (Array.isArray(d.edit_uids) && d.edit_uids.includes(access.uid));
        return canEdit;
      })
      .slice(0, 60);
  }, [data.documents, selectedThread, access.isAdmin, access.uid]);

  function currentDocVersion(docRec: RecordData): RecordData | null {
    const vers = data.document_versions
      .filter((v) => v.document_id === docRec.id)
      .sort((a, b) => Number(b.version_number ?? 0) - Number(a.version_number ?? 0));
    if (docRec.current_version_id) {
      const exact = vers.find((v) => v.id === docRec.current_version_id);
      if (exact) return exact;
    }
    return vers[0] ?? null;
  }

  async function handleLinkDocumentToConversation() {
    if (!selectedThread || selectedThread.source !== 'crm' || !linkDocId) return;
    const docRec = data.documents.find((d) => d.id === linkDocId);
    if (!docRec) return;
    setLinkingDocBusy(true);
    try {
      const convId = await ensureConvIdForThread(selectedThread);
      if (!convId) return;
      const vers = data.document_versions.filter((v) => v.document_id === docRec.id);
      await updateDocumentDetailsAndPermissions(access, docRec, vers, {
        title: docRec.title || docRec.file_name || 'Documento',
        description: docRec.description ?? '',
        category: docRec.category ?? 'Otro',
        folder_id: docRec.folder_id ?? null,
        brand_id:
          docRec.brand_id ??
          (selectedThread.entityKind === 'brands' ? selectedThread.entityId : null),
        investor_id:
          docRec.investor_id ??
          (selectedThread.entityKind === 'investors' ? selectedThread.entityId : null),
        contact_id: docRec.contact_id ?? selectedThread.contact?.id ?? null,
        opportunity_id: docRec.opportunity_id ?? null,
        conversation_id: convId,
        project_name: docRec.project_name ?? null,
        tags: Array.isArray(docRec.tags) ? docRec.tags : [],
      });
      await refreshTables(['documents']);
      setLinkDocId('');
      toast.success('Documento asociado a esta conversación.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo asociar el documento.');
    } finally {
      setLinkingDocBusy(false);
    }
  }

  async function handleDownloadLinkedDoc(docRec: RecordData, verRec: RecordData | null) {
    const v = verRec ?? currentDocVersion(docRec);
    if (!v) return;
    try {
      const blob = await loadDocumentVersionBlob(v);
      triggerBlobDownload(blob, v.file_name || docRec.file_name || 'documento');
      await recordDocumentTransferEvent(access, docRec, v, 'DOWNLOAD').catch(() => undefined);
      toast.success('Descarga iniciada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo descargar el documento.');
    }
  }

  // Handlers
  async function ensureConvIdForThread(thread: UnifiedThread): Promise<string | null> {
    if (thread.convRecord) return thread.convRecord.id;
    if (!thread.entityKind || !thread.entityId) return null;
    return await ensureConversation(access, thread.entityKind, thread.entityId, thread.channel, {
      contact_id: thread.contact?.id ?? null,
      status: thread.status,
      external_account: thread.contactPhone || thread.contactEmail || thread.contactInstagram || null,
    });
  }

  async function handleUpdateMeta(patch: Parameters<typeof updateConversationMeta>[2]) {
    if (!selectedThread || selectedThread.source !== 'crm') return;
    setSavingMeta(true);
    try {
      const convId = await ensureConvIdForThread(selectedThread);
      if (!convId) return;
      await updateConversationMeta(access, convId, patch);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo actualizar la conversación.');
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleToggleReadState() {
    if (!selectedThread || selectedThread.source !== 'crm') return;
    const convId = await ensureConvIdForThread(selectedThread);
    if (!convId) return;
    if (selectedThread.unread) {
      await markConversationRead(access, convId);
      toast.success('Conversación marcada como leída.');
    } else {
      await markConversationUnread(access, convId);
      toast.success('Conversación marcada como no leída.');
    }
  }

  async function handleAddTag(rawTag: string) {
    if (!selectedThread || selectedThread.source !== 'crm') return;
    const clean = rawTag.trim().slice(0, 40);
    if (!clean) return;
    if (selectedThread.tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setNewTagInput('');
      return;
    }
    await handleUpdateMeta({ tags: [...selectedThread.tags, clean] });
    setNewTagInput('');
  }

  async function handleRemoveTag(tag: string) {
    if (!selectedThread || selectedThread.source !== 'crm') return;
    await handleUpdateMeta({ tags: selectedThread.tags.filter((t) => t !== tag) });
  }

  async function handleToggleShareEmail(email: string) {
    if (!selectedThread || selectedThread.source !== 'crm') return;
    const lower = email.trim().toLowerCase();
    const exists = selectedThread.sharedWith.includes(lower);
    const next = exists
      ? selectedThread.sharedWith.filter((e) => e !== lower)
      : [...selectedThread.sharedWith, lower];
    await handleUpdateMeta({ shared_with: next });
    toast.success(
      exists
        ? `Se quitó a ${email} de la conversación.`
        : `Conversación compartida con ${email}.`,
    );
  }

  async function handleAddInternalNote(e: FormEvent) {
    e.preventDefault();
    if (!selectedThread || selectedThread.source !== 'crm') return;
    const content = noteInput.trim();
    if (!content) return;
    if (!selectedThread.entityId || !selectedThread.entityKind) {
      toast.error('Asociá la conversación a una Marca o Inversor antes de agregar notas internas.');
      return;
    }
    setSavingNote(true);
    try {
      const convId = await ensureConvIdForThread(selectedThread);
      await saveNote(access, null, {
        brand_id: selectedThread.entityKind === 'brands' ? selectedThread.entityId : null,
        investor_id: selectedThread.entityKind === 'investors' ? selectedThread.entityId : null,
        conversation_id: convId,
        parent_id: null,
        content,
      });
      setNoteInput('');
      toast.success('Nota interna guardada (no visible para el contacto).');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la nota interna.');
    } finally {
      setSavingNote(false);
    }
  }

  async function handleDeleteNote(noteId: string) {
    try {
      await removeRecord(access, 'notes', noteId);
      toast.success('Nota interna eliminada.');
    } catch {
      toast.error('No se pudo eliminar la nota.');
    }
  }

  async function handleLinkUnmatchedThread(e: FormEvent) {
    e.preventDefault();
    if (!selectedThread || !linkTarget) {
      toast.error('Elegí una marca o inversor para vincular.');
      return;
    }
    const [prefix, entityId] = linkTarget.split(':');
    const kind = prefix === 'i' ? 'investors' : 'brands';
    setLinkingBusy(true);
    try {
      const convId = await ensureConversation(access, kind, entityId, selectedThread.channel, {
        status: 'pendiente',
        external_account:
          selectedThread.contactPhone ||
          selectedThread.contactEmail ||
          selectedThread.contactInstagram ||
          null,
      });

      if (selectedThread.source === 'live_webhook' && selectedThread.liveWebhooks) {
        for (const w of selectedThread.liveWebhooks) {
          const atts: PendingAttachment[] = w.attachments.map((att) => ({
            id: generateId(),
            fileName: att.fileName,
            mimeType: att.mimeType,
            fileSize: 0,
            mediaKind: att.mediaKind,
            dataUrl: null,
            externalUrl: att.externalUrl,
          }));
          await saveMessage(access, null, {
            conversation_id: convId,
            brand_id: kind === 'brands' ? entityId : null,
            investor_id: kind === 'investors' ? entityId : null,
            channel: w.channel,
            contact_id: null,
            direction: 'received',
            subject: '',
            content: w.content,
            external_id: w.externalId,
            occurred_at: w.occurredAt,
            attachment_name: atts.map((a) => a.fileName).join(', ') || null,
            attachments: atts,
            message_type: computeMessageType(atts),
            area: linkArea,
            sender_account: w.senderAccount,
          });
          await dismissWebhookMessage(w.id);
        }
      } else if (selectedThread.source === 'live_gmail' && selectedThread.liveGmail) {
        const g = selectedThread.liveGmail;
        const atts: PendingAttachment[] = g.attachments.map((att) => ({
          id: generateId(),
          fileName: att.fileName,
          mimeType: att.mimeType,
          fileSize: att.size,
          mediaKind: classifyMediaKind(att.mimeType, att.fileName),
          dataUrl: null,
          gmailMessageId: g.externalId,
          gmailAttachmentId: att.attachmentId,
        }));
        await saveMessage(access, null, {
          conversation_id: convId,
          brand_id: kind === 'brands' ? entityId : null,
          investor_id: kind === 'investors' ? entityId : null,
          channel: 'email',
          contact_id: null,
          direction: 'received',
          subject: g.subject,
          content: g.content,
          external_id: g.externalId,
          occurred_at: g.occurredAt,
          attachment_name: atts.map((a) => a.fileName).join(', ') || null,
          attachments: atts,
          message_type: computeMessageType(atts),
          area: linkArea,
          sender_account: g.from.slice(0, 200),
        });
      }

      await refreshTables(['conversations', 'messages', 'message_attachments']);
      setSelectedKey(convId);
      toast.success('Conversación vinculada a la ficha del CRM.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo vincular la conversación.');
    } finally {
      setLinkingBusy(false);
    }
  }

  function handleSubmitReply(e: FormEvent) {
    e.preventDefault();
    if (!selectedThread) return;

    if (selectedThread.channel === 'whatsapp' && waComposeMode === 'template') {
      if (!activeWaTemplate) {
        toast.error('Seleccioná una plantilla aprobada de WhatsApp.');
        return;
      }
      for (let i = 0; i < activeWaParamCount; i++) {
        if (!(templateParams[i] ?? '').trim()) {
          toast.error(`Completá el parámetro {{${i + 1}}} de la plantilla.`);
          return;
        }
      }
      void executeSocialReply(selectedThread);
      return;
    }

    const text = replyBody.trim();
    if (!text && replyAttachments.length === 0) {
      toast.error('Escribí un mensaje o adjuntá un archivo.');
      return;
    }

    if (selectedThread.channel === 'email') {
      const to = replyRecipient.trim();
      if (!to || !to.includes('@')) {
        toast.error('Indicá un correo de destino válido.');
        return;
      }
      setPendingGmailConfirm({
        to,
        subject: replySubject.trim() || `Seguimiento ${selectedThread.title}`,
        body: text || 'Adjunto archivo(s).',
        area: replyArea,
        threadId: selectedThread.liveGmail?.threadId,
        inReplyTo: selectedThread.liveGmail?.rfcMessageId,
        attachments: replyAttachments,
        thread: selectedThread,
      });
      return;
    }

    void executeSocialReply(selectedThread);
  }

  async function confirmSendGmailReply() {
    if (!pendingGmailConfirm) return;
    let token = gmailToken;
    if (!token) {
      token = await connectGmail();
      if (!token) return;
    }
    const { thread, to, subject, body, area, threadId, inReplyTo, attachments } =
      pendingGmailConfirm;

    setSendingReply(true);
    try {
      const mimeAtts = attachments
        .filter((a) => a.dataUrl)
        .map((a) => ({
          fileName: a.fileName,
          mimeType: a.mimeType,
          dataUrl: a.dataUrl!,
        }));
      const { externalId } = await sendGmailEmail(token, {
        to,
        subject,
        body,
        threadId,
        inReplyTo,
        references: inReplyTo,
        attachments: mimeAtts,
      });

      if (thread.entityKind && thread.entityId) {
        const convId = await ensureConversation(access, thread.entityKind, thread.entityId, 'email', {
          contact_id: thread.contact?.id ?? null,
          external_account: to,
        });
        await saveMessage(access, null, {
          conversation_id: convId,
          brand_id: thread.brand?.id ?? null,
          investor_id: thread.investor?.id ?? null,
          channel: 'email',
          contact_id: thread.contact?.id ?? null,
          direction: 'sent',
          subject,
          content: body,
          external_id: externalId,
          occurred_at: new Date().toISOString(),
          attachments,
          area,
          sender_account: access.email,
        });
        setSelectedKey(convId);
      }

      setPendingGmailConfirm(null);
      setReplyBody('');
      setReplyAttachments([]);
      toast.success('Correo enviado por Gmail y guardado en la conversación.');
    } catch (err) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        clearWorkspaceToken();
        toast.error('La sesión de Gmail venció. Reconectá Google e intentá de nuevo.');
      } else {
        toast.error(err instanceof Error ? err.message : 'No se pudo enviar el correo.');
      }
    } finally {
      setSendingReply(false);
    }
  }

  async function executeSocialReply(thread: UnifiedThread) {
    const ch = thread.channel as 'whatsapp' | 'instagram';
    const isTemplate = ch === 'whatsapp' && waComposeMode === 'template' && Boolean(activeWaTemplate);
    const tplParamsList = isTemplate
      ? Array.from({ length: activeWaParamCount }, (_, idx) => (templateParams[idx] ?? '').trim())
      : [];
    const text = isTemplate ? activeWaPreview : replyBody.trim();
    const target = replyRecipient.trim();

    setSendingReply(true);
    try {
      let sentViaApi = false;
      let apiExternalId: string | null = null;
      const firstDataAtt = isTemplate ? undefined : replyAttachments.find((a) => a.dataUrl);

      if ((text || isTemplate || (ch === 'whatsapp' && firstDataAtt)) && target) {
        const apiRes = await sendChannelApiReply({
          channel: ch,
          recipient: target,
          message: text,
          ...(isTemplate && activeWaTemplate
            ? {
                template: {
                  name: activeWaTemplate.name,
                  languageCode: activeWaTemplate.language,
                  parameters: tplParamsList,
                },
              }
            : {}),
          attachment:
            ch === 'whatsapp' && firstDataAtt?.dataUrl
              ? {
                  fileName: firstDataAtt.fileName,
                  mimeType: firstDataAtt.mimeType,
                  mediaKind: firstDataAtt.mediaKind,
                  dataUrl: firstDataAtt.dataUrl,
                }
              : undefined,
        }).catch((err) => {
          toast.error(err instanceof Error ? err.message : 'Error al enviar por la API del canal.');
          return null;
        });
        if (!apiRes) return;
        sentViaApi = apiRes.sentViaApi;
        apiExternalId = apiRes.externalId ?? null;
      }

      if (thread.entityKind && thread.entityId) {
        const convId = await ensureConversation(access, thread.entityKind, thread.entityId, ch, {
          contact_id: thread.contact?.id ?? null,
          external_account: target || null,
        });
        await saveMessage(access, null, {
          conversation_id: convId,
          brand_id: thread.brand?.id ?? null,
          investor_id: thread.investor?.id ?? null,
          channel: ch,
          contact_id: thread.contact?.id ?? null,
          direction: 'sent',
          subject: '',
          content: text,
          external_id: apiExternalId,
          occurred_at: new Date().toISOString(),
          attachments: isTemplate ? [] : replyAttachments,
          area: replyArea,
          delivery_status: ch === 'whatsapp' && sentViaApi ? 'sent' : null,
          template_name: isTemplate && activeWaTemplate ? activeWaTemplate.name : null,
          sender_account:
            ch === 'whatsapp'
              ? myChannels.whatsapp || access.email
              : myChannels.instagram
                ? `@${myChannels.instagram.replace(/^@/, '')}`
                : access.email,
        });
        setSelectedKey(convId);
      }

      if (!sentViaApi && text && navigator.clipboard) {
        await navigator.clipboard.writeText(text).catch(() => undefined);
      }

      if (isTemplate) {
        setTemplateParams([]);
        setWaComposeMode('text');
      } else {
        setReplyBody('');
        setReplyAttachments([]);
      }

      if (sentViaApi) {
        toast.success(
          isTemplate
            ? `Plantilla "${activeWaTemplate?.name}" enviada por WhatsApp y registrada en el historial.`
            : `Mensaje enviado por ${channelNames[ch]} y registrado en el historial.`,
        );
      } else if (thread.entityId) {
        toast.success(
          `Respuesta registrada en BELIRA y copiada al portapapeles para ${channelNames[ch]}.`,
        );
      } else {
        toast.info(
          'Texto copiado al portapapeles. Asociá la conversación a una ficha para guardar el historial.',
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo enviar la respuesta.');
    } finally {
      setSendingReply(false);
    }
  }

  const externalLaunchUrl = useMemo(() => {
    if (!selectedThread) return null;
    if (selectedThread.channel === 'whatsapp') {
      const digits = normalizeDigits(replyRecipient || selectedThread.contactPhone);
      const q = replyBody.trim() ? `?text=${encodeURIComponent(replyBody.trim())}` : '';
      return digits ? `https://wa.me/${digits}${q}` : 'https://web.whatsapp.com';
    }
    if (selectedThread.channel === 'instagram') {
      const clean = (replyRecipient || selectedThread.contactInstagram).trim().replace(/^@/, '');
      if (clean && !/^\d{8,}$/.test(clean)) {
        return safeExternalUrl(`https://instagram.com/${clean}`) ?? 'https://www.instagram.com/direct/inbox/';
      }
      return 'https://www.instagram.com/direct/inbox/';
    }
    return 'https://mail.google.com';
  }, [selectedThread, replyRecipient, replyBody]);

  // Real connection banner info for the active thread
  const channelRealStatus = useMemo(() => {
    if (!selectedThread) return null;
    if (selectedThread.channel === 'email') {
      return gmailToken
        ? {
            ready: true,
            label: `Gmail conectado (${access.email})`,
          }
        : {
            ready: false,
            label: 'Gmail no autorizado en esta pestaña · Conectalo para enviar y recibir en vivo',
          };
    }
    if (selectedThread.channel === 'whatsapp') {
      return serverChannelStatus?.whatsappApiReady
        ? {
            ready: true,
            label: `WhatsApp Business API activa${serverChannelStatus.whatsappDisplayNumber ? ` (${serverChannelStatus.whatsappDisplayNumber})` : ''}`,
          }
        : {
            ready: false,
            label: 'API Cloud de WhatsApp sin token Meta · Podés registrar mensajes y abrir WhatsApp Web',
          };
    }
    return serverChannelStatus?.instagramApiReady
      ? {
          ready: true,
          label: `Instagram Direct API activa${serverChannelStatus.instagramUsername ? ` (@${serverChannelStatus.instagramUsername})` : ''}`,
        }
      : {
          ready: false,
          label: 'API de Instagram Direct sin token Meta · Podés registrar mensajes y abrir Direct',
        };
  }, [selectedThread, gmailToken, access.email, serverChannelStatus]);

  function renderRightPanelContent(thread: UnifiedThread) {
    const entityUrl =
      thread.entityKind === 'brands' && thread.entityId
        ? `/marcas/${thread.entityId}?tab=comunicaciones&channel=${thread.channel}`
        : thread.entityKind === 'investors' && thread.entityId
          ? `/inversores/${thread.entityId}?tab=comunicaciones&channel=${thread.channel}`
          : null;

    return (
      <div className="space-y-4 text-xs">
        {/* 1. Estado, Responsable y Registro de última respuesta */}
        <section className="rounded-xl border bg-card/70 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-[11px] uppercase tracking-wider text-muted-foreground">
              Gestión de conversación
            </h3>
            {savingMeta && <LoaderCircle size={13} className="animate-spin text-primary" />}
          </div>

          {thread.source === 'crm' ? (
            <>
              <div>
                <label className="field-label text-[11px]" htmlFor="inbox-status-select">
                  Estado
                </label>
                <select
                  id="inbox-status-select"
                  className="field h-9 text-xs"
                  value={thread.status}
                  disabled={savingMeta}
                  onChange={(e) =>
                    void handleUpdateMeta({ status: e.target.value as ConversationStatus })
                  }
                >
                  {conversationStatuses.map((st) => (
                    <option key={st} value={st}>
                      {conversationStatusLabels[st]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="field-label text-[11px]" htmlFor="inbox-assignee-select">
                  Responsable asignado
                </label>
                <select
                  id="inbox-assignee-select"
                  className="field h-9 text-xs"
                  value={thread.assigneeId ?? ''}
                  disabled={savingMeta}
                  onChange={(e) =>
                    void handleUpdateMeta({ assignee_id: e.target.value || null })
                  }
                >
                  <option value="">Sin asignar</option>
                  {teamMembers.map((tm) => (
                    <option key={tm.uid} value={tm.uid}>
                      {tm.displayName}
                    </option>
                  ))}
                </select>
              </div>

              {/* Compartir con usuarios autorizados */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="field-label text-[11px] mb-0 inline-flex items-center gap-1">
                    <Share2 size={12} className="text-primary" />
                    Compartida con ({thread.sharedWith.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setSharePickerOpen((v) => !v)}
                    className="text-[11px] font-semibold text-primary hover:underline"
                  >
                    {sharePickerOpen ? 'Listo' : 'Gestionar'}
                  </button>
                </div>

                {thread.sharedWith.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 mb-1.5">
                    {thread.sharedWith.map((email) => {
                      const member = authorizedRoster.find((r) => r.email === email);
                      return (
                        <span
                          key={email}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border bg-secondary/70 text-[11px]"
                        >
                          {member?.displayName ?? email}
                          <button
                            type="button"
                            aria-label={`Quitar a ${email}`}
                            onClick={() => void handleToggleShareEmail(email)}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <X size={11} />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    Visible para el equipo del espacio; compartila explícitamente para destacarla a colegas.
                  </p>
                )}

                {sharePickerOpen && (
                  <div className="mt-2 rounded-lg border bg-secondary/40 p-2 space-y-1 max-h-36 overflow-y-auto">
                    {authorizedRoster.map((u) => {
                      const checked = thread.sharedWith.includes(u.email);
                      return (
                        <label
                          key={u.email}
                          className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-secondary cursor-pointer text-[11px]"
                        >
                          <input
                            type="checkbox"
                            className="accent-primary"
                            checked={checked}
                            onChange={() => void handleToggleShareEmail(u.email)}
                          />
                          <span className="truncate font-medium">{u.displayName}</span>
                          <span className="text-muted-foreground truncate ml-auto">{u.email}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Etiquetas */}
              <div>
                <span className="field-label text-[11px] inline-flex items-center gap-1">
                  <Tag size={12} className="text-primary" />
                  Etiquetas
                </span>
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {thread.tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-primary/30 bg-accent text-accent-foreground text-[11px] font-medium"
                    >
                      {tag}
                      <button
                        type="button"
                        aria-label={`Eliminar etiqueta ${tag}`}
                        onClick={() => void handleRemoveTag(tag)}
                        className="hover:opacity-75"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  {thread.tags.length === 0 && (
                    <span className="text-[11px] text-muted-foreground">Sin etiquetas</span>
                  )}
                </div>

                <div className="flex gap-1.5">
                  <input
                    className="field h-8 text-xs"
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddTag(newTagInput);
                      }
                    }}
                    placeholder="Agregar etiqueta…"
                    maxLength={40}
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!newTagInput.trim() || savingMeta}
                    onClick={() => void handleAddTag(newTagInput)}
                  >
                    <Plus size={13} />
                  </Button>
                </div>

                <div className="flex flex-wrap gap-1 mt-2">
                  {PRESET_TAGS.filter((pt) => !thread.tags.includes(pt)).map((pt) => (
                    <button
                      key={pt}
                      type="button"
                      onClick={() => void handleAddTag(pt)}
                      className="text-[10.5px] px-1.5 py-0.5 rounded border hover:bg-secondary text-muted-foreground hover:text-foreground transition-colors"
                    >
                      + {pt}
                    </button>
                  ))}
                </div>
              </div>

              {thread.lastRepliedBy && (
                <div className="pt-2 border-t text-[11px] text-muted-foreground flex items-start gap-1.5">
                  <UserCheck size={13} className="text-emerald-500 shrink-0 mt-0.5" />
                  <span>
                    Última respuesta por{' '}
                    <strong className="text-foreground">{authorName(thread.lastRepliedBy)}</strong>
                    {thread.lastRepliedAt ? ` · ${dateLabel(thread.lastRepliedAt, true)}` : ''}
                  </span>
                </div>
              )}
            </>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              Vinculá este mensaje entrante a una ficha de Marca o Inversor para habilitar estados, asignación, etiquetas, compartir y notas internas.
            </p>
          )}
        </section>

        {/* 2. Información del contacto y ficha comercial */}
        <section className="rounded-xl border bg-card/70 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-[11px] uppercase tracking-wider text-muted-foreground">
              Contacto y ficha comercial
            </h3>
            {entityUrl && (
              <button
                type="button"
                onClick={() => navigate(entityUrl)}
                className="text-[11px] font-semibold text-primary hover:underline inline-flex items-center gap-1"
              >
                Abrir ficha
                <ExternalLink size={11} />
              </button>
            )}
          </div>

          <div className="space-y-1.5">
            <p className="font-semibold text-sm">{thread.title}</p>
            <div className="flex flex-wrap gap-1.5">
              {thread.brand && (
                <span className="badge" data-tone="primary">
                  Marca · {thread.brand.status || 'Sin etapa'}
                </span>
              )}
              {thread.investor && (
                <span className="badge" data-tone="success">
                  Inversor · {thread.investor.status || 'Sin etapa'}
                </span>
              )}
              <span className="badge">{areaNames[thread.area]}</span>
            </div>
          </div>

          {thread.source === 'crm' && entityContacts.length > 0 && (
            <div>
              <label className="field-label text-[11px]" htmlFor="inbox-contact-select">
                Contacto asociado
              </label>
              <select
                id="inbox-contact-select"
                className="field h-8 text-xs"
                value={thread.contact?.id ?? ''}
                onChange={(e) => void handleUpdateMeta({ contact_id: e.target.value || null })}
              >
                <option value="">Contacto general de la ficha</option>
                {entityContacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.position ? ` (${c.position})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <dl className="space-y-1 pt-1 text-[11.5px]">
            {thread.contact?.position && (
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Cargo:</dt>
                <dd className="font-medium text-right">{thread.contact.position}</dd>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Teléfono / WA:</dt>
              <dd className="font-medium text-right truncate">{thread.contactPhone || '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Correo:</dt>
              <dd className="font-medium text-right truncate">{thread.contactEmail || '—'}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-muted-foreground">Instagram:</dt>
              <dd className="font-medium text-right truncate">{thread.contactInstagram || '—'}</dd>
            </div>
            {thread.brand?.sector && (
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Rubro:</dt>
                <dd className="font-medium text-right">{thread.brand.sector}</dd>
              </div>
            )}
            {thread.investor?.city && (
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">Ciudad:</dt>
                <dd className="font-medium text-right">{thread.investor.city}</dd>
              </div>
            )}
          </dl>
        </section>

        {/* 3. Notas internas del equipo (no visibles para el contacto) */}
        <section className="rounded-xl border border-primary/25 bg-accent/25 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-[11px] uppercase tracking-wider inline-flex items-center gap-1.5">
              <Lock size={12} className="text-primary" />
              Notas internas
            </h3>
            {thread.entityId && (
              <label className="inline-flex items-center gap-1 text-[10.5px] text-muted-foreground cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={showEntityNotes}
                  onChange={(e) => setShowEntityNotes(e.target.checked)}
                />
                Ver notas de ficha
              </label>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Privadas del equipo BELIRA. Nunca se envían ni son visibles para el contacto.
          </p>

          {thread.source === 'crm' && thread.entityId ? (
            <>
              <form onSubmit={handleAddInternalNote} className="space-y-2">
                <textarea
                  className="field h-20 text-xs"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="Escribí una nota interna para el equipo…"
                  maxLength={5000}
                />
                <Button
                  type="submit"
                  size="sm"
                  className="w-full"
                  disabled={!noteInput.trim() || savingNote}
                >
                  {savingNote ? (
                    <LoaderCircle size={13} className="animate-spin" />
                  ) : (
                    <Lock size={13} />
                  )}
                  Guardar nota interna
                </Button>
              </form>

              <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                {internalNotes.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground italic">
                    Todavía no hay notas internas en esta conversación.
                  </p>
                ) : (
                  internalNotes.map((n) => (
                    <div
                      key={n.id}
                      className="rounded-lg border bg-card/90 p-2.5 space-y-1 text-[11.5px]"
                    >
                      <div className="flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
                        <span className="font-semibold text-foreground truncate">
                          {authorName(n.created_by)}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span>{dateLabel(n.created_at, true)}</span>
                          <button
                            type="button"
                            aria-label="Eliminar nota"
                            onClick={() => void handleDeleteNote(n.id)}
                            className="hover:text-destructive"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </div>
                      <p className="whitespace-pre-wrap break-words">{n.content}</p>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <p className="text-[11px] text-muted-foreground italic">
              Vinculá la conversación a una ficha para registrar notas internas.
            </p>
          )}
        </section>

        {/* 4. Actividades relacionadas */}
        {thread.entityId && (
          <section className="rounded-xl border bg-card/70 p-3.5 space-y-2.5">
            <h3 className="font-bold text-[11px] uppercase tracking-wider text-muted-foreground">
              Actividades relacionadas
            </h3>

            {relatedActivities.tasks.length === 0 &&
            relatedActivities.meetings.length === 0 &&
            relatedActivities.calls.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                Sin tareas, reuniones o llamadas pendientes para esta ficha.
              </p>
            ) : (
              <div className="space-y-2 text-[11px]">
                {relatedActivities.tasks.map((t) => (
                  <div key={t.id} className="flex items-start gap-2 rounded-lg border bg-secondary/35 p-2">
                    <Clock size={13} className="text-primary shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{t.title}</p>
                      <p className="text-muted-foreground">
                        Tarea · Vence {dateLabel(t.due_at, true)}
                      </p>
                    </div>
                  </div>
                ))}
                {relatedActivities.meetings.map((m) => (
                  <div key={m.id} className="flex items-start gap-2 rounded-lg border bg-secondary/35 p-2">
                    <CalendarDays size={13} className="text-emerald-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{m.title}</p>
                      <p className="text-muted-foreground">
                        Reunión · {dateLabel(m.starts_at, true)}
                      </p>
                    </div>
                  </div>
                ))}
                {relatedActivities.calls.map((c) => (
                  <div key={c.id} className="flex items-start gap-2 rounded-lg border bg-secondary/35 p-2">
                    <Phone size={13} className="text-blue-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-semibold truncate">Llamada · {c.outcome}</p>
                      <p className="text-muted-foreground">{dateLabel(c.occurred_at, true)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* 5. Documentos asociados (Centro Documental) */}
        <section className="rounded-xl border bg-card/70 p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-bold text-[11px] uppercase tracking-wider text-muted-foreground inline-flex items-center gap-1.5">
              <FolderOpen size={12} className="text-primary" />
              Documentos asociados ({linkedDocuments.length})
            </h3>
            <button
              type="button"
              onClick={() => {
                if (thread.convRecord?.id) {
                  navigate(`/documentos?conversationId=${encodeURIComponent(thread.convRecord.id)}`);
                } else if (thread.entityKind === 'brands' && thread.entityId) {
                  navigate(`/documentos?brandId=${encodeURIComponent(thread.entityId)}`);
                } else if (thread.entityKind === 'investors' && thread.entityId) {
                  navigate(`/documentos?investorId=${encodeURIComponent(thread.entityId)}`);
                } else {
                  navigate('/documentos');
                }
              }}
              className="text-[11px] font-semibold text-primary hover:underline"
            >
              Centro Documental
            </button>
          </div>

          {thread.source === 'crm' && linkableDocuments.length > 0 && (
            <div className="flex gap-1.5">
              <select
                aria-label="Asociar documento del Centro Documental"
                className="field h-8 text-[11px]"
                value={linkDocId}
                onChange={(e) => setLinkDocId(e.target.value)}
              >
                <option value="">Asociar documento existente…</option>
                {linkableDocuments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title || d.file_name} (v{d.current_version ?? 1})
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!linkDocId || linkingDocBusy}
                onClick={() => void handleLinkDocumentToConversation()}
              >
                {linkingDocBusy ? <LoaderCircle size={12} className="animate-spin" /> : <Plus size={12} />}
              </Button>
            </div>
          )}

          {linkedDocuments.length === 0 ? (
            <p className="text-[11px] text-muted-foreground">
              Sin documentos asociados a esta conversación o ficha.
            </p>
          ) : (
            <div className="space-y-1.5">
              {linkedDocuments.map((docRec) => {
                const ver = currentDocVersion(docRec);
                return (
                  <div
                    key={docRec.id}
                    className="flex items-center justify-between gap-2 rounded-lg border bg-secondary/35 p-2 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewDocTarget({ doc: docRec, version: ver })}
                      className="flex items-center gap-2 min-w-0 text-left hover:text-primary"
                    >
                      <FileText size={13} className="text-primary shrink-0" />
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{docRec.title || docRec.file_name}</p>
                        <p className="text-[10.5px] text-muted-foreground truncate">
                          v{docRec.current_version ?? 1} · {formatFileSize(docRec.file_size)}
                        </p>
                      </div>
                    </button>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        title="Vista previa"
                        aria-label="Vista previa documento"
                        onClick={() => setPreviewDocTarget({ doc: docRec, version: ver })}
                        className="p-1 text-muted-foreground hover:text-primary"
                      >
                        <Eye size={13} />
                      </button>
                      <button
                        type="button"
                        title="Descargar"
                        aria-label="Descargar documento"
                        onClick={() => void handleDownloadLinkedDoc(docRec, ver)}
                        className="p-1 text-muted-foreground hover:text-primary"
                      >
                        <Download size={13} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <>
      <div className="panel overflow-hidden grid grid-cols-1 lg:grid-cols-[330px_minmax(0,1fr)_310px] xl:grid-cols-[360px_minmax(0,1fr)_340px] lg:h-[calc(100dvh-275px)] lg:min-h-[600px]">
        {/* ================= SECTOR 1: COLUMNA IZQUIERDA (CONVERSACIONES, FILTROS Y BUSCADOR) ================= */}
        <aside
          aria-label="Listado de conversaciones"
          className={`flex flex-col border-b lg:border-b-0 lg:border-r min-h-0 bg-card/40 ${
            mobileView === 'thread' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Buscador + filtros */}
          <div className="p-3.5 border-b space-y-2.5 shrink-0">
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <input
                className="field pl-9 h-9 text-xs"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar nombre, teléfono, mail, @IG o mensaje…"
              />
            </div>

            {/* Selector rápido de plataforma */}
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', `Todos (${channelCounts.all})`, null],
                  ['whatsapp', `WA (${channelCounts.whatsapp})`, 'whatsapp'],
                  ['instagram', `IG (${channelCounts.instagram})`, 'instagram'],
                  ['email', `Mail (${channelCounts.email})`, 'email'],
                ] as const
              ).map(([val, label, ch]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setChannelFilter(val)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                    channelFilter === val
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-secondary/50 hover:bg-secondary text-foreground'
                  }`}
                >
                  {ch && <ChannelIcon channel={ch} size={13} />}
                  {label}
                </button>
              ))}
            </div>

            {/* Filtros avanzados: estado, alcance, sector y etiqueta */}
            <div className="grid grid-cols-2 gap-1.5">
              <select
                className="field h-8 text-[11px] px-2"
                aria-label="Filtrar por estado"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | ConversationStatus)}
              >
                <option value="all">Estado: Todos</option>
                {conversationStatuses.map((st) => (
                  <option key={st} value={st}>
                    {conversationStatusLabels[st]}
                  </option>
                ))}
              </select>

              <select
                className="field h-8 text-[11px] px-2"
                aria-label="Filtrar por responsable o alcance"
                value={scopeFilter}
                onChange={(e) =>
                  setScopeFilter(
                    e.target.value as 'all' | 'mine' | 'unassigned' | 'shared' | 'unread',
                  )
                }
              >
                <option value="all">Vista: Todas</option>
                <option value="unread">No leídas ({channelCounts.unread})</option>
                <option value="mine">Mis asignadas</option>
                <option value="shared">Compartidas conmigo</option>
                <option value="unassigned">Sin asignar</option>
              </select>

              <select
                className="field h-8 text-[11px] px-2"
                aria-label="Filtrar por sector"
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value as 'all' | CrmArea)}
              >
                <option value="all">Sector: Todos</option>
                <option value="formato">Formato</option>
                <option value="ventas">Ventas</option>
              </select>

              <select
                className="field h-8 text-[11px] px-2"
                aria-label="Filtrar por etiqueta"
                value={tagFilter}
                onChange={(e) => setTagFilter(e.target.value)}
              >
                <option value="all">Etiqueta: Todas</option>
                {allAvailableTags.map((tg) => (
                  <option key={tg} value={tg}>
                    {tg}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Lista scrolleable de conversaciones */}
          <div className="flex-1 overflow-y-auto divide-y">
            {filteredThreads.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground space-y-2">
                <Inbox size={26} className="mx-auto text-primary/70" />
                <p className="font-semibold text-foreground">No hay conversaciones para estos filtros</p>
                <p>Probá limpiando los filtros o registrando un nuevo mensaje.</p>
                <Button size="sm" variant="outline" onClick={() => onNewMessageModal()}>
                  <Plus size={13} />
                  Registrar mensaje
                </Button>
              </div>
            ) : (
              filteredThreads.map((t) => {
                const active = selectedThread?.key === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => {
                      setSelectedKey(t.key);
                      setMobileView('thread');
                    }}
                    className={`w-full text-left p-3.5 transition-colors flex flex-col gap-1.5 ${
                      active
                        ? 'bg-accent/70 border-l-4 border-l-primary'
                        : t.unread
                          ? 'bg-primary/[0.04] hover:bg-secondary/50'
                          : 'hover:bg-secondary/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="shrink-0">
                          <ChannelIcon channel={t.channel} size={17} />
                        </span>
                        <span
                          className={`text-xs truncate ${
                            t.unread ? 'font-bold text-foreground' : 'font-semibold'
                          }`}
                        >
                          {t.title}
                        </span>
                        {t.unread && (
                          <span
                            className="unread-pill shrink-0"
                            title={`${t.unreadCount} sin leer`}
                          >
                            {t.unreadCount > 99 ? '99+' : t.unreadCount}
                          </span>
                        )}
                      </div>
                      <span className="text-[10.5px] text-muted-foreground shrink-0 tabular-nums">
                        {dateLabel(t.lastMessageAt, true)}
                      </span>
                    </div>

                    <p className="text-[11px] text-muted-foreground truncate">{t.subtitle}</p>

                    <p
                      className={`text-xs line-clamp-2 ${
                        t.unread ? 'text-foreground font-medium' : 'text-muted-foreground'
                      }`}
                    >
                      {t.lastMessageDirection === 'sent' ? 'Vos: ' : ''}
                      {t.lastMessagePreview}
                    </p>

                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span
                        className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${statusBadgeStyle(
                          t.status,
                        )}`}
                      >
                        {conversationStatusLabels[t.status]}
                      </span>

                      {t.assigneeId && (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-secondary text-[10px] font-medium"
                          title={`Asignado a ${authorName(t.assigneeId)}`}
                        >
                          {userInitials(authorName(t.assigneeId))}
                        </span>
                      )}

                      {t.sharedWith.length > 0 && (
                        <span
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-secondary text-[10px] text-muted-foreground"
                          title={`Compartida con ${t.sharedWith.length} colega(s)`}
                        >
                          <Users size={10} />
                          {t.sharedWith.length}
                        </span>
                      )}

                      {t.tags.slice(0, 2).map((tag) => (
                        <span
                          key={tag}
                          className="px-1.5 py-0.5 rounded bg-accent/60 text-accent-foreground text-[10px] truncate max-w-[90px]"
                        >
                          {tag}
                        </span>
                      ))}
                      {t.tags.length > 2 && (
                        <span className="text-[10px] text-muted-foreground">
                          +{t.tags.length - 2}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* ================= SECTOR 2: SECTOR CENTRAL (CONVERSACIÓN COMPLETA Y ENVÍO) ================= */}
        <section
          aria-label="Conversación activa"
          className={`flex flex-col min-h-[540px] lg:min-h-0 bg-background/40 ${
            mobileView === 'list' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {!selectedThread ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <Empty
                title="Elegí una conversación"
                action={() => onNewMessageModal()}
                actionLabel="Registrar mensaje"
              >
                <span>
                  Seleccioná un chat o correo de la columna izquierda para ver el historial completo, responder o asignar responsables.
                </span>
              </Empty>
            </div>
          ) : (
            <>
              {/* Cabecera del hilo */}
              <header className="px-4 py-3 border-b bg-card/85 shrink-0 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="lg:hidden shrink-0"
                      aria-label="Volver a conversaciones"
                      onClick={() => setMobileView('list')}
                    >
                      <ArrowLeft size={16} />
                    </Button>

                    <ChannelIcon channel={selectedThread.channel} size={22} />

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm font-bold truncate">{selectedThread.title}</h2>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[10.5px] font-semibold ${statusBadgeStyle(
                            selectedThread.status,
                          )}`}
                        >
                          {conversationStatusLabels[selectedThread.status]}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {channelNames[selectedThread.channel]} · {selectedThread.subtitle}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {selectedThread.source === 'crm' && (
                      <>
                        <select
                          aria-label="Cambiar estado de la conversación"
                          className="field h-8 w-auto text-xs px-2"
                          value={selectedThread.status}
                          disabled={savingMeta}
                          onChange={(e) =>
                            void handleUpdateMeta({
                              status: e.target.value as ConversationStatus,
                            })
                          }
                        >
                          {conversationStatuses.map((st) => (
                            <option key={st} value={st}>
                              {conversationStatusLabels[st]}
                            </option>
                          ))}
                        </select>

                        <Button
                          size="sm"
                          variant="outline"
                          title={
                            selectedThread.unread ? 'Marcar como leída' : 'Marcar como no leída'
                          }
                          onClick={() => void handleToggleReadState()}
                        >
                          {selectedThread.unread ? <CheckCheck size={13} /> : <MailOpen size={13} />}
                          <span className="hidden sm:inline">
                            {selectedThread.unread ? 'Leída' : 'No leída'}
                          </span>
                        </Button>
                      </>
                    )}

                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        onNewMessageModal(
                          selectedThread.channel,
                          selectedThread.entityKind && selectedThread.entityId
                            ? `${selectedThread.entityKind === 'investors' ? 'i' : 'b'}:${selectedThread.entityId}`
                            : undefined,
                        )
                      }
                      title="Registrar mensaje manual en esta conversación"
                    >
                      <MessageSquarePlus size={13} />
                      <span className="hidden xl:inline">Registrar</span>
                    </Button>

                    <Button
                      size="sm"
                      variant="outline"
                      className="lg:hidden"
                      onClick={() => setDetailsDrawerOpen(true)}
                    >
                      <PanelRightOpen size={14} />
                      Ficha y notas
                    </Button>
                  </div>
                </div>

                {/* Estado real de la integración + ventana 24h WhatsApp + auditoría */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {channelRealStatus && (
                      <span
                        className="badge text-[10.5px]"
                        data-tone={channelRealStatus.ready ? 'success' : 'warning'}
                      >
                        {channelRealStatus.label}
                      </span>
                    )}
                    {selectedThread.channel === 'whatsapp' && waWindowStatus && (
                      <span
                        className="badge text-[10.5px]"
                        data-tone={waWindowStatus.open ? 'success' : 'warning'}
                        title={waWindowStatus.detail}
                      >
                        <Clock size={11} />
                        {waWindowStatus.open
                          ? `Ventana 24 hs · ${waWindowStatus.remainingLabel}`
                          : 'Ventana 24 hs cerrada · Requiere plantilla'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 ml-auto">
                    {selectedThread.channel === 'email' && !gmailToken && (
                      <button
                        type="button"
                        onClick={() => void connectGmail()}
                        className="text-primary font-semibold hover:underline"
                      >
                        Conectar Gmail
                      </button>
                    )}
                    {selectedThread.lastRepliedBy && (
                      <span className="text-muted-foreground">
                        Respondido por{' '}
                        <strong className="text-foreground">
                          {authorName(selectedThread.lastRepliedBy)}
                        </strong>
                        {selectedThread.lastRepliedAt
                          ? ` · ${dateLabel(selectedThread.lastRepliedAt, true)}`
                          : ''}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={syncingLive}
                      onClick={() => void syncAllNow()}
                      className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                      title="Sincronizar canales ahora"
                    >
                      <RefreshCw size={12} className={syncingLive ? 'animate-spin' : ''} />
                    </button>
                  </div>
                </div>

                {/* Banner para vincular mensaje entrante aún no asociado a Marca/Inversor */}
                {selectedThread.source !== 'crm' && (
                  <form
                    onSubmit={handleLinkUnmatchedThread}
                    className="rounded-lg border border-primary/35 bg-accent/40 p-2.5 flex flex-wrap items-center gap-2 text-xs"
                  >
                    <Link2 size={14} className="text-primary shrink-0" />
                    <span className="font-semibold">Asociar a ficha:</span>
                    <select
                      className="field h-8 text-xs flex-1 min-w-[170px]"
                      value={linkTarget}
                      onChange={(e) => {
                        setLinkTarget(e.target.value);
                        setLinkArea(e.target.value.startsWith('i:') ? 'ventas' : myChannels.defaultArea);
                      }}
                      required
                    >
                      <option value="">Elegí Marca o Inversor…</option>
                      {data.brands.length > 0 && (
                        <optgroup label="Marcas (Formato)">
                          {data.brands.map((b) => (
                            <option key={b.id} value={`b:${b.id}`}>
                              {b.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {data.investors.length > 0 && (
                        <optgroup label="Inversores (Ventas)">
                          {data.investors.map((inv) => (
                            <option key={inv.id} value={`i:${inv.id}`}>
                              {inv.name}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    <select
                      className="field h-8 w-28 text-xs"
                      value={linkArea}
                      onChange={(e) => setLinkArea(e.target.value as CrmArea)}
                    >
                      <option value="formato">Formato</option>
                      <option value="ventas">Ventas</option>
                    </select>
                    <Button type="submit" size="sm" disabled={linkingBusy || !linkTarget}>
                      {linkingBusy ? (
                        <LoaderCircle size={13} className="animate-spin" />
                      ) : (
                        <BookmarkPlus size={13} />
                      )}
                      Guardar en CRM
                    </Button>
                  </form>
                )}
              </header>

              {/* Historial cronológico completo de mensajes */}
              <div
                ref={threadScrollRef}
                className="flex-1 overflow-y-auto p-4 space-y-3"
              >
                {selectedThread.messages.length === 0 ? (
                  <div className="text-center py-12 text-xs text-muted-foreground">
                    Conversación iniciada. Escribí abajo para enviar o registrar el primer mensaje.
                  </div>
                ) : (
                  selectedThread.messages.map((m, idx) => {
                    const prev = idx > 0 ? selectedThread.messages[idx - 1] : null;
                    const dayStr = dayDividerLabel(m.occurredAt);
                    const prevDayStr = prev ? dayDividerLabel(prev.occurredAt) : '';
                    const showDivider = dayStr !== prevDayStr;
                    const sent = m.direction === 'sent';

                    return (
                      <div key={m.id} className="space-y-3">
                        {showDivider && (
                          <div className="flex items-center gap-3 py-1">
                            <div className="h-px flex-1 bg-border" />
                            <span className="text-[10.5px] font-semibold text-muted-foreground px-2 py-0.5 rounded-full border bg-card">
                              {dayStr}
                            </span>
                            <div className="h-px flex-1 bg-border" />
                          </div>
                        )}

                        <div className={`flex ${sent ? 'justify-end' : 'justify-start'}`}>
                          <article
                            className={`max-w-[92%] sm:max-w-[82%] rounded-2xl border p-3.5 shadow-xs space-y-2 ${
                              sent
                                ? 'bg-accent/55 border-primary/30'
                                : 'bg-card border-border'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <ChannelIcon channel={selectedThread.channel} size={13} />
                                <span className="font-bold">
                                  {sent ? `Respondido por ${m.authorLabel}` : m.authorLabel}
                                </span>
                                {m.senderAccount && (
                                  <span className="text-muted-foreground truncate max-w-[180px]">
                                    ({m.senderAccount})
                                  </span>
                                )}
                                {m.verifiedExternal && (
                                  <span className="badge text-[10px]" data-tone="success">
                                    API/Sync
                                  </span>
                                )}
                                {m.templateName && (
                                  <span className="badge text-[10px]">
                                    Plantilla: {m.templateName}
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0 text-muted-foreground">
                                {sent && selectedThread.channel === 'whatsapp' && m.deliveryStatus && (
                                  <span
                                    className="inline-flex items-center gap-1 text-[10.5px] font-medium"
                                    title={m.deliveryError || undefined}
                                  >
                                    {m.deliveryStatus === 'read' ? (
                                      <span className="inline-flex items-center gap-0.5 text-sky-400">
                                        <CheckCheck size={12} />
                                        Leído
                                      </span>
                                    ) : m.deliveryStatus === 'delivered' ? (
                                      <span className="inline-flex items-center gap-0.5 text-emerald-400">
                                        <CheckCheck size={12} />
                                        Entregado
                                      </span>
                                    ) : m.deliveryStatus === 'failed' ? (
                                      <span className="inline-flex items-center gap-0.5 text-rose-400">
                                        <AlertTriangle size={12} />
                                        Fallido
                                      </span>
                                    ) : m.deliveryStatus === 'pending' ? (
                                      <span className="inline-flex items-center gap-0.5">
                                        <Clock size={11} />
                                        Pendiente
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-0.5">
                                        <Check size={12} />
                                        Enviado
                                      </span>
                                    )}
                                  </span>
                                )}
                                <span className="tabular-nums">
                                  {dateLabel(m.occurredAt, true)}
                                </span>
                                {m.crmRecord && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => onEditMessageModal(m.crmRecord!)}
                                      title="Editar mensaje"
                                      aria-label="Editar mensaje"
                                      className="p-1 rounded hover:bg-secondary hover:text-foreground"
                                    >
                                      <Pencil size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onDeleteMessageModal(m.crmRecord!)}
                                      title="Eliminar mensaje"
                                      aria-label="Eliminar mensaje"
                                      className="p-1 rounded hover:bg-secondary hover:text-destructive"
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>

                            {m.subject && (
                              <p className="text-xs font-bold border-b pb-1.5">{m.subject}</p>
                            )}

                            <p className="text-[13px] whitespace-pre-wrap break-words leading-relaxed">
                              {m.content}
                            </p>

                            {m.deliveryStatus === 'failed' && m.deliveryError && (
                              <p className="text-[11px] text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded-md px-2.5 py-1.5">
                                Error de entrega WhatsApp: {m.deliveryError}
                              </p>
                            )}

                            {m.attachments.length > 0 ? (
                              <div className="flex flex-wrap gap-2.5 pt-1">
                                {m.attachments.map((att) => (
                                  <AttachmentRenderer
                                    key={att.id}
                                    att={att}
                                    onOpenImage={(src, title) => setLightbox({ src, title })}
                                  />
                                ))}
                              </div>
                            ) : (
                              m.legacyAttachmentName && (
                                <p className="text-[11px] text-muted-foreground">
                                  Adjunto: {m.legacyAttachmentName}
                                </p>
                              )
                            )}
                          </article>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Compositor de respuesta */}
              <form
                onSubmit={handleSubmitReply}
                className="p-3.5 border-t bg-card/90 shrink-0 space-y-2.5"
              >
                <div className="grid sm:grid-cols-[1fr_140px] gap-2">
                  <input
                    className="field h-8 text-xs"
                    value={replyRecipient}
                    onChange={(e) => setReplyRecipient(e.target.value)}
                    placeholder={
                      selectedThread.channel === 'email'
                        ? 'Para: contacto@empresa.com'
                        : selectedThread.channel === 'whatsapp'
                          ? 'Teléfono WhatsApp (+54 9…)'
                          : 'ID o @usuario de Instagram'
                    }
                  />
                  <select
                    className="field h-8 text-xs"
                    aria-label="Sector del mensaje"
                    value={replyArea}
                    onChange={(e) => setReplyArea(e.target.value as CrmArea)}
                  >
                    <option value="formato">Formato</option>
                    <option value="ventas">Ventas</option>
                  </select>
                </div>

                {selectedThread.channel === 'email' && (
                  <input
                    className="field h-8 text-xs"
                    value={replySubject}
                    onChange={(e) => setReplySubject(e.target.value)}
                    placeholder="Asunto del correo"
                  />
                )}

                {selectedThread.channel === 'whatsapp' && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-secondary border border-border text-[11px]">
                      <button
                        type="button"
                        onClick={() => setWaComposeMode('text')}
                        className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                          waComposeMode === 'text'
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        Mensaje libre
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setWaComposeMode('template');
                          if (!waTemplatesLoaded && !waTemplatesLoading) {
                            void loadWhatsAppTemplates();
                          }
                        }}
                        className={`px-2.5 py-1 rounded-md font-semibold transition-colors ${
                          waComposeMode === 'template'
                            ? 'bg-primary text-primary-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        Plantilla aprobada
                      </button>
                    </div>

                    {waComposeMode === 'template' && (
                      <button
                        type="button"
                        disabled={waTemplatesLoading}
                        onClick={() => void loadWhatsAppTemplates()}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                      >
                        <RefreshCw
                          size={12}
                          className={waTemplatesLoading ? 'animate-spin' : ''}
                        />
                        Actualizar plantillas
                      </button>
                    )}
                  </div>
                )}

                {selectedThread.channel === 'whatsapp' && waComposeMode === 'template' ? (
                  <div className="rounded-lg border bg-secondary/35 p-3 space-y-2.5 text-xs">
                    {waTemplatesError && (
                      <p className="text-[11px] text-rose-400">{waTemplatesError}</p>
                    )}
                    {waTemplatesWarning && (
                      <p className="text-[11px] text-amber-400">{waTemplatesWarning}</p>
                    )}

                    {waTemplatesLoading ? (
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground py-2">
                        <LoaderCircle size={14} className="animate-spin text-primary" />
                        Consultando plantillas aprobadas en Meta…
                      </div>
                    ) : waTemplates.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">
                        {serverChannelStatus?.whatsappApiReady
                          ? 'No se encontraron plantillas en tu cuenta WhatsApp Business o falta WHATSAPP_BUSINESS_ACCOUNT_ID.'
                          : 'Conectá Meta o configurá WhatsApp Business Cloud API en Configuración para listar tus plantillas.'}
                      </p>
                    ) : (
                      <>
                        <div>
                          <label className="field-label text-[11px]" htmlFor="wa-template-select">
                            Plantilla de Meta
                          </label>
                          <select
                            id="wa-template-select"
                            className="field h-8 text-xs"
                            value={selectedTemplateKey}
                            onChange={(e) => {
                              setSelectedTemplateKey(e.target.value);
                              setTemplateParams([]);
                            }}
                          >
                            <option value="">Elegí una plantilla…</option>
                            {waTemplates.map((tpl) => (
                              <option
                                key={`${tpl.name}::${tpl.language}`}
                                value={`${tpl.name}::${tpl.language}`}
                              >
                                {tpl.name} ({tpl.language}) · {tpl.status}
                              </option>
                            ))}
                          </select>
                        </div>

                        {activeWaTemplate && activeWaParamCount > 0 && (
                          <div className="grid sm:grid-cols-2 gap-2">
                            {Array.from({ length: activeWaParamCount }, (_, idx) => (
                              <div key={idx}>
                                <label
                                  className="field-label text-[10.5px]"
                                  htmlFor={`wa-tpl-param-${idx}`}
                                >
                                  Variable {'{{'}
                                  {idx + 1}
                                  {'}}'} *
                                </label>
                                <input
                                  id={`wa-tpl-param-${idx}`}
                                  className="field h-8 text-xs"
                                  value={templateParams[idx] ?? ''}
                                  onChange={(e) =>
                                    setTemplateParams((prev) => {
                                      const next = [...prev];
                                      next[idx] = e.target.value;
                                      return next;
                                    })
                                  }
                                  placeholder={`Valor para {{${idx + 1}}}`}
                                />
                              </div>
                            ))}
                          </div>
                        )}

                        {activeWaTemplate && (
                          <div className="rounded-md border bg-card/85 p-2.5 space-y-1">
                            <p className="text-[10.5px] font-semibold text-muted-foreground">
                              Vista previa ({activeWaTemplate.category} · {activeWaTemplate.language})
                            </p>
                            <p className="text-xs whitespace-pre-wrap break-words">
                              {activeWaPreview}
                            </p>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <>
                    <textarea
                      className="field h-20 text-xs"
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      placeholder={`Respondé por ${channelNames[selectedThread.channel]}…`}
                    />

                    <MediaAttachmentPicker
                      items={replyAttachments}
                      onChange={setReplyAttachments}
                      allowExternalLink={selectedThread.channel !== 'email'}
                    />
                  </>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {externalLaunchUrl && (
                    <a
                      href={externalLaunchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                    >
                      Abrir {channelNames[selectedThread.channel]}
                      <ExternalLink size={12} />
                    </a>
                  )}

                  <Button type="submit" size="sm" className="ml-auto" disabled={sendingReply}>
                    {sendingReply ? (
                      <LoaderCircle size={14} className="animate-spin" />
                    ) : (
                      <Send size={14} />
                    )}
                    {selectedThread.channel === 'email'
                      ? 'Revisar y enviar por Gmail'
                      : selectedThread.channel === 'whatsapp' && waComposeMode === 'template'
                        ? serverChannelStatus?.whatsappApiReady
                          ? 'Enviar plantilla por WhatsApp'
                          : 'Registrar plantilla en CRM'
                        : (selectedThread.channel === 'whatsapp' &&
                              serverChannelStatus?.whatsappApiReady) ||
                            (selectedThread.channel === 'instagram' &&
                              serverChannelStatus?.instagramApiReady)
                          ? `Enviar por ${channelNames[selectedThread.channel]}`
                          : 'Guardar respuesta en CRM y copiar'}
                  </Button>
                </div>
              </form>
            </>
          )}
        </section>

        {/* ================= SECTOR 3: PANEL DERECHO (INFO CONTACTO, FICHA, RESPONSABLE, ETIQUETAS, NOTAS, ACTIVIDADES) ================= */}
        <aside
          aria-label="Información del contacto y gestión"
          className="hidden lg:block border-l overflow-y-auto p-3.5 bg-card/40"
        >
          {selectedThread ? (
            renderRightPanelContent(selectedThread)
          ) : (
            <p className="text-xs text-muted-foreground p-2">
              Seleccioná una conversación para ver la ficha comercial, responsable, etiquetas, notas internas y actividades.
            </p>
          )}
        </aside>
      </div>

      {/* Drawer móvil/tablet para el Panel Derecho */}
      {detailsDrawerOpen && selectedThread && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex justify-end backdrop-blur-xs"
          style={{ backgroundColor: 'var(--overlay)' }}
          onClick={() => setDetailsDrawerOpen(false)}
        >
          <div
            className="w-[min(380px,92vw)] h-full bg-card border-l shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold truncate">Ficha, notas y gestión</h3>
              <Button
                size="icon"
                variant="ghost"
                aria-label="Cerrar panel"
                onClick={() => setDetailsDrawerOpen(false)}
              >
                <X size={16} />
              </Button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {renderRightPanelContent(selectedThread)}
            </div>
          </div>
        </div>
      )}

      {/* Confirmación de envío real por Gmail */}
      <ConfirmDialog
        open={!!pendingGmailConfirm}
        onClose={() => !sendingReply && setPendingGmailConfirm(null)}
        onConfirm={confirmSendGmailReply}
        title="Confirmar envío de correo por Gmail"
        description={`Se enviará este correo real desde ${access.email} hacia ${pendingGmailConfirm?.to ?? ''}.`}
        confirmLabel="Enviar correo ahora"
        busy={sendingReply}
      >
        {pendingGmailConfirm && (
          <div className="bg-secondary rounded-md p-3.5 text-xs space-y-2">
            <p>
              <strong>Para:</strong> {pendingGmailConfirm.to}
            </p>
            <p>
              <strong>Sector:</strong> {areaNames[pendingGmailConfirm.area]}
            </p>
            <p>
              <strong>Asunto:</strong> {pendingGmailConfirm.subject}
            </p>
            {pendingGmailConfirm.attachments.length > 0 && (
              <p>
                <strong>Adjuntos ({pendingGmailConfirm.attachments.length}):</strong>{' '}
                {pendingGmailConfirm.attachments.map((a) => a.fileName).join(', ')}
              </p>
            )}
            <p className="whitespace-pre-wrap border-t pt-2">{pendingGmailConfirm.body}</p>
          </div>
        )}
      </ConfirmDialog>

      {/* Lightbox de imágenes */}
      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-xs"
          style={{ backgroundColor: 'var(--overlay)' }}
          onClick={() => setLightbox(null)}
        >
          <div
            className="bg-card rounded-xl max-w-4xl w-full max-h-[90vh] overflow-hidden shadow-2xl border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b flex items-center justify-between gap-3">
              <p className="text-sm font-semibold truncate">{lightbox.title}</p>
              <div className="flex items-center gap-2">
                <a
                  href={lightbox.src}
                  download={lightbox.title}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-semibold hover:bg-secondary"
                >
                  <Download size={14} />
                  Descargar
                </a>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setLightbox(null)}
                  aria-label="Cerrar"
                >
                  <X size={16} />
                </Button>
              </div>
            </div>
            <div className="p-4 flex items-center justify-center bg-black/60 max-h-[78vh] overflow-auto">
              <img
                src={lightbox.src}
                alt={lightbox.title}
                className="max-w-full max-h-[72vh] object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
      {/* Vista previa de documentos del Centro Documental */}
      <DocumentPreviewModal
        open={Boolean(previewDocTarget)}
        docRecord={previewDocTarget?.doc ?? null}
        versionRecord={previewDocTarget?.version ?? null}
        onClose={() => setPreviewDocTarget(null)}
        onDownload={handleDownloadLinkedDoc}
      />
    </>
  );
}
