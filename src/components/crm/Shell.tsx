import { useState, useEffect, useMemo, useRef, type ReactNode } from 'react';
import {
  BarChart3,
  Bell,
  CalendarDays,
  Camera,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Home,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings2,
  Sun,
  Tag,
  UserCog,
  UsersRound,
  X,
} from 'lucide-react';
import { signOutCrm } from '../../lib/firebase';
import { useCrm } from '../../lib/crm/CrmContext';
import { dateLabel } from '../../lib/crm/model';
import { useTheme } from '../../lib/theme';
import { BeliraLogo } from './BrandIcons';
import { Button } from './Common';
import { FloatingInboxBubble } from './FloatingInboxBubble';
import { ProfilePhotoModal, UserAvatar } from './ProfilePhotoModal';

interface NavSubItem {
  path: string;
  name: string;
}

interface NavItem {
  id: string;
  path: string;
  name: string;
  icon: typeof Home;
  matchPaths?: string[];
  subItems?: NavSubItem[];
}

const navItems: NavItem[] = [
  {
    id: 'inicio',
    path: '/dashboard',
    name: 'Inicio',
    icon: Home,
    matchPaths: ['/dashboard', '/'],
  },
  {
    id: 'marcas',
    path: '/marcas',
    name: 'Marcas',
    icon: Tag,
    matchPaths: ['/marcas'],
  },
  {
    id: 'contactos',
    path: '/leads',
    name: 'Contactos',
    icon: UsersRound,
    matchPaths: ['/leads', '/inversores', '/oportunidades'],
    subItems: [
      { path: '/leads', name: 'Contactos y Leads' },
      { path: '/inversores', name: 'Inversores' },
      { path: '/oportunidades', name: 'Negocios · Pipeline' },
    ],
  },
  {
    id: 'conversaciones',
    path: '/comunicaciones',
    name: 'Conversaciones',
    icon: MessageCircle,
    matchPaths: ['/comunicaciones'],
  },
  {
    id: 'mails',
    path: '/mails',
    name: 'Mails',
    icon: Mail,
    matchPaths: ['/mails', '/canales'],
    subItems: [
      { path: '/mails', name: 'Mails (Gmail)' },
      { path: '/canales', name: 'Todos los canales' },
    ],
  },
  {
    id: 'tareas',
    path: '/mis-tareas',
    name: 'Tareas',
    icon: CheckSquare,
    matchPaths: ['/mis-tareas', '/tareas'],
    subItems: [
      { path: '/mis-tareas', name: 'Cola de tareas' },
      { path: '/tareas', name: 'Tareas generales' },
    ],
  },
  {
    id: 'calendario',
    path: '/calendario',
    name: 'Calendario',
    icon: CalendarDays,
    matchPaths: ['/calendario'],
  },
  {
    id: 'reportes',
    path: '/reportes',
    name: 'Reportes',
    icon: BarChart3,
    matchPaths: ['/reportes', '/panel-comercial', '/actividad'],
    subItems: [
      { path: '/reportes', name: 'Reportes y exportación' },
      { path: '/panel-comercial', name: 'Dashboard comercial' },
      { path: '/actividad', name: 'Historial de actividad' },
    ],
  },
  {
    id: 'configuracion',
    path: '/configuracion',
    name: 'Configuración',
    icon: Settings2,
    matchPaths: ['/configuracion'],
  },
];

