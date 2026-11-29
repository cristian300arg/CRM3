import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { LoaderCircle, Save } from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { saveOpportunity } from '../../lib/crm/db';
import {
  opportunityStages,
  type OpportunityOutcome,
  type RecordData,
} from '../../lib/crm/model';
import { Button, Modal } from './Common';

export function OpportunityModal({
  open,
  onClose,
  record,
  defaultInvestorId,
}: {
  open: boolean;
  onClose: () => void;
  record?: RecordData;
  defaultInvestorId?: string;
}) {
  const { access, data, refreshTables } = useCrm();
  const [busy, setBusy] = useState(false);

  const stagesList = useMemo(() => {
    const custom = data.stages.filter((s) => s.kind === 'opportunity');
    return custom.length > 0
      ? custom.map((s) => String(s.name ?? '')).filter(Boolean)
      : opportunityStages;
  }, [data.stages]);

  const [investorId, setInvestorId] = useState(record?.investor_id ?? defaultInvestorId ?? '');
  const [brandId, setBrandId] = useState(record?.brand_id ?? '');
  const [franchiseName, setFranchiseName] = useState(record?.franchise_name ?? '');
  const [title, setTitle] = useState(record?.title ?? '');
  const [estimatedInvestment, setEstimatedInvestment] = useState(
    record?.estimated_investment !== undefined ? String(record.estimated_investment) : '',
  );
  const [franchiseFee, setFranchiseFee] = useState(
    record?.franchise_fee !== undefined ? String(record.franchise_fee) : '',
  );
  const [stage, setStage] = useState(record?.stage ?? stagesList[0] ?? 'Nueva oportunidad');
  const [outcomeStatus, setOutcomeStatus] = useState<OpportunityOutcome>(
    (record?.outcome_status === 'Ganada' || record?.outcome_status === 'Perdida'
      ? record.outcome_status
      : 'Abierta') as OpportunityOutcome,
  );
  const [probability, setProbability] = useState(
    record?.probability !== undefined ? String(record.probability) : '25',
  );
  const [expectedCloseDate, setExpectedCloseDate] = useState(
    record?.expected_close_date ? String(record.expected_close_date).slice(0, 10) : '',
  );
  const [nextAction, setNextAction] = useState(record?.next_action ?? '');
  const [observations, setObservations] = useState(record?.observations ?? '');
  const [ownerId, setOwnerId] = useState(record?.owner_id ?? access.uid);

  useEffect(() => {
    if (!open) return;
    setInvestorId(record?.investor_id ?? defaultInvestorId ?? '');
    setBrandId(record?.brand_id ?? '');
    setFranchiseName(record?.franchise_name ?? '');
    setTitle(record?.title ?? '');
    setEstimatedInvestment(
      record?.estimated_investment !== undefined ? String(record.estimated_investment) : '',
    );
    setFranchiseFee(record?.franchise_fee !== undefined ? String(record.franchise_fee) : '');
    setStage(record?.stage ?? stagesList[0] ?? 'Nueva oportunidad');
    setOutcomeStatus(
      (record?.outcome_status === 'Ganada' || record?.outcome_status === 'Perdida'
        ? record.outcome_status
        : 'Abierta') as OpportunityOutcome,
    );
    setProbability(record?.probability !== undefined ? String(record.probability) : '25');
    setExpectedCloseDate(
      record?.expected_close_date ? String(record.expected_close_date).slice(0, 10) : '',
    );
    setNextAction(record?.next_action ?? '');
    setObservations(record?.observations ?? '');
    setOwnerId(record?.owner_id ?? access.uid);
  }, [open, record, defaultInvestorId, stagesList, access.uid]);

  function handleBrandSelect(nextBrandId: string) {
    setBrandId(nextBrandId);
    const brand = data.brands.find((b) => b.id === nextBrandId);
    if (brand?.name) {
      setFranchiseName(brand.name);
      if (!record && !title.trim()) {
        const inv = data.investors.find((i) => i.id === investorId);
        setTitle(inv?.name ? `${brand.name} · ${inv.name}` : `Franquicia ${brand.name}`);
      }
    }
  }

  function handleStageChange(nextStage: string) {
    setStage(nextStage);
    const lower = nextStage.toLowerCase();
    if (lower.includes('ganad')) {
      setOutcomeStatus('Ganada');
      setProbability('100');
    } else if (lower.includes('perdid')) {
      setOutcomeStatus('Perdida');
      setProbability('0');
    } else if (outcomeStatus !== 'Abierta') {
      setOutcomeStatus('Abierta');
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!investorId) {
      toast.error('Seleccioná un lead para asociar la oportunidad.');
      return;
    }
    if (!title.trim()) {
      toast.error('Ingresá el nombre de la oportunidad.');
      return;
    }
    setBusy(true);
    try {
      const selectedBrand = brandId ? data.brands.find((b) => b.id === brandId) : null;
      await saveOpportunity(access, record?.id ?? null, {
        investor_id: investorId,
        brand_id: brandId || null,
        franchise_name: franchiseName.trim() || selectedBrand?.name || '',
        title: title.trim(),
        estimated_investment: Number(estimatedInvestment || 0),
        franchise_fee: Number(franchiseFee || 0),
        stage,
        outcome_status: outcomeStatus,
        probability: Number(probability || 0),
        expected_close_date: expectedCloseDate || null,
        next_action: nextAction.trim(),
        observations: observations.trim(),
        owner_id: ownerId || null,
      });
      await refreshTables(['opportunities', 'audit_logs']);
      toast.success(record ? 'Oportunidad actualizada.' : 'Oportunidad creada.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la oportunidad.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={record ? 'Editar oportunidad' : 'Nueva oportunidad comercial'}
      description="Asociá múltiples oportunidades a un mismo lead sin duplicar su ficha de contacto."
      maxWidth="max-w-3xl"
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid sm:grid-cols-2 gap-4">
          {!defaultInvestorId ? (
            <div>
              <label className="field-label" htmlFor="opp-lead">
                Lead / Inversor *
              </label>
              <select
                id="opp-lead"
                className="field"
                required
                value={investorId}
                onChange={(e) => setInvestorId(e.target.value)}
              >
                <option value="">Seleccionar lead…</option>
                {data.investors.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.name} {inv.city ? `(${inv.city})` : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="field-label">Lead asociado</label>
              <div className="field flex items-center bg-secondary/40 font-semibold">
                {data.investors.find((i) => i.id === investorId)?.name ?? 'Lead'}
              </div>
            </div>
          )}

          <div>
            <label className="field-label" htmlFor="opp-brand">
              Franquicia del CRM (opcional)
            </label>
            <select
              id="opp-brand"
              className="field"
              value={brandId}
              onChange={(e) => handleBrandSelect(e.target.value)}
            >
              <option value="">Otra / manual</option>
              {data.brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="field-label" htmlFor="opp-title">
              Nombre de la oportunidad *
            </label>
            <input
              id="opp-title"
              className="field"
              required
              placeholder="Ej: Apertura franquicia CABA"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="opp-franchise-name">
              Nombre de franquicia asociada
            </label>
            <input
              id="opp-franchise-name"
              className="field"
              placeholder="Ej: Café Martínez / Marca"
              value={franchiseName}
              onChange={(e) => setFranchiseName(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="opp-inv">
              Inversión estimada (ARS)
            </label>
            <input
              id="opp-inv"
              type="number"
              min={0}
              className="field"
              placeholder="0"
              value={estimatedInvestment}
              onChange={(e) => setEstimatedInvestment(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="opp-fee">
              Canon de franquicia (ARS)
            </label>
            <input
              id="opp-fee"
              type="number"
              min={0}
              className="field"
              placeholder="0"
              value={franchiseFee}
              onChange={(e) => setFranchiseFee(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="opp-stage">
              Etapa comercial
            </label>
            <select
              id="opp-stage"
              className="field"
              value={stage}
              onChange={(e) => handleStageChange(e.target.value)}
            >
              {stagesList.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="field-label" htmlFor="opp-outcome">
              Resultado
            </label>
            <select
              id="opp-outcome"
              className="field"
              value={outcomeStatus}
              onChange={(e) => setOutcomeStatus(e.target.value as OpportunityOutcome)}
            >
              <option value="Abierta">Abierta</option>
              <option value="Ganada">Ganada</option>
              <option value="Perdida">Perdida</option>
            </select>
          </div>

          <div>
            <label className="field-label" htmlFor="opp-prob">
              Probabilidad de cierre (%)
            </label>
            <input
              id="opp-prob"
              type="number"
              min={0}
              max={100}
              className="field"
              value={probability}
              onChange={(e) => setProbability(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="opp-close">
              Fecha estimada de cierre
            </label>
            <input
              id="opp-close"
              type="date"
              className="field"
              value={expectedCloseDate}
              onChange={(e) => setExpectedCloseDate(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="opp-next">
              Próxima acción
            </label>
            <input
              id="opp-next"
              className="field"
              placeholder="Ej: Enviar Dossier y coordinar entrevista"
              value={nextAction}
              onChange={(e) => setNextAction(e.target.value)}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="opp-owner">
              Responsable comercial
            </label>
            <select
              id="opp-owner"
              className="field"
              value={ownerId}
              onChange={(e) => setOwnerId(e.target.value)}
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

          <div className="sm:col-span-2">
            <label className="field-label" htmlFor="opp-obs">
              Observaciones
            </label>
            <textarea
              id="opp-obs"
              className="field"
              placeholder="Notas sobre ubicación deseada, condiciones comerciales, socio, etc."
              value={observations}
              onChange={(e) => setObservations(e.target.value)}
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            {record ? 'Guardar cambios' : 'Crear oportunidad'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
