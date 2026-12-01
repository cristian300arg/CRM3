import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import {
  clearGmailToken,
  reconnectGoogleWorkspace,
  subscribeGmailToken,
} from '../firebase';
import {
  fetchGoogleCalendarEvents,
  type GoogleCalendarEventItem,
} from './calendar';
import {
  ackWebhookMessages,
  connectMetaOAuthPopup,
  disconnectMetaOAuth,
  fetchPendingWebhookEvents,
  fetchServerChannelStatus,
  matchEntityByEmail,
  matchEntityByInstagram,
  matchEntityByPhone,
  setChannelSyncOrganizationId,
  subscribeIncomingWebhookStream,
  syncInstagramMessages,
  type IncomingWebhookMessage,
  type IncomingWebhookStatus,
  type ServerChannelStatus,
} from './channelSync';
import { evaluateAutomationSweep } from './automations';
import {
  ensureConversation,
  executeAutomationCandidate,
  fireNewMessageAutomationHook,
  listTable,
  markBackupScheduleExecuted,
  publishMyGoogleCalendarSnapshot,
  recordBackupRun,
  saveMeeting,
  saveMessage,
  subscribeAccessibleDocCollection,
  subscribeCollection,
  updateMessageDeliveryStatus,
  updateMyNotificationPreferences,
  type CrmSessionAccess,
} from './db';
import { buildBackupZip, type BackupArchiveAsset, type BackupArchiveMissingAsset, type BackupZipResult } from './files';
import { loadDocumentVersionBlob } from './docStorage';
import { extractEmailAddress, fetchRecentGmailMessages, type GmailMessageSummary } from './gmail';
import { classifyMediaKind, computeMessageType, type PendingAttachment } from './media';
import {
  channelNames,
  DEFAULT_NOTIFICATION_PREFS,
  generateId,
  safeAvatarUrl,
  type BackupTriggerMode,
  type Channel,
  type CrmArea,
  type NotificationPreferences,
  type RecordData,
  type Table,
} from './model';

interface CrmDataState {
  brands: RecordData[];
  investors: RecordData[];
  contacts: RecordData[];
  conversations: RecordData[];
  messages: RecordData[];
  message_attachments: RecordData[];
  notes: RecordData[];
  tasks: RecordData[];
  opportunities: RecordData[];
  calls: RecordData[];
  meetings: RecordData[];
  brand_investors: RecordData[];
  stages: RecordData[];
  team_calendars: RecordData[];
  audit_logs: RecordData[];
  profiles: RecordData[];
  authorized_users: RecordData[];
  document_folders: RecordData[];
  documents: RecordData[];
  document_versions: RecordData[];
  document_logs: RecordData[];
  automation_rules: RecordData[];
  automation_alerts: RecordData[];
  backup_schedules: RecordData[];
  backup_runs: RecordData[];
  organizations: RecordData[];
  memberships: RecordData[];
}

const emptyData: CrmDataState = {
  brands: [],
  investors: [],
  contacts: [],
  conversations: [],
  messages: [],
  message_attachments: [],
  notes: [],
  tasks: [],
  opportunities: [],
  calls: [],
  meetings: [],
  brand_investors: [],
  stages: [],
  team_calendars: [],
  audit_logs: [],
  profiles: [],
  authorized_users: [],
  document_folders: [],
  documents: [],
  document_versions: [],
  document_logs: [],
  automation_rules: [],
  automation_alerts: [],
  backup_schedules: [],
  backup_runs: [],
  organizations: [],
  memberships: [],
};

export interface UserChannelProfile {
  email: string;
  whatsapp: string;
  instagram: string;
  defaultArea: CrmArea;
}

export type LiveFeedChannel = Channel | 'calendar';

export interface LiveFeedItem {
  id: string;
  source: 'crm_message' | 'live_gmail' | 'webhook' | 'crm_meeting' | 'live_calendar';
  channel: LiveFeedChannel;
  title: string;
  subtitle: string;
  preview: string;
  occurredAt: string;
  unread: boolean;
  area?: CrmArea;
  brandId?: string | null;
  investorId?: string | null;
  contactId?: string | null;
  crmMessage?: RecordData;
  gmailItem?: GmailMessageSummary;
  webhookItem?: IncomingWebhookMessage;
  crmMeeting?: RecordData;
  calendarEvent?: GoogleCalendarEventItem;
}

interface CrmContextValue {
  access: CrmSessionAccess;
  switchOrganization: (orgId: string) => Promise<void>;
  reloadAccess: () => Promise<void>;
  data: CrmDataState;
  loading: boolean;
  gmailToken: string | null;
  connectGmail: (forceConsent?: boolean) => Promise<string | null>;
  clearWorkspaceToken: () => void;
  calendarSyncError: string | null;
  gmailSyncError: string | null;
  syncMyCalendarSnapshot: (overrideToken?: string) => Promise<void>;
  syncAllNow: () => Promise<void>;
  syncingLive: boolean;
  lastSyncedAt: string | null;
  liveInboxEmails: GmailMessageSummary[];
  liveCalendarEvents: GoogleCalendarEventItem[];
  liveWebhookMessages: IncomingWebhookMessage[];
  dismissWebhookMessage: (id: string) => Promise<void>;
  serverChannelStatus: ServerChannelStatus | null;
  refreshServerChannelStatus: () => Promise<ServerChannelStatus | null>;
  connectMeta: () => Promise<boolean>;
  disconnectMeta: () => Promise<void>;
  metaSetupRequired: boolean;
  liveFeedItems: LiveFeedItem[];
  unreadCounts: {
    total: number;
    email: number;
    whatsapp: number;
    instagram: number;
    calendar: number;
  };
  markFeedItemRead: (id: string) => void;
  markAllFeedRead: (channel?: 'all' | LiveFeedChannel) => void;
  soundEnabled: boolean;
  setSoundEnabled: (v: boolean) => void;
  notificationPrefs: NotificationPreferences;
  updateNotificationPrefs: (patch: Partial<NotificationPreferences>) => Promise<void>;
  desktopPermission: NotificationPermission | 'unsupported';
  requestDesktopPermission: () => Promise<NotificationPermission | 'unsupported'>;
  openBubbleItem: (itemId?: string) => void;
  bubbleOpen: boolean;
  setBubbleOpen: (v: boolean) => void;
  bubbleSelectedId: string | null;
  setBubbleSelectedId: (id: string | null) => void;
  refreshTables: (tables?: Table[]) => Promise<void>;
  runAutomationsSweep: (
    manual?: boolean,
  ) => Promise<{ alertsCreated: number; tasksCreated: number; leadsAssigned: number }>;
  runningAutomationsSweep: boolean;
  activeAutomationAlertsCount: number;
  backupBusy: boolean;
  backupSchedule: RecordData | null;
  scheduledBackupDue: boolean;
  runFullBackupExport: (options?: {
    includeAttachments?: boolean;
    includeDocuments?: boolean;
    triggerMode?: BackupTriggerMode;
  }) => Promise<BackupZipResult | null>;
  path: string;
  queryArea: CrmArea | null;
  navigate: (to: string) => void;
  authorName: (uid: string | null | undefined) => string;
  profileAvatar: (uid: string | null | undefined) => string | null;
  myAvatarUrl: string | null;
  myChannels: UserChannelProfile;
}

const CrmContext = createContext<CrmContextValue | null>(null);

const allTables: Table[] = [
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
  'document_logs',
  'automation_rules',
  'automation_alerts',
  'backup_schedules',
  'backup_runs',
  'organizations',
  'memberships',
];

