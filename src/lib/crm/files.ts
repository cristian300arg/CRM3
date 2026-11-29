import Papa from 'papaparse';
import type { RecordData, Field, JsonValue } from './model';
import { safeCell, fieldValue } from './model';

export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function normalizeHeader(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\-./()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function excelCellText(cell: { value: unknown; text?: string }): string {
  const val = cell.value;
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${val.getUTCFullYear()}-${pad(val.getUTCMonth() + 1)}-${pad(val.getUTCDate())}`;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part) => String((part as { text?: unknown }).text ?? '')).join('').trim();
    }
    if ('result' in obj && obj.result !== undefined && obj.result !== null) {
      if (obj.result instanceof Date && !Number.isNaN(obj.result.getTime())) {
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${obj.result.getUTCFullYear()}-${pad(obj.result.getUTCMonth() + 1)}-${pad(obj.result.getUTCDate())}`;
      }
      return String(obj.result).trim();
    }
    if (typeof obj.text === 'string') return obj.text.trim();
  }
  return String(cell.text ?? val ?? '').trim();
}

export async function readSheet(file: File): Promise<Record<string, string>[]> {
  if (file.name.toLowerCase().endsWith('.csv')) {
    const rawText = await file.text();
    const result = Papa.parse<Record<string, string>>(rawText, {
      header: true,
      delimiter: '',
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.replace(/^\uFEFF/, '').trim(),
    });
    if (result.errors.length && result.data.length === 0) {
      throw new Error(`CSV inválido: ${result.errors[0]?.message ?? 'Revisá el archivo'}`);
    }
    return result.data
      .map((row) => {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(row)) {
          const key = k.trim();
          if (!key) continue;
          clean[key] = String(v ?? '').trim();
        }
        return clean;
      })
      .filter((r) => Object.values(r).some((v) => v !== ''));
  }
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    throw new Error('Seleccioná un archivo CSV o Excel (.xlsx).');
  }
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const sheet = book.worksheets[0];
  if (!sheet) throw new Error('El archivo no tiene hojas.');

  // Find header row (usually row 1, or first non-empty row within top 5 rows)
  let headerRowNum = 1;
  for (let rIdx = 1; rIdx <= Math.min(5, sheet.rowCount); rIdx++) {
    const row = sheet.getRow(rIdx);
    let nonEmpty = 0;
    row.eachCell((cell) => {
      if (excelCellText(cell)) nonEmpty++;
    });
    if (nonEmpty >= 2 || (nonEmpty >= 1 && rIdx === 1)) {
      headerRowNum = rIdx;
      break;
    }
  }

  const headers: string[] = [];
  const usedHeaders = new Map<string, number>();
  sheet.getRow(headerRowNum).eachCell((cell, n) => {
    const base = excelCellText(cell);
    if (!base) return;
    const count = usedHeaders.get(base) ?? 0;
    usedHeaders.set(base, count + 1);
    headers[n - 1] = count === 0 ? base : `${base} (${count + 1})`;
  });

  const rows: Record<string, string>[] = [];
  sheet.eachRow((row, n) => {
    if (n <= headerRowNum) return;
    const r: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (!h) return;
      const cell = row.getCell(i + 1);
      r[h] = excelCellText(cell);
    });
    if (Object.values(r).some((v) => v.trim())) rows.push(r);
  });
  return rows;
}

export function parseFlexibleNumber(raw: string): number {
  const cleaned = raw
    .replace(/^(ars|usd|us\$|\$|eur|€)\s*/i, '')
    .replace(/\s+/g, '')
    .replace(/[^\d.,-]/g, '');
  if (!cleaned) return 0;

  // Handle Argentine/European thousands dots and decimal comma (e.g. 1.500.000 or 50.000,50)
  const hasDot = cleaned.includes('.');
  const hasComma = cleaned.includes(',');
  let normalized = cleaned;
  if (hasDot && hasComma) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = cleaned.split(',');
    normalized = parts.length === 2 && parts[1].length <= 2 ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
  } else if (hasDot) {
    const parts = cleaned.split('.');
    // If multiple dots (1.500.000) or single dot with 3 digits after it (50.000), treat dot as thousands separator
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  if (Number.isNaN(num)) {
    throw new Error(`Número inválido ("${raw}").`);
  }
  return num;
}

