import type { RecordData } from './model';

export interface LeadComputedMeta {
  phone: string;
  whatsapp: string;
  email: string;
  franchises: string[];
  franchiseIds: string[];
  lastContactAt: string | null;
  nextTask: RecordData | null;
  openOpportunitiesCount: number;
}

export function getLeadEmail(lead: RecordData, contacts: RecordData[]): string {
  const direct = String(lead.details?.email ?? lead.email ?? '').trim();
  if (direct) return direct;
  const linked = contacts.find((c) => c.investor_id === lead.id && c.email);
  return String(linked?.email ?? '').trim();
}

export function getLeadPhone(lead: RecordData, contacts: RecordData[]): string {
  const direct = String(lead.details?.phone ?? lead.phone ?? '').trim();
  if (direct) return direct;
  const wa = String(lead.details?.whatsapp ?? '').trim();
  if (wa) return wa;
  const linked = contacts.find((c) => c.investor_id === lead.id && c.phone);
  return String(linked?.phone ?? '').trim();
}

export function getLeadWhatsapp(lead: RecordData, contacts: RecordData[]): string {
  const wa = String(lead.details?.whatsapp ?? '').trim();
  if (wa) return wa;
  return getLeadPhone(lead, contacts);
}

export function getLeadFranchises(
  lead: RecordData,
  brands: RecordData[],
  brandInvestors: RecordData[],
  opportunities: RecordData[],
): { names: string[]; brandIds: string[] } {
  const names = new Set<string>();
  const brandIds = new Set<string>();

  for (const link of brandInvestors) {
    if (link.investor_id === lead.id && link.brand_id) {
      brandIds.add(link.brand_id);
      const b = brands.find((x) => x.id === link.brand_id);
      if (b?.name) names.add(b.name);
    }
  }

  for (const opp of opportunities) {
    if (opp.investor_id === lead.id) {
      if (opp.brand_id) {
        brandIds.add(opp.brand_id);
        const b = brands.find((x) => x.id === opp.brand_id);
        if (b?.name) names.add(b.name);
      }
      if (opp.franchise_name) {
        names.add(opp.franchise_name);
      }
    }
  }

  const rawText = String(lead.details?.franchise_interests ?? '').trim();
  if (rawText) {
    rawText
      .split(/[,;/]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((s) => names.add(s));
  }

  return {
    names: Array.from(names),
    brandIds: Array.from(brandIds),
  };
}

export function getLeadLastContact(
  lead: RecordData,
  calls: RecordData[],
  messages: RecordData[],
): string | null {
  const candidates: string[] = [];

  const manual = String(lead.details?.last_contact_at ?? '').trim();
  if (manual) {
    candidates.push(manual.length === 10 ? `${manual}T12:00:00.000Z` : manual);
  }

  for (const c of calls) {
    if (c.investor_id === lead.id && c.occurred_at) {
      candidates.push(c.occurred_at);
    }
  }

  for (const m of messages) {
    if (m.investor_id === lead.id && m.occurred_at) {
      candidates.push(m.occurred_at);
    }
  }

  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => b.localeCompare(a))[0] ?? null;
}

export function getLeadNextTask(leadId: string, tasks: RecordData[]): RecordData | null {
  const pending = tasks
    .filter((t) => t.investor_id === leadId && t.status !== 'Completada')
    .sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));
  return pending[0] ?? null;
}

export function computeLeadMeta(
  lead: RecordData,
  params: {
    contacts: RecordData[];
    brands: RecordData[];
    brandInvestors: RecordData[];
    opportunities: RecordData[];
    calls: RecordData[];
    messages: RecordData[];
    tasks: RecordData[];
  },
): LeadComputedMeta {
  const phone = getLeadPhone(lead, params.contacts);
  const whatsapp = getLeadWhatsapp(lead, params.contacts);
  const email = getLeadEmail(lead, params.contacts);
  const { names, brandIds } = getLeadFranchises(
    lead,
    params.brands,
    params.brandInvestors,
    params.opportunities,
  );
  const lastContactAt = getLeadLastContact(lead, params.calls, params.messages);
  const nextTask = getLeadNextTask(lead.id, params.tasks);
  const openOpportunitiesCount = params.opportunities.filter(
    (o) => o.investor_id === lead.id && o.outcome_status !== 'Ganada' && o.outcome_status !== 'Perdida',
  ).length;

  return {
    phone,
    whatsapp,
    email,
    franchises: names,
    franchiseIds: brandIds,
    lastContactAt,
    nextTask,
    openOpportunitiesCount,
  };
}