export function CrmShell({ children }: { children: ReactNode }) {
  const { theme, toggleTheme } = useTheme();
  const {
    access,
    data,
    path,
    navigate,
    gmailToken,
    connectGmail,
    authorName,
    myAvatarUrl,
    unreadCounts,
    liveFeedItems,
    openBubbleItem,
  } = useCrm();
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [notifications, setNotifications] = useState(false);
  const [profileMenu, setProfileMenu] = useState(false);
  const [photoModalOpen, setPhotoModalOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);

  const searchBoxRef = useRef<HTMLDivElement>(null);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim().toLowerCase()), 200);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setMobile(false);
    setSearch('');
    setSearchOpen(false);
    setNotifications(false);
    setProfileMenu(false);
  }, [path]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (searchBoxRef.current && !searchBoxRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (notificationsRef.current && !notificationsRef.current.contains(target)) {
        setNotifications(false);
      }
      if (profileMenuRef.current && !profileMenuRef.current.contains(target)) {
        setProfileMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSearchOpen(false);
        setNotifications(false);
        setProfileMenu(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const displayUserName = authorName(access.uid);
  const roleLabel = access.isOwner
    ? 'Propietaria'
    : access.role === 'admin'
      ? 'Administrador'
      : 'Invitado';

  const matchingBrands = useMemo(() => {
    if (term.length < 2) return [];
    return data.brands
      .filter(
        (b) =>
          (b.name ?? '').toLowerCase().includes(term) ||
          (b.sector ?? '').toLowerCase().includes(term) ||
          (b.province ?? '').toLowerCase().includes(term) ||
          String(b.details?.owner ?? '').toLowerCase().includes(term) ||
          String(b.details?.prospected_by ?? '').toLowerCase().includes(term) ||
          String(b.details?.phone ?? '').toLowerCase().includes(term) ||
          String(b.details?.email ?? '').toLowerCase().includes(term) ||
          String(b.details?.instagram ?? '').toLowerCase().includes(term) ||
          String(b.details?.contact_status ?? '').toLowerCase().includes(term),
      )
      .slice(0, 6);
  }, [data.brands, term]);

  const matchingInvestors = useMemo(() => {
    if (term.length < 2) return [];
    return data.investors
      .filter(
        (i) =>
          (i.name ?? '').toLowerCase().includes(term) ||
          (i.city ?? '').toLowerCase().includes(term) ||
          (i.province ?? '').toLowerCase().includes(term) ||
          String(i.details?.email ?? '').toLowerCase().includes(term) ||
          String(i.details?.phone ?? '').toLowerCase().includes(term) ||
          String(i.details?.whatsapp ?? '').toLowerCase().includes(term),
      )
      .slice(0, 6);
  }, [data.investors, term]);

  const matchingContacts = useMemo(() => {
    if (term.length < 2) return [];
    return data.contacts
      .filter(
        (c) =>
          (c.name ?? '').toLowerCase().includes(term) ||
          (c.email ?? '').toLowerCase().includes(term) ||
          (c.phone ?? '').toLowerCase().includes(term),
      )
      .slice(0, 5);
  }, [data.contacts, term]);

  const dueReminders = useMemo(() => {
    const nowIso = new Date().toISOString();
    return data.tasks.filter((t) => {
      if (t.status === 'Completada') return false;
      const trigger = t.remind_at || t.due_at;
      return Boolean(trigger && trigger <= nowIso);
    });
  }, [data.tasks]);

  const hasResults =
    matchingBrands.length > 0 || matchingInvestors.length > 0 || matchingContacts.length > 0;

  const conversationsUnread =
    unreadCounts.email + unreadCounts.whatsapp + unreadCounts.instagram;
  const totalNotifications = dueReminders.length + unreadCounts.total;

  function isItemActive(item: NavItem): boolean {
    if (path === item.path) return true;
    return Boolean(
      item.matchPaths?.some((p) => (p === '/' ? path === '/' : path === p || path.startsWith(`${p}/`))),
    );
  }

  return (
    <>
      <aside className={`crm-sidebar ${collapsed ? 'collapsed' : ''} ${mobile ? 'mobile-open' : ''}`}>
        {/* Sweeping blue-violet aurora wave along bottom-left edge matching BELIRA visual reference */}
        <svg
          className="pointer-events-none absolute bottom-0 left-0 w-full h-72"
          viewBox="0 0 248 280"
          fill="none"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="sidebarAuroraWave" x1="0" y1="260" x2="248" y2="120" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.65" />
              <stop offset="48%" stopColor="#8B5CF6" stopOpacity="0.52" />
              <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="sidebarAuroraFill" x1="0" y1="280" x2="248" y2="140" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#3B82F6" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d="M-10 280 C 35 205, 130 185, 248 250 L248 280 Z"
            fill="url(#sidebarAuroraFill)"
          />
          <path
            d="M-8 168 C 52 178, 128 212, 248 264"
            stroke="url(#sidebarAuroraWave)"
            strokeWidth="2.2"
          />
          <path
            d="M-8 205 C 62 214, 140 236, 232 276"
            stroke="url(#sidebarAuroraWave)"
            strokeWidth="1.2"
            strokeOpacity="0.55"
          />
        </svg>

        {/* Brand Lockup */}
        <div className="relative px-5 pt-7 pb-5 flex items-center justify-center">
          <button
            type="button"
            onClick={() => navigate('/dashboard')}
            className="focus:outline-none"
            aria-label="Ir a Inicio BELIRA"
          >
            <BeliraLogo variant={collapsed ? 'mark' : 'vertical'} />
          </button>
        </div>

        {/* 9 Primary Navigation Items */}
        <div className="relative px-3.5 py-2 flex-1 overflow-y-auto space-y-1.5">
          <nav className="space-y-1.5" aria-label="Navegación principal">
            {navItems.map((item) => {
              const active = isItemActive(item);
              const isExpanded =
                !collapsed &&
                Boolean(item.subItems?.length) &&
                (active || expandedGroup === item.id);
              const navBadge =
                item.id === 'conversaciones'
                  ? conversationsUnread
                  : item.id === 'mails'
                    ? unreadCounts.email
                    : item.id === 'calendario'
                      ? unreadCounts.calendar
                      : 0;

              return (
                <div key={item.id}>
                  <div className="relative flex items-center">
                    <button
                      type="button"
                      onClick={() => navigate(item.path)}
                      className={`crm-nav ${!collapsed && item.subItems ? 'pr-9' : ''}`}
                      data-active={active}
                      title={item.name}
                    >
                      <item.icon size={18} className="shrink-0" />
                      {!collapsed && <span className="flex-1 truncate">{item.name}</span>}
                      {!collapsed && navBadge > 0 && item.id === 'conversaciones' && (
                        <span className="unread-pill">{navBadge}</span>
                      )}
                      {!collapsed && navBadge > 0 && item.id !== 'conversaciones' && (
                        <span
                          className={`text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-full ${
                            active
                              ? 'bg-white/20 text-white'
                              : 'bg-primary/15 text-primary'
                          }`}
                        >
                          {navBadge}
                        </span>
                      )}
                    </button>
                    {!collapsed && item.subItems && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGroup((prev) => (prev === item.id ? null : item.id))
                        }
                        className={`absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded transition-colors ${
                          active
                            ? 'text-white/80 hover:text-white'
                            : 'text-sidebar-muted hover:text-sidebar-foreground'
                        }`}
                        aria-label={`Desplegar subsecciones de ${item.name}`}
                      >
                        <ChevronDown
                          size={14}
                          className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                        />
                      </button>
                    )}
                  </div>

                  {isExpanded && item.subItems && (
                    <div className="mt-1 mb-1.5 space-y-0.5">
                      {item.subItems.map((sub) => (
                        <button
                          key={sub.path}
                          type="button"
                          onClick={() => navigate(sub.path)}
                          className="crm-subnav"
                          data-active={path === sub.path}
                        >
                          <span className="size-1 rounded-full bg-current opacity-60 shrink-0" />
                          <span className="truncate">{sub.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Bottom User Profile & Account Configuration */}
        <div className="relative px-4 pt-3 pb-4 space-y-2.5">
          {!collapsed ? (
            <div className="flex items-center gap-3 px-1 py-1">
              <button
                type="button"
                onClick={() => setPhotoModalOpen(true)}
                title="Cargar o editar foto de perfil"
                aria-label="Cargar o editar foto de perfil"
                className="group relative shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-primary/60"
              >
                <UserAvatar
                  name={displayUserName}
                  avatarUrl={myAvatarUrl}
                  sizeClass="size-11"
                  textClass="text-xs"
                  showOnline
                  showEditPencil
                />
                <span className="pointer-events-none absolute inset-0 rounded-full bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                  <Camera size={14} className="text-white" />
                </span>
              </button>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-sidebar-foreground truncate">{displayUserName}</p>
                <p className="text-[11.5px] text-sidebar-muted truncate">{roleLabel}</p>
              </div>
            </div>
          ) : (
            <div className="flex justify-center py-1">
              <button
                type="button"
                onClick={() => setPhotoModalOpen(true)}
                title={`${displayUserName} · ${roleLabel} (Clic para editar foto)`}
                aria-label="Cargar o editar foto de perfil"
                className="group relative rounded-full focus:outline-none focus:ring-2 focus:ring-primary/60"
              >
                <UserAvatar
                  name={displayUserName}
                  avatarUrl={myAvatarUrl}
                  sizeClass="size-9"
                  textClass="text-xs"
                  showOnline
                  onlineDotClass="size-2"
                  showEditPencil
                />
                <span className="pointer-events-none absolute inset-0 rounded-full bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                  <Camera size={12} className="text-white" />
                </span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => navigate('/configuracion')}
            className="crm-nav text-xs !py-2 !px-2.5"
            data-active={path === '/configuracion'}
            title="Configuración de cuenta"
          >
            <UserCog size={16} className="shrink-0" />
            {!collapsed && <span className="truncate">Configuración de cuenta</span>}
          </button>

          <div className="flex items-center gap-1 pt-1 border-t border-border">
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="crm-nav hidden md:flex text-[11.5px] !py-1.5 !px-2.5"
              title={collapsed ? 'Expandir menú' : 'Contraer menú'}
            >
              {collapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
              {!collapsed && <span>Contraer</span>}
            </button>

            <button
              type="button"
              onClick={() => void signOutCrm()}
              className="crm-nav text-[11.5px] !py-1.5 !px-2.5"
              title="Cerrar sesión"
            >
              <LogOut size={14} className="shrink-0" />
              {!collapsed && <span>Salir</span>}
            </button>
          </div>
        </div>
      </aside>

      {mobile && (
        <div
          className="fixed inset-0 z-30 md:hidden backdrop-blur-xs"
          style={{ backgroundColor: 'var(--overlay)' }}
          onClick={() => setMobile(false)}
        />
      )}

      <div className={`crm-main ${collapsed ? 'collapsed' : ''}`}>
        <header className="crm-header sticky top-0 z-20">
          <div className="flex items-center gap-3 flex-1 max-w-xl relative">
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden shrink-0"
              aria-label="Abrir menú"
              onClick={() => setMobile(true)}
            >
              <Menu size={20} />
            </Button>

            <div ref={searchBoxRef} className="relative flex-1">
              <Search
                size={16}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sky-400"
              />
              <input
                type="search"
                className="w-full h-10 rounded-full border border-border bg-card pl-10 pr-9 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary/70 focus:ring-2 focus:ring-primary/20 transition-all"
                placeholder="Buscar en BELIRA..."
                aria-label="Buscador general"
                value={search}
                onFocus={() => setSearchOpen(true)}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setSearchOpen(true);
                }}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setSearchOpen(false);
                  }}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X size={15} />
                </button>
              )}

              {searchOpen && term.length >= 2 && (
                <div className="panel absolute left-0 right-0 top-12 z-40 p-2 max-h-96 overflow-y-auto shadow-2xl">
                  {!hasResults ? (
                    <p className="text-xs text-muted-foreground p-3 text-center">
                      Sin resultados para “{search}”.
                    </p>
                  ) : (
                    <div className="divide-y">
                      {matchingBrands.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => navigate(`/marcas/${b.id}`)}
                          className="w-full text-left px-3 py-2.5 hover:bg-secondary/70 rounded-lg flex items-center justify-between gap-2"
                        >
                          <div>
                            <p className="text-sm font-semibold text-foreground">{b.name}</p>
                            <p className="text-xs text-muted-foreground">
                              Marca · {[b.sector, b.province].filter(Boolean).join(' · ') || b.status}
                            </p>
                          </div>
                          <ChevronRight size={15} className="text-muted-foreground" />
                        </button>
                      ))}

                      {matchingInvestors.map((inv) => (
                        <button
                          key={inv.id}
                          type="button"
                          onClick={() => navigate(`/leads/${inv.id}`)}
                          className="w-full text-left px-3 py-2.5 hover:bg-secondary/70 rounded-lg flex items-center justify-between gap-2"
                        >
                          <div>
                            <p className="text-sm font-semibold text-foreground">{inv.name}</p>
                            <p className="text-xs text-muted-foreground">
                              Contacto / Lead ·{' '}
                              {[inv.city, inv.province].filter(Boolean).join(' · ') || inv.status}
                            </p>
                          </div>
                          <ChevronRight size={15} className="text-muted-foreground" />
                        </button>
                      ))}

                      {matchingContacts.map((c) => {
                        const target = c.brand_id
                          ? `/marcas/${c.brand_id}`
                          : c.investor_id
                            ? `/leads/${c.investor_id}`
                            : '/dashboard';
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => navigate(target)}
                            className="w-full text-left px-3 py-2.5 hover:bg-secondary/70 rounded-lg flex items-center justify-between gap-2"
                          >
                            <div>
                              <p className="text-sm font-semibold text-foreground">{c.name}</p>
                              <p className="text-xs text-muted-foreground">
                                Contacto · {[c.position, c.email, c.phone].filter(Boolean).join(' · ')}
                              </p>
                            </div>
                            <ChevronRight size={15} className="text-muted-foreground" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!gmailToken) void connectGmail();
                else navigate('/mails');
              }}
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold transition-colors whitespace-nowrap ${
                gmailToken
                  ? 'border-primary/40 bg-primary/12 text-primary hover:bg-primary/20'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground hover:border-primary/40'
              }`}
              title={
                gmailToken
                  ? 'Gmail y Google Calendar sincronizados automáticamente en vivo'
                  : 'Activar lectura en vivo de tu Google (Gmail y Calendar) en esta sesión'
              }
            >
              <Mail size={14} className={gmailToken ? 'text-primary' : 'text-muted-foreground'} />
              <span>{gmailToken ? 'Google en vivo' : 'Activar Google'}</span>
            </button>

            {/* Theme Toggle (Oscuro / Claro) */}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
              title={theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
              className="size-10 rounded-full border border-border bg-card hover:border-primary/50 text-foreground flex items-center justify-center transition-colors shrink-0"
            >
              {theme === 'dark' ? (
                <Sun size={17} className="text-primary" />
              ) : (
                <Moon size={17} className="text-primary" />
              )}
            </button>

            {/* Notification Bell with Red Unread Counter Badge */}
            <div ref={notificationsRef} className="relative">
              <button
                type="button"
                aria-label="Notificaciones y recordatorios"
                title="Notificaciones"
                onClick={() => {
                  setProfileMenu(false);
                  setNotifications((v) => !v);
                }}
                className="relative size-10 rounded-full border border-border bg-card hover:border-primary/50 text-foreground flex items-center justify-center transition-colors"
              >
                <Bell size={18} />
                {totalNotifications > 0 && (
                  <span className="unread-pill absolute -top-1 -right-1 ring-2 ring-background">
                    {totalNotifications}
                  </span>
                )}
              </button>

              {notifications && (
                <div className="panel absolute right-0 top-12 w-80 z-40 p-3.5 shadow-2xl space-y-3">
                  <div>
                    <div className="flex items-center justify-between pb-2 mb-2 border-b">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Canales y Calendar ({unreadCounts.total} sin leer)
                      </span>
                      <button
                        type="button"
                        className="text-xs text-primary font-semibold hover:underline"
                        onClick={() => {
                          setNotifications(false);
                          openBubbleItem();
                        }}
                      >
                        Abrir bandeja
                      </button>
                    </div>
                    {unreadCounts.total === 0 ? (
                      <p className="text-xs text-muted-foreground py-2 text-center">
                        Sin mensajes nuevos sin leer.
                      </p>
                    ) : (
                      <div className="divide-y max-h-48 overflow-y-auto">
                        {liveFeedItems
                          .filter((i) => i.unread)
                          .slice(0, 6)
                          .map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setNotifications(false);
                                openBubbleItem(item.id);
                              }}
                              className="w-full text-left py-2 hover:bg-secondary/70 px-2 rounded-lg"
                            >
                              <p className="text-xs font-semibold text-foreground truncate">{item.title}</p>
                              <p className="text-[11px] text-muted-foreground truncate">
                                {item.subtitle} · {dateLabel(item.occurredAt, true)}
                              </p>
                            </button>
                          ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between pb-2 mb-2 border-b">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Recordatorios de tareas ({dueReminders.length})
                      </span>
                      <button
                        type="button"
                        className="text-xs text-primary font-semibold hover:underline"
                        onClick={() => navigate('/mis-tareas')}
                      >
                        Ver tareas
                      </button>
                    </div>
                    {dueReminders.length === 0 ? (
                      <p className="text-xs text-muted-foreground py-2 text-center">
                        No tenés recordatorios vencidos.
                      </p>
                    ) : (
                      <div className="divide-y max-h-40 overflow-y-auto">
                        {dueReminders.slice(0, 6).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => navigate('/mis-tareas')}
                            className="w-full text-left py-2 hover:bg-secondary/70 px-2 rounded-lg"
                          >
                            <p className="text-xs font-semibold text-foreground">{t.title}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {dateLabel(t.remind_at || t.due_at, true)} · {t.priority}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Top-Right Profile Avatar Dropdown */}
            <div ref={profileMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifications(false);
                  setProfileMenu((v) => !v);
                }}
                aria-label="Menú de usuario"
                className="relative flex items-center gap-1.5 rounded-full p-0.5 pr-2 border border-border bg-card hover:border-primary/50 transition-colors"
              >
                <UserAvatar
                  name={displayUserName}
                  avatarUrl={myAvatarUrl}
                  sizeClass="size-9"
                  textClass="text-xs"
                  showOnline
                  showEditPencil
                />
                <ChevronDown size={14} className="text-muted-foreground hidden sm:block" />
              </button>

              {profileMenu && (
                <div className="panel absolute right-0 top-12 w-64 z-40 p-2 shadow-2xl space-y-1">
                  <div className="px-3 py-2 border-b mb-1 flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenu(false);
                        setPhotoModalOpen(true);
                      }}
                      title="Cargar o editar foto de perfil"
                      aria-label="Cargar o editar foto de perfil"
                      className="group relative shrink-0 rounded-full"
                    >
                      <UserAvatar
                        name={displayUserName}
                        avatarUrl={myAvatarUrl}
                        sizeClass="size-10"
                        textClass="text-xs"
                        showEditPencil
                      />
                      <span className="pointer-events-none absolute inset-0 rounded-full bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                        <Camera size={13} className="text-white" />
                      </span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-foreground truncate">{displayUserName}</p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {roleLabel} · {access.email}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenu(false);
                      setPhotoModalOpen(true);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-foreground hover:bg-secondary/70 flex items-center gap-2"
                  >
                    <Camera size={14} className="text-primary" />
                    {myAvatarUrl ? 'Editar foto de perfil' : 'Cargar foto de perfil'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      toggleTheme();
                      setProfileMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-foreground hover:bg-secondary/70 flex items-center gap-2"
                  >
                    {theme === 'dark' ? (
                      <Sun size={14} className="text-primary" />
                    ) : (
                      <Moon size={14} className="text-primary" />
                    )}
                    {theme === 'dark' ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/configuracion')}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-foreground hover:bg-secondary/70 flex items-center gap-2"
                  >
                    <UserCog size={14} className="text-primary" />
                    Configuración de cuenta
                  </button>
                  <button
                    type="button"
                    onClick={() => void signOutCrm()}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/70 flex items-center gap-2"
                  >
                    <LogOut size={14} />
                    Cerrar sesión
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="crm-content">{children}</main>
      </div>

      <FloatingInboxBubble />
      <ProfilePhotoModal open={photoModalOpen} onClose={() => setPhotoModalOpen(false)} />
    </>
  );
}
