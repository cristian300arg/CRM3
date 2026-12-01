import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Briefcase,
  Check,
  ExternalLink,
  History,
  ListTodo,
  LoaderCircle,
  Mail,
  MessageCircle,
  MessageSquare,
  Pencil,
  Phone,
  PhoneCall,
  Plus,
  Save,
  Send,
  StickyNote,
  Trash2,
  Unlink,
} from 'lucide-react';
import { toast } from 'sonner';
import { normalizeDigits, sendChannelApiReply } from '../../lib/crm/channelSync';
import { useCrm } from '../../lib/crm/CrmContext';
import {
  ensureConversation,
  linkBrandInvestor,
  removeRecord,
  saveCall,
  saveInvestor,
  saveMessage,
  saveNote,
  saveOpportunity,
  saveTask,
  touchLeadLastContact,
} from '../../lib/crm/db';
import { sendGmailEmail } from '../../lib/crm/gmail';
import { computeLeadMeta } from '../../lib/crm/leads';
import {
  callOutcomes,
  dateLabel,
  interestLevels,
  money,
  opportunityStages,
  taskTypes,
  type Channel,
  type JsonValue,
  type RecordData,
  type TaskType,
} from '../../lib/crm/model';
import {
  Button,
  ConfirmDialog,
  Empty,
  EntityMark,
  Loading,
  Modal,
  Status,
} from './Common';
import { Communications } from './Communications';
import { EntityDocumentsPanel } from './DocumentsCenter';
import { EditorModal } from './EditorModal';
import { Notes } from './Notes';
import { OpportunityModal } from './OpportunityModal';

type LeadTab =
  | 'historial'
  | 'general'
  | 'notas'
  | 'tareas'
  | 'oportunidades'
  | 'comunicaciones'
  | 'documentos';

type TimelineFilter = 'all' | 'call' | 'email' | 'whatsapp' | 'note' | 'task' | 'opportunity';