function parseLocation() {
  const pathname = window.location.pathname;
  const cleanPath = pathname === '/' || pathname === '/auth' ? '/dashboard' : pathname;
  const params = new URLSearchParams(window.location.search);
  const rawArea = params.get('area');
  const queryArea: CrmArea | null =
    rawArea === 'ventas' || rawArea === 'formato' ? rawArea : null;
  return { cleanPath, queryArea };
}

function playNotificationChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [660, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.24);
    });
    window.setTimeout(() => void ctx.close().catch(() => undefined), 600);
  } catch {
    // ignore autoplay restriction
  }
}

function showBrowserNotification(title: string, body: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body });
  } catch {
    // ignore inside sandboxed iframe if restricted
  }
}

function loadSeenSet(uid: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`crm300_seen_${uid}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function persistSeenSet(uid: string, set: Set<string>) {
  try {
    const trimmed = Array.from(set).slice(-600);
    window.localStorage.setItem(`crm300_seen_${uid}`, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

function loadLocalNotificationPrefs(uid: string): NotificationPreferences {
  try {
    const raw = window.localStorage.getItem(`belira_notif_prefs_${uid}`);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    return {
      soundEnabled: parsed.soundEnabled ?? DEFAULT_NOTIFICATION_PREFS.soundEnabled,
      desktopEnabled: parsed.desktopEnabled ?? DEFAULT_NOTIFICATION_PREFS.desktopEnabled,
      notifyMessages: parsed.notifyMessages ?? DEFAULT_NOTIFICATION_PREFS.notifyMessages,
      notifyReminders: parsed.notifyReminders ?? DEFAULT_NOTIFICATION_PREFS.notifyReminders,
      notifyAutomations: parsed.notifyAutomations ?? DEFAULT_NOTIFICATION_PREFS.notifyAutomations,
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

function persistLocalNotificationPrefs(uid: string, prefs: NotificationPreferences) {
  try {
    window.localStorage.setItem(`belira_notif_prefs_${uid}`, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

function getCurrentDesktopPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

function sameInstant(a?: string | null, b?: string | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const msA = Date.parse(a);
  const msB = Date.parse(b);
  if (!Number.isNaN(msA) && !Number.isNaN(msB)) return msA === msB;
  return a === b;
}

export function CrmProvider({
  access,
  onSwitchOrganization,
  onReloadAccess,
  children,
}: {
  access: CrmSessionAccess;
  onSwitchOrganization: (orgId: string) => Promise<void>;
  onReloadAccess: () => Promise<void>;
  children: ReactNode;
}) {
  setChannelSyncOrganizationId(access.organizationId);
  const [data, setData] = useState<CrmDataState>(emptyData);
  const [loading, setLoading] = useState(true);
  const [gmailToken, setGmailToken] = useState<string | null>(null);
  const [loc, setLoc] = useState(parseLocation);

  const [liveInboxEmails, setLiveInboxEmails] = useState<GmailMessageSummary[]>([]);
  const [liveCalendarEvents, setLiveCalendarEvents] = useState<GoogleCalendarEventItem[]>([]);
  const [liveWebhookMessages, setLiveWebhookMessages] = useState<IncomingWebhookMessage[]>([]);
  const [serverChannelStatus, setServerChannelStatus] = useState<ServerChannelStatus | null>(null);
  const [metaSetupRequired, setMetaSetupRequired] = useState(false);
  const [calendarSyncError, setCalendarSyncError] = useState<string | null>(null);
  const [gmailSyncError, setGmailSyncError] = useState<string | null>(null);
  const [syncingLive, setSyncingLive] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [seenIds, setSeenIds] = useState<Set<string>>(() => loadSeenSet(access.uid));
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreferences>(() =>
    loadLocalNotificationPrefs(access.uid),
  );
  const [desktopPermission, setDesktopPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() => getCurrentDesktopPermission());
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [bubbleSelectedId, setBubbleSelectedId] = useState<string | null>(null);
  const [runningAutomationsSweep, setRunningAutomationsSweep] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);

  const dataRef = useRef(data);
  dataRef.current = data;
  const notificationPrefsRef = useRef(notificationPrefs);
  notificationPrefsRef.current = notificationPrefs;
  const hydratedPrefsRef = useRef(false);
  const sweepInFlightRef = useRef(false);
  const backupInFlightRef = useRef(false);
  const inFlightExternalIdsRef = useRef<Set<string>>(new Set());
  const inFlightStatusIdsRef = useRef<Set<string>>(new Set());
  const inFlightCalendarIdsRef = useRef<Set<string>>(new Set());
  const baselineReadyRef = useRef(false);
  const knownMessageIdsRef = useRef<Set<string>>(new Set());
  const knownGmailIdsRef = useRef<Set<string>>(new Set());
  const knownWebhookIdsRef = useRef<Set<string>>(new Set());
  const alertedMeetingIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setSeenIds(loadSeenSet(access.uid));
    setNotificationPrefs(loadLocalNotificationPrefs(access.uid));
    hydratedPrefsRef.current = false;
  }, [access.uid]);

  // Hydrate notification preferences once from user's Firestore profile if present
  useEffect(() => {
    if (hydratedPrefsRef.current) return;
    const myProf = data.profiles.find((p) => p.uid === access.uid || p.id === access.uid);
    if (!myProf) return;
    hydratedPrefsRef.current = true;
    if (myProf.notification_prefs && typeof myProf.notification_prefs === 'object') {
      const merged: NotificationPreferences = {
        ...DEFAULT_NOTIFICATION_PREFS,
        ...myProf.notification_prefs,
      };
      setNotificationPrefs(merged);
      persistLocalNotificationPrefs(access.uid, merged);
    }
  }, [access.uid, data.profiles]);

  useEffect(() => {
    return subscribeGmailToken(setGmailToken);
  }, []);

  useEffect(() => {
    const onPop = () => setLoc(parseLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to: string) => {
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== to) {
      window.history.pushState({}, '', to);
    }
    setLoc(parseLocation());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openBubbleItem = useCallback((itemId?: string) => {
    setBubbleOpen(true);
    if (itemId) {
      setBubbleSelectedId(itemId);
      setSeenIds((prev) => {
        if (prev.has(itemId)) return prev;
        const next = new Set(prev);
        next.add(itemId);
        persistSeenSet(access.uid, next);
        return next;
      });
    }
  }, [access.uid]);

  const markFeedItemRead = useCallback(
    (id: string) => {
      setSeenIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        persistSeenSet(access.uid, next);
        return next;
      });
    },
    [access.uid],
  );

  const updateNotificationPrefs = useCallback(
    async (patch: Partial<NotificationPreferences>) => {
      const next: NotificationPreferences = {
        ...notificationPrefsRef.current,
        ...patch,
      };
      setNotificationPrefs(next);
      notificationPrefsRef.current = next;
      persistLocalNotificationPrefs(access.uid, next);
      await updateMyNotificationPreferences(access, next).catch(() => undefined);
    },
    [access],
  );

  const setSoundEnabled = useCallback(
    (v: boolean) => {
      void updateNotificationPrefs({ soundEnabled: v });
    },
    [updateNotificationPrefs],
  );

  const requestDesktopPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setDesktopPermission('unsupported');
      return 'unsupported' as const;
    }
    try {
      const res = await Notification.requestPermission();
      setDesktopPermission(res);
      if (res === 'granted') {
        await updateNotificationPrefs({ desktopEnabled: true });
        toast.success('Notificaciones de escritorio activadas.');
      } else if (res === 'denied') {
        await updateNotificationPrefs({ desktopEnabled: false });
        toast.info('El navegador bloqueó las notificaciones push. Podés habilitarlas desde el candado de la barra.');
      }
      return res;
    } catch {
      return getCurrentDesktopPermission();
    }
  }, [updateNotificationPrefs]);

  const notifyIncomingAlert = useCallback(
    (
      title: string,
      description: string,
      feedItemId: string,
      category: 'message' | 'reminder' | 'automation' = 'message',
    ) => {
      const prefs = notificationPrefsRef.current;
      if (category === 'message' && !prefs.notifyMessages) return;
      if (category === 'reminder' && !prefs.notifyReminders) return;
      if (category === 'automation' && !prefs.notifyAutomations) return;

      if (prefs.soundEnabled) {
        playNotificationChime();
      }
      if (prefs.desktopEnabled) {
        showBrowserNotification(title, description);
      }
      toast.info(title, {
        description,
        action: {
          label: 'Abrir',
          onClick: () => openBubbleItem(feedItemId),
        },
      });
    },
    [openBubbleItem],
  );

  const refreshTables = useCallback(
    async (targetTables?: Table[]) => {
      const list = targetTables ?? allTables;
      const entries = await Promise.all(
        list.map(async (t) => [t, await listTable(t, access)] as const),
      );
      setData((prev) => {
        const next: CrmDataState = { ...prev };
        for (const [k, rows] of entries) {
          if (k !== 'document_chunks') {
            next[k] = rows;
          }
        }
        return next;
      });
    },
    [access],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    refreshTables(allTables)
      .catch((err) => {
        console.error(err);
        toast.error('No se pudieron cargar los datos del CRM.');
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          baselineReadyRef.current = true;
        }
      });
    return () => {
      active = false;
    };
  }, [refreshTables]);

  // Real-time Firestore listeners for core multi-user entities & messages
  useEffect(() => {
    let isInitialMessagesSnap = true;
    const unsubs = [
      subscribeCollection('brands', access, (rows) => {
        setData((prev) => ({ ...prev, brands: rows }));
      }),
      subscribeCollection('investors', access, (rows) => {
        setData((prev) => ({ ...prev, investors: rows }));
      }),
      subscribeCollection('contacts', access, (rows) => {
        setData((prev) => ({ ...prev, contacts: rows }));
      }),
      subscribeCollection('conversations', access, (rows) => {
        setData((prev) => ({ ...prev, conversations: rows }));
      }),
      subscribeCollection('notes', access, (rows) => {
        setData((prev) => ({ ...prev, notes: rows }));
      }),
      subscribeCollection('tasks', access, (rows) => {
        setData((prev) => ({ ...prev, tasks: rows }));
      }),
      subscribeCollection('opportunities', access, (rows) => {
        setData((prev) => ({ ...prev, opportunities: rows }));
      }),
      subscribeCollection('calls', access, (rows) => {
        setData((prev) => ({ ...prev, calls: rows }));
      }),
      subscribeCollection('meetings', access, (rows) => {
        setData((prev) => ({ ...prev, meetings: rows }));
      }),
      subscribeCollection('team_calendars', access, (rows) => {
        setData((prev) => ({ ...prev, team_calendars: rows }));
      }),
      subscribeCollection('messages', access, (rows) => {
        if (!isInitialMessagesSnap && baselineReadyRef.current) {
          for (const msg of rows) {
            if (!knownMessageIdsRef.current.has(msg.id)) {
              knownMessageIdsRef.current.add(msg.id);
              if (msg.direction === 'received') {
                const ch = (msg.channel === 'whatsapp' || msg.channel === 'instagram'
                  ? msg.channel
                  : 'email') as Channel;
                const brand = msg.brand_id
                  ? dataRef.current.brands.find((b) => b.id === msg.brand_id)
                  : null;
                const inv = msg.investor_id
                  ? dataRef.current.investors.find((i) => i.id === msg.investor_id)
                  : null;
                const who = brand?.name || inv?.name || msg.sender_account || 'Contacto';
                notifyIncomingAlert(
                  `Nuevo ${channelNames[ch]} de ${who}`,
                  (msg.content ?? msg.subject ?? 'Mensaje recibido').slice(0, 90),
                  `msg:${msg.id}`,
                );
                void fireNewMessageAutomationHook(
                  access,
                  msg,
                  dataRef.current.brands,
                  dataRef.current.investors,
                  dataRef.current.profiles,
                  dataRef.current.automation_rules,
                  dataRef.current.automation_alerts,
                ).catch(() => undefined);
              }
            }
          }
        } else {
          isInitialMessagesSnap = false;
          rows.forEach((m) => knownMessageIdsRef.current.add(m.id));
        }
        setData((prev) => ({ ...prev, messages: rows }));
      }),
      subscribeCollection('message_attachments', access, (rows) => {
        setData((prev) => ({ ...prev, message_attachments: rows }));
      }),
      subscribeCollection('automation_rules', access, (rows) => {
        setData((prev) => ({ ...prev, automation_rules: rows }));
      }),
      subscribeCollection('automation_alerts', access, (rows) => {
        setData((prev) => ({ ...prev, automation_alerts: rows }));
      }),
      subscribeAccessibleDocCollection('document_folders', access, (rows) => {
        setData((prev) => ({ ...prev, document_folders: rows }));
      }),
      subscribeAccessibleDocCollection('documents', access, (rows) => {
        setData((prev) => ({ ...prev, documents: rows }));
      }),
      subscribeAccessibleDocCollection('document_versions', access, (rows) => {
        setData((prev) => ({ ...prev, document_versions: rows }));
      }),
      subscribeCollection('document_logs', access, (rows) => {
        setData((prev) => ({ ...prev, document_logs: rows }));
      }),
      subscribeCollection('backup_schedules', access, (rows) => {
        setData((prev) => ({ ...prev, backup_schedules: rows }));
      }),
      subscribeCollection('backup_runs', access, (rows) => {
        setData((prev) => ({ ...prev, backup_runs: rows }));
      }),
      subscribeCollection('organizations', access, (rows) => {
        setData((prev) => ({ ...prev, organizations: rows }));
      }),
      subscribeCollection('memberships', access, (rows) => {
        setData((prev) => ({ ...prev, memberships: rows }));
      }),
    ];
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [access, notifyIncomingAlert]);

  const myChannels = useMemo<UserChannelProfile>(() => {
    const profile = data.profiles.find((p) => p.uid === access.uid || p.id === access.uid);
    return {
      email: access.email,
      whatsapp: String(profile?.whatsapp_number ?? ''),
      instagram: String(profile?.instagram_handle ?? ''),
      defaultArea: profile?.default_area === 'ventas' ? 'ventas' : 'formato',
    };
  }, [access.uid, access.email, data.profiles]);

  const processIncomingWebhook = useCallback(
    async (item: IncomingWebhookMessage) => {
      const current = dataRef.current;
      const alreadySaved = current.messages.some((m) => m.external_id === item.externalId);
      if (alreadySaved || inFlightExternalIdsRef.current.has(item.externalId)) {
        await ackWebhookMessages([item.id]);
        return;
      }

      const match =
        item.channel === 'whatsapp'
          ? matchEntityByPhone(
              item.senderAccount,
              current.brands,
              current.investors,
              current.contacts,
            )
          : matchEntityByInstagram(item.senderAccount, current.brands, current.investors);

      if (match) {
        inFlightExternalIdsRef.current.add(item.externalId);
        try {
          const convId = await ensureConversation(access, match.kind, match.id, item.channel);
          const pendingAtts: PendingAttachment[] = item.attachments.map((att) => ({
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
            brand_id: match.kind === 'brands' ? match.id : null,
            investor_id: match.kind === 'investors' ? match.id : null,
            channel: item.channel,
            contact_id: match.contactId,
            direction: item.direction === 'sent' ? 'sent' : 'received',
            subject: '',
            content: item.content,
            external_id: item.externalId,
            occurred_at: item.occurredAt,
            attachment_name: pendingAtts.map((a) => a.fileName).join(', ') || null,
            attachments: pendingAtts,
            message_type: computeMessageType(pendingAtts),
            area: match.kind === 'investors' ? 'ventas' : 'formato',
            sender_account:
              item.direction === 'sent'
                ? item.channel === 'whatsapp'
                  ? myChannels.whatsapp || access.email
                  : myChannels.instagram
                    ? `@${myChannels.instagram.replace(/^@/, '')}`
                    : access.email
                : item.senderAccount,
          });
          await ackWebhookMessages([item.id]);
          setLiveWebhookMessages((prev) => prev.filter((w) => w.id !== item.id));
        } finally {
          inFlightExternalIdsRef.current.delete(item.externalId);
        }
        return;
      }

      if (item.direction === 'sent') {
        return;
      }

      setLiveWebhookMessages((prev) => {
        if (prev.some((w) => w.externalId === item.externalId)) return prev;
        return [item, ...prev].slice(0, 60);
      });

      if (!knownWebhookIdsRef.current.has(item.externalId)) {
        knownWebhookIdsRef.current.add(item.externalId);
        notifyIncomingAlert(
          `Nuevo ${channelNames[item.channel]} de ${item.senderName}`,
          item.content.slice(0, 90),
          `wh:${item.id}`,
        );
      }
    },
    [access, myChannels.instagram, myChannels.whatsapp, notifyIncomingAlert],
  );

  const processIncomingStatus = useCallback(
    async (st: IncomingWebhookStatus) => {
      if (inFlightStatusIdsRef.current.has(st.id)) return;
      const targetMsg = dataRef.current.messages.find(
        (m) =>
          m.channel === 'whatsapp' &&
          (m.external_id === st.rawId || m.external_id === st.externalId),
      );
      if (!targetMsg) return;

      inFlightStatusIdsRef.current.add(st.id);
      try {
        await updateMessageDeliveryStatus(access, targetMsg.id, st.status, st.errorMessage);
        await ackWebhookMessages([], [st.id]);
        if (st.status === 'failed') {
          toast.error('No se pudo entregar un mensaje de WhatsApp', {
            description: st.errorMessage || 'Revisá el número o la ventana de 24 hs.',
          });
        }
      } finally {
        inFlightStatusIdsRef.current.delete(st.id);
      }
    },
    [access],
  );

  const dismissWebhookMessage = useCallback(async (id: string) => {
    setLiveWebhookMessages((prev) => prev.filter((w) => w.id !== id));
    await ackWebhookMessages([id]);
  }, []);

  // Connect to server-side Meta WhatsApp/Instagram webhook SSE stream & status
  useEffect(() => {
    let active = true;
    fetchServerChannelStatus().then((st) => {
      if (active && st) setServerChannelStatus(st);
    });
    fetchPendingWebhookEvents().then(({ items, statuses }) => {
      if (!active) return;
      items.forEach((item) => {
        void processIncomingWebhook(item);
      });
      statuses.forEach((st) => {
        void processIncomingStatus(st);
      });
    });

    const unsubSse = subscribeIncomingWebhookStream(
      (item) => {
        if (active) void processIncomingWebhook(item);
      },
      (st) => {
        if (active) void processIncomingStatus(st);
      },
    );

    return () => {
      active = false;
      unsubSse();
    };
  }, [processIncomingWebhook, processIncomingStatus]);

  const syncGmailLive = useCallback(
    async (token: string) => {
      try {
        const fetched = await fetchRecentGmailMessages(token, access.email, {
          label: 'ALL',
          maxResults: 20,
        });

        const current = dataRef.current;
        const unmatched: GmailMessageSummary[] = [];

        for (const msg of fetched) {
          const existingInCrm = current.messages.some((m) => m.external_id === msg.externalId);
          if (existingInCrm || inFlightExternalIdsRef.current.has(msg.externalId)) {
            continue;
          }

          let match = null;
          if (msg.direction === 'sent') {
            for (const part of msg.to.split(',')) {
              const addr = extractEmailAddress(part);
              if (!addr) continue;
              match = matchEntityByEmail(addr, current.brands, current.investors, current.contacts);
              if (match) break;
            }
          } else {
            match = matchEntityByEmail(
              msg.fromEmail,
              current.brands,
              current.investors,
              current.contacts,
            );
          }

          if (match) {
            inFlightExternalIdsRef.current.add(msg.externalId);
            try {
              const convId = await ensureConversation(access, match.kind, match.id, 'email');
              const gmailAtts: PendingAttachment[] = msg.attachments.map((att) => ({
                id: generateId(),
                fileName: att.fileName,
                mimeType: att.mimeType,
                fileSize: att.size,
                mediaKind: classifyMediaKind(att.mimeType, att.fileName),
                dataUrl: null,
                gmailMessageId: msg.externalId,
                gmailAttachmentId: att.attachmentId,
              }));
              await saveMessage(access, null, {
                conversation_id: convId,
                brand_id: match.kind === 'brands' ? match.id : null,
                investor_id: match.kind === 'investors' ? match.id : null,
                channel: 'email',
                contact_id: match.contactId,
                direction: msg.direction,
                subject: msg.subject,
                content: msg.content,
                external_id: msg.externalId,
                occurred_at: msg.occurredAt,
                attachment_name: gmailAtts.map((a) => a.fileName).join(', ') || null,
                attachments: gmailAtts,
                message_type: computeMessageType(gmailAtts),
                area: match.kind === 'investors' ? 'ventas' : myChannels.defaultArea,
                sender_account:
                  msg.direction === 'sent' ? access.email : msg.from.slice(0, 200),
              });
            } finally {
              inFlightExternalIdsRef.current.delete(msg.externalId);
            }
          } else if (msg.direction === 'received') {
            unmatched.push(msg);
            if (baselineReadyRef.current && knownGmailIdsRef.current.size > 0 && !knownGmailIdsRef.current.has(msg.externalId)) {
              notifyIncomingAlert(
                `Nuevo correo en Gmail: ${msg.subject}`,
                `${msg.from}: ${msg.content.slice(0, 80)}`,
                `gmail:${msg.externalId}`,
              );
            }
            knownGmailIdsRef.current.add(msg.externalId);
          }
        }

        setLiveInboxEmails(unmatched);
        setGmailSyncError(null);
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
          clearGmailToken();
        } else if (err instanceof Error && err.message === 'GMAIL_MISSING_SCOPES') {
          setGmailSyncError(
            'Tu sesión de Google no tiene permisos de Gmail habilitados. Tocá "Autorizar permisos" y tildá las casillas de acceso.',
          );
        }
      }
    },
    [access, myChannels.defaultArea, notifyIncomingAlert],
  );

  const syncMyCalendarSnapshot = useCallback(
    async (overrideToken?: string) => {
      const token = overrideToken ?? gmailToken;
      if (!token) return;
      try {
        const now = new Date();
        const windowStart = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
        const windowEnd = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString();
        const events = await fetchGoogleCalendarEvents(token, {
          timeMin: windowStart,
          timeMax: windowEnd,
          maxResults: 200,
        });
        setLiveCalendarEvents(events);
        await publishMyGoogleCalendarSnapshot(access, events, windowStart, windowEnd);

        // Keep CRM meetings in sync with Google Calendar (update existing + auto-import new upcoming events)
        const current = dataRef.current;
        const myLower = access.email.toLowerCase();
        const linkedMeetings = current.meetings.filter(
          (m) =>
            Boolean(m.google_event_id) &&
            (!m.google_calendar_email || m.google_calendar_email.toLowerCase() === myLower),
        );
        for (const m of linkedMeetings) {
          const ev = events.find((e) => e.googleEventId === m.google_event_id);
          if (!ev) continue;
          const nextStatus = m.status === 'Realizada' ? 'Realizada' : ev.status;
          if (
            !sameInstant(m.starts_at, ev.startsAt) ||
            !sameInstant(m.ends_at ?? null, ev.endsAt) ||
            m.status !== nextStatus
          ) {
            await saveMeeting(access, m.id, {
              ...m,
              title: ev.title || m.title,
              description: ev.description || m.description || '',
              location: ev.location || m.location || '',
              starts_at: ev.startsAt,
              ends_at: ev.endsAt,
              status: nextStatus,
            }).catch(() => undefined);
          }
        }

        // Auto-import upcoming/recent Google Calendar events not yet recorded in CRM meetings
        const autoImportSinceMs = now.getTime() - 24 * 60 * 60 * 1000;
        for (const ev of events) {
          if (ev.status === 'Cancelada') continue;
          const startMs = new Date(ev.startsAt).getTime();
          if (Number.isNaN(startMs) || startMs < autoImportSinceMs) continue;

          const exists = current.meetings.some(
            (m) =>
              (ev.crmMeetingId && m.id === ev.crmMeetingId) ||
              (m.google_event_id === ev.googleEventId &&
                (!m.google_calendar_email || m.google_calendar_email.toLowerCase() === myLower)),
          );
          if (exists || inFlightCalendarIdsRef.current.has(ev.googleEventId)) continue;

          inFlightCalendarIdsRef.current.add(ev.googleEventId);
          try {
            let match = null;
            const candidateEmails = [
              ...(ev.attendeeEmails ?? []),
              ev.organizerEmail ?? '',
              ev.creatorEmail ?? '',
            ].filter((e) => e && e !== myLower);

            for (const email of candidateEmails) {
              match = matchEntityByEmail(email, current.brands, current.investors, current.contacts);
              if (match) break;
            }

            const area: CrmArea =
              ev.crmArea ?? (match?.kind === 'investors' ? 'ventas' : myChannels.defaultArea);

            await saveMeeting(access, null, {
              brand_id: match?.kind === 'brands' ? match.id : null,
              investor_id: match?.kind === 'investors' ? match.id : null,
              title: ev.title,
              description: ev.description,
              location: ev.location,
              starts_at: ev.startsAt,
              ends_at: ev.endsAt,
              status: ev.status,
              area,
              assignee_id: access.uid,
              google_event_id: ev.googleEventId,
              google_calendar_email: myLower,
            }).catch(() => undefined);
          } finally {
            inFlightCalendarIdsRef.current.delete(ev.googleEventId);
          }
        }

        setCalendarSyncError(null);
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (err instanceof Error && err.message === 'CALENDAR_AUTH_EXPIRED') {
          clearGmailToken();
          setCalendarSyncError(null);
        } else if (err instanceof Error && err.message === 'CALENDAR_MISSING_SCOPES') {
          setCalendarSyncError(
            'Tu cuenta Google se conectó sin los permisos de Google Calendar. Tocá "Autorizar permisos de Calendar" y tildá todas las casillas de acceso.',
          );
        } else if (err instanceof Error && err.message === 'CALENDAR_API_DISABLED') {
          setCalendarSyncError(
            'La API de Google Calendar no está habilitada en el proyecto de Google Cloud.',
          );
        } else {
          setCalendarSyncError(
            err instanceof Error
              ? err.message
              : 'No se pudo sincronizar Google Calendar.',
          );
        }
      }
    },
    [access, gmailToken, myChannels.defaultArea],
  );

  const refreshServerChannelStatus = useCallback(async () => {
    const st = await fetchServerChannelStatus();
    if (st) {
      setServerChannelStatus(st);
      if (st.metaOAuthReady) setMetaSetupRequired(false);
    }
    return st;
  }, []);

  const syncAllNow = useCallback(async () => {
    setSyncingLive(true);
    try {
      const { items: pending, statuses } = await fetchPendingWebhookEvents();
      for (const item of pending) {
        await processIncomingWebhook(item);
      }
      for (const st of statuses) {
        await processIncomingStatus(st);
      }
      const st = await refreshServerChannelStatus();
      if (st?.instagramApiReady) {
        const igItems = await syncInstagramMessages();
        for (const item of igItems) {
          await processIncomingWebhook(item);
        }
      }
      if (gmailToken) {
        await Promise.all([syncGmailLive(gmailToken), syncMyCalendarSnapshot(gmailToken)]);
      }
      setLastSyncedAt(new Date().toISOString());
    } finally {
      setSyncingLive(false);
    }
  }, [
    gmailToken,
    processIncomingStatus,
    processIncomingWebhook,
    refreshServerChannelStatus,
    syncGmailLive,
    syncMyCalendarSnapshot,
  ]);

  // Automatic background sync for Gmail + Calendar (waits for initial Firestore data load!)
  useEffect(() => {
    if (!gmailToken || loading) return;
    let cancelled = false;
    let lastRun = 0;

    const runSync = async (force = false) => {
      if (cancelled) return;
      const now = Date.now();
      if (!force && now - lastRun < 10_000) return;
      lastRun = now;
      await Promise.all([syncGmailLive(gmailToken), syncMyCalendarSnapshot(gmailToken)]);
    };

    void runSync(true);
    const intervalId = window.setInterval(() => {
      void runSync();
    }, 25_000);

    const onFocus = () => {
      void runSync();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void runSync();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [gmailToken, loading, syncGmailLive, syncMyCalendarSnapshot]);

  // Also periodically check pending webhook buffer + Instagram conversations when connected
  useEffect(() => {
    if (loading) return;
    const runMetaPoll = () => {
      fetchPendingWebhookEvents()
        .then(({ items, statuses }) => {
          items.forEach((item) => {
            void processIncomingWebhook(item);
          });
          statuses.forEach((st) => {
            void processIncomingStatus(st);
          });
        })
        .catch(() => undefined);

      if (serverChannelStatus?.instagramApiReady) {
        syncInstagramMessages()
          .then((items) => {
            items.forEach((item) => {
              void processIncomingWebhook(item);
            });
          })
          .catch(() => undefined);
      }
    };

    runMetaPoll();
    const id = window.setInterval(runMetaPoll, 20_000);
    return () => window.clearInterval(id);
  }, [loading, processIncomingStatus, processIncomingWebhook, serverChannelStatus?.instagramApiReady]);

  // Periodic check for upcoming meetings within the next 20 minutes -> toast & browser notification
  useEffect(() => {
    const checkUpcomingMeetings = () => {
      const nowMs = Date.now();
      const soonHorizonMs = nowMs + 25 * 60 * 1000;

      for (const m of dataRef.current.meetings) {
        if (m.status !== 'Pendiente' || !m.starts_at) continue;
        const startMs = new Date(m.starts_at).getTime();
        if (Number.isNaN(startMs)) continue;
        if (startMs >= nowMs - 5 * 60 * 1000 && startMs <= soonHorizonMs) {
          const alertKey = `cal_crm_${m.id}`;
          if (!alertedMeetingIdsRef.current.has(alertKey)) {
            alertedMeetingIdsRef.current.add(alertKey);
            const mins = Math.max(0, Math.round((startMs - nowMs) / 60_000));
            notifyIncomingAlert(
              mins === 0 ? `Reunión comenzando ahora: ${m.title}` : `Reunión en ${mins} min: ${m.title}`,
              m.location || 'Revisá el detalle desde el CRM',
              `cal_crm:${m.id}`,
              'reminder',
            );
          }
        }
      }
    };

    checkUpcomingMeetings();
    const timer = window.setInterval(checkUpcomingMeetings, 60_000);
    return () => window.clearInterval(timer);
  }, [notifyIncomingAlert]);

  const runAutomationsSweep = useCallback(
    async (manual = false) => {
      if (sweepInFlightRef.current) {
        return { alertsCreated: 0, tasksCreated: 0, leadsAssigned: 0 };
      }
      sweepInFlightRef.current = true;
      if (manual) setRunningAutomationsSweep(true);
      try {
        const cur = dataRef.current;
        const candidates = evaluateAutomationSweep({
          rules: cur.automation_rules,
          existingAlerts: cur.automation_alerts,
          brands: cur.brands,
          investors: cur.investors,
          conversations: cur.conversations,
          messages: cur.messages,
          tasks: cur.tasks,
          meetings: cur.meetings,
          calls: cur.calls,
          notes: cur.notes,
          opportunities: cur.opportunities,
          profiles: cur.profiles,
        });

        let alertsCreated = 0;
        let tasksCreated = 0;
        let leadsAssigned = 0;
        let lastToastCandidate: (typeof candidates)[number] | null = null;

        for (const cand of candidates) {
          const res = await executeAutomationCandidate(access, cand);
          if (res.created) {
            alertsCreated++;
            if (res.taskId) tasksCreated++;
            if (res.assignedLead) leadsAssigned++;
            if (cand.rule.notify_toast) {
              lastToastCandidate = cand;
            }
          }
        }

        const prefs = notificationPrefsRef.current;
        if (alertsCreated > 0 && lastToastCandidate && prefs.notifyAutomations) {
          const alertTitle =
            alertsCreated === 1
              ? lastToastCandidate.title
              : `${alertsCreated} nuevas alertas de automatización`;
          const alertBody =
            alertsCreated === 1
              ? lastToastCandidate.message
              : 'Revisá el Centro de Automatizaciones para gestionarlas.';
          if (prefs.soundEnabled) {
            playNotificationChime();
          }
          if (prefs.desktopEnabled) {
            showBrowserNotification(alertTitle, alertBody);
          }
          toast.info(alertTitle, {
            description: alertBody,
            action: {
              label: 'Ver alertas',
              onClick: () => navigate('/automatizaciones'),
            },
          });
        }

        return { alertsCreated, tasksCreated, leadsAssigned };
      } finally {
        sweepInFlightRef.current = false;
        if (manual) setRunningAutomationsSweep(false);
      }
    },
    [access, navigate],
  );

  // Automatic commercial automations sweep (starts once CRM baseline is loaded, then every 60s)
  useEffect(() => {
    if (loading) return;
    const startupTimer = window.setTimeout(() => {
      void runAutomationsSweep(false);
    }, 2500);
    const intervalId = window.setInterval(() => {
      void runAutomationsSweep(false);
    }, 60_000);
    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(intervalId);
    };
  }, [loading, runAutomationsSweep]);

  const backupSchedule = useMemo(
    () => data.backup_schedules[0] ?? null,
    [data.backup_schedules],
  );

  const scheduledBackupDue = useMemo(() => {
    if (!backupSchedule?.enabled || !backupSchedule?.next_due_at) return false;
    const dueMs = Date.parse(String(backupSchedule.next_due_at));
    return !Number.isNaN(dueMs) && dueMs <= Date.now();
  }, [backupSchedule]);

  const runFullBackupExport = useCallback(
    async (options?: {
      includeAttachments?: boolean;
      includeDocuments?: boolean;
      triggerMode?: BackupTriggerMode;
    }): Promise<BackupZipResult | null> => {
      if (backupInFlightRef.current) return null;
      backupInFlightRef.current = true;
      setBackupBusy(true);
      try {
        const current = dataRef.current;
        const includeAttachments = options?.includeAttachments !== false;
        const includeDocuments = options?.includeDocuments !== false;
        const triggerMode: BackupTriggerMode = options?.triggerMode ?? 'manual';

        const collections: Record<string, unknown[]> = {
          brands: current.brands,
          investors: current.investors,
          contacts: current.contacts,
          conversations: current.conversations,
          messages: current.messages,
          ...(includeAttachments ? { message_attachments: current.message_attachments } : {}),
          notes: current.notes,
          tasks: current.tasks,
          opportunities: current.opportunities,
          calls: current.calls,
          meetings: current.meetings,
          brand_investors: current.brand_investors,
          stages: current.stages,
          profiles: current.profiles,
          authorized_users: current.authorized_users,
          team_calendars: current.team_calendars,
          automation_rules: current.automation_rules,
          automation_alerts: current.automation_alerts,
          audit_logs: current.audit_logs,
          ...(includeDocuments
            ? {
                document_folders: current.document_folders,
                documents: current.documents,
                document_versions: current.document_versions,
                document_logs: current.document_logs,
              }
            : {}),
          backup_schedules: current.backup_schedules,
          backup_runs: current.backup_runs,
        };

        const archiveAssets: BackupArchiveAsset[] = [];
        const missingArchiveAssets: BackupArchiveMissingAsset[] = [];

        const safePathPart = (value: unknown, fallback: string) =>
          String(value ?? fallback)
            .trim()
            .replace(/[^\w.\-() ]+/g, '_')
            .replace(/\s+/g, '_')
            .slice(0, 120) || fallback;

        const dataUrlToBlob = (value: string): Blob | null => {
          const match = value.match(/^data:([^;,]*)(;base64)?,([\s\S]*)$/i);
          if (!match) return null;
          const mimeType = match[1] || 'application/octet-stream';
          if (match[2]) {
            try {
              const binary = atob(match[3]);
              const bytes = new Uint8Array(binary.length);
              for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
              return new Blob([bytes], { type: mimeType });
            } catch {
              return null;
            }
          }
          try {
            return new Blob([decodeURIComponent(match[3])], { type: mimeType });
          } catch {
            return null;
          }
        };

        if (includeDocuments) {
          const accessibleVersionIds = new Set(current.document_versions.map((version) => version.id));
          const chunkRows = await listTable('document_chunks', access);
          collections.document_chunks = chunkRows.filter((chunk) =>
            accessibleVersionIds.has(String(chunk.version_id ?? '')),
          );

          for (const version of current.document_versions) {
            const fileName = String(version.file_name || (version.id + '.bin'));
            try {
              const blob = await loadDocumentVersionBlob(version);
              if (!blob.size) throw new Error('El archivo descargado está vacío.');
              archiveAssets.push({
                path: 'archivos/documentos/' + safePathPart(version.document_id, 'documento') + '/' + safePathPart(version.id, 'version') + '-' + safePathPart(fileName, 'archivo'),
                blob,
                source: 'document_version',
                recordId: version.id,
                fileName,
                mimeType: version.mime_type || blob.type || 'application/octet-stream',
              });
            } catch (err) {
              missingArchiveAssets.push({
                source: 'document_version',
                recordId: version.id,
                fileName,
                reason: err instanceof Error ? err.message : 'No se pudo recuperar el binario.',
              });
            }
          }
        }

        if (includeAttachments) {
          for (const attachment of current.message_attachments) {
            const fileName = String(attachment.file_name || attachment.attachment_name || (attachment.id + '.bin'));
            const dataUrl = typeof attachment.data_url === 'string' ? attachment.data_url : '';
            if (dataUrl) {
              const blob = dataUrlToBlob(dataUrl);
              if (blob && blob.size > 0) {
                archiveAssets.push({
                  path: 'archivos/adjuntos-mensajes/' + safePathPart(attachment.message_id, 'mensaje') + '/' + safePathPart(attachment.id, 'adjunto') + '-' + safePathPart(fileName, 'archivo'),
                  blob,
                  source: 'message_attachment',
                  recordId: attachment.id,
                  fileName,
                  mimeType: attachment.mime_type || blob.type || 'application/octet-stream',
                });
              } else {
                missingArchiveAssets.push({
                  source: 'message_attachment',
                  recordId: attachment.id,
                  fileName,
                  reason: 'El contenido data_url no se pudo decodificar.',
                });
              }
            } else if (attachment.external_url) {
              missingArchiveAssets.push({
                source: 'message_attachment',
                recordId: attachment.id,
                fileName,
                reason: 'El adjunto solo tiene una URL externa; se conserva la URL en el JSON, pero no se descarga porque puede ser temporal o requerir autenticación.',
              });
            } else {
              missingArchiveAssets.push({
                source: 'message_attachment',
                recordId: attachment.id,
                fileName,
                reason: 'El registro no contiene un binario incrustado ni una URL externa.',
              });
            }
          }
        }

        const zipTriggerMode = triggerMode === 'scheduled' ? 'scheduled' : 'manual';
        const result = await buildBackupZip(collections, {
          exportedBy: access.email,
          triggerMode: zipTriggerMode,
          organizationId: access.organizationId,
          organizationName: access.organizationName,
          assets: archiveAssets,
          missingAssets: missingArchiveAssets,
        });

        const scopeParts = ['CRM completo'];
        if (includeAttachments) scopeParts.push('Adjuntos');
        if (includeDocuments) scopeParts.push('Documentos y fragmentos');
        scopeParts.push('Binarios: ' + result.assetsIncluded + ' incluidos, ' + result.assetsMissing + ' pendientes');

        await recordBackupRun(access, {
          triggerMode,
          format: 'zip',
          scopeSummary: scopeParts.join(' · '),
          totalRecords: result.totalRecords,
          fileSizeBytes: result.sizeBytes,
          checksumSha256: result.checksumSha256,
          collectionsIncluded: result.collectionsIncluded,
        });

        if (access.isAdmin && current.backup_schedules[0]) {
          await markBackupScheduleExecuted(access, current.backup_schedules[0]);
        }

        await refreshTables(['backup_runs', 'backup_schedules']);
        return result;
      } finally {
        backupInFlightRef.current = false;
        setBackupBusy(false);
      }
    },
    [access, refreshTables],
  );

  // Automatic scheduled backup trigger for administrators when a policy is overdue and auto-download is enabled
  useEffect(() => {
    if (loading || !access.isAdmin) return;
    if (!backupSchedule?.enabled || !backupSchedule?.auto_download || !backupSchedule?.next_due_at) return;
    const dueKey = String(backupSchedule.next_due_at);
    const dueMs = Date.parse(dueKey);
    if (Number.isNaN(dueMs) || dueMs > Date.now()) return;

    const storageKey = `belira_auto_backup_${access.uid}_${access.organizationId}`;
    try {
      if (window.localStorage.getItem(storageKey) === dueKey) return;
      window.localStorage.setItem(storageKey, dueKey);
    } catch {
      // continue if localStorage unavailable
    }

    const timer = window.setTimeout(() => {
      void runFullBackupExport({
        includeAttachments: backupSchedule.include_attachments !== false,
        includeDocuments: backupSchedule.include_documents !== false,
        triggerMode: 'scheduled',
      })
        .then((res) => {
          if (res) {
            toast.success('Respaldo programado ejecutado y descargado automáticamente.');
          }
        })
        .catch(() => undefined);
    }, 3500);

    return () => window.clearTimeout(timer);
  }, [loading, access.isAdmin, access.uid, backupSchedule, runFullBackupExport]);

  const connectGmail = useCallback(async (forceConsent = false) => {
    try {
      const token = await reconnectGoogleWorkspace(forceConsent);
      setCalendarSyncError(null);
      setGmailSyncError(null);
      toast.success('Google (Gmail y Calendar) conectado correctamente.');
      return token;
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'No se pudo conectar la cuenta de Google.',
      );
      return null;
    }
  }, []);

  const connectMeta = useCallback(async () => {
    try {
      await connectMetaOAuthPopup();
      setMetaSetupRequired(false);
      await refreshServerChannelStatus();
      const igItems = await syncInstagramMessages();
      for (const item of igItems) {
        await processIncomingWebhook(item);
      }
      toast.success('Meta (Instagram y WhatsApp Business) conectado correctamente.');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'META_APP_NOT_CONFIGURED') {
        setMetaSetupRequired(true);
        toast.info(
          'Primero cargá META_APP_ID y META_APP_SECRET en Configuración > Secrets de AI Studio.',
        );
        return false;
      }
      toast.error(msg || 'No se pudo conectar con Meta.');
      return false;
    }
  }, [processIncomingWebhook, refreshServerChannelStatus]);

  const disconnectMeta = useCallback(async () => {
    await disconnectMetaOAuth();
    await refreshServerChannelStatus();
    toast.success('Sesión de Meta desconectada.');
  }, [refreshServerChannelStatus]);

  const clearWorkspaceToken = useCallback(() => {
    clearGmailToken();
    setCalendarSyncError(null);
    setGmailSyncError(null);
  }, []);

  const authorName = useCallback(
    (uid: string | null | undefined) => {
      if (!uid) return 'Sistema';
      const found = data.profiles.find((p) => p.uid === uid || p.id === uid);
      if (found?.display_name) return String(found.display_name);
      if (uid === access.uid) return access.displayName;
      return found?.email || 'Equipo 300';
    },
    [access.uid, access.displayName, data.profiles],
  );

  const profileAvatar = useCallback(
    (uid: string | null | undefined) => {
      if (!uid) return null;
      const found = data.profiles.find((p) => p.uid === uid || p.id === uid);
      return safeAvatarUrl(found?.avatar_url);
    },
    [data.profiles],
  );

  const myAvatarUrl = useMemo(
    () => profileAvatar(access.uid),
    [access.uid, profileAvatar],
  );

  // Unified real-time feed across Email, WhatsApp, Instagram, and Calendar
  const liveFeedItems = useMemo<LiveFeedItem[]>(() => {
    const items: LiveFeedItem[] = [];
    const nowMs = Date.now();
    const sevenDaysAgoIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();

    // 1. CRM received messages (Email, WhatsApp, Instagram)
    for (const m of data.messages) {
      if (m.direction !== 'received') continue;
      const ch = (
        m.channel === 'whatsapp' || m.channel === 'instagram' ? m.channel : 'email'
      ) as Channel;
      const brand = m.brand_id ? data.brands.find((b) => b.id === m.brand_id) : null;
      const inv = m.investor_id ? data.investors.find((i) => i.id === m.investor_id) : null;
      const itemId = `msg:${m.id}`;
      const isRecent = (m.occurred_at ?? '') >= sevenDaysAgoIso;
      items.push({
        id: itemId,
        source: 'crm_message',
        channel: ch,
        title: brand?.name || inv?.name || m.sender_account || channelNames[ch],
        subtitle: [
          channelNames[ch],
          m.area === 'ventas' ? 'Ventas' : 'Formato',
          m.sender_account,
        ]
          .filter(Boolean)
          .join(' · '),
        preview: m.subject ? `${m.subject} — ${m.content ?? ''}` : m.content ?? '',
        occurredAt: m.occurred_at || m.created_at || new Date().toISOString(),
        unread: isRecent && !seenIds.has(itemId),
        area: m.area === 'ventas' ? 'ventas' : 'formato',
        brandId: m.brand_id ?? null,
        investorId: m.investor_id ?? null,
        contactId: m.contact_id ?? null,
        crmMessage: m,
      });
    }

    // 2. Unmatched live Gmail inbox messages
    for (const g of liveInboxEmails) {
      if (data.messages.some((m) => m.external_id === g.externalId)) continue;
      const itemId = `gmail:${g.externalId}`;
      items.push({
        id: itemId,
        source: 'live_gmail',
        channel: 'email',
        title: g.from || g.fromEmail,
        subtitle: `Gmail en vivo · ${g.subject}`,
        preview: g.content,
        occurredAt: g.occurredAt,
        unread: !seenIds.has(itemId),
        gmailItem: g,
      });
    }

    // 3. Unmatched live WhatsApp / Instagram webhook messages
    for (const w of liveWebhookMessages) {
      if (data.messages.some((m) => m.external_id === w.externalId)) continue;
      const itemId = `wh:${w.id}`;
      items.push({
        id: itemId,
        source: 'webhook',
        channel: w.channel,
        title: w.senderName || w.senderAccount,
        subtitle: `${channelNames[w.channel]} en vivo · ${w.senderAccount}`,
        preview: w.content,
        occurredAt: w.occurredAt,
        unread: !seenIds.has(itemId),
        webhookItem: w,
      });
    }

    // 4. Calendar meetings (upcoming within 48h or recently scheduled)
    const horizonMs = nowMs + 48 * 60 * 60 * 1000;
    const recentPastMs = nowMs - 2 * 60 * 60 * 1000;
    const linkedGoogleIds = new Set(
      data.meetings.map((m) => m.google_event_id).filter(Boolean) as string[],
    );

    for (const m of data.meetings) {
      if (m.status !== 'Pendiente' || !m.starts_at) continue;
      const startMs = new Date(m.starts_at).getTime();
      if (Number.isNaN(startMs) || startMs < recentPastMs || startMs > horizonMs) continue;
      const brand = m.brand_id ? data.brands.find((b) => b.id === m.brand_id) : null;
      const inv = m.investor_id ? data.investors.find((i) => i.id === m.investor_id) : null;
      const itemId = `cal_crm:${m.id}`;
      items.push({
        id: itemId,
        source: 'crm_meeting',
        channel: 'calendar',
        title: m.title || 'Reunión programada',
        subtitle: [
          'Reunión Calendar',
          m.area === 'ventas' ? 'Ventas' : 'Formato',
          brand?.name || inv?.name,
        ]
          .filter(Boolean)
          .join(' · '),
        preview: m.location || m.description || 'Reunión próxima en tu agenda',
        occurredAt: m.starts_at,
        unread: !seenIds.has(itemId),
        area: m.area === 'ventas' ? 'ventas' : 'formato',
        brandId: m.brand_id ?? null,
        investorId: m.investor_id ?? null,
        crmMeeting: m,
      });
    }

    for (const ev of liveCalendarEvents) {
      if (ev.status === 'Cancelada' || linkedGoogleIds.has(ev.googleEventId)) continue;
      const startMs = new Date(ev.startsAt).getTime();
      if (Number.isNaN(startMs) || startMs < recentPastMs || startMs > horizonMs) continue;
      const itemId = `cal_live:${ev.googleEventId}`;
      items.push({
        id: itemId,
        source: 'live_calendar',
        channel: 'calendar',
        title: ev.title,
        subtitle: 'Google Calendar en vivo',
        preview: ev.location || ev.description || 'Evento en tu Google Calendar',
        occurredAt: ev.startsAt,
        unread: !seenIds.has(itemId),
        calendarEvent: ev,
      });
    }

    return items.sort((a, b) => {
      if (a.unread !== b.unread) return a.unread ? -1 : 1;
      return String(b.occurredAt).localeCompare(String(a.occurredAt));
    });
  }, [data.messages, data.brands, data.investors, data.meetings, liveInboxEmails, liveWebhookMessages, liveCalendarEvents, seenIds]);

  const unreadCounts = useMemo(() => {
    const counts = { total: 0, email: 0, whatsapp: 0, instagram: 0, calendar: 0 };
    for (const item of liveFeedItems) {
      if (!item.unread) continue;
      counts.total++;
      counts[item.channel]++;
    }
    return counts;
  }, [liveFeedItems]);

  const markAllFeedRead = useCallback(
    (channel: 'all' | LiveFeedChannel = 'all') => {
      setSeenIds((prev) => {
        const next = new Set(prev);
        for (const item of liveFeedItems) {
          if (channel === 'all' || item.channel === channel) {
            next.add(item.id);
          }
        }
        persistSeenSet(access.uid, next);
        return next;
      });
    },
    [access.uid, liveFeedItems],
  );

  const activeAutomationAlertsCount = useMemo(
    () => data.automation_alerts.filter((a) => a.status === 'active').length,
    [data.automation_alerts],
  );

  return (
    <CrmContext.Provider
      value={{
        access,
        switchOrganization: onSwitchOrganization,
        reloadAccess: onReloadAccess,
        data,
        loading,
        gmailToken,
        connectGmail,
        clearWorkspaceToken,
        calendarSyncError,
        gmailSyncError,
        syncMyCalendarSnapshot,
        syncAllNow,
        syncingLive,
        lastSyncedAt,
        liveInboxEmails,
        liveCalendarEvents,
        liveWebhookMessages,
        dismissWebhookMessage,
        serverChannelStatus,
        refreshServerChannelStatus,
        connectMeta,
        disconnectMeta,
        metaSetupRequired,
        liveFeedItems,
        unreadCounts,
        markFeedItemRead,
        markAllFeedRead,
        soundEnabled: notificationPrefs.soundEnabled,
        setSoundEnabled,
        notificationPrefs,
        updateNotificationPrefs,
        desktopPermission,
        requestDesktopPermission,
        openBubbleItem,
        bubbleOpen,
        setBubbleOpen,
        bubbleSelectedId,
        setBubbleSelectedId,
        refreshTables,
        runAutomationsSweep,
        runningAutomationsSweep,
        activeAutomationAlertsCount,
        backupBusy,
        backupSchedule,
        scheduledBackupDue,
        runFullBackupExport,
        path: loc.cleanPath,
        queryArea: loc.queryArea,
        navigate,
        authorName,
        profileAvatar,
        myAvatarUrl,
        myChannels,
      }}
    >
      {children}
    </CrmContext.Provider>
  );
}

export function useCrm() {
  const ctx = useContext(CrmContext);
  if (!ctx) throw new Error('useCrm must be used inside CrmProvider');
  return ctx;
}
