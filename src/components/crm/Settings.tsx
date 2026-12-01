import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Bell,
  Building2,
  CalendarClock,
  CalendarDays,
  Camera,
  CheckCircle2,
  Copy,
  Crown,
  DatabaseZap,
  Download,
  ExternalLink,
  FileCheck2,
  HardDrive,
  KeyRound,
  LoaderCircle,
  Mail,
  Moon,
  Palette,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Save,
  ShieldCheck,
  Sun,
  Trash2,
  UserPlus,
  Users,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import { GOOGLE_CALENDAR_API_CONSOLE_URL } from '../../lib/crm/calendar';
import { useCrm } from '../../lib/crm/CrmContext';
import { useTheme } from '../../lib/theme';
import {
  checkEmailChangeEligibility,
  createOrganization,
  deleteStageRecord,
  getLegacyMigrationStats,
  migrateLegacyDataToOrganization,
  prepareOwnEmailChange,
  removeAuthorizedAccount,
  removeOrganizationMember,
  rollbackPreparedEmailChange,
  saveBackupSchedule,
  saveStage,
  updateMyProfileChannels,
  updateOrganizationSettings,
  upsertAuthorizedAccount,
  upsertOrganizationMember,
  type LegacyMigrationReport,
} from '../../lib/crm/db';
import { inspectBackupZip, type BackupVerificationReport } from '../../lib/crm/files';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  DEFAULT_ORGANIZATION_ID,
  dateLabel,
  isBootstrapAdminEmail,
  membershipRoleLabels,
  organizationPlanDefaultLimits,
  organizationPlanLabels,
  type BackupFrequency,
  type CrmArea,
  type MembershipRole,
  type OrganizationPlan,
  type OrganizationStatus,
  type RecordData,
  type UserRole,
} from '../../lib/crm/model';
import {
  canChangePasswordDirectly,
  changeMyPassword,
  hasGoogleAuthProvider,
  linkMyPassword,
  provisionUserEmailPassword,
  reauthenticateForEmailChange,
  requestVerifyBeforeUpdateEmail,
  sendUserPasswordReset,
} from '../../lib/firebase';
import { InstagramBrandIcon, WhatsAppBrandIcon } from './BrandIcons';
import { Button, ConfirmDialog, Modal, PageTitle } from './Common';
import { ProfilePhotoModal, UserAvatar } from './ProfilePhotoModal';

