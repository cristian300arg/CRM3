import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  LoaderCircle,
  Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { applyRecordCleanupBatch } from '../../lib/crm/db';
import { analyzeRecordsCleanup } from '../../lib/crm/files';
import { Button, Modal } from './Common';

export function DataCleanupModal({
  table,
  open,
  onClose,
}: {
  table: 'brands' | 'investors';
  open: boolean;
  onClose: () => void;
}) {
  const { access, data, refreshTables } = useCrm();
  const [busy, setBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const records = table === 'brands' ? data.brands : data.investors;

  const validStageNames = useMemo(
    () =>
      data.stages
        .filter((s) => s.kind === (table === 'brands' ? 'brand' : 'investor'))
        .map((s) => s.name ?? '')
        .filter(Boolean),
    [data.stages, table],
  );

  const analysis = useMemo(() => {
    if (!open) return { suggestions: [], duplicateGroups: [] };
    return analyzeRecordsCleanup(table, records, validStageNames);
  }, [open, table, records, validStageNames]);

  useEffect(() => {
    if (!open) return;
    setSelectedIds(new Set(analysis.suggestions.map((s) => s.id)));
  }, [open, analysis.suggestions]);

  const totalFieldChanges = useMemo(
    () => analysis.suggestions.reduce((acc, s) => acc + s.changes.length, 0),
    [analysis.suggestions],
  );

  function toggleOne(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selectedIds.size === analysis.suggestions.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(analysis.suggestions.map((s) => s.id)));
    }
  }

  async function applyFixes() {
    const chosen = analysis.suggestions.filter((s) => selectedIds.has(s.id));
    if (chosen.length === 0) return;
    setBusy(true);
    try {
      const count = await applyRecordCleanupBatch(
        access,
        table,
        chosen.map((c) => ({ id: c.id, cleaned: c.cleanedRecord })),
      );
      await refreshTables([table, 'audit_logs']);
      toast.success(`Se organizaron y corrigieron ${count} registros correctamente.`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron aplicar las correcciones.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={`Organizar y corregir ${table === 'brands' ? 'marcas' : 'contactos / inversores'}`}
      description="Analiza los registros ya cargados en el CRM para reubicar mails, redes sociales o teléfonos en columnas equivocadas, unificar rubros, provincias, etapas, fechas y limpiar valores vacíos."
      maxWidth="max-w-4xl"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3 rounded-md border bg-secondary/40">
            <p className="text-xs text-muted-foreground">Registros analizados</p>
            <p className="text-xl font-bold mt-0.5 tabular-nums">{records.length}</p>
          </div>
          <div className="p-3 rounded-md border bg-secondary/40">
            <p className="text-xs text-muted-foreground">Registros con mejoras</p>
            <p className="text-xl font-bold mt-0.5 text-primary tabular-nums">
              {analysis.suggestions.length}
            </p>
          </div>
          <div className="p-3 rounded-md border bg-secondary/40">
            <p className="text-xs text-muted-foreground">Campos a corregir</p>
            <p className="text-xl font-bold mt-0.5 tabular-nums">{totalFieldChanges}</p>
          </div>
        </div>

        {analysis.duplicateGroups.length > 0 && (
          <div className="p-3 rounded-md border border-primary/40 bg-accent/30 text-xs space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-primary">
              <AlertTriangle size={14} />
              <span>
                Se detectaron {analysis.duplicateGroups.length} posibles duplicados (no se eliminan automáticamente)
              </span>
            </div>
            <div className="max-h-24 overflow-y-auto space-y-0.5 text-muted-foreground">
              {analysis.duplicateGroups.slice(0, 8).map((g) => (
                <p key={g.key}>
                  • {g.label} ({g.ids.length} registros)
                </p>
              ))}
              {analysis.duplicateGroups.length > 8 && (
                <p>… y {analysis.duplicateGroups.length - 8} grupos más.</p>
              )}
            </div>
          </div>
        )}

        {analysis.suggestions.length === 0 ? (
          <div className="p-8 text-center border rounded-md bg-card space-y-2">
            <CheckCircle2 size={28} className="mx-auto text-primary" />
            <p className="font-semibold text-sm">Todos los datos ya están limpios y bien organizados</p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              No se detectaron campos desacomodados, emails en columnas de teléfono, links cruzados, fechas mal formateadas ni provincias o etapas sin unificar.
            </p>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-muted-foreground">
                {selectedIds.size} de {analysis.suggestions.length} registros seleccionados para actualizar
              </span>
              <Button type="button" variant="outline" size="sm" onClick={toggleAll}>
                {selectedIds.size === analysis.suggestions.length
                  ? 'Desmarcar todos'
                  : 'Seleccionar todos'}
              </Button>
            </div>

            <div className="border rounded-md divide-y max-h-80 overflow-y-auto bg-card">
              {analysis.suggestions.map((item) => {
                const checked = selectedIds.has(item.id);
                return (
                  <label
                    key={item.id}
                    className="flex items-start gap-3 p-3 hover:bg-secondary/30 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      className="mt-1 accent-primary"
                      checked={checked}
                      onChange={() => toggleOne(item.id)}
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm truncate">{item.name}</span>
                        <span className="text-[11px] text-primary font-medium shrink-0">
                          {item.changes.length} {item.changes.length === 1 ? 'ajuste' : 'ajustes'}
                        </span>
                      </div>
                      <div className="space-y-1">
                        {item.changes.map((c, idx) => (
                          <div
                            key={`${item.id}-${c.field}-${idx}`}
                            className="text-xs flex flex-wrap items-center gap-1.5 text-muted-foreground"
                          >
                            <span className="font-medium text-foreground">{c.label}:</span>
                            <span className="line-through opacity-75 max-w-[200px] truncate">
                              {c.before}
                            </span>
                            <ArrowRight size={12} className="text-primary shrink-0" />
                            <span className="text-foreground font-medium max-w-[240px] truncate">
                              {c.after}
                            </span>
                            <span className="text-[11px] opacity-75">({c.reason})</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>
          </>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t">
          <Button variant="outline" onClick={onClose} disabled={busy}>
            Cerrar
          </Button>
          {analysis.suggestions.length > 0 && (
            <Button
              onClick={() => void applyFixes()}
              disabled={busy || selectedIds.size === 0}
            >
              {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Sparkles size={15} />}
              Aplicar correcciones ({selectedIds.size})
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