export function parseFlexibleDate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(trimmed)) return trimmed.slice(0, 10);

  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:\s.*)?$/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const mNum = Number(month);
    const dNum = Number(day);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${year}-${month}-${day}`;
    }
  }

  // YYYY/MM/DD
  const ymd = trimmed.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }

  throw new Error(`Fecha inválida ("${raw}"). Usá formato AAAA-MM-DD o DD/MM/AAAA.`);
}

const FIELD_SYNONYMS: Record<string, string[]> = {
  // Common / Investors / Leads
  name: [
    'nombre y apellido',
    'nombre completo',
    'apellido y nombre',
    'full name',
    'fullname',
    'nombre del lead',
    'nombre del contacto',
    'nombre del inversor',
    'nombre inversor',
    'nombre lead',
    'lead',
    'contacto',
    'cliente',
    'inversor',
    'interesado',
    'postulante',
    'nombre',
    'nombres',
    'first name',
    'firstname',
    'nombre de pila',
    'name',
  ],
  brand_name: [
    'nombre de la marca',
    'nombre marca',
    'marca',
    'nombre comercial',
    'brand',
    'brand name',
    'franquicia',
    'empresa',
    'razon social',
    'nombre',
    'name',
  ],
  phone: [
    'telefono',
    'tel',
    'telefono movil',
    'telefono celular',
    'celular',
    'cel',
    'movil',
    'phone',
    'phone number',
    'nro telefono',
    'numero de telefono',
    'numero telefono',
    'contacto telefonico',
  ],
  whatsapp: [
    'whatsapp',
    'wsp',
    'wa',
    'nro whatsapp',
    'numero whatsapp',
    'telefono whatsapp',
    'whatsapp business',
  ],
  email: [
    'correo electronico',
    'correo',
    'email',
    'e mail',
    'mail',
    'email address',
    'casilla',
    'direccion de correo',
  ],
  city: [
    'localidad ciudad',
    'localidad',
    'ciudad',
    'city',
    'municipio',
    'partido',
    'barrio',
    'ubicacion',
    'domicilio',
    'zona',
  ],
  province: [
    'provincia',
    'estado provincia',
    'provincia estado',
    'state',
    'region',
    'jurisdiccion',
  ],
  activity: [
    'actividad laboral o empresarial',
    'actividad laboral',
    'actividad empresarial',
    'actividad',
    'ocupacion',
    'profesion',
    'rubro actual',
    'trabajo',
    'empresa actual',
  ],
  capital: [
    'capital disponible ars',
    'capital disponible',
    'capital',
    'presupuesto',
    'presupuesto disponible',
    'monto disponible',
    'liquidez',
    'disponibilidad',
    'fondos disponibles',
  ],
  estimated_investment: [
    'inversion estimada ars',
    'inversion estimada',
    'inversion',
    'monto inversion',
    'ticket',
    'ticket estimado',
  ],
  investment_range: [
    'rango de inversion',
    'rango inversion',
    'rango',
    'franja de inversion',
  ],
  experience: [
    'experiencia comercial',
    'experiencia',
    'experiencia previa',
    'antecedentes',
  ],
  interests: [
    'rubros de interes',
    'rubro de interes',
    'rubros',
    'rubro',
    'sectores de interes',
    'sector de interes',
    'interes rubro',
  ],
  franchise_interests: [
    'franquicias de interes',
    'franquicia de interes',
    'franquicia',
    'franquicias',
    'marca de interes',
    'marcas de interes',
    'marca',
    'campana franquicia',
  ],
  interest_level: [
    'nivel de interes',
    'interes',
    'temperatura',
    'prioridad lead',
    'calificacion',
  ],
  source: [
    'origen del contacto',
    'origen',
    'fuente',
    'source',
    'canal de ingreso',
    'medio',
    'campana',
    'utm source',
    'formulario',
    'meta',
  ],
  entry_date: [
    'fecha de ingreso',
    'fecha ingreso',
    'fecha de alta',
    'fecha alta',
    'fecha creacion',
    'fecha de creacion',
    'fecha registro',
    'created time',
    'created at',
    'fecha',
  ],
  last_contact_at: [
    'ultimo contacto',
    'fecha ultimo contacto',
    'ultima actividad',
    'ultimo seguimiento',
  ],
  next_action: [
    'proxima accion',
    'siguiente accion',
    'proximo paso',
    'siguiente paso',
    'seguimiento',
  ],
  observations: [
    'observaciones',
    'observacion',
    'notas',
    'nota',
    'comentarios',
    'comentario',
    'detalle',
    'mensaje',
    'consulta',
  ],
  status: [
    'estado',
    'estado comercial',
    'estado del lead',
    'etapa',
    'etapa del ciclo',
    'status',
    'stage',
    'situacion',
  ],
  advisor: [
    'responsable',
    'asesor',
    'asesor responsable',
    'propietario',
    'vendedor',
    'consultor',
    'owner',
    'asignado a',
  ],
  // Brand specific
  sector: ['rubro', 'sector', 'categoria', 'industria'],
  subsector: ['subrubro', 'subsector', 'especialidad'],
  description: ['descripcion de la actividad', 'descripcion', 'actividad', 'detalle'],
  approx_start_date: [
    'fecha de inicio aprox',
    'fecha de inicio aproximada',
    'fecha inicio aprox',
    'inicio aprox',
    'fecha de inicio',
    'fecha inicio',
  ],
  start_year: ['ano de inicio', 'anio de inicio', 'inicio', 'ano'],
  trajectory: ['trayectoria', 'historia', 'antiguedad'],
  total_stores: [
    'cantidad de locales',
    'locales totales',
    'total locales',
    'cantidad locales',
    'locales',
    'sucursales totales',
  ],
  own_branches: ['sucursales propias', 'locales propios', 'propias'],
  franchises: ['franquicias', 'locales franquiciados', 'sucursales franquiciadas'],
  locations: ['localizacion de sucursales', 'localizacion', 'ubicaciones', 'ciudades'],
  premises: ['tipo de local', 'formato de local', 'caracteristicas del local'],
  website: ['pagina web', 'sitio web', 'web', 'url', 'website'],
  instagram: ['link de ig', 'link ig', 'link de instagram', 'instagram', 'ig', 'usuario instagram'],
  facebook: ['facebook', 'fb'],
  tiktok: ['tiktok', 'tik tok'],
  ig_followers: ['seguidores', 'seguidores ig', 'followers', 'cantidad seguidores'],
  qualifies: ['califica', 'calificacion', 'apta', 'apto'],
  contacted: ['contactado', 'se contacto', 'contactada'],
  contact_status: [
    'estado de contacto',
    'estado contacto',
    'estado del contacto',
    'situacion de contacto',
  ],
  next_step: ['proximo paso', 'siguiente paso', 'proxima accion', 'siguiente accion'],
  prospected_by: ['prospectada por', 'prospectado por', 'prospector', 'captada por'],
  owner: [
    'nombre del responsable',
    'responsable',
    'titular o responsable',
    'titular',
    'dueno',
    'contacto principal',
  ],
  contact_position: ['cargo del contacto', 'cargo', 'puesto'],
  first_contact: [
    '1 er contacto',
    '1er contacto',
    'fecha del primer contacto',
    'primer contacto',
    'fecha contacto',
    'fecha',
  ],
  contact_channel: ['medio de contacto', 'canal'],
  contact_result: ['resultado del contacto', 'resultado'],
  meeting_date: ['fecha de reunion', 'reunion'],
};

const LAST_NAME_SYNONYMS = [
  'apellido',
  'apellidos',
  'last name',
  'lastname',
  'surname',
  'second name',
];

const FIRST_NAME_ONLY_SYNONYMS = [
  'nombre',
  'nombres',
  'first name',
  'firstname',
  'nombre de pila',
];

export function autoMapColumns(
  columns: string[],
  fields: Field[],
  table: 'brands' | 'investors',
): {
  mapping: Record<string, string>;
  combineNameWith: string;
  extraMapping: { status: string; advisor: string };
} {
  const normalizedCols = columns.map((col) => ({
    raw: col,
    norm: normalizeHeader(col),
  }));

  const usedCols = new Set<string>();
  const mapping: Record<string, string> = {};

  function findMatch(candidates: string[]): string {
    // Pass 1: exact normalized match in priority order
    for (const alias of candidates) {
      const hit = normalizedCols.find((c) => !usedCols.has(c.raw) && c.norm === alias);
      if (hit) {
        usedCols.add(hit.raw);
        return hit.raw;
      }
    }
    // Pass 2: word-boundary or multi-word phrase match (prevents short substrings matching unrelated headers)
    for (const alias of candidates) {
      if (alias.length < 4) continue;
      const isMultiWord = alias.includes(' ');
      const hit = normalizedCols.find((c) => {
        if (usedCols.has(c.raw)) return false;
        if (isMultiWord && c.norm.includes(alias)) return true;
        return ` ${c.norm} `.includes(` ${alias} `);
      });
      if (hit) {
        usedCols.add(hit.raw);
        return hit.raw;
      }
    }
    return '';
  }

  // Order fields so more specific ones (like whatsapp vs phone, name) map cleanly
  for (const f of fields) {
    const keyLookup = table === 'brands' && f.key === 'name' ? 'brand_name' : f.key;
    const aliases = [
      normalizeHeader(f.label),
      normalizeHeader(f.key),
      ...(FIELD_SYNONYMS[keyLookup] ?? []),
    ];
    mapping[f.key] = findMatch(Array.from(new Set(aliases)));
  }

  // Detect separate Apellido column to combine into Nombre y apellido when applicable
  let combineNameWith = '';
  if (table === 'investors' && mapping.name) {
    const mappedNameNorm = normalizeHeader(mapping.name);
    const isSingleFirstNameCol =
      FIRST_NAME_ONLY_SYNONYMS.includes(mappedNameNorm) ||
      !mappedNameNorm.includes('apellido');
    if (isSingleFirstNameCol) {
      const lastCol = normalizedCols.find(
        (c) => !usedCols.has(c.raw) && LAST_NAME_SYNONYMS.includes(c.norm),
      );
      if (lastCol) {
        combineNameWith = lastCol.raw;
        usedCols.add(lastCol.raw);
      }
    }
  }

  const statusCol = findMatch(FIELD_SYNONYMS.status);
  const advisorCol = table === 'investors' ? findMatch(FIELD_SYNONYMS.advisor) : '';

  return {
    mapping,
    combineNameWith,
    extraMapping: {
      status: statusCol,
      advisor: advisorCol,
    },
  };
}

export function importPayload(
  row: Record<string, string>,
  fields: Field[],
  mapping: Record<string, string>,
  options?: {
    combineNameWith?: string;
    extraMapping?: { status?: string; advisor?: string };
    resolveAdvisorId?: (rawAdvisor: string) => string | null;
  },
) {
  const payload: Record<string, JsonValue> = {};
  const details: Record<string, JsonValue> = {};
  for (const f of fields) {
    const col = mapping[f.key];
    let raw = (col ? row[col] : '')?.trim() ?? '';

    if (f.key === 'name' && options?.combineNameWith) {
      const lastPart = (row[options.combineNameWith] ?? '').trim();
      if (lastPart && !raw.toLowerCase().endsWith(lastPart.toLowerCase())) {
        raw = [raw, lastPart].filter(Boolean).join(' ').trim();
      }
    }

    if (f.required && !raw) {
      throw new Error(`Falta ${f.label}.`);
    }

    let v: JsonValue = raw;
    if (f.type === 'number') {
      v = raw ? parseFlexibleNumber(raw) : 0;
    } else if (f.type === 'date') {
      v = raw ? parseFlexibleDate(raw) : null;
    }

    if (f.main) payload[f.key] = v;
    else if (v !== '' && v !== null) details[f.key] = v;
  }

  const statusCol = options?.extraMapping?.status;
  if (statusCol) {
    const rawStatus = (row[statusCol] ?? '').trim();
    if (rawStatus) payload.status = rawStatus;
  }

  const advisorCol = options?.extraMapping?.advisor;
  if (advisorCol && options?.resolveAdvisorId) {
    const rawAdvisor = (row[advisorCol] ?? '').trim();
    if (rawAdvisor) {
      const matchedId = options.resolveAdvisorId(rawAdvisor);
      if (matchedId) payload.advisor_id = matchedId;
    }
  }

  payload.details = details;
  return payload;
}

export async function exportSheet(
  rows: RecordData[],
  fields: Field[],
  name: string,
  format: 'csv' | 'xlsx',
) {
  const headers = [...fields.map((f) => f.label), 'Estado', 'ID'];
  const values = rows.map((r) => [
    ...fields.map((f) => safeCell(fieldValue(r, f.key))),
    safeCell(r.status),
    r.id,
  ]);
  if (format === 'csv') {
    download(
      `${name}.csv`,
      '\uFEFF' + Papa.unparse({ fields: headers, data: values }),
      'text/csv;charset=utf-8',
    );
    return;
  }
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(name);
  sheet.addRow(headers);
  sheet.addRows(values);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((c) => {
    c.width = 25;
  });
  const data = await book.xlsx.writeBuffer();
  download(
    `${name}.xlsx`,
    new Uint8Array(data),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}

export async function exportTemplate(fields: Field[], name: string, format: 'csv' | 'xlsx') {
  const headers = fields.map((f) => f.label);
  const sample = fields.map((f) =>
    f.type === 'date' ? '2026-11-27' : f.type === 'number' ? '0' : f.required ? 'Ejemplo' : '',
  );
  if (format === 'csv') {
    download(
      `plantilla_${name}.csv`,
      '\uFEFF' + Papa.unparse({ fields: headers, data: [sample] }),
      'text/csv;charset=utf-8',
    );
    return;
  }
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(`Plantilla ${name}`);
  sheet.addRow(headers);
  sheet.addRow(sample);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((c) => {
    c.width = 24;
  });
  const data = await book.xlsx.writeBuffer();
  download(
    `plantilla_${name}.xlsx`,
    new Uint8Array(data),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}

export async function buildBackupZip(collections: Record<string, unknown[]>) {
  const { zipSync, strToU8 } = await import('fflate');
  const files: Record<string, Uint8Array> = {
    'respaldo.json': strToU8(
      JSON.stringify(
        {
          app: 'CRM 300 ARGENTINA',
          exported_at: new Date().toISOString(),
          counts: Object.fromEntries(
            Object.entries(collections).map(([k, v]) => [k, v.length]),
          ),
        },
        null,
        2,
      ),
    ),
  };
  for (const [name, list] of Object.entries(collections)) {
    files[`datos/${name}.json`] = strToU8(JSON.stringify(list, null, 2));
  }
  const zipped = zipSync(files, { level: 6 });
  download(
    `respaldo-crm-300-${new Date().toISOString().slice(0, 10)}.zip`,
    new Uint8Array(zipped),
    'application/zip',
  );
}
