import { useMemo, useState } from 'react';
import {
  Activity as ActivityIcon,
  BarChart3,
  Briefcase,
  Building2,
  CalendarDays,
  CheckCircle2,
  Download,
  HardDrive,
  Instagram,
  LoaderCircle,
  Mail,
  MessageCircle,
  TrendingUp,
  UsersRound,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { exportSheet } from '../../lib/crm/files';
import { brandFields, dateLabel, investorFields, money } from '../../lib/crm/model';
import { EmailChannelIcon, InstagramBrandIcon, WhatsAppBrandIcon } from './BrandIcons';
import { Button, PageTitle, WorkspaceTabs } from './Common';

export function Reports() {
  const { data, path, navigate, access, runFullBackupExport, backupBusy, backupSchedule } = useCrm();
  const [exportFormat, setExportFormat] = useState<'xlsx' | 'csv'>('xlsx');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const summary = useMemo(() => {
    const totalBrands = data.brands.length;
    const readyBrands = data.brands.filter(
      (b) =>
        b.in_sales ||
        b.status === 'Modelo de franquicia terminado' ||
        b.status === 'Derivada al área de Ventas',
    ).length;

    const totalLeads = data.investors.length;
    const closedLeads = data.investors.filter((i) => i.status === 'Cerrado').length;
    const totalCapital = data.investors.reduce((acc, i) => acc + Number(i.capital || 0), 0);

    const openOpps = data.opportunities.filter((o) => o.outcome_status === 'Abierta');
    const wonOpps = data.opportunities.filter((o) => o.outcome_status === 'Ganada');
    const pipelineInvestment = openOpps.reduce(
      (acc, o) => acc + Number(o.estimated_investment || 0),
      0,
    );
    const wonInvestment = wonOpps.reduce(
      (acc, o) => acc + Number(o.estimated_investment || 0),
      0,
    );

    const waMsgs = data.messages.filter((m) => m.channel === 'whatsapp').length;
    const igMsgs = data.messages.filter((m) => m.channel === 'instagram').length;
    const emailMsgs = data.messages.filter((m) => m.channel === 'email').length;

    const completedTasks = data.tasks.filter((t) => t.status === 'Completada').length;
    const pendingTasks = data.tasks.filter((t) => t.status !== 'Completada').length;
    const doneMeetings = data.meetings.filter((m) => m.status === 'Realizada').length;
    const pendingMeetings = data.meetings.filter((m) => m.status === 'Pendiente').length;

    const sectorMap = new Map<string, number>();
    data.brands.forEach((b) => {
      const sec = (b.sector || '').trim() || 'Sin rubro';
      sectorMap.set(sec, (sectorMap.get(sec) ?? 0) + 1);
    });
    const sectors = Array.from(sectorMap.entries())
      .map(([name, count]) => ({
        name,
        count,
        pct: totalBrands ? Math.round((count / totalBrands) * 100) : 0,
      }))
      .sort((a, b) => b.count - a.count);

    const provinceMap = new Map<string, number>();
    data.brands.forEach((b) => {
      const prov = (b.province || '').trim() || 'Sin provincia';
      provinceMap.set(prov, (provinceMap.get(prov) ?? 0) + 1);
    });
    const provinces = Array.from(provinceMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    return {
      totalBrands,
      readyBrands,
      totalLeads,
      closedLeads,
      totalCapital,
      openOppsCount: openOpps.length,
      wonOppsCount: wonOpps.length,
      pipelineInvestment,
      wonInvestment,
      waMsgs,
      igMsgs,
      emailMsgs,
      completedTasks,
      pendingTasks,
      doneMeetings,
      pendingMeetings,
      sectors,
      provinces,
    };
  }, [data]);

  async function handleExportBrands() {
    setBusyKey('brands');
    try {
      await exportSheet(data.brands, brandFields, 'belira_marcas', exportFormat);
      toast.success(`Marcas exportadas en ${exportFormat.toUpperCase()}.`);
    } catch {
      toast.error('No se pudo exportar marcas.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleExportLeads() {
    setBusyKey('investors');
    try {
      await exportSheet(
        data.investors,
        investorFields,
        'belira_contactos_inversores',
        exportFormat,
      );
      toast.success(`Contactos e inversores exportados en ${exportFormat.toUpperCase()}.`);
    } catch {
      toast.error('No se pudo exportar contactos.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleExportOpportunities() {
    setBusyKey('opportunities');
    try {
      const oppFields = [
        { key: 'title', label: 'Oportunidad', type: 'text' as const },
        { key: 'franchise_name', label: 'Franquicia', type: 'text' as const },
        { key: 'stage', label: 'Etapa', type: 'text' as const },
        { key: 'outcome_status', label: 'Resultado', type: 'text' as const },
        { key: 'estimated_investment', label: 'Inversión estimada', type: 'number' as const },
        { key: 'franchise_fee', label: 'Canon de ingreso', type: 'number' as const },
        { key: 'probability', label: 'Probabilidad (%)', type: 'number' as const },
        { key: 'expected_close_date', label: 'Cierre estimado', type: 'date' as const },
        { key: 'next_action', label: 'Próxima acción', type: 'text' as const },
      ];
      await exportSheet(data.opportunities, oppFields, 'belira_oportunidades', exportFormat);
      toast.success(`Oportunidades exportadas en ${exportFormat.toUpperCase()}.`);
    } catch {
      toast.error('No se pudo exportar oportunidades.');
    } finally {
      setBusyKey(null);
    }
  }

  async function handleFullBackup() {
    setBusyKey('backup');
    try {
      const res = await runFullBackupExport({
        includeAttachments: true,
        includeDocuments: true,
        triggerMode: 'manual',
      });
      if (res) {
        toast.success(`Backup completo ZIP descargado (${res.totalRecords} registros).`);
      }
    } catch {
      toast.error('No se pudo generar el backup ZIP.');
    } finally {
      setBusyKey(null);
    }
  }

  const latestBackup = data.backup_runs[0];

  return (
    <>
      <PageTitle
        eyebrow="INTELIGENCIA Y EXPORTACIÓN"
        title="Reportes e indicadores"
        description="Métricas consolidadas en tiempo real de marcas, contactos, negocios, canales y exportaciones."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Formato de exportación"
              className="field !w-28 !h-10"
              value={exportFormat}
              onChange={(e) => setExportFormat(e.target.value as 'xlsx' | 'csv')}
            >
              <option value="xlsx">Excel (.xlsx)</option>
              <option value="csv">CSV</option>
            </select>
            <Button variant="outline" onClick={() => navigate('/panel-comercial')}>
              <TrendingUp size={15} />
              Dashboard comercial
            </Button>
            <Button onClick={handleFullBackup} disabled={busyKey !== null || backupBusy}>
              {busyKey === 'backup' || backupBusy ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : (
                <HardDrive size={15} />
              )}
              Backup completo ZIP
            </Button>
          </div>
        }
      />

      <WorkspaceTabs
        activePath={path}
        onNavigate={navigate}
        items={[
          { path: '/reportes', label: 'Reportes y exportación' },
          { path: '/panel-comercial', label: 'Dashboard comercial' },
          { path: '/actividad', label: 'Historial de actividad' },
        ]}
      />

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <div className="panel metric">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">Marcas registradas</span>
            <div className="metric-icon">
              <Building2 size={17} />
            </div>
          </div>
          <span className="metric-number mt-3">{summary.totalBrands}</span>
          <p className="text-xs text-muted-foreground mt-1.5 tabular-nums">
            {summary.readyBrands} derivadas / listas para ventas
          </p>
        </div>

        <div className="panel metric">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">
              Contactos e inversores
            </span>
            <div className="metric-icon-muted">
              <UsersRound size={17} />
            </div>
          </div>
          <span className="metric-number mt-3">{summary.totalLeads}</span>
          <p className="text-xs text-muted-foreground mt-1.5 tabular-nums">
            Capital declarado: {money(summary.totalCapital)} · {summary.closedLeads} cerrados
          </p>
        </div>

        <div className="panel metric">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">Pipeline de negocios</span>
            <div className="metric-icon">
              <Briefcase size={17} />
            </div>
          </div>
          <span className="metric-number mt-3">{summary.openOppsCount}</span>
          <p className="text-xs text-muted-foreground mt-1.5 tabular-nums">
            En juego: {money(summary.pipelineInvestment)} · {summary.wonOppsCount} ganadas
          </p>
        </div>

        <div className="panel metric">
          <div className="flex items-start justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">Agenda y tareas</span>
            <div className="metric-icon-muted">
              <CalendarDays size={17} />
            </div>
          </div>
          <span className="metric-number mt-3">
            {summary.pendingMeetings + summary.pendingTasks}
          </span>
          <p className="text-xs text-muted-foreground mt-1.5 tabular-nums">
            {summary.pendingMeetings} reuniones · {summary.pendingTasks} tareas abiertas
          </p>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-5 mb-6">
        <section className="panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-foreground">Marcas por rubro</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Distribución actual de cartera</p>
            </div>
            <BarChart3 size={17} className="text-primary" />
          </div>
          {summary.sectors.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">Sin marcas cargadas.</p>
          ) : (
            <div className="space-y-3">
              {summary.sectors.slice(0, 8).map((s, i) => (
                <div key={s.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="truncate font-medium text-foreground">{s.name}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {s.count} ({s.pct}%)
                    </span>
                  </div>
                  <progress
                    className={`crm-progress tone-${i % 3}`}
                    value={s.count}
                    max={Math.max(summary.totalBrands, 1)}
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-foreground">Distribución geográfica</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Marcas por provincia</p>
            </div>
            <Building2 size={17} className="text-primary" />
          </div>
          {summary.provinces.length === 0 ? (
            <p className="text-xs text-muted-foreground py-6 text-center">Sin provincias cargadas.</p>
          ) : (
            <div className="space-y-3">
              {summary.provinces.map((p, i) => (
                <div key={p.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="truncate font-medium text-foreground">{p.name}</span>
                    <span className="text-muted-foreground tabular-nums">{p.count}</span>
                  </div>
                  <progress
                    className={`crm-progress tone-${(i + 1) % 3}`}
                    value={p.count}
                    max={Math.max(summary.totalBrands, 1)}
                  />
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-foreground">Actividad por canal</h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Mensajes registrados en el CRM
              </p>
            </div>
            <CheckCircle2 size={17} className="text-primary" />
          </div>

          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between p-3 rounded-xl bg-secondary/45 border border-border">
              <div className="flex items-center gap-3">
                <WhatsAppBrandIcon size={32} />
                <div>
                  <p className="text-sm font-semibold">WhatsApp</p>
                  <p className="text-xs text-muted-foreground">Mensajes registrados</p>
                </div>
              </div>
              <span className="text-lg font-bold tabular-nums">{summary.waMsgs}</span>
            </div>

            <div className="flex items-center justify-between p-3 rounded-xl bg-secondary/45 border border-border">
              <div className="flex items-center gap-3">
                <InstagramBrandIcon size={32} />
                <div>
                  <p className="text-sm font-semibold">Instagram</p>
                  <p className="text-xs text-muted-foreground">Mensajes directos</p>
                </div>
              </div>
              <span className="text-lg font-bold tabular-nums">{summary.igMsgs}</span>
            </div>

            <div className="flex items-center justify-between p-3 rounded-xl bg-secondary/45 border border-border">
              <div className="flex items-center gap-3">
                <EmailChannelIcon size={32} />
                <div>
                  <p className="text-sm font-semibold">Mails / Gmail</p>
                  <p className="text-xs text-muted-foreground">Correos vinculados</p>
                </div>
              </div>
              <span className="text-lg font-bold tabular-nums">{summary.emailMsgs}</span>
            </div>
          </div>

          <div className="pt-2 border-t flex items-center justify-between text-xs text-muted-foreground">
            <span>Llamadas registradas: {data.calls.length}</span>
            <span>Notas internas: {data.notes.length}</span>
          </div>
        </section>
      </div>

      <section className="panel p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="text-base font-bold text-foreground">Centro de descargas y auditoría</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Exportá tus bases reales en {exportFormat.toUpperCase()} o consultá el registro de
              cambios del equipo ({access.email}).
              {latestBackup
                ? ` · Último respaldo: ${dateLabel(latestBackup.occurred_at || latestBackup.created_at, true)}`
                : ''}
              {backupSchedule?.enabled ? ' · Respaldo programado activo' : ''}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => navigate('/actividad')}>
            <ActivityIcon size={14} />
            Ver auditoría completa ({data.audit_logs.length})
          </Button>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            disabled={busyKey !== null}
            onClick={handleExportBrands}
            className="panel p-4 text-left hover:border-primary/45 transition-colors flex items-center justify-between gap-3"
          >
            <div>
              <p className="text-sm font-semibold text-foreground">Cartera de Marcas</p>
              <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                {data.brands.length} registros
              </p>
            </div>
            {busyKey === 'brands' ? (
              <LoaderCircle size={18} className="animate-spin text-primary shrink-0" />
            ) : (
              <Download size={18} className="text-primary shrink-0" />
            )}
          </button>

          <button
            type="button"
            disabled={busyKey !== null}
            onClick={handleExportLeads}
            className="panel p-4 text-left hover:border-primary/45 transition-colors flex items-center justify-between gap-3"
          >
            <div>
              <p className="text-sm font-semibold text-foreground">Contactos / Inversores</p>
              <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                {data.investors.length} registros
              </p>
            </div>
            {busyKey === 'investors' ? (
              <LoaderCircle size={18} className="animate-spin text-primary shrink-0" />
            ) : (
              <Download size={18} className="text-primary shrink-0" />
            )}
          </button>

          <button
            type="button"
            disabled={busyKey !== null}
            onClick={handleExportOpportunities}
            className="panel p-4 text-left hover:border-primary/45 transition-colors flex items-center justify-between gap-3"
          >
            <div>
              <p className="text-sm font-semibold text-foreground">Oportunidades / Pipeline</p>
              <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                {data.opportunities.length} registros
              </p>
            </div>
            {busyKey === 'opportunities' ? (
              <LoaderCircle size={18} className="animate-spin text-primary shrink-0" />
            ) : (
              <Download size={18} className="text-primary shrink-0" />
            )}
          </button>

          <button
            type="button"
            disabled={busyKey !== null || backupBusy}
            onClick={handleFullBackup}
            className="panel-brand p-4 text-left hover:border-primary/60 transition-colors flex items-center justify-between gap-3"
          >
            <div>
              <p className="text-sm font-semibold text-foreground">Respaldo Total ZIP</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Todas las colecciones + SHA-256
              </p>
            </div>
            {busyKey === 'backup' || backupBusy ? (
              <LoaderCircle size={18} className="animate-spin text-primary shrink-0" />
            ) : (
              <HardDrive size={18} className="text-primary shrink-0" />
            )}
          </button>
        </div>
      </section>
    </>
  );
}