export function LeadDetail({ id }: { id: string }) {
  const {
    access,
    data,
    loading,
    navigate,
    authorName,
    refreshTables,
    gmailToken,
    connectGmail,
    serverChannelStatus,
    myChannels,
  } = useCrm();

  const [tab, setTab] = useState<LeadTab>('historial');
  const [timelineFilter, setTimelineFilter] = useState<TimelineFilter>('all');
  const [commChannel, setCommChannel] = useState<Channel>('whatsapp');
  const [editingLeadModal, setEditingLeadModal] = useState(false);

  // Action Center modals
  const [callOpen, setCallOpen] = useState(false);
  const [waOpen, setWaOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);

  // Action Center / chatter states
  const [busy, setBusy] = useState(false);
  const [quickNoteText, setQuickNoteText] = useState('');
  const [chatterText, setChatterText] = useState('');

  // Call modal state
  const [callPhone, setCallPhone] = useState('');
  const [callDirection, setCallDirection] = useState<'outbound' | 'inbound'>('outbound');
  const [callOutcome, setCallOutcome] = useState<string>('Contestó');
  const [callOccurredAt, setCallOccurredAt] = useState('');
  const [callDuration, setCallDuration] = useState('5');
  const [callNotes, setCallNotes] = useState('');
  const [callCreateFollowUp, setCallCreateFollowUp] = useState(true);
  const [callTaskTitle, setCallTaskTitle] = useState('');
  const [callTaskType, setCallTaskType] = useState<TaskType>('Seguimiento');
  const [callTaskDue, setCallTaskDue] = useState('');
  const [callTaskPriority, setCallTaskPriority] = useState<'Alta' | 'Media' | 'Baja'>('Media');

  // WhatsApp quick modal state
  const [waTarget, setWaTarget] = useState('');
  const [waBody, setWaBody] = useState('');

  // Email quick modal state
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [pendingEmailConfirm, setPendingEmailConfirm] = useState<{
    to: string;
    subject: string;
    body: string;
  } | null>(null);

  // Sub-modals for general contacts, tasks, opportunities
  const [contactEditor, setContactEditor] = useState<RecordData | null | false>(false);
  const [taskEditor, setTaskEditor] = useState<RecordData | null | false>(false);
  const [oppEditor, setOppEditor] = useState<RecordData | null | false>(false);
  const [removingOpp, setRemovingOpp] = useState<RecordData | null>(null);
  const [removingTask, setRemovingTask] = useState<RecordData | null>(null);
  const [removingContact, setRemovingContact] = useState<RecordData | null>(null);
  const [linkBrandId, setLinkBrandId] = useState('');

  // Inline editing state for left properties & General tab
  const [inlineEditing, setInlineEditing] = useState(false);
  const [formState, setFormState] = useState({
    name: '',
    phone: '',
    whatsapp: '',
    email: '',
    province: '',
    city: '',
    activity: '',
    capital: '',
    estimated_investment: '',
    investment_range: '',
    experience: '',
    interests: '',
    franchise_interests: '',
    observations: '',
    status: 'Nuevo interesado',
    interest_level: '',
    source: '',
    entry_date: '',
    last_contact_at: '',
    next_action: '',
    advisor_id: '',
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qTab = params.get('tab');
    if (
      qTab === 'general' ||
      qTab === 'historial' ||
      qTab === 'notas' ||
      qTab === 'tareas' ||
      qTab === 'oportunidades' ||
      qTab === 'comunicaciones' ||
      qTab === 'documentos'
    ) {
      setTab(qTab);
    }
  }, [id]);

  const lead = useMemo(() => data.investors.find((i) => i.id === id), [data.investors, id]);

  const meta = useMemo(() => {
    if (!lead) return null;
    return computeLeadMeta(lead, {
      contacts: data.contacts,
      brands: data.brands,
      brandInvestors: data.brand_investors,
      opportunities: data.opportunities,
      calls: data.calls,
      messages: data.messages,
      tasks: data.tasks,
    });
  }, [
    lead,
    data.contacts,
    data.brands,
    data.brand_investors,
    data.opportunities,
    data.calls,
    data.messages,
    data.tasks,
  ]);

  useEffect(() => {
    if (!lead) return;
    setFormState({
      name: lead.name ?? '',
      phone: String(lead.details?.phone ?? ''),
      whatsapp: String(lead.details?.whatsapp ?? ''),
      email: String(lead.details?.email ?? ''),
      province: lead.province ?? '',
      city: lead.city ?? '',
      activity: String(lead.details?.activity ?? ''),
      capital: lead.capital !== undefined ? String(lead.capital) : '',
      estimated_investment:
        lead.details?.estimated_investment !== undefined
          ? String(lead.details.estimated_investment)
          : '',
      investment_range: String(lead.details?.investment_range ?? ''),
      experience: String(lead.details?.experience ?? ''),
      interests: String(lead.details?.interests ?? ''),
      franchise_interests: String(lead.details?.franchise_interests ?? ''),
      observations: String(lead.details?.observations ?? ''),
      status: lead.status ?? 'Nuevo interesado',
      interest_level: String(lead.details?.interest_level ?? ''),
      source: String(lead.details?.source ?? ''),
      entry_date: String(lead.details?.entry_date ?? (lead.created_at ?? '').slice(0, 10)),
      last_contact_at: String(lead.details?.last_contact_at ?? ''),
      next_action: String(lead.details?.next_action ?? ''),
      advisor_id: lead.advisor_id ?? '',
    });
  }, [lead]);

  const investorStagesList = useMemo(
    () => data.stages.filter((s) => s.kind === 'investor'),
    [data.stages],
  );

  const oppStagesList = useMemo(() => {
    const custom = data.stages.filter((s) => s.kind === 'opportunity');
    return custom.length > 0
      ? custom.map((s) => String(s.name ?? '')).filter(Boolean)
      : opportunityStages;
  }, [data.stages]);

  const leadContacts = useMemo(
    () => data.contacts.filter((c) => c.investor_id === id),
    [data.contacts, id],
  );

  const leadTasks = useMemo(
    () =>
      data.tasks
        .filter((t) => t.investor_id === id)
        .sort((a, b) => {
          const doneA = a.status === 'Completada' ? 1 : 0;
          const doneB = b.status === 'Completada' ? 1 : 0;
          if (doneA !== doneB) return doneA - doneB;
          return String(a.due_at ?? '').localeCompare(String(b.due_at ?? ''));
        }),
    [data.tasks, id],
  );

  const leadOpportunities = useMemo(
    () => data.opportunities.filter((o) => o.investor_id === id),
    [data.opportunities, id],
  );

  const linkedBrands = useMemo(() => {
    const links = data.brand_investors.filter((l) => l.investor_id === id);
    return links.map((link) => ({
      link,
      brand: data.brands.find((b) => b.id === link.brand_id) ?? null,
    }));
  }, [data.brand_investors, data.brands, id]);

  const unifiedTimeline = useMemo(() => {
    type TimelineItem = {
      id: string;
      kind: 'call' | 'email' | 'whatsapp' | 'instagram' | 'note' | 'task' | 'meeting' | 'opportunity';
      title: string;
      subtitle: string;
      body: string;
      at: string;
      badge?: string;
      tone?: 'success' | 'warning' | 'primary' | '';
    };
    const out: TimelineItem[] = [];

    for (const c of data.calls) {
      if (c.investor_id !== id) continue;
      out.push({
        id: `call_${c.id}`,
        kind: 'call',
        title: `Llamada (${c.direction === 'inbound' ? 'Entrante' : 'Saliente'}) · ${c.outcome}`,
        subtitle: `${authorName(c.created_by)}${c.duration_minutes ? ` · ${c.duration_minutes} min` : ''}`,
        body: c.notes || 'Sin observaciones adicionales.',
        at: c.occurred_at || c.created_at || '',
        badge: 'Llamada',
        tone: c.outcome === 'Reunión agendada' || c.outcome === 'Interesado' ? 'success' : 'primary',
      });
    }

    for (const m of data.messages) {
      if (m.investor_id !== id) continue;
      const dir = m.direction === 'received' ? 'Recibido' : 'Enviado';
      const chKind: TimelineItem['kind'] =
        m.channel === 'whatsapp' ? 'whatsapp' : m.channel === 'instagram' ? 'instagram' : 'email';
      const chLabel =
        m.channel === 'whatsapp' ? 'WhatsApp' : m.channel === 'instagram' ? 'Instagram' : 'Correo';
      out.push({
        id: `msg_${m.id}`,
        kind: chKind,
        title: `${chLabel} ${dir}${m.subject ? ` · ${m.subject}` : ''}`,
        subtitle: `${authorName(m.created_by)}${m.sender_account ? ` · ${m.sender_account}` : ''}`,
        body: m.content || '',
        at: m.occurred_at || m.created_at || '',
        badge: chLabel,
        tone: m.direction === 'received' ? 'success' : '',
      });
    }

    for (const n of data.notes) {
      if (n.investor_id !== id) continue;
      out.push({
        id: `note_${n.id}`,
        kind: 'note',
        title: n.parent_id ? 'Comentario en nota interna' : 'Nota comercial',
        subtitle: authorName(n.created_by),
        body: n.content || '',
        at: n.created_at || '',
        badge: 'Nota',
        tone: '',
      });
    }

    for (const t of data.tasks) {
      if (t.investor_id !== id) continue;
      out.push({
        id: `task_${t.id}`,
        kind: 'task',
        title: `${t.task_type ? `[${t.task_type}] ` : ''}${t.title}`,
        subtitle: `Propietario: ${authorName(t.assignee_id)} · ${t.status}`,
        body: [t.description, t.outcome ? `Resultado: ${t.outcome}` : '']
          .filter(Boolean)
          .join('\n'),
        at: t.completed_at || t.due_at || t.created_at || '',
        badge: t.status === 'Completada' ? 'Tarea completada' : 'Tarea',
        tone: t.status === 'Completada' ? 'success' : 'warning',
      });
    }

    for (const mt of data.meetings) {
      if (mt.investor_id !== id) continue;
      out.push({
        id: `meet_${mt.id}`,
        kind: 'meeting',
        title: `Reunión: ${mt.title}`,
        subtitle: `${authorName(mt.assignee_id)} · ${mt.status}`,
        body: [mt.location, mt.description].filter(Boolean).join(' · '),
        at: mt.starts_at || mt.created_at || '',
        badge: 'Reunión',
        tone: mt.status === 'Realizada' ? 'success' : 'warning',
      });
    }

    for (const opp of data.opportunities) {
      if (opp.investor_id !== id) continue;
      out.push({
        id: `opp_${opp.id}`,
        kind: 'opportunity',
        title: `Negocio: ${opp.title}`,
        subtitle: `${opp.franchise_name || 'Franquicia'} · Etapa: ${opp.stage}`,
        body: [opp.next_action ? `Próx. acción: ${opp.next_action}` : '', opp.observations]
          .filter(Boolean)
          .join(' — '),
        at: opp.updated_at || opp.created_at || '',
        badge: opp.outcome_status || 'Negocio',
        tone:
          opp.outcome_status === 'Ganada'
            ? 'success'
            : opp.outcome_status === 'Perdida'
              ? 'primary'
              : 'warning',
      });
    }

    return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }, [data.calls, data.messages, data.notes, data.tasks, data.meetings, data.opportunities, id, authorName]);

  const filteredTimeline = useMemo(() => {
    if (timelineFilter === 'all') return unifiedTimeline;
    return unifiedTimeline.filter((item) => item.kind === timelineFilter);
  }, [unifiedTimeline, timelineFilter]);

  if (loading) return <Loading />;

  if (!lead || !meta) {
    return (
      <div className="panel p-8">
        <Empty title="Contacto / Lead no encontrado">
          <span>Este contacto no existe o fue eliminado.</span>
        </Empty>
        <div className="text-center mt-4">
          <Button variant="outline" onClick={() => navigate('/leads')}>
            <ArrowLeft size={16} />
            Volver a Contactos y Leads
          </Button>
        </div>
      </div>
    );
  }

  function openCallModal() {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const localNow = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    tomorrow.setHours(10, 0, 0, 0);
    const localTomorrow = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}T${pad(tomorrow.getHours())}:${pad(tomorrow.getMinutes())}`;

    setCallPhone(meta?.phone || meta?.whatsapp || '');
    setCallDirection('outbound');
    setCallOutcome('Contestó');
    setCallOccurredAt(localNow);
    setCallDuration('5');
    setCallNotes('');
    setCallCreateFollowUp(true);
    setCallTaskTitle(`Seguimiento a ${lead?.name ?? 'lead'}`);
    setCallTaskType('Seguimiento');
    setCallTaskDue(localTomorrow);
    setCallTaskPriority('Media');
    setCallOpen(true);
  }

  function openWaModal() {
    setWaTarget(meta?.whatsapp || meta?.phone || '');
    setWaBody('');
    setWaOpen(true);
  }

  function openEmailModal() {
    setEmailTo(meta?.email || '');
    setEmailSubject(`BELIRA · Información sobre franquicias`);
    setEmailBody('');
    setPendingEmailConfirm(null);
    setEmailOpen(true);
  }

  async function saveInlineGeneral(e: FormEvent) {
    e.preventDefault();
    if (!lead) return;
    if (!formState.name.trim()) {
      toast.error('El nombre y apellido es obligatorio.');
      return;
    }
    setBusy(true);
    try {
      const nextDetails: Record<string, JsonValue> = { ...(lead.details ?? {}) };
      const detailEntries: Array<[string, string | number | null]> = [
        ['phone', formState.phone.trim()],
        ['whatsapp', formState.whatsapp.trim()],
        ['email', formState.email.trim()],
        ['activity', formState.activity.trim()],
        [
          'estimated_investment',
          formState.estimated_investment ? Number(formState.estimated_investment) : '',
        ],
        ['investment_range', formState.investment_range.trim()],
        ['experience', formState.experience.trim()],
        ['interests', formState.interests.trim()],
        ['franchise_interests', formState.franchise_interests.trim()],
        ['observations', formState.observations.trim()],
        ['interest_level', formState.interest_level.trim()],
        ['source', formState.source.trim()],
        ['entry_date', formState.entry_date.trim()],
        ['last_contact_at', formState.last_contact_at.trim()],
        ['next_action', formState.next_action.trim()],
      ];

      for (const [k, v] of detailEntries) {
        if (v !== '' && v !== null) nextDetails[k] = v;
        else delete nextDetails[k];
      }

      await saveInvestor(access, lead.id, {
        name: formState.name.trim(),
        city: formState.city.trim(),
        province: formState.province.trim(),
        status: formState.status || 'Nuevo interesado',
        capital: Number(formState.capital || 0),
        advisor_id: formState.advisor_id || null,
        details: nextDetails,
      });
      await refreshTables(['investors', 'audit_logs']);
      setInlineEditing(false);
      toast.success('Propiedades del contacto actualizadas.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar.');
    } finally {
      setBusy(false);
    }
  }

  async function quickStatusChange(nextStatus: string) {
    if (!lead || nextStatus === lead.status) return;
    setBusy(true);
    try {
      await saveInvestor(access, lead.id, {
        name: lead.name,
        city: lead.city ?? '',
        province: lead.province ?? '',
        status: nextStatus,
        capital: lead.capital ?? 0,
        advisor_id: lead.advisor_id ?? null,
        details: lead.details ?? {},
      });
      await refreshTables(['investors', 'audit_logs']);
      toast.success(`Etapa actualizada a "${nextStatus}".`);
    } catch {
      toast.error('No se pudo actualizar la etapa.');
    } finally {
      setBusy(false);
    }
  }

  async function submitCall(e: FormEvent) {
    e.preventDefault();
    if (!lead) return;
    setBusy(true);
    try {
      let followUpTaskId: string | null = null;
      const occurredIso = callOccurredAt
        ? new Date(callOccurredAt).toISOString()
        : new Date().toISOString();

      if (callCreateFollowUp && callTaskTitle.trim()) {
        followUpTaskId = await saveTask(access, null, {
          investor_id: lead.id,
          brand_id: null,
          title: callTaskTitle.trim(),
          description: callNotes.trim()
            ? `Derivado de llamada (${callOutcome}): ${callNotes.trim()}`
            : `Seguimiento posterior a llamada (${callOutcome}).`,
          task_type: callTaskType,
          due_at: callTaskDue ? new Date(callTaskDue).toISOString() : new Date().toISOString(),
          priority: callTaskPriority,
          status: 'Pendiente',
          assignee_id: lead.advisor_id || access.uid,
        });
      }

      await saveCall(access, null, {
        investor_id: lead.id,
        phone: callPhone.trim(),
        direction: callDirection,
        outcome: callOutcome,
        occurred_at: occurredIso,
        duration_minutes: Number(callDuration || 0),
        notes: callNotes.trim(),
        follow_up_task_id: followUpTaskId,
      });

      await refreshTables(['calls', 'tasks', 'investors', 'audit_logs']);
      setCallOpen(false);
      toast.success(
        followUpTaskId
          ? 'Llamada registrada y actividad de seguimiento creada.'
          : 'Llamada registrada en el historial.',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo registrar la llamada.');
    } finally {
      setBusy(false);
    }
  }

  async function submitChatterNote(e: FormEvent) {
    e.preventDefault();
    if (!lead || !chatterText.trim()) return;
    setBusy(true);
    try {
      await saveNote(access, null, {
        brand_id: null,
        investor_id: lead.id,
        parent_id: null,
        content: chatterText.trim(),
      });
      await refreshTables(['notes', 'audit_logs']);
      setChatterText('');
      toast.success('Nota registrada en el historial.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la nota.');
    } finally {
      setBusy(false);
    }
  }

  async function submitQuickNote(e: FormEvent) {
    e.preventDefault();
    if (!lead || !quickNoteText.trim()) return;
    setBusy(true);
    try {
      await saveNote(access, null, {
        brand_id: null,
        investor_id: lead.id,
        parent_id: null,
        content: quickNoteText.trim(),
      });
      await refreshTables(['notes', 'audit_logs']);
      setQuickNoteText('');
      setNoteOpen(false);
      toast.success('Nota comercial guardada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la nota.');
    } finally {
      setBusy(false);
    }
  }

  async function sendWhatsAppAction(mode: 'api' | 'external' | 'log_only') {
    if (!lead) return;
    const text = waBody.trim();
    if (!text) {
      toast.error('Escribí el mensaje de WhatsApp.');
      return;
    }
    const digits = normalizeDigits(waTarget);

    setBusy(true);
    try {
      let externalId: string | null = null;
      let sentViaApi = false;

      if (mode === 'api') {
        if (!digits) {
          toast.error('Indicá un número de WhatsApp válido con código de país.');
          setBusy(false);
          return;
        }
        const res = await sendChannelApiReply({
          channel: 'whatsapp',
          recipient: digits,
          message: text,
        });
        if (!res.sentViaApi) {
          toast.error(
            'WhatsApp Business Cloud API no está conectado aún. Usá "Abrir WhatsApp Web" o conectá Meta en Configuración.',
          );
          setBusy(false);
          return;
        }
        sentViaApi = true;
        externalId = res.externalId ?? null;
      }

      if (mode === 'external') {
        if (navigator.clipboard) {
          await navigator.clipboard.writeText(text).catch(() => undefined);
        }
        const launchUrl = digits
          ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
          : `https://web.whatsapp.com/send?text=${encodeURIComponent(text)}`;
        window.open(launchUrl, '_blank', 'noopener,noreferrer');
      }

      const convId = await ensureConversation(access, 'investors', lead.id, 'whatsapp');
      await saveMessage(access, null, {
        conversation_id: convId,
        brand_id: null,
        investor_id: lead.id,
        channel: 'whatsapp',
        contact_id: null,
        direction: 'sent',
        subject: '',
        content: text,
        external_id: externalId,
        occurred_at: new Date().toISOString(),
        area: 'ventas',
        sender_account: myChannels.whatsapp || access.email,
      });
      await touchLeadLastContact(access, lead.id);
      await refreshTables(['conversations', 'messages', 'investors', 'audit_logs']);
      setWaBody('');
      setWaOpen(false);
      toast.success(
        sentViaApi
          ? 'Mensaje enviado por WhatsApp Business API y registrado en el historial.'
          : 'Mensaje registrado en el historial del contacto.',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo enviar o registrar el mensaje.');
    } finally {
      setBusy(false);
    }
  }

  function prepareEmailSend(e: FormEvent) {
    e.preventDefault();
    const to = emailTo.trim();
    const subject = emailSubject.trim();
    const body = emailBody.trim();
    if (!to || !to.includes('@')) {
      toast.error('Indicá un correo electrónico de destino válido.');
      return;
    }
    if (!subject || !body) {
      toast.error('Completá el asunto y el mensaje.');
      return;
    }
    setPendingEmailConfirm({ to, subject, body });
  }

  async function confirmSendEmail() {
    if (!lead || !pendingEmailConfirm) return;
    let token = gmailToken;
    if (!token) {
      token = await connectGmail();
      if (!token) return;
    }

    setBusy(true);
    try {
      const { externalId } = await sendGmailEmail(token, {
        to: pendingEmailConfirm.to,
        subject: pendingEmailConfirm.subject,
        body: pendingEmailConfirm.body,
      });

      const convId = await ensureConversation(access, 'investors', lead.id, 'email');
      await saveMessage(access, null, {
        conversation_id: convId,
        brand_id: null,
        investor_id: lead.id,
        channel: 'email',
        contact_id: null,
        direction: 'sent',
        subject: pendingEmailConfirm.subject,
        content: pendingEmailConfirm.body,
        external_id: externalId,
        occurred_at: new Date().toISOString(),
        area: 'ventas',
        sender_account: access.email,
      });
      await touchLeadLastContact(access, lead.id);
      await refreshTables(['conversations', 'messages', 'investors', 'audit_logs']);
      setPendingEmailConfirm(null);
      setEmailBody('');
      setEmailOpen(false);
      toast.success('Correo enviado por Gmail y registrado en el historial.');
    } catch (err) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        toast.error('La sesión de Gmail venció. Reconectá Google.');
        await connectGmail();
      } else {
        toast.error(err instanceof Error ? err.message : 'No se pudo enviar el correo.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function toggleTaskComplete(t: RecordData) {
    setBusy(true);
    try {
      const done = t.status === 'Completada';
      await saveTask(access, t.id, {
        ...t,
        status: done ? 'Pendiente' : 'Completada',
      });
      await refreshTables(['tasks', 'audit_logs']);
      toast.success(done ? 'Tarea reabierta.' : 'Tarea completada.');
    } catch {
      toast.error('No se pudo actualizar la tarea.');
    } finally {
      setBusy(false);
    }
  }

  async function quickMoveOppStage(opp: RecordData, nextStage: string) {
    setBusy(true);
    try {
      const lower = nextStage.toLowerCase();
      const nextOutcome = lower.includes('ganad')
        ? 'Ganada'
        : lower.includes('perdid')
          ? 'Perdida'
          : opp.outcome_status === 'Ganada' || opp.outcome_status === 'Perdida'
            ? 'Abierta'
            : opp.outcome_status ?? 'Abierta';
      await saveOpportunity(access, opp.id, {
        ...opp,
        stage: nextStage,
        outcome_status: nextOutcome,
      });
      await refreshTables(['opportunities', 'audit_logs']);
      toast.success(`Negocio movido a "${nextStage}".`);
    } catch {
      toast.error('No se pudo mover el negocio.');
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkBrand() {
    if (!linkBrandId || !lead) return;
    setBusy(true);
    try {
      await linkBrandInvestor(access, linkBrandId, lead.id);
      await refreshTables(['brand_investors', 'audit_logs']);
      setLinkBrandId('');
      toast.success('Franquicia vinculada al contacto.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo vincular.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlinkBrand(linkId: string) {
    setBusy(true);
    try {
      await removeRecord(access, 'brand_investors', linkId);
      await refreshTables(['brand_investors', 'audit_logs']);
      toast.success('Franquicia desvinculada.');
    } catch {
      toast.error('No se pudo desvincular.');
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ id: LeadTab; label: string; count?: number }> = [
    { id: 'historial', label: 'Actividad', count: unifiedTimeline.length },
    { id: 'general', label: 'Información general' },
    {
      id: 'notas',
      label: 'Notas',
      count: data.notes.filter((n) => n.investor_id === id && !n.parent_id).length,
    },
    {
      id: 'tareas',
      label: 'Tareas',
      count: leadTasks.filter((t) => t.status !== 'Completada').length,
    },
    { id: 'oportunidades', label: 'Negocios', count: leadOpportunities.length },
    {
      id: 'comunicaciones',
      label: 'Comunicaciones',
      count: data.messages.filter((m) => m.investor_id === id).length,
    },
    {
      id: 'documentos',
      label: 'Documentos',
      count: data.documents.filter((d) => !d.archived && d.investor_id === id).length,
    },
  ];

  const currentStageIdx = investorStagesList.findIndex((s) => s.name === lead.status);
  const waDigits = normalizeDigits(meta.whatsapp || meta.phone);
  const whatsappApiReady = Boolean(serverChannelStatus?.whatsappApiReady);

  return (
    <>
      {/* TOP BAR + ODOO/SALESFORCE STAGE PATH */}
      <div className="mb-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => navigate('/leads')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft size={14} />
            Contactos y Leads
          </button>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditingLeadModal(true)}>
              <Pencil size={14} />
              Editar ficha completa
            </Button>
          </div>
        </div>

        {/* Interactive Stage Path (Salesforce / Odoo style) */}
        <div className="panel p-3 overflow-x-auto">
          <div className="flex items-center gap-1 min-w-max">
            {investorStagesList.map((st, idx) => {
              const stageName = String(st.name ?? '');
              const isCurrent = stageName === lead.status;
              const isPassed = currentStageIdx > -1 && idx < currentStageIdx;
              return (
                <button
                  key={st.id}
                  type="button"
                  disabled={busy}
                  onClick={() => void quickStatusChange(stageName)}
                  className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                    isCurrent
                      ? 'bg-primary text-primary-foreground'
                      : isPassed
                        ? 'bg-success-soft text-success hover:bg-success/20'
                        : 'bg-secondary/70 text-muted-foreground hover:bg-secondary hover:text-foreground'
                  }`}
                >
                  {isPassed && <Check size={12} />}
                  <span>{stageName}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* HUBSPOT 3-COLUMN WORKSPACE */}
      <div className="grid xl:grid-cols-[310px_minmax(0,1fr)_305px] gap-5 items-start">
        {/* LEFT RAIL: ACERCA DE ESTE CONTACTO + CENTRO DE ACCIONES */}
        <aside className="space-y-4">
          {/* Contact Identity + Quick Actions Bar (HubSpot Left Top Card) */}
          <section className="panel p-5 space-y-4">
            <div className="flex items-start gap-3">
              <EntityMark name={lead.name} />
              <div className="min-w-0">
                <p className="eyebrow">CONTACTO / LEAD</p>
                <h1 className="text-lg font-bold leading-snug mt-0.5 break-words">{lead.name}</h1>
                <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                  <Status value={lead.status} />
                  {lead.details?.interest_level && (
                    <span
                      className="badge text-[10px]"
                      data-tone={
                        lead.details.interest_level === 'Alto'
                          ? 'success'
                          : lead.details.interest_level === 'Medio'
                            ? 'warning'
                            : ''
                      }
                    >
                      Interés {String(lead.details.interest_level)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Centro de Acciones estilo HubSpot */}
            <div className="grid grid-cols-3 gap-1.5 pt-3 border-t">
              <button
                type="button"
                onClick={openWaModal}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded border bg-card hover:bg-secondary text-[11px] font-semibold"
              >
                <MessageCircle size={15} className="text-primary" />
                WhatsApp
              </button>
              <button
                type="button"
                onClick={openEmailModal}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded border bg-card hover:bg-secondary text-[11px] font-semibold"
              >
                <Mail size={15} className="text-primary" />
                Correo
              </button>
              <button
                type="button"
                onClick={openCallModal}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded border bg-card hover:bg-secondary text-[11px] font-semibold"
              >
                <PhoneCall size={15} className="text-primary" />
                Llamar
              </button>
              <button
                type="button"
                onClick={() => setNoteOpen(true)}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded border bg-card hover:bg-secondary text-[11px] font-semibold"
              >
                <StickyNote size={15} className="text-muted-foreground" />
                Nota
              </button>
              <button
                type="button"
                onClick={() => setTaskEditor(null)}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded border bg-card hover:bg-secondary text-[11px] font-semibold"
              >
                <ListTodo size={15} className="text-muted-foreground" />
                Tarea
              </button>
              <button
                type="button"
                onClick={() => setOppEditor(null)}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded border bg-card hover:bg-secondary text-[11px] font-semibold"
              >
                <Briefcase size={15} className="text-muted-foreground" />
                Negocio
              </button>
            </div>
          </section>

          {/* Acerca de este contacto (Propiedades editables inline) */}
          <section className="panel p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b pb-2.5">
              <h2 className="font-semibold text-sm">Acerca de este contacto</h2>
              {!inlineEditing ? (
                <button
                  type="button"
                  onClick={() => setInlineEditing(true)}
                  className="text-xs font-semibold text-primary hover:underline"
                >
                  Editar
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setInlineEditing(false)}
                  className="text-xs font-semibold text-muted-foreground hover:text-foreground"
                >
                  Cancelar
                </button>
              )}
            </div>

            {inlineEditing ? (
              <form onSubmit={saveInlineGeneral} className="space-y-3 text-xs">
                <div>
                  <label className="field-label" htmlFor="l-name">
                    Nombre y apellido *
                  </label>
                  <input
                    id="l-name"
                    className="field h-8 text-xs"
                    required
                    value={formState.name}
                    onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="l-phone">
                    Teléfono
                  </label>
                  <input
                    id="l-phone"
                    className="field h-8 text-xs"
                    value={formState.phone}
                    onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="l-wa">
                    WhatsApp
                  </label>
                  <input
                    id="l-wa"
                    className="field h-8 text-xs"
                    value={formState.whatsapp}
                    onChange={(e) => setFormState((s) => ({ ...s, whatsapp: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="l-email">
                    Email
                  </label>
                  <input
                    id="l-email"
                    type="email"
                    className="field h-8 text-xs"
                    value={formState.email}
                    onChange={(e) => setFormState((s) => ({ ...s, email: e.target.value }))}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="field-label" htmlFor="l-city">
                      Localidad
                    </label>
                    <input
                      id="l-city"
                      className="field h-8 text-xs"
                      value={formState.city}
                      onChange={(e) => setFormState((s) => ({ ...s, city: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="l-prov">
                      Provincia
                    </label>
                    <input
                      id="l-prov"
                      className="field h-8 text-xs"
                      value={formState.province}
                      onChange={(e) => setFormState((s) => ({ ...s, province: e.target.value }))}
                    />
                  </div>
                </div>
                <div>
                  <label className="field-label" htmlFor="l-cap">
                    Capital disponible (ARS)
                  </label>
                  <input
                    id="l-cap"
                    type="number"
                    min={0}
                    className="field h-8 text-xs"
                    value={formState.capital}
                    onChange={(e) => setFormState((s) => ({ ...s, capital: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="l-est">
                    Inversión estimada (ARS)
                  </label>
                  <input
                    id="l-est"
                    type="number"
                    min={0}
                    className="field h-8 text-xs"
                    value={formState.estimated_investment}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, estimated_investment: e.target.value }))
                    }
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="l-level">
                    Nivel de interés
                  </label>
                  <select
                    id="l-level"
                    className="field h-8 text-xs"
                    value={formState.interest_level}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, interest_level: e.target.value }))
                    }
                  >
                    <option value="">Sin calificar</option>
                    {interestLevels.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label" htmlFor="l-adv">
                    Propietario del contacto
                  </label>
                  <select
                    id="l-adv"
                    className="field h-8 text-xs"
                    value={formState.advisor_id}
                    onChange={(e) => setFormState((s) => ({ ...s, advisor_id: e.target.value }))}
                  >
                    <option value="">Sin asignar</option>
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
                <div>
                  <label className="field-label" htmlFor="l-next">
                    Próxima acción
                  </label>
                  <input
                    id="l-next"
                    className="field h-8 text-xs"
                    value={formState.next_action}
                    onChange={(e) => setFormState((s) => ({ ...s, next_action: e.target.value }))}
                  />
                </div>
                <Button type="submit" size="sm" className="w-full" disabled={busy}>
                  {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}
                  Guardar propiedades
                </Button>
              </form>
            ) : (
              <dl className="space-y-3 text-xs">
                <div>
                  <dt className="eyebrow">Teléfono</dt>
                  <dd className="mt-0.5 font-medium">{meta.phone || '—'}</dd>
                </div>
                <div>
                  <dt className="eyebrow">WhatsApp</dt>
                  <dd className="mt-0.5 flex items-center gap-2">
                    <span className="font-medium">{meta.whatsapp || '—'}</span>
                    {waDigits && (
                      <button
                        type="button"
                        onClick={openWaModal}
                        className="text-primary font-semibold hover:underline"
                      >
                        Abrir
                      </button>
                    )}
                  </dd>
                </div>
                <div>
                  <dt className="eyebrow">Correo</dt>
                  <dd className="mt-0.5 break-all">{meta.email || '—'}</dd>
                </div>
                <div>
                  <dt className="eyebrow">Localidad / Provincia</dt>
                  <dd className="mt-0.5">
                    {[lead.city, lead.province].filter(Boolean).join(', ') || '—'}
                  </dd>
                </div>
                <div>
                  <dt className="eyebrow">Actividad laboral</dt>
                  <dd className="mt-0.5">{String(lead.details?.activity || '—')}</dd>
                </div>
                <div className="pt-2 border-t">
                  <dt className="eyebrow">Capital disponible</dt>
                  <dd className="mt-0.5 text-sm font-bold">
                    {lead.capital ? money(lead.capital) : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="eyebrow">Inversión estimada</dt>
                  <dd className="mt-0.5">
                    {lead.details?.estimated_investment
                      ? money(Number(lead.details.estimated_investment))
                      : String(lead.details?.investment_range || '—')}
                  </dd>
                </div>
                <div>
                  <dt className="eyebrow">Experiencia comercial</dt>
                  <dd className="mt-0.5">{String(lead.details?.experience || '—')}</dd>
                </div>
                <div className="pt-2 border-t">
                  <dt className="eyebrow">Propietario del contacto</dt>
                  <dd className="mt-0.5 font-semibold">
                    {lead.advisor_id ? authorName(lead.advisor_id) : 'Sin asignar'}
                  </dd>
                </div>
                <div>
                  <dt className="eyebrow">Última actividad</dt>
                  <dd className="mt-0.5">
                    {meta.lastContactAt ? dateLabel(meta.lastContactAt) : 'Sin actividad'}
                  </dd>
                </div>
                <div>
                  <dt className="eyebrow">Próxima actividad</dt>
                  <dd className="mt-0.5 font-medium">
                    {String(lead.details?.next_action || meta.nextTask?.title || 'Sin programar')}
                  </dd>
                </div>
              </dl>
            )}
          </section>
        </aside>

        {/* CENTER WORKSPACE: SOLAPAS ARRIBA + TIMELINE / CHATTER */}
        <section className="min-w-0 space-y-4">
          <div className="flex gap-5 border-b overflow-x-auto bg-card px-4 rounded-t-md border">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                className="detail-tab text-sm font-semibold text-muted-foreground hover:text-foreground flex items-center gap-1.5"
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

          {/* TAB: ACTIVIDAD E HISTORIAL (HUBSPOT TIMELINE + ODOO CHATTER) */}
          {tab === 'historial' && (
            <div className="space-y-4">
              {/* Inline Odoo Chatter / Quick Note Composer */}
              <form onSubmit={submitChatterNote} className="panel p-4 space-y-2.5">
                <label className="eyebrow block" htmlFor="chatter-note">
                  Registrar nota rápida en la línea de tiempo
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="chatter-note"
                    className="field flex-1"
                    value={chatterText}
                    onChange={(e) => setChatterText(e.target.value)}
                    placeholder="Anotá un avance, resumen de conversación o preferencia del inversor…"
                  />
                  <Button type="submit" disabled={busy || !chatterText.trim()}>
                    <Save size={14} />
                    Guardar nota
                  </Button>
                </div>
              </form>

              {/* Timeline filter bar */}
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['all', 'Toda la actividad'],
                    ['call', 'Llamadas'],
                    ['email', 'Correos'],
                    ['whatsapp', 'WhatsApp'],
                    ['note', 'Notas'],
                    ['task', 'Tareas'],
                    ['opportunity', 'Negocios'],
                  ] as const
                ).map(([fk, fl]) => (
                  <Button
                    key={fk}
                    size="sm"
                    variant={timelineFilter === fk ? 'primary' : 'outline'}
                    onClick={() => setTimelineFilter(fk)}
                  >
                    {fl}
                  </Button>
                ))}
              </div>

              <div className="panel">
                {filteredTimeline.length === 0 ? (
                  <Empty title="Sin actividad en esta categoría">
                    <span>
                      Usá los botones del centro de acciones o escribí una nota rápida arriba.
                    </span>
                  </Empty>
                ) : (
                  <div className="divide-y">
                    {filteredTimeline.map((item) => (
                      <article key={item.id} className="p-4 flex items-start gap-3">
                        <div className="size-8 rounded-md bg-secondary flex items-center justify-center shrink-0 mt-0.5 text-muted-foreground">
                          {item.kind === 'call' ? (
                            <PhoneCall size={15} />
                          ) : item.kind === 'email' || item.kind === 'whatsapp' || item.kind === 'instagram' ? (
                            <MessageSquare size={15} />
                          ) : item.kind === 'note' ? (
                            <StickyNote size={15} />
                          ) : item.kind === 'task' ? (
                            <ListTodo size={15} />
                          ) : item.kind === 'opportunity' ? (
                            <Briefcase size={15} />
                          ) : (
                            <History size={15} />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="font-semibold text-sm">{item.title}</p>
                              {item.badge && (
                                <span className="badge text-[11px]" data-tone={item.tone ?? ''}>
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            <span className="text-xs text-muted-foreground">
                              {dateLabel(item.at, true)}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground mt-0.5">{item.subtitle}</p>
                          {item.body && (
                            <p className="text-sm mt-2 whitespace-pre-wrap break-words">
                              {item.body}
                            </p>
                          )}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB: INFORMACIÓN GENERAL AMPLIADA */}
          {tab === 'general' && (
            <form onSubmit={saveInlineGeneral} className="panel p-5 space-y-6">
              <div className="flex items-center justify-between gap-2 border-b pb-3">
                <h2 className="font-semibold">Todas las propiedades del contacto</h2>
                {!inlineEditing ? (
                  <Button type="button" size="sm" variant="outline" onClick={() => setInlineEditing(true)}>
                    <Pencil size={14} />
                    Editar propiedades
                  </Button>
                ) : (
                  <div className="flex gap-2">
                    <Button type="button" size="sm" variant="ghost" onClick={() => setInlineEditing(false)}>
                      Cancelar
                    </Button>
                    <Button type="submit" size="sm" disabled={busy}>
                      <Save size={14} />
                      Guardar
                    </Button>
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <p className="eyebrow">Datos personales</p>
                <div className="grid sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <label className="field-label" htmlFor="g2-name">Nombre y apellido</label>
                    <input id="g2-name" className="field" disabled={!inlineEditing} value={formState.name} onChange={(e) => setFormState((s) => ({ ...s, name: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-act">Actividad laboral</label>
                    <input id="g2-act" className="field" disabled={!inlineEditing} value={formState.activity} onChange={(e) => setFormState((s) => ({ ...s, activity: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-phone">Teléfono</label>
                    <input id="g2-phone" className="field" disabled={!inlineEditing} value={formState.phone} onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-wa">WhatsApp</label>
                    <input id="g2-wa" className="field" disabled={!inlineEditing} value={formState.whatsapp} onChange={(e) => setFormState((s) => ({ ...s, whatsapp: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-email">Email</label>
                    <input id="g2-email" type="email" className="field" disabled={!inlineEditing} value={formState.email} onChange={(e) => setFormState((s) => ({ ...s, email: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-prov">Provincia</label>
                    <input id="g2-prov" className="field" disabled={!inlineEditing} value={formState.province} onChange={(e) => setFormState((s) => ({ ...s, province: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-city">Localidad</label>
                    <input id="g2-city" className="field" disabled={!inlineEditing} value={formState.city} onChange={(e) => setFormState((s) => ({ ...s, city: e.target.value }))} />
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t">
                <p className="eyebrow">Perfil del inversor</p>
                <div className="grid sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <label className="field-label" htmlFor="g2-cap">Capital disponible (ARS)</label>
                    <input id="g2-cap" type="number" min={0} className="field" disabled={!inlineEditing} value={formState.capital} onChange={(e) => setFormState((s) => ({ ...s, capital: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-est">Inversión estimada (ARS)</label>
                    <input id="g2-est" type="number" min={0} className="field" disabled={!inlineEditing} value={formState.estimated_investment} onChange={(e) => setFormState((s) => ({ ...s, estimated_investment: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-range">Rango de inversión</label>
                    <input id="g2-range" className="field" disabled={!inlineEditing} value={formState.investment_range} onChange={(e) => setFormState((s) => ({ ...s, investment_range: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-exp">Experiencia comercial</label>
                    <input id="g2-exp" className="field" disabled={!inlineEditing} value={formState.experience} onChange={(e) => setFormState((s) => ({ ...s, experience: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-rubros">Rubros de interés</label>
                    <input id="g2-rubros" className="field" disabled={!inlineEditing} value={formState.interests} onChange={(e) => setFormState((s) => ({ ...s, interests: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-fran">Franquicias de interés</label>
                    <input id="g2-fran" className="field" disabled={!inlineEditing} value={formState.franchise_interests} onChange={(e) => setFormState((s) => ({ ...s, franchise_interests: e.target.value }))} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="field-label" htmlFor="g2-obs">Observaciones</label>
                    <textarea id="g2-obs" className="field" disabled={!inlineEditing} value={formState.observations} onChange={(e) => setFormState((s) => ({ ...s, observations: e.target.value }))} />
                  </div>
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t">
                <p className="eyebrow">Seguimiento comercial</p>
                <div className="grid sm:grid-cols-2 gap-4 text-sm">
                  <div>
                    <label className="field-label" htmlFor="g2-status">Estado del lead</label>
                    <select id="g2-status" className="field" disabled={!inlineEditing} value={formState.status} onChange={(e) => setFormState((s) => ({ ...s, status: e.target.value }))}>
                      {investorStagesList.map((st) => (
                        <option key={st.id} value={st.name}>{st.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-level">Nivel de interés</label>
                    <select id="g2-level" className="field" disabled={!inlineEditing} value={formState.interest_level} onChange={(e) => setFormState((s) => ({ ...s, interest_level: e.target.value }))}>
                      <option value="">Sin definir</option>
                      <option value="Alto">Alto</option>
                      <option value="Medio">Medio</option>
                      <option value="Bajo">Bajo</option>
                    </select>
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-source">Origen del contacto</label>
                    <input id="g2-source" className="field" disabled={!inlineEditing} value={formState.source} onChange={(e) => setFormState((s) => ({ ...s, source: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-advisor">Responsable comercial</label>
                    <select id="g2-advisor" className="field" disabled={!inlineEditing} value={formState.advisor_id} onChange={(e) => setFormState((s) => ({ ...s, advisor_id: e.target.value }))}>
                      <option value="">Sin asignar</option>
                      {data.profiles.map((p) => {
                        const uid = p.uid ?? p.id;
                        return (
                          <option key={uid} value={uid}>{p.display_name || p.email}</option>
                        );
                      })}
                    </select>
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-entry">Fecha de ingreso</label>
                    <input id="g2-entry" type="date" className="field" disabled={!inlineEditing} value={formState.entry_date} onChange={(e) => setFormState((s) => ({ ...s, entry_date: e.target.value }))} />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="g2-last">Último contacto</label>
                    <input id="g2-last" type="date" className="field" disabled={!inlineEditing} value={formState.last_contact_at} onChange={(e) => setFormState((s) => ({ ...s, last_contact_at: e.target.value }))} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="field-label" htmlFor="g2-next">Próxima acción</label>
                    <input id="g2-next" className="field" disabled={!inlineEditing} value={formState.next_action} onChange={(e) => setFormState((s) => ({ ...s, next_action: e.target.value }))} />
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* TAB: NOTAS */}
          {tab === 'notas' && <Notes kind="investors" id={id} />}

          {/* TAB: TAREAS */}
          {tab === 'tareas' && (
            <>
              <div className="flex justify-between items-center">
                <h2 className="font-semibold">Tareas del contacto</h2>
                <Button size="sm" onClick={() => setTaskEditor(null)}>
                  <Plus size={15} />
                  Nueva tarea
                </Button>
              </div>
              <div className="panel">
                {leadTasks.length === 0 ? (
                  <Empty title="Sin tareas vinculadas" action={() => setTaskEditor(null)} actionLabel="Crear tarea" />
                ) : (
                  <div className="divide-y">
                    {leadTasks.map((t) => {
                      const done = t.status === 'Completada';
                      return (
                        <div key={t.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className={`font-semibold text-sm ${done ? 'line-through text-muted-foreground' : ''}`}>
                                {t.title}
                              </p>
                              {t.task_type && <span className="badge text-[11px]">{t.task_type}</span>}
                              {t.priority && (
                                <span className="badge text-[11px]" data-tone={t.priority === 'Alta' ? 'primary' : ''}>
                                  {t.priority}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground mt-1">
                              Vence: {dateLabel(t.due_at, true)} · Propietario: {authorName(t.assignee_id)}
                            </p>
                            {t.description && (
                              <p className="text-xs text-muted-foreground mt-1">{t.description}</p>
                            )}
                            {t.outcome && (
                              <p className="text-xs text-success mt-1 font-medium">Resultado: {t.outcome}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <Status value={t.status} />
                            <Button variant="outline" size="sm" disabled={busy} onClick={() => void toggleTaskComplete(t)}>
                              <Check size={14} />
                              {done ? 'Reabrir' : 'Completar'}
                            </Button>
                            <Button variant="ghost" size="icon" aria-label="Editar tarea" onClick={() => setTaskEditor(t)}>
                              <Pencil size={15} />
                            </Button>
                            <Button variant="ghost" size="icon" aria-label="Eliminar tarea" onClick={() => setRemovingTask(t)}>
                              <Trash2 size={15} />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* TAB: NEGOCIOS */}
          {tab === 'oportunidades' && (
            <>
              <div className="flex justify-between items-center">
                <div>
                  <h2 className="font-semibold">Negocios y oportunidades</h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Múltiples oportunidades por franquicia sin duplicar el contacto.
                  </p>
                </div>
                <Button size="sm" onClick={() => setOppEditor(null)}>
                  <Plus size={15} />
                  Crear negocio
                </Button>
              </div>
              <div className="panel">
                {leadOpportunities.length === 0 ? (
                  <Empty
                    title="Sin negocios asociados aún"
                    action={() => setOppEditor(null)}
                    actionLabel="Crear negocio"
                  />
                ) : (
                  <div className="divide-y">
                    {leadOpportunities.map((opp) => (
                      <div key={opp.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-sm">{opp.title}</p>
                            {opp.franchise_name && (
                              <span className="badge text-[11px]">{opp.franchise_name}</span>
                            )}
                            <span
                              className="badge text-[11px]"
                              data-tone={
                                opp.outcome_status === 'Ganada'
                                  ? 'success'
                                  : opp.outcome_status === 'Perdida'
                                    ? 'primary'
                                    : 'warning'
                              }
                            >
                              {opp.outcome_status || 'Abierta'} · {opp.probability ?? 0}%
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground">
                            Monto est.: {opp.estimated_investment ? money(opp.estimated_investment) : '—'}
                            {' · '}Canon: {opp.franchise_fee ? money(opp.franchise_fee) : '—'}
                            {opp.expected_close_date
                              ? ` · Cierre est.: ${dateLabel(opp.expected_close_date)}`
                              : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label="Cambiar etapa de negocio"
                            className="field h-8 w-auto text-xs"
                            value={opp.stage ?? ''}
                            disabled={busy}
                            onChange={(e) => void quickMoveOppStage(opp, e.target.value)}
                          >
                            {oppStagesList.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                          <Button variant="ghost" size="icon" aria-label="Editar negocio" onClick={() => setOppEditor(opp)}>
                            <Pencil size={15} />
                          </Button>
                          <Button variant="ghost" size="icon" aria-label="Eliminar negocio" onClick={() => setRemovingOpp(opp)}>
                            <Trash2 size={15} />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* TAB: COMUNICACIONES */}
          {tab === 'comunicaciones' && (
            <Communications
              kind="investors"
              id={id}
              entityRecord={lead}
              channel={commChannel}
              onChannel={setCommChannel}
            />
          )}

          {/* TAB: DOCUMENTOS */}
          {tab === 'documentos' && <EntityDocumentsPanel kind="investors" entityId={id} />}
        </section>

        {/* RIGHT RAIL: ASOCIACIONES (HUBSPOT RIGHT SIDEBAR) */}
        <aside className="space-y-4">
          {/* Negocios asociados */}
          <section className="panel p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b pb-2">
              <h2 className="font-semibold text-sm flex items-center gap-1.5">
                <Briefcase size={14} className="text-primary" />
                Negocios ({leadOpportunities.length})
              </h2>
              <button
                type="button"
                onClick={() => setOppEditor(null)}
                className="text-xs font-semibold text-primary hover:underline"
              >
                + Agregar
              </button>
            </div>
            {leadOpportunities.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                Sin negocios creados. Creá uno por cada franquicia de interés sin duplicar este contacto.
              </p>
            ) : (
              <div className="space-y-2.5">
                {leadOpportunities.map((opp) => (
                  <div key={opp.id} className="p-2.5 rounded border bg-secondary/20 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setOppEditor(opp)}
                        className="text-xs font-bold text-left hover:text-primary leading-snug"
                      >
                        {opp.title}
                      </button>
                      <span
                        className="badge text-[10px]"
                        data-tone={
                          opp.outcome_status === 'Ganada'
                            ? 'success'
                            : opp.outcome_status === 'Perdida'
                              ? 'primary'
                              : ''
                        }
                      >
                        {opp.probability ?? 0}%
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {opp.franchise_name || 'Franquicia'}
                      {opp.estimated_investment ? ` · ${money(opp.estimated_investment)}` : ''}
                    </p>
                    <select
                      aria-label="Cambiar etapa"
                      className="field h-7 text-[11px] py-0 px-2"
                      value={opp.stage ?? ''}
                      disabled={busy}
                      onChange={(e) => void quickMoveOppStage(opp, e.target.value)}
                    >
                      {oppStagesList.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Franquicias vinculadas */}
          <section className="panel p-4 space-y-3">
            <h2 className="font-semibold text-sm border-b pb-2">
              Franquicias vinculadas ({linkedBrands.length})
            </h2>
            <div className="flex gap-1.5">
              <select
                aria-label="Vincular franquicia"
                className="field h-8 text-xs"
                value={linkBrandId}
                onChange={(e) => setLinkBrandId(e.target.value)}
              >
                <option value="">Vincular marca…</option>
                {data.brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <Button size="sm" disabled={!linkBrandId || busy} onClick={() => void handleLinkBrand()}>
                <Plus size={13} />
              </Button>
            </div>
            {linkedBrands.length > 0 && (
              <div className="divide-y">
                {linkedBrands.map(({ link, brand }) => (
                  <div key={link.id} className="py-1.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => brand && navigate(`/marcas/${brand.id}`)}
                      className="text-xs font-semibold hover:text-primary text-left truncate"
                    >
                      {brand?.name ?? 'Marca'}
                    </button>
                    <button
                      type="button"
                      aria-label="Desvincular marca"
                      onClick={() => void handleUnlinkBrand(link.id)}
                      className="p-1 text-muted-foreground hover:text-primary"
                    >
                      <Unlink size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Contactos asociados / Socios */}
          <section className="panel p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b pb-2">
              <h2 className="font-semibold text-sm">Contactos / Socios ({leadContacts.length})</h2>
              <button
                type="button"
                onClick={() => setContactEditor(null)}
                className="text-xs font-semibold text-primary hover:underline"
              >
                + Agregar
              </button>
            </div>
            {leadContacts.length === 0 ? (
              <p className="text-xs text-muted-foreground">Sin socios o contactos adicionales.</p>
            ) : (
              <div className="divide-y">
                {leadContacts.map((c) => (
                  <div key={c.id} className="py-2 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold">{c.name}</p>
                      <p className="text-[11px] text-muted-foreground break-all">
                        {[c.position, c.phone, c.email].filter(Boolean).join(' · ') || 'Sin datos'}
                      </p>
                    </div>
                    <div className="flex shrink-0">
                      <button
                        type="button"
                        aria-label="Editar contacto"
                        onClick={() => setContactEditor(c)}
                        className="p-1 text-muted-foreground hover:text-foreground"
                      >
                        <Pencil size={12} />
                      </button>
                      <button
                        type="button"
                        aria-label="Eliminar contacto"
                        onClick={() => setRemovingContact(c)}
                        className="p-1 text-muted-foreground hover:text-primary"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>
      </div>

      {/* MODAL: REGISTRAR LLAMADA */}
      <Modal
        open={callOpen}
        onClose={() => !busy && setCallOpen(false)}
        title={`Registrar llamada · ${lead.name}`}
        description="Guardá el resultado de la llamada y programá opcionalmente la próxima actividad."
      >
        <form onSubmit={submitCall} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="field-label" htmlFor="call-phone">
                Teléfono
              </label>
              <input
                id="call-phone"
                className="field"
                value={callPhone}
                onChange={(e) => setCallPhone(e.target.value)}
                placeholder="+54 9 11..."
              />
            </div>
            <div>
              <label className="field-label" htmlFor="call-dir">
                Tipo
              </label>
              <select
                id="call-dir"
                className="field"
                value={callDirection}
                onChange={(e) => setCallDirection(e.target.value as 'outbound' | 'inbound')}
              >
                <option value="outbound">Llamada saliente</option>
                <option value="inbound">Llamada entrante</option>
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="call-outcome">
                Resultado *
              </label>
              <select
                id="call-outcome"
                className="field"
                value={callOutcome}
                onChange={(e) => setCallOutcome(e.target.value)}
              >
                {callOutcomes.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="call-when">
                Fecha y hora
              </label>
              <input
                id="call-when"
                type="datetime-local"
                className="field"
                value={callOccurredAt}
                onChange={(e) => setCallOccurredAt(e.target.value)}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="call-dur">
                Duración (minutos)
              </label>
              <input
                id="call-dur"
                type="number"
                min={0}
                className="field"
                value={callDuration}
                onChange={(e) => setCallDuration(e.target.value)}
              />
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="call-notes">
              Observaciones de la llamada
            </label>
            <textarea
              id="call-notes"
              className="field"
              value={callNotes}
              onChange={(e) => setCallNotes(e.target.value)}
              placeholder="Qué se conversó, dudas, disponibilidad de capital, próximos pasos…"
            />
          </div>

          <div className="rounded-md border p-3.5 bg-secondary/30 space-y-3">
            <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
              <input
                type="checkbox"
                className="accent-primary size-4"
                checked={callCreateFollowUp}
                onChange={(e) => setCallCreateFollowUp(e.target.checked)}
              />
              Planificar próxima tarea de seguimiento
            </label>

            {callCreateFollowUp && (
              <div className="grid sm:grid-cols-2 gap-3 pt-1">
                <div className="sm:col-span-2">
                  <label className="field-label" htmlFor="call-task-title">
                    Título de la tarea
                  </label>
                  <input
                    id="call-task-title"
                    className="field"
                    value={callTaskTitle}
                    onChange={(e) => setCallTaskTitle(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="call-task-type">
                    Tipo de actividad
                  </label>
                  <select
                    id="call-task-type"
                    className="field"
                    value={callTaskType}
                    onChange={(e) => setCallTaskType(e.target.value as TaskType)}
                  >
                    {taskTypes.map((tt) => (
                      <option key={tt} value={tt}>
                        {tt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="field-label" htmlFor="call-task-due">
                    Fecha y hora
                  </label>
                  <input
                    id="call-task-due"
                    type="datetime-local"
                    className="field"
                    value={callTaskDue}
                    onChange={(e) => setCallTaskDue(e.target.value)}
                  />
                </div>
                <div>
                  <label className="field-label" htmlFor="call-task-prio">
                    Prioridad
                  </label>
                  <select
                    id="call-task-prio"
                    className="field"
                    value={callTaskPriority}
                    onChange={(e) =>
                      setCallTaskPriority(e.target.value as 'Alta' | 'Media' | 'Baja')
                    }
                  >
                    <option>Alta</option>
                    <option>Media</option>
                    <option>Baja</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t pt-3">
            <Button type="button" variant="outline" onClick={() => setCallOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
              Guardar llamada
            </Button>
          </div>
        </form>
      </Modal>

      {/* MODAL: WHATSAPP DESDE FICHA */}
      <Modal
        open={waOpen}
        onClose={() => !busy && setWaOpen(false)}
        title={`WhatsApp · ${lead.name}`}
        description={
          whatsappApiReady
            ? 'WhatsApp Business Cloud API conectado: podés enviar directo desde el CRM o abrir WhatsApp Web.'
            : 'Meta Cloud API no está conectado aún: podés abrir WhatsApp con el mensaje prearmado y registrarlo en el historial.'
        }
      >
        <div className="space-y-4">
          <div>
            <label className="field-label" htmlFor="lead-wa-target">
              Número de WhatsApp
            </label>
            <input
              id="lead-wa-target"
              className="field"
              value={waTarget}
              onChange={(e) => setWaTarget(e.target.value)}
              placeholder="+54 9 11..."
            />
          </div>
          <div>
            <label className="field-label" htmlFor="lead-wa-body">
              Mensaje
            </label>
            <textarea
              id="lead-wa-body"
              className="field h-32"
              value={waBody}
              onChange={(e) => setWaBody(e.target.value)}
              placeholder={`Hola ${lead.name?.split(' ')[0] ?? ''}, te escribo de BELIRA...`}
            />
          </div>

          <div className="flex flex-wrap justify-between items-center gap-2 border-t pt-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setWaOpen(false);
                setCommChannel('whatsapp');
                setTab('comunicaciones');
              }}
            >
              Ver conversación completa
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={busy || !waBody.trim()}
                onClick={() => void sendWhatsAppAction('log_only')}
              >
                Solo registrar en historial
              </Button>
              <Button
                type="button"
                variant={whatsappApiReady ? 'outline' : 'primary'}
                disabled={busy || !waBody.trim()}
                onClick={() => void sendWhatsAppAction('external')}
              >
                <ExternalLink size={14} />
                Abrir WhatsApp y registrar
              </Button>
              {whatsappApiReady && (
                <Button
                  type="button"
                  disabled={busy || !waBody.trim()}
                  onClick={() => void sendWhatsAppAction('api')}
                >
                  {busy ? <LoaderCircle size={14} className="animate-spin" /> : <Send size={14} />}
                  Enviar por API WhatsApp
                </Button>
              )}
            </div>
          </div>
        </div>
      </Modal>

      {/* MODAL: EMAIL POR GMAIL */}
      <Modal
        open={emailOpen}
        onClose={() => !busy && setEmailOpen(false)}
        title={`Enviar correo · ${lead.name}`}
        description={
          gmailToken
            ? `Se enviará desde tu cuenta Gmail (${access.email}) y quedará registrado en el historial.`
            : `Conectá tu Gmail (${access.email}) para enviar correos reales desde el CRM.`
        }
      >
        <form onSubmit={prepareEmailSend} className="space-y-4">
          {!gmailToken && (
            <div className="p-3 rounded-md bg-secondary/50 flex items-center justify-between gap-3 text-xs">
              <span>Tu sesión de Gmail requiere autorización para enviar este correo.</span>
              <Button type="button" size="sm" variant="outline" onClick={() => void connectGmail()}>
                Conectar Gmail
              </Button>
            </div>
          )}
          <div>
            <label className="field-label" htmlFor="lead-em-to">
              Para *
            </label>
            <input
              id="lead-em-to"
              type="email"
              className="field"
              required
              value={emailTo}
              onChange={(e) => setEmailTo(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="lead-em-sub">
              Asunto *
            </label>
            <input
              id="lead-em-sub"
              className="field"
              required
              value={emailSubject}
              onChange={(e) => setEmailSubject(e.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="lead-em-body">
              Mensaje *
            </label>
            <textarea
              id="lead-em-body"
              className="field h-36"
              required
              value={emailBody}
              onChange={(e) => setEmailBody(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 border-t pt-3">
            <Button type="button" variant="outline" onClick={() => setEmailOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={busy}>
              <Send size={14} />
              Revisar y enviar
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingEmailConfirm)}
        onClose={() => !busy && setPendingEmailConfirm(null)}
        onConfirm={() => void confirmSendEmail()}
        title="¿Confirmás el envío del correo por Gmail?"
        description={
          pendingEmailConfirm
            ? `Se enviará a ${pendingEmailConfirm.to} con asunto "${pendingEmailConfirm.subject}" desde ${access.email}.`
            : ''
        }
        confirmLabel="Confirmar y enviar"
        busy={busy}
      />

      {/* MODAL: NOTA RÁPIDA */}
      <Modal
        open={noteOpen}
        onClose={() => !busy && setNoteOpen(false)}
        title={`Nota comercial · ${lead.name}`}
        description={`Autor: ${authorName(access.uid)} · Se guarda con fecha y hora automática.`}
      >
        <form onSubmit={submitQuickNote} className="space-y-4">
          <textarea
            className="field h-36"
            required
            aria-label="Contenido de la nota"
            value={quickNoteText}
            onChange={(e) => setQuickNoteText(e.target.value)}
            placeholder="Escribí detalles comerciales, feedback de franquicia, preferencias de zona…"
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setNoteOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
              Guardar nota
            </Button>
          </div>
        </form>
      </Modal>

      {/* EDITORES VARIOS */}
      {editingLeadModal && (
        <EditorModal
          table="investors"
          record={lead}
          open
          onClose={() => setEditingLeadModal(false)}
        />
      )}

      {contactEditor !== false && (
        <EditorModal
          table="contacts"
          relation={{ investor_id: id }}
          {...(contactEditor ? { record: contactEditor } : {})}
          open
          onClose={() => setContactEditor(false)}
        />
      )}

      {taskEditor !== false && (
        <EditorModal
          table="tasks"
          relation={{ investor_id: id }}
          {...(taskEditor ? { record: taskEditor } : {})}
          open
          onClose={() => setTaskEditor(false)}
        />
      )}

      <OpportunityModal
        open={oppEditor !== false}
        onClose={() => setOppEditor(false)}
        record={oppEditor || undefined}
        defaultInvestorId={id}
      />

      <ConfirmDialog
        open={Boolean(removingOpp)}
        onClose={() => setRemovingOpp(null)}
        onConfirm={async () => {
          if (!removingOpp) return;
          setBusy(true);
          try {
            await removeRecord(access, 'opportunities', removingOpp.id);
            await refreshTables(['opportunities', 'audit_logs']);
            setRemovingOpp(null);
            toast.success('Negocio eliminado.');
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'No se pudo eliminar el negocio.');
          } finally {
            setBusy(false);
          }
        }}
        title="¿Eliminar negocio?"
        description="El contacto y sus demás negocios permanecerán intactos."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />

      <ConfirmDialog
        open={Boolean(removingTask)}
        onClose={() => setRemovingTask(null)}
        onConfirm={async () => {
          if (!removingTask) return;
          setBusy(true);
          try {
            await removeRecord(access, 'tasks', removingTask.id);
            await refreshTables(['tasks', 'audit_logs']);
            setRemovingTask(null);
            toast.success('Tarea eliminada.');
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'No se pudo eliminar la tarea.');
          } finally {
            setBusy(false);
          }
        }}
        title="¿Eliminar tarea?"
        description="Esta acción quedará registrada en auditoría."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />

      <ConfirmDialog
        open={Boolean(removingContact)}
        onClose={() => setRemovingContact(null)}
        onConfirm={async () => {
          if (!removingContact) return;
          setBusy(true);
          try {
            await removeRecord(access, 'contacts', removingContact.id);
            await refreshTables(['contacts', 'audit_logs']);
            setRemovingContact(null);
            toast.success('Contacto eliminado.');
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'No se pudo eliminar el contacto.');
          } finally {
            setBusy(false);
          }
        }}
        title="¿Eliminar contacto secundario?"
        description="Se mantendrá la ficha principal del contacto."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />
    </>
  );
}