export function Settings() {
  const {
    access,
    switchOrganization,
    reloadAccess,
    data,
    gmailToken,
    connectGmail,
    calendarSyncError,
    gmailSyncError,
    syncMyCalendarSnapshot,
    refreshTables,
    myChannels,
    authorName,
    myAvatarUrl,
    serverChannelStatus,
    connectMeta,
    disconnectMeta,
    metaSetupRequired,
    notificationPrefs,
    updateNotificationPrefs,
    desktopPermission,
    requestDesktopPermission,
    navigate,
    backupBusy,
    backupSchedule,
    scheduledBackupDue,
    runFullBackupExport,
  } = useCrm();

  const { theme, setTheme } = useTheme();
  const [photoModalOpen, setPhotoModalOpen] = useState(false);

  const [displayName, setDisplayName] = useState(authorName(access.uid));
  const [defaultArea, setDefaultArea] = useState<CrmArea>(myChannels.defaultArea);
  const [whatsappNumber, setWhatsappNumber] = useState(myChannels.whatsapp);
  const [instagramHandle, setInstagramHandle] = useState(myChannels.instagram);
  const [profileBusy, setProfileBusy] = useState(false);

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  const [newEmail, setNewEmail] = useState('');
  const [emailCurrentPw, setEmailCurrentPw] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState('');

  useEffect(() => {
    setDisplayName(authorName(access.uid));
    setDefaultArea(myChannels.defaultArea);
    setWhatsappNumber(myChannels.whatsapp);
    setInstagramHandle(myChannels.instagram);
  }, [access.uid, authorName, myChannels]);

  const [accountModal, setAccountModal] = useState<RecordData | null | false>(false);
  const [removingAccount, setRemovingAccount] = useState<RecordData | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);

  const [stageKind, setStageKind] = useState<'brand' | 'investor' | 'opportunity'>('brand');
  const [stageModal, setStageModal] = useState<RecordData | null | false>(false);
  const [removingStage, setRemovingStage] = useState<RecordData | null>(null);
  const [stageBusy, setStageBusy] = useState(false);

  const [includeAttachments, setIncludeAttachments] = useState(true);
  const [includeDocuments, setIncludeDocuments] = useState(true);
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [schedFrequency, setSchedFrequency] = useState<BackupFrequency>('weekly');
  const [schedHourUtc, setSchedHourUtc] = useState(12);
  const [schedDayOfWeek, setSchedDayOfWeek] = useState(1);
  const [schedDayOfMonth, setSchedDayOfMonth] = useState(1);
  const [schedIncludeAtt, setSchedIncludeAtt] = useState(true);
  const [schedIncludeDocs, setSchedIncludeDocs] = useState(true);
  const [schedAutoDownload, setSchedAutoDownload] = useState(true);
  const [schedRetentionDays, setSchedRetentionDays] = useState(90);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [verifyingZip, setVerifyingZip] = useState(false);
  const [zipReport, setZipReport] = useState<BackupVerificationReport | null>(null);

  const activeOrgDoc = data.organizations.find((o) => o.id === access.organizationId);
  const [orgName, setOrgName] = useState(access.organizationName);
  const [orgSector, setOrgSector] = useState(String(activeOrgDoc?.sector ?? ''));
  const [orgPlan, setOrgPlan] = useState<OrganizationPlan>(access.organizationPlan);
  const [orgStatus, setOrgStatus] = useState<OrganizationStatus>(
    activeOrgDoc?.status === 'suspended' ? 'suspended' : 'active',
  );
  const [orgTimezone, setOrgTimezone] = useState(
    String(activeOrgDoc?.timezone ?? 'America/Argentina/Buenos_Aires'),
  );
  const [orgMaxUsers, setOrgMaxUsers] = useState<number>(
    Number(activeOrgDoc?.max_users ?? organizationPlanDefaultLimits[access.organizationPlan]),
  );
  const [orgBusy, setOrgBusy] = useState(false);
  const [newOrgModalOpen, setNewOrgModalOpen] = useState(false);
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgSector, setNewOrgSector] = useState('');
  const [newOrgPlan, setNewOrgPlan] = useState<OrganizationPlan>('pro');
  const [newOrgTimezone, setNewOrgTimezone] = useState('America/Argentina/Buenos_Aires');
  const [memberModal, setMemberModal] = useState<RecordData | null | false>(false);
  const [removingMember, setRemovingMember] = useState<RecordData | null>(null);
  const [memberBusy, setMemberBusy] = useState(false);
  const [migrationStats, setMigrationStats] = useState<LegacyMigrationReport | null>(null);
  const [scanningMigration, setScanningMigration] = useState(false);
  const [runningMigration, setRunningMigration] = useState(false);
  const [migrationProgress, setMigrationProgress] = useState('');

  useEffect(() => {
    const docOrg = data.organizations.find((o) => o.id === access.organizationId);
    const summaryOrg = access.organizations.find((o) => o.id === access.organizationId);
    setOrgName(String(docOrg?.name ?? summaryOrg?.name ?? access.organizationName));
    setOrgSector(String(docOrg?.sector ?? summaryOrg?.sector ?? ''));
    const nextPlan = (docOrg?.plan ?? summaryOrg?.plan ?? access.organizationPlan) as OrganizationPlan;
    setOrgPlan(nextPlan);
    setOrgStatus(docOrg?.status === 'suspended' ? 'suspended' : 'active');
    setOrgTimezone(String(docOrg?.timezone ?? summaryOrg?.timezone ?? 'America/Argentina/Buenos_Aires'));
    setOrgMaxUsers(
      Number(docOrg?.max_users ?? summaryOrg?.maxUsers ?? organizationPlanDefaultLimits[nextPlan]),
    );
  }, [access.organizationId, access.organizationName, access.organizationPlan, access.organizations, data.organizations]);

  useEffect(() => {
    if (!backupSchedule) return;
    setSchedEnabled(Boolean(backupSchedule.enabled));
    setSchedFrequency(
      backupSchedule.frequency === 'daily' || backupSchedule.frequency === 'monthly'
        ? (backupSchedule.frequency as BackupFrequency)
        : 'weekly',
    );
    setSchedHourUtc(Number(backupSchedule.hour_utc ?? 12));
    setSchedDayOfWeek(Number(backupSchedule.day_of_week ?? 1));
    setSchedDayOfMonth(Number(backupSchedule.day_of_month ?? 1));
    setSchedIncludeAtt(backupSchedule.include_attachments !== false);
    setSchedIncludeDocs(backupSchedule.include_documents !== false);
    setSchedAutoDownload(backupSchedule.auto_download !== false);
    setSchedRetentionDays(Number(backupSchedule.retention_days ?? 90));
  }, [backupSchedule]);

  async function submitProfile(e: FormEvent) {
    e.preventDefault();
    setProfileBusy(true);
    try {
      await updateMyProfileChannels(access, {
        displayName,
        defaultArea,
        whatsappNumber,
        instagramHandle,
      });
      await refreshTables(['profiles']);
      toast.success('Perfil y canales personales actualizados.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar.');
    } finally {
      setProfileBusy(false);
    }
  }

  async function submitPasswordChange(e: FormEvent) {
    e.preventDefault();
    setPwBusy(true);
    try {
      await changeMyPassword(currentPw, newPw);
      setCurrentPw('');
      setNewPw('');
      toast.success('Tu contraseña se actualizó correctamente.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setPwBusy(false);
    }
  }

  async function submitLinkPassword(e: FormEvent) {
    e.preventDefault();
    setPwBusy(true);
    try {
      await linkMyPassword(newPw);
      setNewPw('');
      toast.success('Contraseña vinculada. Ya podés ingresar también con correo y contraseña.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo vincular la contraseña.');
    } finally {
      setPwBusy(false);
    }
  }

  async function submitEmailChange(e: FormEvent) {
    e.preventDefault();
    setEmailBusy(true);
    try {
      const cleanEmail = await checkEmailChangeEligibility(access, newEmail);
      await reauthenticateForEmailChange(emailCurrentPw);
      const { createdAuthDocKey } = await prepareOwnEmailChange(access, cleanEmail);
      try {
        await requestVerifyBeforeUpdateEmail(cleanEmail);
      } catch (err) {
        await rollbackPreparedEmailChange(access, createdAuthDocKey);
        throw err;
      }
      await refreshTables(['authorized_users', 'profiles', 'audit_logs']);
      setPendingVerificationEmail(cleanEmail);
      setNewEmail('');
      setEmailCurrentPw('');
      toast.success(
        `Enviamos un enlace de verificación a ${cleanEmail}. Confirmalo desde tu casilla y volvé a ingresar con tu nuevo correo.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo solicitar el cambio de correo.');
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleSendReset(email: string) {
    setAccountBusy(true);
    try {
      await sendUserPasswordReset(email);
      toast.success(`Se envió un correo a ${email} para definir o cambiar su contraseña.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo enviar el enlace.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function submitAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setAccountBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      const email = String(f.get('email') ?? '').trim().toLowerCase();
      const previousEmail = accountModal ? String(accountModal.email ?? '') : '';
      const name = String(f.get('display_name') ?? '').trim();
      const role = (String(f.get('role') ?? 'invitado') === 'admin'
        ? 'admin'
        : 'invitado') as UserRole;
      const active = f.get('active') === 'on';
      const initialPassword = String(f.get('initial_password') ?? '');
      const sendReset = f.get('send_reset_link') === 'on';

      await upsertAuthorizedAccount(access, {
        email,
        previousEmail,
        displayName: name,
        role,
        active,
      });

      let extraMessage = '';
      if (initialPassword.trim()) {
        try {
          const res = await provisionUserEmailPassword(email, initialPassword.trim());
          extraMessage =
            res === 'created'
              ? ' Se creó la contraseña inicial y se envió verificación por correo.'
              : ' El usuario ya existía; podés enviarle un enlace de cambio de contraseña.';
        } catch (err) {
          if (err instanceof Error && err.message === 'EMAIL_PASSWORD_DISABLED') {
            extraMessage =
              ' Usuario autorizado. Para usar contraseña propia además de Google, activá "Correo electrónico/contraseña" en Firebase Console.';
          } else {
            throw err;
          }
        }
      } else if (sendReset) {
        try {
          await sendUserPasswordReset(email);
          extraMessage = ' Se envió un enlace por correo para definir la contraseña.';
        } catch (err) {
          extraMessage =
            err instanceof Error ? ` (${err.message})` : ' (No se pudo enviar el enlace.)';
        }
      }

      await refreshTables(['authorized_users', 'profiles']);
      setAccountModal(false);
      toast.success(`Cuenta autorizada guardada.${extraMessage}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la cuenta.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function confirmRemoveAccount() {
    if (!removingAccount) return;
    setAccountBusy(true);
    try {
      await removeAuthorizedAccount(access, removingAccount);
      await refreshTables(['authorized_users', 'profiles']);
      setRemovingAccount(null);
      toast.success('Cuenta eliminada del acceso.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo eliminar.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function submitStage(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStageBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      await saveStage(access, stageModal ? stageModal.id : null, {
        kind: stageKind,
        name: String(f.get('name') ?? '').trim(),
        position: Number(f.get('position') ?? 0),
      });
      await refreshTables(['stages', 'brands', 'investors', 'opportunities', 'audit_logs']);
      setStageModal(false);
      toast.success('Etapa guardada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la etapa.');
    } finally {
      setStageBusy(false);
    }
  }

  async function confirmRemoveStage() {
    if (!removingStage) return;
    setStageBusy(true);
    try {
      await deleteStageRecord(access, removingStage);
      await refreshTables(['stages', 'audit_logs']);
      setRemovingStage(null);
      toast.success('Etapa eliminada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo eliminar.');
    } finally {
      setStageBusy(false);
    }
  }

  async function handleBackup() {
    try {
      const res = await runFullBackupExport({
        includeAttachments,
        includeDocuments,
        triggerMode: 'manual',
      });
      if (res) {
        toast.success(`Respaldo ZIP descargado (${res.totalRecords} registros · SHA-256 verificado).`);
      }
    } catch {
      toast.error('No se pudo generar el respaldo.');
    }
  }

  async function submitBackupSchedule(e: FormEvent) {
    e.preventDefault();
    setScheduleBusy(true);
    try {
      await saveBackupSchedule(access, {
        enabled: schedEnabled,
        frequency: schedFrequency,
        hour_utc: schedHourUtc,
        day_of_week: schedDayOfWeek,
        day_of_month: schedDayOfMonth,
        include_attachments: schedIncludeAtt,
        include_documents: schedIncludeDocs,
        auto_download: schedAutoDownload,
        retention_days: schedRetentionDays,
      });
      await refreshTables(['backup_schedules', 'audit_logs']);
      toast.success('Política de respaldo programado guardada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la política.');
    } finally {
      setScheduleBusy(false);
    }
  }

  async function handleVerifyBackupFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setVerifyingZip(true);
    try {
      const report = await inspectBackupZip(file);
      setZipReport(report);
      if (report.valid) {
        toast.success(`Respaldo íntegro: ${report.totalRecords} registros verificados.`);
      } else {
        toast.error('El archivo ZIP presenta observaciones o checksums inválidos.');
      }
    } catch {
      toast.error('No se pudo analizar el archivo de respaldo.');
    } finally {
      setVerifyingZip(false);
    }
  }

  async function submitOrgSettings(e: FormEvent) {
    e.preventDefault();
    setOrgBusy(true);
    try {
      await updateOrganizationSettings(access, access.organizationId, {
        name: orgName,
        sector: orgSector,
        plan: orgPlan,
        status: orgStatus,
        timezone: orgTimezone,
        max_users: orgMaxUsers,
      });
      await Promise.all([refreshTables(['organizations', 'audit_logs']), reloadAccess()]);
      toast.success('Configuración del espacio guardada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo actualizar el espacio.');
    } finally {
      setOrgBusy(false);
    }
  }

  async function submitCreateOrg(e: FormEvent) {
    e.preventDefault();
    if (!newOrgName.trim()) return;
    setOrgBusy(true);
    try {
      const createdId = await createOrganization(access, {
        name: newOrgName,
        sector: newOrgSector,
        plan: newOrgPlan,
        timezone: newOrgTimezone,
      });
      setNewOrgName('');
      setNewOrgSector('');
      setNewOrgPlan('pro');
      setNewOrgTimezone('America/Argentina/Buenos_Aires');
      setNewOrgModalOpen(false);
      await switchOrganization(createdId);
      toast.success('Espacio de trabajo creado y activado.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo crear el espacio.');
    } finally {
      setOrgBusy(false);
    }
  }

  async function submitOrgMember(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMemberBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      const email = String(f.get('email') ?? '').trim().toLowerCase();
      const displayNameInput = String(f.get('display_name') ?? '').trim();
      const rawRole = String(f.get('role') ?? 'invitado');
      const role: MembershipRole =
        rawRole === 'owner' || rawRole === 'admin' ? rawRole : 'invitado';
      const active = f.get('active') === 'on';

      await upsertOrganizationMember(access, {
        organizationId: access.organizationId,
        email,
        displayName: displayNameInput,
        role,
        active,
      });
      await refreshTables(['memberships', 'authorized_users', 'profiles']);
      setMemberModal(false);
      toast.success('Miembro del espacio actualizado.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar el miembro.');
    } finally {
      setMemberBusy(false);
    }
  }

  async function confirmRemoveOrgMember() {
    if (!removingMember) return;
    setMemberBusy(true);
    try {
      await removeOrganizationMember(access, removingMember);
      await refreshTables(['memberships', 'authorized_users', 'profiles']);
      setRemovingMember(null);
      toast.success('Acceso del miembro revocado en este espacio.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo quitar el miembro.');
    } finally {
      setMemberBusy(false);
    }
  }

  async function handleScanLegacyMigration() {
    setScanningMigration(true);
    try {
      const stats = await getLegacyMigrationStats(access);
      setMigrationStats(stats);
      if (stats.pending === 0) {
        toast.success('Todos los registros legacy ya están vinculados al espacio principal.');
      } else {
        toast.info(`Se detectaron ${stats.pending} registros sin organization_id listos para migrar.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo escanear los datos legacy.');
    } finally {
      setScanningMigration(false);
    }
  }

  async function handleRunLegacyMigration() {
    setRunningMigration(true);
    setMigrationProgress('Iniciando migración no destructiva...');
    try {
      const result = await migrateLegacyDataToOrganization(access, ({ collection, migrated }) => {
        setMigrationProgress(`${collection} (${migrated} registros actualizados)...`);
      });
      const stats = await getLegacyMigrationStats(access);
      setMigrationStats(stats);
      await refreshTables(['organizations', 'audit_logs']);
      toast.success(
        `Migración completada: ${result.migrated} registros etiquetados a ${DEFAULT_ORGANIZATION_ID}.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo completar la migración.');
    } finally {
      setRunningMigration(false);
      setMigrationProgress('');
    }
  }

  const orgMembers = data.memberships.filter(
    (m) => (m.organization_id || DEFAULT_ORGANIZATION_ID) === access.organizationId,
  );
  const stageList = data.stages.filter((s) => s.kind === stageKind);
  const hasPasswordProvider = canChangePasswordDirectly();
  const hasGoogleProvider = hasGoogleAuthProvider();

  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRACIÓN"
        title="Configuración"
        description="Apariencia, perfil, canales personales, gestión de usuarios y contraseñas, etapas y copias de seguridad."
      />

      {/* Apariencia y tema visual */}
      <section className="panel p-6 mb-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold flex items-center gap-2 mb-1">
              <Palette size={18} className="text-primary" />
              Apariencia de BELIRA
            </h2>
            <p className="text-xs text-muted-foreground">
              Elegí entre el tema oscuro o el tema claro. Tu preferencia se guarda automáticamente en
              este navegador.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-secondary border border-border">
            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                theme === 'dark'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Moon size={14} />
              Tema oscuro
            </button>
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-all whitespace-nowrap ${
                theme === 'light'
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <Sun size={14} />
              Tema claro
            </button>
          </div>
        </div>
      </section>

      {/* Notificaciones y alertas */}
      <section className="panel p-6 mb-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold flex items-center gap-2 mb-1">
              <Bell size={18} className="text-primary" />
              Notificaciones y alertas
            </h2>
            <p className="text-xs text-muted-foreground">
              Personalizá alertas sonoras, avisos push del navegador y categorías notificadas en tu sesión.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {desktopPermission === 'granted' ? (
              <span className="badge" data-tone="success">
                Permiso del navegador activo
              </span>
            ) : desktopPermission === 'denied' ? (
              <span className="badge" data-tone="warning">
                Bloqueado en navegador
              </span>
            ) : desktopPermission === 'unsupported' ? (
              <span className="badge">Navegador sin soporte push</span>
            ) : (
              <Button size="sm" variant="outline" onClick={() => void requestDesktopPermission()}>
                <Bell size={14} />
                Activar notificaciones de escritorio
              </Button>
            )}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3 max-w-3xl">
          <label className="flex items-start gap-3 rounded-lg border bg-secondary/35 p-3 cursor-pointer">
            <input
              type="checkbox"
              className="accent-primary size-4 mt-0.5"
              checked={notificationPrefs.soundEnabled}
              onChange={(e) => void updateNotificationPrefs({ soundEnabled: e.target.checked })}
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <Volume2 size={13} className="text-primary" />
                Sonido de alertas en vivo
              </p>
              <p className="text-[11px] text-muted-foreground">
                Reproduce un aviso sonoro suave cuando entra un mensaje, recordatorio o automatización.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-lg border bg-secondary/35 p-3 cursor-pointer">
            <input
              type="checkbox"
              className="accent-primary size-4 mt-0.5"
              checked={notificationPrefs.desktopEnabled}
              disabled={desktopPermission === 'unsupported'}
              onChange={(e) => {
                const checked = e.target.checked;
                if (checked && desktopPermission !== 'granted') {
                  void requestDesktopPermission();
                } else {
                  void updateNotificationPrefs({ desktopEnabled: checked });
                }
              }}
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold">Alertas push de escritorio</p>
              <p className="text-[11px] text-muted-foreground">
                Muestra notificaciones nativas del sistema incluso si estás en otra pestaña.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-lg border bg-secondary/35 p-3 cursor-pointer">
            <input
              type="checkbox"
              className="accent-primary size-4 mt-0.5"
              checked={notificationPrefs.notifyMessages}
              onChange={(e) => void updateNotificationPrefs({ notifyMessages: e.target.checked })}
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold">Nuevos mensajes entrantes</p>
              <p className="text-[11px] text-muted-foreground">
                Notifica mensajes nuevos de WhatsApp Business, Instagram Direct y Gmail.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-lg border bg-secondary/35 p-3 cursor-pointer">
            <input
              type="checkbox"
              className="accent-primary size-4 mt-0.5"
              checked={notificationPrefs.notifyReminders}
              onChange={(e) => void updateNotificationPrefs({ notifyReminders: e.target.checked })}
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold">Reuniones próximas y recordatorios</p>
              <p className="text-[11px] text-muted-foreground">
                Avisa hasta 25 minutos antes de reuniones agendadas en el CRM y Google Calendar.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 rounded-lg border bg-secondary/35 p-3 cursor-pointer sm:col-span-2">
            <input
              type="checkbox"
              className="accent-primary size-4 mt-0.5"
              checked={notificationPrefs.notifyAutomations}
              onChange={(e) =>
                void updateNotificationPrefs({ notifyAutomations: e.target.checked })
              }
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold">Alertas de automatizaciones comerciales</p>
              <p className="text-[11px] text-muted-foreground">
                Notifica alertas generadas por reglas automáticas (leads sin respuesta, tareas vencidas y cambios de etapa).
              </p>
            </div>
          </label>
        </div>
      </section>

      {/* Mi perfil y canales personales */}
      <section className="panel p-6 mb-5">
        <h2 className="font-semibold mb-1">Mi perfil y canales personales</h2>
        <p className="text-xs text-muted-foreground mb-4">
          Configurá tu sector habitual y tus cuentas propias de WhatsApp Business e Instagram. Tu
          correo activo es <strong>{access.email}</strong>.
        </p>

        <div className="flex flex-wrap items-center gap-4 mb-5 pb-5 border-b max-w-2xl">
          <button
            type="button"
            onClick={() => setPhotoModalOpen(true)}
            title="Cargar o editar foto de perfil"
            aria-label="Cargar o editar foto de perfil"
            className="group relative rounded-full focus:outline-none focus:ring-2 focus:ring-primary/60"
          >
            <UserAvatar
              name={displayName}
              avatarUrl={myAvatarUrl}
              sizeClass="size-16"
              textClass="text-base"
              showOnline
              onlineDotClass="size-3"
              showEditPencil
            />
            <span className="pointer-events-none absolute inset-0 rounded-full bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
              <Camera size={16} className="text-white" />
            </span>
          </button>
          <div>
            <p className="text-sm font-semibold">{displayName}</p>
            <p className="text-xs text-muted-foreground mb-2">
              {myAvatarUrl
                ? 'Podés reencuadrar, rotar, cambiar o quitar tu foto de perfil.'
                : 'Opcional: subí una foto para reemplazar tus iniciales en el CRM.'}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setPhotoModalOpen(true)}
            >
              <Camera size={14} />
              {myAvatarUrl ? 'Editar foto de perfil' : 'Cargar foto de perfil'}
            </Button>
          </div>
        </div>

        <form onSubmit={submitProfile} className="grid sm:grid-cols-2 gap-4 max-w-2xl">
          <div>
            <label className="field-label" htmlFor="my-display-name">
              Nombre visible en auditoría y notas
            </label>
            <input
              id="my-display-name"
              className="field"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="field-label" htmlFor="my-default-area">
              Sector habitual de trabajo
            </label>
            <select
              id="my-default-area"
              className="field"
              value={defaultArea}
              onChange={(e) => setDefaultArea(e.target.value as CrmArea)}
            >
              <option value="formato">Formato</option>
              <option value="ventas">Ventas</option>
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="my-whatsapp">
              Mi WhatsApp Business
            </label>
            <input
              id="my-whatsapp"
              className="field"
              value={whatsappNumber}
              onChange={(e) => setWhatsappNumber(e.target.value)}
              placeholder="+54 9 11 1234-5678"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="my-instagram">
              Mi Instagram profesional
            </label>
            <input
              id="my-instagram"
              className="field"
              value={instagramHandle}
              onChange={(e) => setInstagramHandle(e.target.value)}
              placeholder="@usuario.300"
            />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={profileBusy}>
              {profileBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
              Guardar perfil y canales
            </Button>
          </div>
        </form>
      </section>

      {/* Mi contraseña */}
      <section className="panel p-6 mb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl">
            <h2 className="font-semibold flex items-center gap-2 mb-1">
              <KeyRound size={18} className="text-primary" />
              Mi seguridad y contraseña
            </h2>
            <p className="text-xs text-muted-foreground">
              {hasPasswordProvider
                ? 'Podés actualizar tu contraseña personal en cualquier momento.'
                : 'Ingresaste con Google. También podés definir una contraseña propia solicitando un enlace seguro a tu correo (si Correo/contraseña está habilitado en Firebase).'}
            </p>
          </div>
          {!hasPasswordProvider && (
            <Button
              variant="outline"
              size="sm"
              disabled={accountBusy}
              onClick={() => void handleSendReset(access.email)}
            >
              <Mail size={15} />
              Enviarme enlace para crear contraseña
            </Button>
          )}
        </div>

        {hasPasswordProvider ? (
          <form onSubmit={submitPasswordChange} className="grid sm:grid-cols-[1fr_1fr_auto] gap-3 items-end max-w-2xl mt-4">
            <div>
              <label className="field-label" htmlFor="pw-current">
                Contraseña actual
              </label>
              <input
                id="pw-current"
                type="password"
                className="field"
                value={currentPw}
                onChange={(e) => setCurrentPw(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="field-label" htmlFor="pw-new">
                Nueva contraseña (mín. 6 caracteres)
              </label>
              <input
                id="pw-new"
                type="password"
                className="field"
                minLength={6}
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                required
              />
            </div>
            <Button type="submit" disabled={pwBusy}>
              {pwBusy ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
              Actualizar contraseña
            </Button>
          </form>
        ) : (
          <form onSubmit={submitLinkPassword} className="grid sm:grid-cols-[1fr_auto] gap-3 items-end max-w-xl mt-4">
            <div>
              <label className="field-label" htmlFor="pw-link">
                Crear / vincular contraseña para tu cuenta (mín. 6 caracteres)
              </label>
              <input
                id="pw-link"
                type="password"
                className="field"
                minLength={6}
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="Ej: tu contraseña personal"
                required
              />
            </div>
            <Button type="submit" disabled={pwBusy}>
              {pwBusy ? <LoaderCircle size={15} className="animate-spin" /> : <KeyRound size={15} />}
              Guardar contraseña
            </Button>
          </form>
        )}

        <div className="mt-6 pt-5 border-t">
          <h3 className="text-sm font-semibold flex items-center gap-2 mb-1">
            <Mail size={16} className="text-primary" />
            Cambiar mi correo electrónico
          </h3>
          <p className="text-xs text-muted-foreground max-w-2xl">
            Tu correo actual es <strong>{access.email}</strong>.{' '}
            {hasPasswordProvider && hasGoogleProvider
              ? 'Ingresá el nuevo correo y confirmá con tu contraseña actual (o dejala vacía para validar con Google).'
              : hasPasswordProvider
                ? 'Ingresá el nuevo correo y tu contraseña actual para confirmar el cambio.'
                : 'Al enviar, validaremos tu identidad con tu cuenta actual de Google y enviaremos un enlace de verificación al nuevo correo.'}{' '}
            {access.isAdmin
              ? 'El nuevo mail quedará habilitado automáticamente con tus permisos actuales.'
              : 'Si tenés rol Invitado, una cuenta administradora debe autorizar previamente tu nuevo mail.'}
          </p>

          <form
            onSubmit={submitEmailChange}
            className={`grid gap-3 items-end max-w-2xl mt-4 ${
              hasPasswordProvider ? 'sm:grid-cols-[1fr_1fr_auto]' : 'sm:grid-cols-[1fr_auto]'
            }`}
          >
            <div>
              <label className="field-label" htmlFor="new-account-email">
                Nuevo correo electrónico
              </label>
              <input
                id="new-account-email"
                type="email"
                className="field"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="nuevo@empresa.com"
                autoComplete="email"
                required
              />
            </div>

            {hasPasswordProvider && (
              <div>
                <label className="field-label" htmlFor="email-change-pw">
                  {hasGoogleProvider ? 'Contraseña actual (o vacío para Google)' : 'Contraseña actual'}
                </label>
                <input
                  id="email-change-pw"
                  type="password"
                  className="field"
                  value={emailCurrentPw}
                  onChange={(e) => setEmailCurrentPw(e.target.value)}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  required={!hasGoogleProvider}
                />
              </div>
            )}

            <Button type="submit" disabled={emailBusy}>
              {emailBusy ? <LoaderCircle size={15} className="animate-spin" /> : <Mail size={15} />}
              Cambiar mi correo
            </Button>
          </form>

          {pendingVerificationEmail && (
            <p
              role="status"
              className="text-xs text-accent-foreground bg-accent p-3 rounded-lg mt-3 border border-primary/30 max-w-2xl"
            >
              Enviamos un enlace de verificación a <strong>{pendingVerificationEmail}</strong>. Abrí
              ese correo, confirmá el enlace y volvé a iniciar sesión con tu nuevo mail (tus datos y
              permisos se conservarán).
            </p>
          )}
        </div>
      </section>

      {/* Espacios de trabajo y Multi-Tenant (SaaS) */}
      <section className="panel p-6 mb-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-semibold flex items-center gap-2 mb-1">
              <Building2 size={18} className="text-primary" />
              Espacios de trabajo y Multi-Tenant (SaaS)
            </h2>
            <p className="text-xs text-muted-foreground max-w-2xl">
              Cada empresa opera en un espacio aislado con sus propias marcas, leads, canales,
              etapas, documentos y miembros. El espacio principal{' '}
              <strong>{DEFAULT_ORGANIZATION_ID}</strong> conserva el 100% de tus datos históricos.
            </p>
          </div>
          <Button size="sm" onClick={() => setNewOrgModalOpen(true)}>
            <Plus size={15} />
            Nuevo espacio
          </Button>
        </div>

        {/* Selector rápido de espacios disponibles */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {access.organizations.map((org) => {
            const isActive = org.id === access.organizationId;
            return (
              <div
                key={org.id}
                className={`rounded-xl border p-3.5 transition-colors flex flex-col justify-between gap-3 ${
                  isActive
                    ? 'border-primary/60 bg-primary/10'
                    : 'border-border bg-secondary/30 hover:border-primary/40'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold truncate">{org.name}</p>
                    <span className="badge" data-tone={isActive ? 'primary' : ''}>
                      {isActive ? 'Activo' : organizationPlanLabels[org.plan]}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1 truncate">
                    {org.id === DEFAULT_ORGANIZATION_ID ? 'Tenant Principal' : `Slug: ${org.slug}`} ·
                    Rol: {membershipRoleLabels[org.role]}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-border/60">
                  <code className="text-[10.5px] text-muted-foreground truncate">{org.id}</code>
                  {!isActive && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void switchOrganization(org.id)}
                    >
                      <ArrowRightLeft size={13} />
                      Cambiar
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Configuración del espacio activo */}
        <div className="grid lg:grid-cols-2 gap-5 pt-4 border-t">
          <form onSubmit={submitOrgSettings} className="space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Perfil del espacio activo</h3>
              <button
                type="button"
                onClick={() => {
                  if (navigator.clipboard) {
                    void navigator.clipboard.writeText(access.organizationId).then(
                      () => toast.success('ID del espacio copiado.'),
                      () => toast.error('No se pudo copiar.'),
                    );
                  }
                }}
                className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground font-mono"
              >
                <Copy size={11} />
                {access.organizationId}
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="field-label" htmlFor="org-name">
                  Nombre de la empresa *
                </label>
                <input
                  id="org-name"
                  className="field"
                  required
                  disabled={!access.isAdmin}
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="org-sector">
                  Rubro / Industria
                </label>
                <input
                  id="org-sector"
                  className="field"
                  disabled={!access.isAdmin}
                  value={orgSector}
                  onChange={(e) => setOrgSector(e.target.value)}
                  placeholder="Franquicias, Retail..."
                />
              </div>
              <div>
                <label className="field-label" htmlFor="org-plan">
                  Plan SaaS
                </label>
                <select
                  id="org-plan"
                  className="field"
                  disabled={!access.isAdmin}
                  value={orgPlan}
                  onChange={(e) => {
                    const next = e.target.value as OrganizationPlan;
                    setOrgPlan(next);
                    setOrgMaxUsers(organizationPlanDefaultLimits[next]);
                  }}
                >
                  <option value="starter">Starter</option>
                  <option value="pro">Pro</option>
                  <option value="enterprise">Enterprise</option>
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="org-max-users">
                  Límite de usuarios
                </label>
                <input
                  id="org-max-users"
                  type="number"
                  min={1}
                  max={500}
                  className="field"
                  disabled={!access.isAdmin}
                  value={orgMaxUsers}
                  onChange={(e) => setOrgMaxUsers(Number(e.target.value))}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="org-tz">
                  Zona horaria
                </label>
                <input
                  id="org-tz"
                  className="field"
                  disabled={!access.isAdmin}
                  value={orgTimezone}
                  onChange={(e) => setOrgTimezone(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label" htmlFor="org-status">
                  Estado
                </label>
                <select
                  id="org-status"
                  className="field"
                  disabled={!access.isAdmin || access.organizationId === DEFAULT_ORGANIZATION_ID}
                  value={orgStatus}
                  onChange={(e) => setOrgStatus(e.target.value as OrganizationStatus)}
                >
                  <option value="active">Activo</option>
                  <option value="suspended">Suspendido</option>
                </select>
              </div>
            </div>

            {access.isAdmin && (
              <Button type="submit" size="sm" disabled={orgBusy}>
                {orgBusy ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}
                Guardar configuración del espacio
              </Button>
            )}
          </form>

          {/* Miembros del espacio activo */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <Users size={15} className="text-primary" />
                Miembros de {access.organizationName} ({orgMembers.length})
              </h3>
              {access.isAdmin && (
                <Button size="sm" variant="outline" onClick={() => setMemberModal(null)}>
                  <UserPlus size={14} />
                  Invitar al espacio
                </Button>
              )}
            </div>

            {orgMembers.length === 0 ? (
              <p className="text-xs text-muted-foreground rounded-lg border bg-secondary/30 p-3">
                Todavía no hay membresías listadas para este espacio.
              </p>
            ) : (
              <div className="divide-y rounded-lg border bg-secondary/20 px-3 max-h-64 overflow-y-auto">
                {orgMembers.map((m) => {
                  const isBoot =
                    isBootstrapAdminEmail(m.email) &&
                    access.organizationId === DEFAULT_ORGANIZATION_ID;
                  const roleVal = (
                    m.role === 'owner' || m.role === 'admin' ? m.role : 'invitado'
                  ) as MembershipRole;
                  return (
                    <div
                      key={m.id}
                      className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{m.display_name || m.email}</p>
                        <p className="text-[11px] text-muted-foreground truncate">{m.email}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="badge" data-tone={roleVal !== 'invitado' ? 'primary' : ''}>
                          {membershipRoleLabels[roleVal]}
                        </span>
                        <span className="badge" data-tone={m.active ? 'success' : 'warning'}>
                          {m.active ? 'Activo' : 'Suspendido'}
                        </span>
                        {access.isAdmin && !isBoot && (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Editar miembro"
                              aria-label={`Editar miembro ${m.email}`}
                              onClick={() => setMemberModal(m)}
                            >
                              <Pencil size={13} />
                            </Button>
                            {(roleVal !== 'owner' || access.isSuperAdmin) && (
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Quitar del espacio"
                                aria-label={`Quitar miembro ${m.email}`}
                                onClick={() => setRemovingMember(m)}
                              >
                                <Trash2 size={13} />
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Asistente de migración no destructiva (Etapa 7) */}
        {(access.isAdmin || access.isSuperAdmin) && (
          <div className="pt-4 border-t space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <DatabaseZap size={16} className="text-primary" />
                  Migración no destructiva de datos históricos ({DEFAULT_ORGANIZATION_ID})
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5 max-w-2xl">
                  Escaneá y etiquetá de forma segura cualquier registro antiguo sin{' '}
                  <code>organization_id</code> para vincularlo explícitamente a{' '}
                  <strong>{DEFAULT_ORGANIZATION_ID}</strong> sin modificar IDs ni borrar datos.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={scanningMigration || runningMigration}
                  onClick={() => void handleScanLegacyMigration()}
                >
                  {scanningMigration ? (
                    <LoaderCircle size={14} className="animate-spin" />
                  ) : (
                    <RefreshCw size={14} />
                  )}
                  Escanear registros
                </Button>
                {migrationStats && migrationStats.pending > 0 && (
                  <Button
                    size="sm"
                    disabled={runningMigration}
                    onClick={() => void handleRunLegacyMigration()}
                  >
                    {runningMigration ? (
                      <LoaderCircle size={14} className="animate-spin" />
                    ) : (
                      <DatabaseZap size={14} />
                    )}
                    Etiquetar {migrationStats.pending} pendientes
                  </Button>
                )}
              </div>
            </div>

            {migrationProgress && (
              <p className="text-xs text-primary font-medium">{migrationProgress}</p>
            )}

            {migrationStats && (
              <div className="rounded-lg border bg-secondary/30 p-3.5 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center gap-4">
                  <span>
                    Total escaneados: <strong>{migrationStats.total}</strong>
                  </span>
                  <span>
                    Ya etiquetados: <strong>{migrationStats.stamped}</strong>
                  </span>
                  <span>
                    Pendientes sin <code>organization_id</code>:{' '}
                    <strong className={migrationStats.pending > 0 ? 'text-primary' : ''}>
                      {migrationStats.pending}
                    </strong>
                  </span>
                </div>
                {migrationStats.byCollection.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {migrationStats.byCollection.map((st) => (
                      <span
                        key={st.collection}
                        className="badge"
                        data-tone={st.pending > 0 ? 'warning' : 'success'}
                      >
                        {st.label}: {st.stamped}/{st.total}
                        {st.pending > 0 ? ` (${st.pending} pend.)` : ''}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Administración de cuentas y contraseñas (Propietaria) */}
      <section className="panel p-6 mb-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="font-semibold flex items-center gap-2">
              <ShieldCheck size={18} className="text-primary" />
              Administración de usuarios y contraseñas ({data.authorized_users.length})
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              Como <strong>propietaria</strong> podés crear cuentas nuevas con contraseña inicial,
              modificar correos/nombres/permisos, suspender o eliminar accesos y enviar enlaces de
              cambio de contraseña a cada integrante.
            </p>
          </div>
          {access.isAdmin && (
            <Button size="sm" onClick={() => setAccountModal(null)}>
              <UserPlus size={15} />
              Agregar usuario
            </Button>
          )}
        </div>

        <div className="divide-y">
          {data.authorized_users.map((u) => {
            const isOwner = (u.email ?? '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
            const prof = data.profiles.find(
              (p) => (p.email ?? '').toLowerCase() === (u.email ?? '').toLowerCase(),
            );
            return (
              <div key={u.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <UserAvatar
                    name={prof?.display_name || u.display_name || u.email || 'Usuario'}
                    avatarUrl={prof?.avatar_url}
                    sizeClass="size-9"
                    textClass="text-xs"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold flex items-center gap-1.5">
                      {isOwner && <Crown size={14} className="text-primary shrink-0" />}
                      <span className="truncate">
                        {prof?.display_name || u.display_name || u.email}
                      </span>
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {u.email}
                      {prof?.whatsapp_number ? ` · WA: ${prof.whatsapp_number}` : ''}
                      {prof?.instagram_handle ? ` · IG: @${prof.instagram_handle}` : ''}
                      {prof?.default_area
                        ? ` · Sector: ${prof.default_area === 'ventas' ? 'Ventas' : 'Formato'}`
                        : ''}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="badge" data-tone={isOwner || u.role === 'admin' ? 'primary' : ''}>
                    {isOwner
                      ? 'Propietaria'
                      : u.role === 'admin'
                        ? 'Administrador'
                        : 'Invitado'}
                  </span>
                  <span className="badge" data-tone={u.active ? 'success' : 'warning'}>
                    {u.active ? 'Activa' : 'Suspendida'}
                  </span>
                  {access.isAdmin && u.email && (
                    <Button
                      variant="outline"
                      size="sm"
                      title="Enviar enlace para crear o cambiar contraseña"
                      disabled={accountBusy}
                      onClick={() => void handleSendReset(u.email!)}
                    >
                      <KeyRound size={14} />
                      Contraseña
                    </Button>
                  )}
                  {access.isAdmin && !isOwner && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Editar usuario"
                        aria-label={`Editar ${u.email}`}
                        onClick={() => setAccountModal(u)}
                      >
                        <Pencil size={15} />
                      </Button>
                      {!isBootstrapAdminEmail(u.email) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Eliminar usuario"
                          aria-label={`Eliminar ${u.email}`}
                          onClick={() => setRemovingAccount(u)}
                        >
                          <Trash2 size={15} />
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Etapas configurables */}
      <section className="panel p-6 mb-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="font-semibold">Etapas configurables</h2>
          <Button size="sm" onClick={() => setStageModal(null)}>
            <Plus size={15} />
            Nueva etapa
          </Button>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          <Button
            variant={stageKind === 'brand' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setStageKind('brand')}
          >
            Formato · Marcas
          </Button>
          <Button
            variant={stageKind === 'investor' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setStageKind('investor')}
          >
            Ventas · Inversores
          </Button>
          <Button
            variant={stageKind === 'opportunity' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setStageKind('opportunity')}
          >
            Oportunidades · Embudo
          </Button>
        </div>

        <div className="grid md:grid-cols-2 gap-x-8">
          {stageList.map((s) => (
            <div key={s.id} className="flex items-center gap-3 py-2 border-b">
              <span className="text-xs text-muted-foreground w-6">{s.position}</span>
              <span className="text-sm flex-1">{s.name}</span>
              <Button
                variant="ghost"
                size="icon"
                title="Editar etapa"
                aria-label={`Editar etapa ${s.name}`}
                onClick={() => setStageModal(s)}
              >
                <Pencil size={15} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                title="Eliminar etapa"
                aria-label={`Eliminar etapa ${s.name}`}
                onClick={() => setRemovingStage(s)}
              >
                <Trash2 size={15} />
              </Button>
            </div>
          ))}
        </div>
      </section>

      {/* Canales de comunicación */}
      <section className="panel p-6 mb-5">
        <h2 className="font-semibold mb-4">Canales de comunicación</h2>
        <div className="divide-y">
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex items-center gap-3">
              <Mail size={19} />
              <div>
                <p className="text-sm font-semibold">Gmail (Correo electrónico)</p>
                <p className="text-xs text-muted-foreground">
                  Lectura y envío directo desde la cuenta personal de cada usuario.
                </p>
                {gmailToken && gmailSyncError && (
                  <p className="text-xs text-primary font-medium mt-1">{gmailSyncError}</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                className="badge"
                data-tone={gmailToken && !gmailSyncError ? 'success' : 'warning'}
              >
                {gmailToken
                  ? gmailSyncError
                    ? 'Permisos incompletos'
                    : 'Conectado'
                  : 'Pendiente de autorización'}
              </span>
              {(!gmailToken || gmailSyncError) && (
                <Button size="sm" variant="outline" onClick={() => void connectGmail(true)}>
                  {gmailToken ? 'Autorizar permisos' : 'Conectar Gmail'}
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex items-center gap-3">
              <CalendarDays size={19} />
              <div>
                <p className="text-sm font-semibold">Google Calendar (Reuniones)</p>
                <p className="text-xs text-muted-foreground">
                  Sincronización de reuniones de Formato y Ventas para todo el equipo desde el
                  calendario personal de cada usuario.
                </p>
                {gmailToken && calendarSyncError && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-primary font-medium">{calendarSyncError}</span>
                    {calendarSyncError.includes('Google Cloud') && (
                      <a
                        href={GOOGLE_CALENDAR_API_CONSOLE_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline font-semibold text-primary hover:opacity-80"
                      >
                        Habilitar API en Google Cloud
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                className="badge"
                data-tone={gmailToken && !calendarSyncError ? 'success' : 'warning'}
              >
                {gmailToken
                  ? calendarSyncError
                    ? 'Permisos incompletos'
                    : 'Conectado'
                  : 'Pendiente de autorización'}
              </span>
              {(!gmailToken || calendarSyncError) && (
                gmailToken && calendarSyncError?.includes('Google Cloud') ? (
                  <Button size="sm" variant="outline" onClick={() => void syncMyCalendarSnapshot()}>
                    Reintentar
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => void connectGmail(true)}>
                    {gmailToken ? 'Autorizar permisos de Calendar' : 'Conectar Google Calendar'}
                  </Button>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex items-center gap-3">
              <InstagramBrandIcon size={32} />
              <div>
                <p className="text-sm font-semibold">Instagram Messaging API</p>
                <p className="text-xs text-muted-foreground">
                  {serverChannelStatus?.instagramUsername
                    ? `Conectado como @${serverChannelStatus.instagramUsername}. Sincroniza mensajes directos y responde desde el CRM.`
                    : 'Con credenciales de Meta sincroniza mensajes directos entrantes y enviados directo desde el CRM.'}
                </p>
              </div>
            </div>
            <span
              className="badge"
              data-tone={serverChannelStatus?.instagramApiReady ? 'success' : 'warning'}
            >
              {serverChannelStatus?.instagramApiReady
                ? 'Conectado en servidor'
                : 'Pendiente de conexión'}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex items-center gap-3">
              <WhatsAppBrandIcon size={32} />
              <div>
                <p className="text-sm font-semibold">WhatsApp Business Cloud API</p>
                <p className="text-xs text-muted-foreground">
                  {serverChannelStatus?.whatsappDisplayNumber
                    ? `Conectado al número ${serverChannelStatus.whatsappDisplayNumber}. Recibe mensajes, fotos y audios en tiempo real.`
                    : 'Con credenciales de Meta recibe mensajes, fotos y audios en tiempo real y responde directo desde el CRM.'}
                </p>
              </div>
            </div>
            <span
              className="badge"
              data-tone={serverChannelStatus?.whatsappApiReady ? 'success' : 'warning'}
            >
              {serverChannelStatus?.whatsappApiReady
                ? 'Conectado en servidor'
                : 'Pendiente de conexión'}
            </span>
          </div>

          <div className="py-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Radio size={19} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    Conexión oficial con Meta (WhatsApp + Instagram)
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Autorizá tu cuenta comercial de Meta para activar Instagram y WhatsApp en vivo o
                    configurá los webhooks en Meta for Developers.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {serverChannelStatus?.metaConnectedViaOAuth ? (
                  <Button size="sm" variant="outline" onClick={() => void disconnectMeta()}>
                    Desconectar Meta
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => void connectMeta()}>
                    Conectar con Meta
                  </Button>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-md border bg-secondary/40 p-3 space-y-1.5">
                <p className="font-semibold">URL de Callback OAuth (Meta Login)</p>
                <code className="block text-[11px] break-all text-foreground">
                  {`${serverChannelStatus?.appUrl || (typeof window !== 'undefined' ? window.location.origin : '')}${serverChannelStatus?.metaCallbackPath || '/auth/meta/callback'}`}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const url = `${serverChannelStatus?.appUrl || window.location.origin}${serverChannelStatus?.metaCallbackPath || '/auth/meta/callback'}`;
                    if (navigator.clipboard) {
                      void navigator.clipboard.writeText(url).then(
                        () => toast.success('URL de Callback OAuth copiada.'),
                        () => toast.error('No se pudo copiar la URL.'),
                      );
                    }
                  }}
                >
                  <Copy size={13} />
                  Copiar Callback OAuth
                </Button>
              </div>

              <div className="rounded-md border bg-secondary/40 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">Webhook unificado de Meta</p>
                  <span
                    className="badge"
                    data-tone={serverChannelStatus?.webhookReady ? 'success' : 'warning'}
                  >
                    {serverChannelStatus?.webhookReady ? 'Verify token activo' : 'Token pendiente'}
                  </span>
                </div>
                <code className="block text-[11px] break-all text-foreground">
                  {`${serverChannelStatus?.appUrl || (typeof window !== 'undefined' ? window.location.origin : '')}${serverChannelStatus?.webhookPath || '/api/webhooks/meta'}`}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const url = `${serverChannelStatus?.appUrl || window.location.origin}${serverChannelStatus?.webhookPath || '/api/webhooks/meta'}`;
                    if (navigator.clipboard) {
                      void navigator.clipboard.writeText(url).then(
                        () => toast.success('URL de Webhook copiada.'),
                        () => toast.error('No se pudo copiar la URL.'),
                      );
                    }
                  }}
                >
                  <Copy size={13} />
                  Copiar Webhook
                </Button>
              </div>
            </div>

            {(!serverChannelStatus?.metaOAuthReady || metaSetupRequired) && (
              <div className="rounded-md border border-primary/30 bg-accent/50 p-3.5 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    Guía rápida para habilitar Meta (WhatsApp e Instagram):
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href="https://developers.facebook.com/apps/create/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border bg-card font-semibold hover:bg-secondary transition-colors"
                    >
                      <ExternalLink size={12} />
                      Crear App en Meta
                    </a>
                    <a
                      href="https://developers.facebook.com/apps/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border bg-card font-semibold hover:bg-secondary transition-colors"
                    >
                      <ExternalLink size={12} />
                      Abrir mis Apps de Meta
                    </a>
                  </div>
                </div>
                <ol className="list-decimal pl-4 space-y-1 text-muted-foreground">
                  <li>
                    Abrí tu App en Meta → <strong>Configuración de la app → Básica</strong> para ver el{' '}
                    <strong>Identificador de la app</strong> y la <strong>Clave secreta</strong>.
                  </li>
                  <li>
                    En AI Studio (ícono de engranaje ⚙️ arriba a la derecha → <strong>Secrets</strong>),
                    agregá estas 3 claves y recargá la app:
                  </li>
                </ol>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {(['META_APP_ID', 'META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN'] as const).map(
                    (keyName) => (
                      <button
                        key={keyName}
                        type="button"
                        onClick={() => {
                          if (navigator.clipboard) {
                            void navigator.clipboard.writeText(keyName).then(
                              () => toast.success(`Nombre ${keyName} copiado.`),
                              () => toast.error('No se pudo copiar.'),
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border bg-card font-mono text-[11px] hover:bg-secondary transition-colors"
                        title={`Copiar ${keyName}`}
                      >
                        <Copy size={11} />
                        {keyName}
                      </button>
                    ),
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Respaldo completo, programación e integridad */}
      <section className="panel p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-semibold flex gap-2 items-center">
              <HardDrive size={18} className="text-primary" />
              Respaldo completo, programación e integridad
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              Generá respaldos ZIP firmados con SHA-256 de todas las colecciones, programá copias
              periódicas y verificá la integridad de cualquier ZIP antes de archivarlo.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => navigate('/actividad')}>
              Ver auditoría e historial ({data.backup_runs.length})
            </Button>
            <Button onClick={handleBackup} disabled={backupBusy}>
              {backupBusy ? (
                <LoaderCircle size={16} className="animate-spin" />
              ) : (
                <Download size={16} />
              )}
              Descargar respaldo completo (.zip)
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-5 pt-1 text-sm">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              className="accent-primary size-4"
              checked={includeAttachments}
              onChange={(e) => setIncludeAttachments(e.target.checked)}
            />
            Incluir adjuntos de conversaciones ({data.message_attachments.length})
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              className="accent-primary size-4"
              checked={includeDocuments}
              onChange={(e) => setIncludeDocuments(e.target.checked)}
            />
            Incluir biblioteca y auditoría documental ({data.documents.length})
          </label>
        </div>

        <div className="grid lg:grid-cols-2 gap-5 pt-2 border-t">
          <form onSubmit={submitBackupSchedule} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <CalendarClock size={16} className="text-primary" />
                Respaldo programado del workspace
              </h3>
              <span
                className="badge"
                data-tone={
                  schedEnabled ? (scheduledBackupDue ? 'warning' : 'success') : ''
                }
              >
                {schedEnabled
                  ? scheduledBackupDue
                    ? 'Vencido / listo para ejecutar'
                    : 'Activo'
                  : 'Desactivado'}
              </span>
            </div>

            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                className="accent-primary size-4"
                checked={schedEnabled}
                disabled={!access.isAdmin}
                onChange={(e) => setSchedEnabled(e.target.checked)}
              />
              Activar política periódica de respaldo
            </label>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="field-label" htmlFor="bk-freq">
                  Frecuencia
                </label>
                <select
                  id="bk-freq"
                  className="field"
                  disabled={!access.isAdmin}
                  value={schedFrequency}
                  onChange={(e) => setSchedFrequency(e.target.value as BackupFrequency)}
                >
                  <option value="daily">Diario</option>
                  <option value="weekly">Semanal</option>
                  <option value="monthly">Mensual</option>
                </select>
              </div>

              <div>
                <label className="field-label" htmlFor="bk-hour">
                  Hora UTC (0–23)
                </label>
                <input
                  id="bk-hour"
                  type="number"
                  min={0}
                  max={23}
                  className="field"
                  disabled={!access.isAdmin}
                  value={schedHourUtc}
                  onChange={(e) => setSchedHourUtc(Number(e.target.value))}
                />
              </div>

              {schedFrequency === 'weekly' && (
                <div>
                  <label className="field-label" htmlFor="bk-dow">
                    Día de la semana
                  </label>
                  <select
                    id="bk-dow"
                    className="field"
                    disabled={!access.isAdmin}
                    value={schedDayOfWeek}
                    onChange={(e) => setSchedDayOfWeek(Number(e.target.value))}
                  >
                    <option value={1}>Lunes</option>
                    <option value={2}>Martes</option>
                    <option value={3}>Miércoles</option>
                    <option value={4}>Jueves</option>
                    <option value={5}>Viernes</option>
                    <option value={6}>Sábado</option>
                    <option value={0}>Domingo</option>
                  </select>
                </div>
              )}

              {schedFrequency === 'monthly' && (
                <div>
                  <label className="field-label" htmlFor="bk-dom">
                    Día del mes (1–28)
                  </label>
                  <input
                    id="bk-dom"
                    type="number"
                    min={1}
                    max={28}
                    className="field"
                    disabled={!access.isAdmin}
                    value={schedDayOfMonth}
                    onChange={(e) => setSchedDayOfMonth(Number(e.target.value))}
                  />
                </div>
              )}

              <div>
                <label className="field-label" htmlFor="bk-ret">
                  Retención sugerida (días)
                </label>
                <input
                  id="bk-ret"
                  type="number"
                  min={1}
                  max={3650}
                  className="field"
                  disabled={!access.isAdmin}
                  value={schedRetentionDays}
                  onChange={(e) => setSchedRetentionDays(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-primary size-4"
                  disabled={!access.isAdmin}
                  checked={schedAutoDownload}
                  onChange={(e) => setSchedAutoDownload(e.target.checked)}
                />
                Descargar automáticamente cuando una cuenta administradora ingresa con vencimiento cumplido
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-primary size-4"
                  disabled={!access.isAdmin}
                  checked={schedIncludeAtt}
                  onChange={(e) => setSchedIncludeAtt(e.target.checked)}
                />
                Incluir adjuntos en respaldos programados
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-primary size-4"
                  disabled={!access.isAdmin}
                  checked={schedIncludeDocs}
                  onChange={(e) => setSchedIncludeDocs(e.target.checked)}
                />
                Incluir documentos en respaldos programados
              </label>
            </div>

            {backupSchedule && (
              <p className="text-xs text-muted-foreground">
                Última ejecución:{' '}
                <strong>
                  {backupSchedule.last_run_at
                    ? dateLabel(String(backupSchedule.last_run_at), true)
                    : 'Nunca'}
                </strong>{' '}
                · Próximo vencimiento:{' '}
                <strong>
                  {backupSchedule.next_due_at
                    ? dateLabel(String(backupSchedule.next_due_at), true)
                    : 'Sin programación'}
                </strong>
              </p>
            )}

            {access.isAdmin ? (
              <Button type="submit" variant="outline" size="sm" disabled={scheduleBusy}>
                {scheduleBusy ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                Guardar política de respaldo
              </Button>
            ) : (
              <p className="text-xs text-muted-foreground">
                Solo las cuentas administradoras pueden modificar la política de respaldos.
              </p>
            )}
          </form>

          <div className="space-y-4">
            <div>
              <h3 className="text-sm font-semibold flex items-center gap-2">
                <FileCheck2 size={16} className="text-primary" />
                Verificador de integridad de respaldo (.zip)
              </h3>
              <p className="text-xs text-muted-foreground mt-1">
                Inspeccioná localmente cualquier archivo ZIP generado por BELIRA para validar
                checksums SHA-256 y conteo de colecciones sin modificar el CRM.
              </p>
            </div>

            <div>
              <label
                htmlFor="verify-zip-input"
                className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border bg-secondary/40 hover:bg-secondary cursor-pointer text-xs font-semibold transition-colors"
              >
                {verifyingZip ? (
                  <LoaderCircle size={14} className="animate-spin" />
                ) : (
                  <FileCheck2 size={14} />
                )}
                Seleccionar archivo .zip para verificar
              </label>
              <input
                id="verify-zip-input"
                type="file"
                accept=".zip,application/zip"
                className="sr-only"
                onChange={handleVerifyBackupFile}
              />
            </div>

            {zipReport && (
              <div
                className={`rounded-lg border p-3.5 text-xs space-y-2 ${
                  zipReport.valid ? 'bg-secondary/40 border-border' : 'bg-accent border-primary/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold flex items-center gap-1.5">
                    {zipReport.valid ? (
                      <CheckCircle2 size={15} className="text-primary" />
                    ) : (
                      <AlertTriangle size={15} className="text-primary" />
                    )}
                    {zipReport.valid && zipReport.assetsComplete
                      ? 'Archivo ZIP íntegro y verificado'
                      : zipReport.valid
                        ? 'ZIP válido, con archivos pendientes'
                        : 'Se detectaron observaciones en el ZIP'}
                  </span>
                  <span className="tabular-nums text-muted-foreground">
                    {zipReport.totalRecords} registros
                  </span>
                </div>
                <p className="text-muted-foreground">
                  App: <strong>{zipReport.app || 'Desconocida'}</strong> · Exportado:{' '}
                  <strong>
                    {zipReport.exportedAt ? dateLabel(zipReport.exportedAt, true) : 'Sin fecha'}
                  </strong>
                  {zipReport.exportedBy ? ` · Por: ${zipReport.exportedBy}` : ''}
                </p>
                {zipReport.zipSha256 && (
                  <p className="font-mono text-[11px] break-all text-muted-foreground">
                    SHA-256: {zipReport.zipSha256}
                  </p>
                )}
                {zipReport.errors.length > 0 && (
                  <p className="text-primary font-medium">{zipReport.errors.join(' · ')}</p>
                )}
                {zipReport.checksumMismatches.length > 0 && (
                  <p className="text-primary font-medium">
                    Checksum distinto en: {zipReport.checksumMismatches.join(', ')}
                  </p>
                )}
                <p className="text-muted-foreground">
                  Archivos binarios incluidos: <strong>{zipReport.assetsIncluded}</strong>
                  {zipReport.missingAssets.length > 0
                    ? ` · Pendientes: ${zipReport.missingAssets.length}`
                    : ' · Sin faltantes informados'}
                </p>
                {zipReport.missingAssets.length > 0 && (
                  <ul className="list-disc pl-5 text-primary">
                    {zipReport.missingAssets.slice(0, 8).map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                    {zipReport.missingAssets.length > 8 && (
                      <li>Y {zipReport.missingAssets.length - 8} archivo(s) más.</li>
                    )}
                  </ul>
                )}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {Object.entries(zipReport.counts).map(([col, cnt]) => (
                    <span key={col} className="badge">
                      {col}: {cnt}
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 border-t">
              <p className="text-xs font-semibold mb-2">Últimas ejecuciones registradas</p>
              {data.backup_runs.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  Todavía no hay respaldos registrados en esta etapa.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {data.backup_runs.slice(0, 5).map((run) => (
                    <div
                      key={run.id}
                      className="flex items-center justify-between gap-2 text-xs py-1 border-b last:border-b-0"
                    >
                      <span className="truncate">
                        <strong>
                          {run.trigger_mode === 'scheduled'
                            ? 'Programado'
                            : run.trigger_mode === 'api_export'
                              ? 'API'
                              : 'Manual'}
                        </strong>{' '}
                        · {run.total_records ?? 0} reg.
                      </span>
                      <span className="text-muted-foreground whitespace-nowrap">
                        {dateLabel(run.occurred_at || run.created_at, true)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Modal agregar / editar usuario */}
      <Modal
        open={accountModal !== false}
        onClose={() => !accountBusy && setAccountModal(false)}
        title={accountModal ? 'Modificar usuario autorizado' : 'Agregar nuevo usuario'}
        description="Como propietaria podés asignar correo, rol, estado y contraseña inicial o enlace de restablecimiento."
      >
        <form onSubmit={submitAccount} className="space-y-4">
          <div>
            <label className="field-label" htmlFor="acc-email">
              Correo electrónico del integrante *
            </label>
            <input
              id="acc-email"
              name="email"
              type="email"
              className="field"
              required
              defaultValue={accountModal ? accountModal.email ?? '' : ''}
              placeholder="integrante@belira.com"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="acc-name">
              Nombre visible *
            </label>
            <input
              id="acc-name"
              name="display_name"
              className="field"
              required
              defaultValue={accountModal ? accountModal.display_name ?? '' : ''}
              placeholder="Ej: Sofía · Equipo Ventas"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="acc-role">
              Tipo de cuenta
            </label>
            <select
              id="acc-role"
              name="role"
              className="field"
              defaultValue={accountModal ? accountModal.role ?? 'invitado' : 'invitado'}
            >
              <option value="invitado">Invitado (acceso operativo completo)</option>
              <option value="admin">Administrador (opera y gestiona cuentas)</option>
            </select>
          </div>

          {!accountModal && (
            <div>
              <label className="field-label" htmlFor="acc-pw">
                Contraseña inicial (opcional, mín. 6 caracteres)
              </label>
              <input
                id="acc-pw"
                name="initial_password"
                type="password"
                minLength={6}
                className="field"
                placeholder="Dejá vacío si ingresará con Google o por enlace"
              />
            </div>
          )}

          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              name="send_reset_link"
              className="accent-primary size-4"
            />
            Enviar enlace por correo para definir o cambiar su contraseña
          </label>

          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              name="active"
              className="accent-primary size-4"
              defaultChecked={accountModal ? Boolean(accountModal.active) : true}
            />
            Cuenta activa para ingresar al CRM
          </label>

          <Button type="submit" className="w-full" disabled={accountBusy}>
            {accountBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            Guardar usuario
          </Button>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!removingAccount}
        onClose={() => setRemovingAccount(null)}
        onConfirm={confirmRemoveAccount}
        title={`¿Revocar acceso a ${removingAccount?.email}?`}
        description="Esta cuenta ya no podrá ingresar al CRM hasta que vuelva a autorizarse."
        confirmLabel="Revocar acceso"
        destructive
        busy={accountBusy}
      />

      {/* Modal etapa */}
      <Modal
        open={stageModal !== false}
        onClose={() => !stageBusy && setStageModal(false)}
        title={stageModal ? 'Editar etapa' : 'Nueva etapa'}
        description={`${
          stageKind === 'brand'
            ? 'Formato · Marcas'
            : stageKind === 'investor'
              ? 'Ventas · Inversores'
              : 'Oportunidades · Embudo'
        } · Renombrar actualiza las fichas asociadas.`}
      >
        <form onSubmit={submitStage} className="space-y-4">
          <div>
            <label className="field-label" htmlFor="stage-name">
              Nombre *
            </label>
            <input
              id="stage-name"
              name="name"
              className="field"
              required
              defaultValue={stageModal ? stageModal.name ?? '' : ''}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="stage-pos">
              Orden *
            </label>
            <input
              id="stage-pos"
              name="position"
              type="number"
              min={0}
              className="field"
              required
              defaultValue={stageModal ? Number(stageModal.position ?? 0) : stageList.length + 1}
            />
          </div>
          <Button type="submit" className="w-full" disabled={stageBusy}>
            {stageBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            Guardar etapa
          </Button>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!removingStage}
        onClose={() => setRemovingStage(null)}
        onConfirm={confirmRemoveStage}
        title={`¿Eliminar etapa "${removingStage?.name}"?`}
        description="Solo se pueden eliminar etapas que no tengan fichas asociadas."
        confirmLabel="Eliminar"
        destructive
        busy={stageBusy}
      />

      {/* Modal crear nuevo espacio multi-tenant */}
      <Modal
        open={newOrgModalOpen}
        onClose={() => !orgBusy && setNewOrgModalOpen(false)}
        title="Crear nuevo espacio de trabajo"
        description="Creá una nueva organización SaaS con datos, pipeline, canales y miembros completamente separados."
      >
        <form onSubmit={submitCreateOrg} className="space-y-4">
          <div>
            <label className="field-label" htmlFor="settings-new-org-name">
              Nombre de la empresa o espacio *
            </label>
            <input
              id="settings-new-org-name"
              className="field"
              required
              value={newOrgName}
              onChange={(e) => setNewOrgName(e.target.value)}
              placeholder="Ej: Expansión Sur Franquicias"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="field-label" htmlFor="settings-new-org-sector">
                Rubro / Industria
              </label>
              <input
                id="settings-new-org-sector"
                className="field"
                value={newOrgSector}
                onChange={(e) => setNewOrgSector(e.target.value)}
                placeholder="Gastronomía, Retail..."
              />
            </div>
            <div>
              <label className="field-label" htmlFor="settings-new-org-plan">
                Plan SaaS
              </label>
              <select
                id="settings-new-org-plan"
                className="field"
                value={newOrgPlan}
                onChange={(e) => setNewOrgPlan(e.target.value as OrganizationPlan)}
              >
                <option value="starter">Starter (hasta 5 usuarios)</option>
                <option value="pro">Pro (hasta 25 usuarios)</option>
                <option value="enterprise">Enterprise (hasta 250 usuarios)</option>
              </select>
            </div>
          </div>
          <div>
            <label className="field-label" htmlFor="settings-new-org-tz">
              Zona horaria
            </label>
            <input
              id="settings-new-org-tz"
              className="field"
              value={newOrgTimezone}
              onChange={(e) => setNewOrgTimezone(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full" disabled={orgBusy}>
            {orgBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={16} />}
            Crear espacio y activar
          </Button>
        </form>
      </Modal>

      {/* Modal invitar / editar miembro del espacio actual */}
      <Modal
        open={memberModal !== false}
        onClose={() => !memberBusy && setMemberModal(false)}
        title={memberModal ? 'Editar miembro del espacio' : `Invitar a ${access.organizationName}`}
        description="El acceso queda aislado exclusivamente a este espacio de trabajo."
      >
        <form onSubmit={submitOrgMember} className="space-y-4">
          <div>
            <label className="field-label" htmlFor="mem-email">
              Correo electrónico *
            </label>
            <input
              id="mem-email"
              name="email"
              type="email"
              className="field"
              required
              readOnly={Boolean(memberModal)}
              defaultValue={memberModal ? memberModal.email ?? '' : ''}
              placeholder="equipo@empresa.com"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="mem-name">
              Nombre visible *
            </label>
            <input
              id="mem-name"
              name="display_name"
              className="field"
              required
              defaultValue={memberModal ? memberModal.display_name ?? '' : ''}
              placeholder="Ej: Martina · Comercial"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="mem-role">
              Rol en el espacio
            </label>
            <select
              id="mem-role"
              name="role"
              className="field"
              defaultValue={memberModal ? memberModal.role ?? 'invitado' : 'invitado'}
            >
              <option value="invitado">Operador (acceso operativo al espacio)</option>
              <option value="admin">Administrador (opera y gestiona el espacio)</option>
              {access.isSuperAdmin && (
                <option value="owner">Propietario del espacio</option>
              )}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              name="active"
              className="accent-primary size-4"
              defaultChecked={memberModal ? Boolean(memberModal.active) : true}
            />
            Membresía activa en {access.organizationName}
          </label>
          <Button type="submit" className="w-full" disabled={memberBusy}>
            {memberBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            Guardar miembro
          </Button>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!removingMember}
        onClose={() => setRemovingMember(null)}
        onConfirm={confirmRemoveOrgMember}
        title={`¿Quitar a ${removingMember?.email} de ${access.organizationName}?`}
        description="Perderá el acceso a este espacio sin afectar otros espacios donde participe."
        confirmLabel="Quitar del espacio"
        destructive
        busy={memberBusy}
      />

      <ProfilePhotoModal open={photoModalOpen} onClose={() => setPhotoModalOpen(false)} />
    </>
  );
}
