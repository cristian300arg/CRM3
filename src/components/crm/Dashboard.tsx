import { useMemo, useState } from 'react';
import {
  Activity as ActivityIcon,
  ArrowRight,
  BarChart3,
  CalendarDays,
  Clock,
  History,
  ListTodo,
  MessageSquare,
  Plus,
  Tag,
  TrendingUp,
  UserPlus,
  UsersRound,
} from 'lucide-react';
import { useCrm } from '../../lib/crm/CrmContext';
import { dateLabel } from '../../lib/crm/model';
import { EmailChannelIcon, InstagramBrandIcon, WhatsAppBrandIcon } from './BrandIcons';
import { Button, Empty, Loading, Status } from './Common';
import { EditorModal } from './EditorModal';

interface RecentFeedRow {
  id: string;
  kind: 'whatsapp' | 'instagram' | 'email' | 'contact' | 'brand' | 'meeting' | 'audit';
  title: string;
  subtitle: string;
  occurredAt: string;
  to: string;
  accent?: 'violet' | 'emerald' | 'blue';
}

const DONUT_COLORS = ['#8B5CF6', '#3B82F6', '#A78BFA', '#EC4899'] as const;

export function Dashboard() {
  const { access, data, loading, navigate, authorName, liveFeedItems, unreadCounts } = useCrm();
  const [create, setCreate] = useState<'brands' | 'investors' | null>(null);

  const firstName = useMemo(() => {
    const full = authorName(access.uid).trim();
    if (!full) return 'Equipo';
    return full.split(/\s+/)[0];
  }, [access.uid, authorName]);

  const metrics = useMemo(() => {
    const brands = data.brands;
    const investors = data.investors;
    const meetings = data.meetings;

    const totalBrands = brands.length;
    const contactedBrands = brands.filter(
      (b) => b.status !== 'Nueva candidata' && b.status !== 'Pendiente de investigar',
    ).length;
    const interestedBrands = brands.filter((b) =>
      [
        'Respondió',
        'Interesada',
        'Reunión pendiente',
        'Reunión realizada',
        'En desarrollo',
        'Modelo de franquicia terminado',
        'Derivada al área de Ventas',
      ].includes(b.status ?? ''),
    ).length;
    const pendingMeetings = meetings.filter((m) => m.status === 'Pendiente').length;
    const inDevelopment = brands.filter((b) => b.status === 'En desarrollo').length;
    const readyToSell = brands.filter(
      (b) =>
        b.in_sales ||
        b.status === 'Modelo de franquicia terminado' ||
        b.status === 'Derivada al área de Ventas',
    ).length;

    const totalInvestors = investors.length;
    const totalContactsCount = investors.length + data.contacts.length;
    const activeInvestors = investors.filter(
      (i) => i.status !== 'Cerrado' && i.status !== 'No interesado',
    ).length;
    const commercialMeetings = meetings.filter(
      (m) => m.status === 'Pendiente' && (m.area === 'ventas' || Boolean(m.investor_id)),
    ).length;
    const openNegotiations = investors.filter(
      (i) => i.status === 'Negociación' || i.status === 'Propuesta enviada',
    ).length;
    const closedDeals = investors.filter((i) => i.status === 'Cerrado').length;

    const totalConversations = Math.max(
      data.conversations.length,
      new Set(
        data.messages
          .map((m) => m.conversation_id)
          .filter((x): x is string => Boolean(x)),
      ).size,
    );

    const brandStageCounts = data.stages
      .filter((s) => s.kind === 'brand')
      .map((s) => ({
        name: s.name ?? '',
        total: brands.filter((b) => b.status === s.name).length,
      }));

    const investorStageCounts = data.stages
      .filter((s) => s.kind === 'investor')
      .map((s) => ({
        name: s.name ?? '',
        total: investors.filter((i) => i.status === s.name).length,
      }));

    // Brands by sector (real distribution)
    const sectorCounts = new Map<string, number>();
    brands.forEach((b) => {
      const key = (b.sector || '').trim() || 'Otros';
      sectorCounts.set(key, (sectorCounts.get(key) ?? 0) + 1);
    });
    const sortedSectors = Array.from(sectorCounts.entries()).sort((a, b) => b[1] - a[1]);
    const topSectors = sortedSectors.slice(0, 3);
    const othersCount = sortedSectors.slice(3).reduce((sum, [, c]) => sum + c, 0);
    if (othersCount > 0) {
      topSectors.push(['Otros', othersCount]);
    }
    const sectorBreakdown = topSectors.map(([name, count], idx) => ({
      name,
      count,
      pct: totalBrands > 0 ? Math.round((count / totalBrands) * 100) : 0,
      color: DONUT_COLORS[idx % DONUT_COLORS.length],
    }));

    return {
      totalBrands,
      contactedBrands,
      interestedBrands,
      pendingMeetings,
      inDevelopment,
      readyToSell,
      totalInvestors,
      totalContactsCount,
      activeInvestors,
      commercialMeetings,
      openNegotiations,
      closedDeals,
      totalConversations,
      activeTasksCount: data.tasks.filter((t) => t.status !== 'Completada').length,
      brandStageCounts,
      investorStageCounts,
      sectorBreakdown,
    };
  }, [data.brands, data.investors, data.contacts, data.meetings, data.conversations, data.messages, data.tasks, data.stages]);

  const recentFeed = useMemo<RecentFeedRow[]>(() => {
    const rows: RecentFeedRow[] = [];

    liveFeedItems.slice(0, 10).forEach((item) => {
      const entityTo = item.brandId
        ? `/marcas/${item.brandId}`
        : item.investorId
          ? `/leads/${item.investorId}`
          : item.channel === 'email'
            ? '/mails'
            : item.channel === 'calendar'
              ? '/calendario'
              : '/comunicaciones';
      rows.push({
        id: `feed-${item.id}`,
        kind: item.channel === 'calendar' ? 'meeting' : item.channel,
        title:
          item.channel === 'instagram'
            ? `Mensaje de Instagram · ${item.title}`
            : item.channel === 'whatsapp'
              ? `Mensaje de WhatsApp · ${item.title}`
              : item.channel === 'email'
                ? `Correo · ${item.title}`
                : `Reunión · ${item.title}`,
        subtitle: item.preview || item.subtitle || 'Ver detalle',
        occurredAt: item.occurredAt,
        to: entityTo,
        accent: item.channel === 'whatsapp' ? 'emerald' : item.unread ? 'violet' : 'blue',
      });
    });

    data.audit_logs.slice(0, 12).forEach((r) => {
      const labelName = String(
        r.after_data?.name ??
          r.after_data?.title ??
          r.before_data?.name ??
          r.before_data?.title ??
          r.table_name ??
          'Registro',
      );
      let kind: RecentFeedRow['kind'] = 'audit';
      let title = `Registro actualizado · ${labelName}`;
      let to = '/actividad';

      if (r.table_name === 'brands') {
        kind = 'brand';
        title = r.action === 'INSERT' ? `Nueva marca · ${labelName}` : `Marca actualizada · ${labelName}`;
        to = r.action !== 'DELETE' && r.record_id ? `/marcas/${r.record_id}` : '/marcas';
      } else if (r.table_name === 'investors' || r.table_name === 'contacts') {
        kind = 'contact';
        title = r.action === 'INSERT' ? `Nuevo contacto · ${labelName}` : `Contacto actualizado · ${labelName}`;
        to =
          r.table_name === 'investors' && r.action !== 'DELETE' && r.record_id
            ? `/leads/${r.record_id}`
            : '/leads';
      } else if (r.table_name === 'meetings') {
        kind = 'meeting';
        title = r.action === 'INSERT' ? `Reunión programada · ${labelName}` : `Reunión actualizada · ${labelName}`;
        to = '/calendario';
      } else if (r.table_name === 'tasks') {
        title = r.action === 'INSERT' ? `Nueva tarea · ${labelName}` : `Tarea actualizada · ${labelName}`;
        to = '/mis-tareas';
      }

      rows.push({
        id: `audit-${r.id}`,
        kind,
        title,
        subtitle: `${r.actor_name || r.actor_email || 'Equipo'}`,
        occurredAt: r.occurred_at ?? '',
        to,
        accent: r.action === 'INSERT' ? 'emerald' : 'violet',
      });
    });

    return rows
      .sort((a, b) => String(b.occurredAt).localeCompare(String(a.occurredAt)))
      .slice(0, 7);
  }, [liveFeedItems, data.audit_logs]);

  if (loading) return <Loading />;

  const startOfTodayMs = new Date().setHours(0, 0, 0, 0);
  const pendingMeetingsSorted = data.meetings
    .filter((m) => m.status === 'Pendiente')
    .sort((a, b) => {
      const ta = Date.parse(a.starts_at ?? '');
      const tb = Date.parse(b.starts_at ?? '');
      return (Number.isNaN(ta) ? Number.MAX_SAFE_INTEGER : ta) -
        (Number.isNaN(tb) ? Number.MAX_SAFE_INTEGER : tb);
    });
  const upcomingOrTodayMeetings = pendingMeetingsSorted.filter((m) => {
    const t = Date.parse(m.starts_at ?? '');
    return !Number.isNaN(t) && t >= startOfTodayMs;
  });
  const upcomingMeetings = (
    upcomingOrTodayMeetings.length > 0 ? upcomingOrTodayMeetings : pendingMeetingsSorted
  ).slice(0, 4);

  const pendingTasks = data.tasks
    .filter((t) => t.status !== 'Completada')
    .sort((a, b) => {
      const ta = Date.parse(a.due_at ?? '');
      const tb = Date.parse(b.due_at ?? '');
      return (Number.isNaN(ta) ? Number.MAX_SAFE_INTEGER : ta) -
        (Number.isNaN(tb) ? Number.MAX_SAFE_INTEGER : tb);
    })
    .slice(0, 5);

  const secondaryKpis = [
    { label: 'Marcas contactadas', value: metrics.contactedBrands, to: '/marcas' },
    { label: 'En desarrollo', value: metrics.inDevelopment, to: '/marcas' },
    { label: 'Listas p/ ventas', value: metrics.readyToSell, to: '/marcas' },
    { label: 'Inversores activos', value: metrics.activeInvestors, to: '/leads' },
    { label: 'Negociaciones', value: metrics.openNegotiations, to: '/oportunidades' },
    { label: 'Cierres concretados', value: metrics.closedDeals, to: '/oportunidades' },
  ];

  // SVG Donut geometry
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let runningOffset = 0;

  return (
    <div className="space-y-5 relative">
      {/* Sweeping Electric Blue & Violet Silk Wave Backdrop matching BELIRA reference */}
      <div
        className="pointer-events-none absolute -top-10 -right-8 w-[720px] max-w-[92vw] h-[250px] overflow-hidden opacity-90"
        aria-hidden="true"
      >
        <svg viewBox="0 0 720 250" fill="none" className="w-full h-full" preserveAspectRatio="none">
          <defs>
            <linearGradient id="beliraHeroWave1" x1="40" y1="200" x2="700" y2="25" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3B82F6" stopOpacity="0" />
              <stop offset="42%" stopColor="#8B5CF6" stopOpacity="0.72" />
              <stop offset="76%" stopColor="#38BDF8" stopOpacity="0.48" />
              <stop offset="100%" stopColor="#A855F7" stopOpacity="0.14" />
            </linearGradient>
            <linearGradient id="beliraHeroFill" x1="160" y1="220" x2="680" y2="20" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#7C3AED" stopOpacity="0" />
              <stop offset="55%" stopColor="#7C3AED" stopOpacity="0.18" />
              <stop offset="100%" stopColor="#3B82F6" stopOpacity="0.06" />
            </linearGradient>
          </defs>
          <path
            d="M40 225 C 200 192, 305 68, 490 98 C 595 112, 665 44, 720 10 L 720 148 C 625 166, 515 138, 380 158 C 235 180, 125 230, 40 225 Z"
            fill="url(#beliraHeroFill)"
          />
          <path
            d="M20 210 C 195 184, 300 66, 485 95 C 590 109, 660 40, 720 8"
            stroke="url(#beliraHeroWave1)"
            strokeWidth="2.5"
          />
          <path
            d="M85 234 C 245 200, 345 96, 530 120 C 618 132, 678 78, 720 52"
            stroke="url(#beliraHeroWave1)"
            strokeWidth="1.25"
            strokeOpacity="0.55"
          />
        </svg>
      </div>

      {/* Hero Greeting */}
      <section className="relative flex flex-wrap items-end justify-between gap-4 pt-1 pb-2">
        <div>
          <h1 className="text-3xl sm:text-[36px] font-extrabold text-foreground tracking-tight leading-tight">
            ¡Hola, {firstName}!
          </h1>
          <p className="text-sm sm:text-[15px] text-muted-foreground mt-1">
            Acá tenés un resumen de tu actividad
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="outline" size="sm" onClick={() => setCreate('investors')}>
            <Plus size={15} />
            Nuevo contacto / lead
          </Button>
          <Button size="sm" onClick={() => setCreate('brands')}>
            <Plus size={15} />
            Nueva marca
          </Button>
        </div>
      </section>

      {/* 4 Primary Executive KPI Cards matching BELIRA reference */}
      <section className="relative grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => navigate('/marcas')}
          className="metric text-left group"
        >
          <div className="flex items-center gap-4">
            <div className="metric-icon shrink-0">
              <Tag size={20} />
            </div>
            <div className="min-w-0">
              <p className="metric-number">{metrics.totalBrands}</p>
              <p className="text-[13.5px] font-medium text-foreground/85 mt-1 truncate">
                Marcas en seguimiento
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-end justify-between gap-2">
            <span className="text-xs font-semibold text-success tabular-nums">
              ↑ {metrics.interestedBrands} interesadas
            </span>
          </div>
          <svg
            className="pointer-events-none absolute bottom-0 right-0 w-32 h-14"
            viewBox="0 0 130 56"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="sparkViolet1" x1="0" y1="8" x2="0" y2="56" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M6 52 C 26 42, 42 46, 56 34 C 70 22, 84 36, 98 24 C 110 14, 120 12, 128 8 L 128 56 L 6 56 Z"
              fill="url(#sparkViolet1)"
            />
            <path
              d="M6 52 C 26 42, 42 46, 56 34 C 70 22, 84 36, 98 24 C 110 14, 120 12, 128 8"
              stroke="#A78BFA"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <button
          type="button"
          onClick={() => navigate('/leads')}
          className="metric text-left group"
        >
          <div className="flex items-center gap-4">
            <div className="metric-icon-muted shrink-0">
              <UsersRound size={20} />
            </div>
            <div className="min-w-0">
              <p className="metric-number">{metrics.totalContactsCount}</p>
              <p className="text-[13.5px] font-medium text-foreground/85 mt-1 truncate">
                Contactos totales
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-end justify-between gap-2">
            <span className="text-xs font-semibold text-success tabular-nums">
              ↑ {metrics.totalInvestors} leads e inversores
            </span>
          </div>
          <svg
            className="pointer-events-none absolute bottom-0 right-0 w-32 h-14"
            viewBox="0 0 130 56"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="sparkBlue1" x1="0" y1="8" x2="0" y2="56" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#60A5FA" stopOpacity="0.26" />
                <stop offset="100%" stopColor="#60A5FA" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M6 50 C 28 38, 44 44, 62 30 C 78 18, 92 28, 108 18 C 116 14, 122 10, 128 9 L 128 56 L 6 56 Z"
              fill="url(#sparkBlue1)"
            />
            <path
              d="M6 50 C 28 38, 44 44, 62 30 C 78 18, 92 28, 108 18 C 116 14, 122 10, 128 9"
              stroke="#60A5FA"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <button
          type="button"
          onClick={() => navigate('/comunicaciones')}
          className="metric text-left group"
        >
          <div className="flex items-center gap-4">
            <div className="metric-icon shrink-0">
              <MessageSquare size={20} />
            </div>
            <div className="min-w-0">
              <p className="metric-number">{metrics.totalConversations}</p>
              <p className="text-[13.5px] font-medium text-foreground/85 mt-1 truncate">
                Conversaciones
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-end justify-between gap-2">
            <span className="text-xs font-semibold text-success tabular-nums">
              {data.messages.length} msgs · {unreadCounts.total} sin leer
            </span>
          </div>
          <svg
            className="pointer-events-none absolute bottom-0 right-0 w-32 h-14"
            viewBox="0 0 130 56"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="sparkViolet2" x1="0" y1="8" x2="0" y2="56" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#A855F7" stopOpacity="0.34" />
                <stop offset="100%" stopColor="#A855F7" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M6 52 C 26 44, 46 36, 62 28 C 76 21, 90 29, 106 16 C 116 9, 122 10, 128 6 L 128 56 L 6 56 Z"
              fill="url(#sparkViolet2)"
            />
            <path
              d="M6 52 C 26 44, 46 36, 62 28 C 76 21, 90 29, 106 16 C 116 9, 122 10, 128 6"
              stroke="#C084FC"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <button
          type="button"
          onClick={() => navigate('/calendario')}
          className="metric text-left group"
        >
          <div className="flex items-center gap-4">
            <div className="metric-icon-muted shrink-0">
              <CalendarDays size={20} />
            </div>
            <div className="min-w-0">
              <p className="metric-number">{metrics.pendingMeetings}</p>
              <p className="text-[13.5px] font-medium text-foreground/85 mt-1 truncate">
                Reuniones agendadas
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-end justify-between gap-2">
            <span className="text-xs font-semibold text-success tabular-nums">
              {metrics.commercialMeetings} comerciales · {metrics.activeTasksCount} tareas
            </span>
          </div>
          <svg
            className="pointer-events-none absolute bottom-0 right-0 w-32 h-14"
            viewBox="0 0 130 56"
            fill="none"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="sparkIndigo2" x1="0" y1="8" x2="0" y2="56" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#818CF8" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#818CF8" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M6 48 C 28 44, 46 30, 64 34 C 82 37, 98 20, 114 14 C 120 11, 124 9, 128 8 L 128 56 L 6 56 Z"
              fill="url(#sparkIndigo2)"
            />
            <path
              d="M6 48 C 28 44, 46 30, 64 34 C 82 37, 98 20, 114 14 C 120 11, 124 9, 128 8"
              stroke="#818CF8"
              strokeWidth="1.9"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </section>

      {/* Main Reference Layout: Actividad reciente (Left) + Marcas por rubro & Próximas reuniones (Right) */}
      <section className="grid lg:grid-cols-[1.28fr_1fr] gap-5">
        <div className="panel flex flex-col">
          <div className="px-6 py-4 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <ActivityIcon size={18} className="text-primary" />
              <h2 className="text-base font-bold text-foreground">Actividad reciente</h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/actividad')}
              className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
            >
              Ver todas
              <ArrowRight size={13} />
            </button>
          </div>

          <div className="flex-1">
            {recentFeed.length === 0 ? (
              <Empty title="El historial comienza acá">
                <span>No hay movimientos ni mensajes registrados todavía.</span>
              </Empty>
            ) : (
              <div className="divide-y divide-border">
                {recentFeed.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => navigate(row.to)}
                    className="w-full text-left px-6 py-3.5 flex items-center gap-3.5 hover:bg-secondary/50 transition-colors"
                  >
                    {row.kind === 'instagram' ? (
                      <InstagramBrandIcon size={38} />
                    ) : row.kind === 'whatsapp' ? (
                      <WhatsAppBrandIcon size={38} />
                    ) : row.kind === 'email' ? (
                      <EmailChannelIcon size={38} />
                    ) : row.kind === 'contact' ? (
                      <span className="inline-flex size-[38px] items-center justify-center rounded-xl bg-blue-500/15 border border-blue-500/35 text-blue-500 dark:text-blue-400 shrink-0">
                        <UserPlus size={18} />
                      </span>
                    ) : row.kind === 'brand' ? (
                      <span className="inline-flex size-[38px] items-center justify-center rounded-xl bg-primary/15 border border-primary/35 text-primary shrink-0">
                        <Tag size={17} />
                      </span>
                    ) : row.kind === 'meeting' ? (
                      <span className="inline-flex size-[38px] items-center justify-center rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-500 dark:text-indigo-300 shrink-0">
                        <CalendarDays size={17} />
                      </span>
                    ) : (
                      <span className="inline-flex size-[38px] items-center justify-center rounded-xl bg-secondary border border-border text-muted-foreground shrink-0">
                        <History size={17} />
                      </span>
                    )}

                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] font-semibold text-foreground truncate">{row.title}</p>
                      <p className="text-xs text-muted-foreground truncate mt-0.5">
                        {row.subtitle}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {row.occurredAt ? dateLabel(row.occurredAt, true) : 'Reciente'}
                      </span>
                      <span
                        className={`size-2 rounded-full ${
                          row.accent === 'emerald'
                            ? 'bg-emerald-400'
                            : row.accent === 'blue'
                              ? 'bg-blue-400'
                              : 'bg-primary'
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-5 flex flex-col">
          {/* Marcas por rubro Donut Chart */}
          <div className="panel p-6">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <BarChart3 size={18} className="text-primary" />
                <h2 className="text-base font-bold text-foreground">Marcas por rubro</h2>
              </div>
              <button
                type="button"
                onClick={() => navigate('/marcas')}
                className="text-xs font-semibold text-primary hover:underline"
              >
                Ver marcas
              </button>
            </div>

            {metrics.totalBrands === 0 ? (
              <p className="text-xs text-muted-foreground py-8 text-center">
                Cargá tu primera marca para visualizar la distribución por rubro.
              </p>
            ) : (
              <div className="grid sm:grid-cols-[152px_1fr] items-center gap-5">
                <div className="relative mx-auto size-[144px]">
                  <svg viewBox="0 0 140 140" className="size-full -rotate-90">
                    <circle
                      cx="70"
                      cy="70"
                      r={radius}
                      fill="transparent"
                      stroke="var(--donut-track)"
                      strokeWidth="20"
                    />
                    {metrics.sectorBreakdown.map((seg) => {
                      const ratio = seg.count / Math.max(metrics.totalBrands, 1);
                      const dash = ratio * circumference;
                      const offset = runningOffset;
                      runningOffset += dash;
                      return (
                        <circle
                          key={seg.name}
                          cx="70"
                          cy="70"
                          r={radius}
                          fill="transparent"
                          stroke={seg.color}
                          strokeWidth="20"
                          strokeDasharray={`${dash} ${circumference - dash}`}
                          strokeDashoffset={-offset}
                        />
                      );
                    })}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-2xl font-bold text-foreground tabular-nums leading-none">
                      {metrics.sectorBreakdown[0]?.pct ?? 0}%
                    </span>
                    <span className="text-[11px] text-muted-foreground mt-1">
                      Total ({metrics.totalBrands})
                    </span>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {metrics.sectorBreakdown.map((seg) => (
                    <button
                      key={seg.name}
                      type="button"
                      onClick={() => navigate('/marcas')}
                      className="w-full flex items-center justify-between gap-2 text-left hover:bg-secondary/60 px-2 py-1 rounded-md transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="size-3 rounded-[4px] shrink-0"
                          style={{ backgroundColor: seg.color }}
                        />
                        <span className="text-[13px] font-medium text-foreground/90 truncate">
                          {seg.name}
                        </span>
                      </div>
                      <span className="text-[13px] font-bold text-foreground tabular-nums shrink-0">
                        {seg.pct}%
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Próximas reuniones */}
          <div className="panel flex-1 flex flex-col">
            <div className="px-6 py-4 border-b border-border flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CalendarDays size={18} className="text-primary" />
                <h2 className="text-base font-bold text-foreground">Próximas reuniones</h2>
              </div>
              <button
                type="button"
                onClick={() => navigate('/calendario')}
                className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
              >
                Ver calendario
                <ArrowRight size={13} />
              </button>
            </div>

            <div className="p-4 flex-1">
              {upcomingMeetings.length === 0 ? (
                <Empty title="Agenda despejada">
                  <span>No hay próximas reuniones pendientes.</span>
                </Empty>
              ) : (
                <div className="space-y-2.5">
                  {upcomingMeetings.map((r) => {
                    const dt = r.starts_at ? new Date(r.starts_at) : null;
                    const valid = dt && !Number.isNaN(dt.getTime());
                    const weekday = valid
                      ? dt.toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', '')
                      : '—';
                    const day = valid ? dt.getDate() : '--';
                    const monthShort = valid
                      ? dt.toLocaleDateString('es-AR', { month: 'short' }).replace('.', '')
                      : '';
                    const timeStr = valid
                      ? dt.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
                      : '';
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => navigate('/calendario')}
                        className="w-full text-left p-3 rounded-xl bg-secondary/45 border border-border hover:border-primary/45 transition-colors flex items-center gap-3.5"
                      >
                        <div className="w-13 py-1.5 rounded-lg bg-primary/12 border border-primary/25 text-center shrink-0">
                          <p className="text-[10px] capitalize text-muted-foreground">{weekday}</p>
                          <p className="text-lg font-bold text-primary leading-tight tabular-nums">
                            {day}
                          </p>
                          <p className="text-[10px] text-muted-foreground capitalize">{monthShort}</p>
                        </div>
                        <div className="min-w-0 flex-1 pl-1">
                          <p className="text-sm font-semibold text-foreground truncate">{r.title}</p>
                          <p className="text-xs text-muted-foreground truncate mt-0.5">
                            {r.location || r.description || dateLabel(r.starts_at, true)}
                          </p>
                        </div>
                        {timeStr && (
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground shrink-0 tabular-nums">
                            <Clock size={13} />
                            <span>{timeStr} hs</span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Bottom Growth CTA Banner */}
      <section className="panel-brand relative overflow-hidden px-6 py-5 sm:px-8 flex flex-wrap items-center justify-between gap-4">
        <svg
          className="pointer-events-none absolute inset-0 w-full h-full opacity-65"
          viewBox="0 0 1000 120"
          fill="none"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d="M0 95 C 240 45, 520 115, 780 60 C 890 38, 955 24, 1000 15"
            stroke="#8B5CF6"
            strokeOpacity="0.35"
            strokeWidth="1.5"
          />
          <path
            d="M120 115 C 360 65, 620 120, 880 72 C 940 60, 975 50, 1000 42"
            stroke="#3B82F6"
            strokeOpacity="0.24"
            strokeWidth="1"
          />
        </svg>
        <div className="relative flex items-center gap-4">
          <div className="size-11 rounded-xl bg-primary/15 border border-primary/35 flex items-center justify-center text-primary shrink-0">
            <TrendingUp size={22} />
          </div>
          <div>
            <h2 className="text-lg sm:text-xl font-bold text-foreground">Hacé crecer tu negocio</h2>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
              Con BELIRA, todo tu ecosistema en un solo lugar.
            </p>
          </div>
        </div>
        <Button onClick={() => navigate('/oportunidades')} className="relative rounded-full px-6 py-2.5">
          Potenciá tu negocio
          <ArrowRight size={16} />
        </Button>
      </section>

      {/* Preserved Commercial & Formato Operational Modules */}
      <section className="space-y-4 pt-2">
        <div className="flex items-center justify-between">
          <p className="eyebrow">Resumen operativo · Formato y Ventas</p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {secondaryKpis.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => navigate(item.to)}
              className="panel px-4 py-3 text-left hover:border-primary/40 transition-colors flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-muted-foreground truncate">{item.label}</p>
                <p className="text-lg font-bold text-foreground tabular-nums mt-0.5">{item.value}</p>
              </div>
              <ArrowRight size={14} className="text-muted-foreground shrink-0" />
            </button>
          ))}
        </div>

        <div className="grid lg:grid-cols-3 gap-5">
          <div className="panel p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-semibold text-foreground">Embudo de Formato</h2>
                <p className="text-xs text-muted-foreground mt-0.5">Marcas por etapa</p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/marcas')}
                className="text-xs text-primary font-semibold hover:underline"
              >
                Ver marcas
              </button>
            </div>
            <div className="space-y-3">
              {metrics.brandStageCounts.map((s, i) => (
                <div key={s.name} className="grid grid-cols-[1fr_90px_30px] items-center gap-2">
                  <span className="text-xs truncate text-foreground/90" title={s.name}>
                    {s.name}
                  </span>
                  <progress
                    className={`crm-progress tone-${i % 3}`}
                    max={Math.max(metrics.totalBrands, 1)}
                    value={s.total}
                  />
                  <span className="text-xs font-semibold text-right tabular-nums">{s.total}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="panel p-5">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-semibold text-foreground">Embudo de Ventas</h2>
                <p className="text-xs text-muted-foreground mt-0.5">Inversores por estado</p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/leads')}
                className="text-xs text-primary font-semibold hover:underline"
              >
                Ver contactos
              </button>
            </div>
            <div className="space-y-3">
              {metrics.investorStageCounts.map((s, i) => (
                <div key={s.name} className="grid grid-cols-[1fr_90px_30px] items-center gap-2">
                  <span className="text-xs truncate text-foreground/90" title={s.name}>
                    {s.name}
                  </span>
                  <progress
                    className={`crm-progress tone-${(i + 1) % 3}`}
                    max={Math.max(metrics.totalInvestors, 1)}
                    value={s.total}
                  />
                  <span className="text-xs font-semibold text-right tabular-nums">{s.total}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="panel flex flex-col">
            <div className="p-5 border-b border-border flex items-center justify-between">
              <div>
                <h2 className="font-semibold text-foreground">Tareas y seguimientos</h2>
                <p className="text-xs text-muted-foreground mt-0.5">Pendientes del equipo</p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/mis-tareas')}
                className="text-xs text-primary font-semibold hover:underline"
              >
                Ver cola
              </button>
            </div>
            {pendingTasks.length === 0 ? (
              <Empty title="Todo al día">
                <span>No hay tareas pendientes.</span>
              </Empty>
            ) : (
              <div className="divide-y divide-border">
                {pendingTasks.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => navigate('/mis-tareas')}
                    className="w-full text-left px-5 py-3.5 flex gap-3 items-center hover:bg-secondary/50"
                  >
                    <ListTodo className="text-primary shrink-0" size={17} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold truncate text-foreground">{r.title}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        Vence: {dateLabel(r.due_at, true)} · {r.priority}
                      </p>
                    </div>
                    <Status value={r.status} />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {create && <EditorModal table={create} open onClose={() => setCreate(null)} />}
    </div>
  );
}
