import Papa from 'papaparse';
import type { RecordData, Field, JsonValue } from './model';
import { brandFields, investorFields, safeCell, fieldValue } from './model';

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

function excelSerialToIso(serial: number): string {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return '';
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function excelCellText(cell: { value: unknown; text?: string; numFmt?: string }): string {
  const val = cell.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'boolean') return val ? 'Sí' : 'No';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${val.getUTCFullYear()}-${pad(val.getUTCMonth() + 1)}-${pad(val.getUTCDate())}`;
  }
  if (typeof val === 'number') {
    const fmt = String(cell.numFmt ?? '').toLowerCase();
    if (
      val >= 25569 &&
      val <= 70000 &&
      (fmt.includes('yy') || fmt.includes('dd') || fmt.includes('mm')) &&
      !fmt.includes('$')
    ) {
      const iso = excelSerialToIso(val);
      if (iso) return iso;
    }
    return String(val).trim();
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('error' in obj) return '';
    if (Array.isArray(obj.richText)) {
      return obj.richText.map((part) => String((part as { text?: unknown }).text ?? '')).join('').trim();
    }
    if ('hyperlink' in obj) {
      const txt = typeof obj.text === 'string' ? obj.text.trim() : '';
      const link = typeof obj.hyperlink === 'string' ? obj.hyperlink.trim() : '';
      if (txt && !txt.startsWith('mailto:') && !txt.startsWith('http')) {
        // Keep hyperlink if text looks truncated or generic, else prefer clean text unless link is URL
        if (link.startsWith('http') && !txt.includes('.')) return link;
        return txt;
      }
      return (link.replace(/^mailto:/i, '') || txt).trim();
    }
    if ('result' in obj && obj.result !== undefined && obj.result !== null) {
      if (obj.result instanceof Date && !Number.isNaN(obj.result.getTime())) {
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${obj.result.getUTCFullYear()}-${pad(obj.result.getUTCMonth() + 1)}-${pad(obj.result.getUTCDate())}`;
      }
      if (typeof obj.result === 'boolean') return obj.result ? 'Sí' : 'No';
      if (typeof obj.result === 'object' && 'error' in (obj.result as Record<string, unknown>)) {
        return '';
      }
      return String(obj.result).trim();
    }
    if (typeof obj.text === 'string') return obj.text.trim();
  }
  return String(cell.text ?? val ?? '').trim();
}

export type WorkbookSheetResult = {
  sheetNames: string[];
  readSheetByName: (sheetName?: string) => Record<string, string>[];
};

export async function readWorkbookSheets(file: File): Promise<WorkbookSheetResult> {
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
    const parsedRows = result.data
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
    return {
      sheetNames: ['CSV'],
      readSheetByName: () => parsedRows,
    };
  }
  if (!file.name.toLowerCase().endsWith('.xlsx')) {
    throw new Error('Seleccioná un archivo CSV o Excel (.xlsx).');
  }
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await file.arrayBuffer());
  const nonEmptySheets = book.worksheets.filter((s) => s.rowCount > 0);
  if (nonEmptySheets.length === 0) {
    throw new Error('El archivo no tiene hojas con datos.');
  }

  const sheetNames = nonEmptySheets.map((s) => s.name);

  function parseWorksheet(sheetName?: string): Record<string, string>[] {
    const sheet =
      (sheetName ? nonEmptySheets.find((s) => s.name === sheetName) : undefined) ??
      nonEmptySheets[0];
    if (!sheet) return [];

    // Find real header row within top 10 rows (pick row with highest non-empty text cells)
    let headerRowNum = 1;
    let bestScore = -1;
    const scanLimit = Math.min(10, sheet.rowCount);
    for (let rIdx = 1; rIdx <= scanLimit; rIdx++) {
      const row = sheet.getRow(rIdx);
      let nonEmpty = 0;
      let textCells = 0;
      row.eachCell((cell) => {
        const txt = excelCellText(cell);
        if (txt) {
          nonEmpty++;
          if (Number.isNaN(Number(txt))) textCells++;
        }
      });
      const score = nonEmpty >= 2 ? textCells * 2 + nonEmpty : nonEmpty === 1 && rIdx === 1 ? 1 : 0;
      if (score > bestScore && nonEmpty >= 2) {
        bestScore = score;
        headerRowNum = rIdx;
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

  return {
    sheetNames,
    readSheetByName: parseWorksheet,
  };
}

export async function readSheet(file: File): Promise<Record<string, string>[]> {
  const wb = await readWorkbookSheets(file);
  return wb.readSheetByName(wb.sheetNames[0]);
}

const GARBAGE_TOKENS = new Set([
  '-',
  '--',
  '---',
  '—',
  '–',
  'n/a',
  'na',
  'n.a.',
  's/d',
  'sd',
  'sin dato',
  'sin datos',
  'sin info',
  'sin informacion',
  'sin información',
  'ninguno',
  'ninguna',
  'null',
  'undefined',
  'nan',
  '[object object]',
  'no aplica',
  'no tiene',
  'sin definir',
]);

export function cleanBlankToken(raw: string | undefined | null): string {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  if (GARBAGE_TOKENS.has(s.toLowerCase())) return '';
  return s;
}

export function parseFlexibleNumber(raw: string): number {
  const trimmed = cleanBlankToken(raw);
  if (!trimmed) return 0;
  if (/^(no|sin|pendiente|aprox\.?|\?)$/i.test(trimmed)) return 0;

  let working = trimmed
    .toLowerCase()
    .replace(/^(ars|usd|us\$|u\$s|\$|eur|€)\s*/i, '')
    .replace(/\b(aprox\.?|aproximadamente|locales|sucursales|franquicias|seguidores)\b/g, '')
    .trim();

  // If it's a range like "3 a 5", "10 - 15", "5 / 8", take the first numeric segment
  const rangeMatch = working.match(/^([\d.,]+)\s*(?:a|al|hasta|-|\/)\s*[\d.,]+/i);
  if (rangeMatch) {
    working = rangeMatch[1];
  }

  let multiplier = 1;
  if (/\d\s*(millones|millon|millón|m)\b/i.test(working)) {
    multiplier = 1_000_000;
    working = working.replace(/(millones|millon|millón|m)\b/gi, '');
  } else if (/\d\s*(mil|k)\b/i.test(working)) {
    multiplier = 1_000;
    working = working.replace(/(mil|k)\b/gi, '');
  }

  const cleaned = working.replace(/\s+/g, '').replace(/[^\d.,-]/g, '');
  if (!cleaned || cleaned === '-') return 0;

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
    normalized =
      parts.length === 2 && parts[1].length <= 2 ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const num = Number(normalized);
  if (Number.isNaN(num)) {
    return 0;
  }
  return Math.max(0, Math.round(num * multiplier));
}

const SPANISH_MONTHS: Record<string, string> = {
  ene: '01',
  enero: '01',
  jan: '01',
  feb: '02',
  febrero: '02',
  mar: '03',
  marzo: '03',
  abr: '04',
  abril: '04',
  apr: '04',
  may: '05',
  mayo: '05',
  jun: '06',
  junio: '06',
  jul: '07',
  julio: '07',
  ago: '08',
  agosto: '08',
  aug: '08',
  sep: '09',
  sept: '09',
  septiembre: '09',
  setiembre: '09',
  oct: '10',
  octubre: '10',
  nov: '11',
  noviembre: '11',
  dic: '12',
  diciembre: '12',
  dec: '12',
};

export function parseFlexibleDate(raw: string, options?: { lenient?: boolean }): string {
  const trimmed = cleanBlankToken(raw);
  if (!trimmed) return '';
  if (/^(sin fecha|pendiente|no aplica|no)$/i.test(trimmed)) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}[T\s]/.test(trimmed)) return trimmed.slice(0, 10);

  // Excel serial number stored as text (e.g. "45782")
  if (/^\d{5}(?:\.\d+)?$/.test(trimmed)) {
    const iso = excelSerialToIso(Number(trimmed));
    if (iso) return iso;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmy = trimmed.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})(?:\s.*)?$/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    const mNum = Number(month);
    const dNum = Number(day);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${year}-${month}-${day}`;
    }
    // Possibly MM/DD/YYYY
    if (dNum >= 1 && dNum <= 12 && mNum >= 1 && mNum <= 31) {
      return `${year}-${day}-${month}`;
    }
  }

  // Short DD/MM without year -> assume current year
  const dmShort = trimmed.match(/^(\d{1,2})[/.\-](\d{1,2})$/);
  if (dmShort) {
    const dNum = Number(dmShort[1]);
    const mNum = Number(dmShort[2]);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      const year = new Date().getFullYear();
      return `${year}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
    }
  }

  // YYYY/MM/DD
  const ymd = trimmed.match(/^(\d{4})[/.\-](\d{1,2})[/.\-](\d{1,2})/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  }

  // Spanish "15 nov 2025" / "15 de noviembre de 2025" / "noviembre 2025"
  const norm = normalizeHeader(trimmed);
  const esDayMonth = norm.match(/^(\d{1,2})\s+(?:de\s+)?([a-z]+)(?:\s+(?:de\s+)?(\d{2,4}))?$/);
  if (esDayMonth && SPANISH_MONTHS[esDayMonth[2]]) {
    const day = esDayMonth[1].padStart(2, '0');
    const month = SPANISH_MONTHS[esDayMonth[2]];
    const rawYear = esDayMonth[3] ?? String(new Date().getFullYear());
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    return `${year}-${month}-${day}`;
  }
  const esMonthYear = norm.match(/^([a-z]+)\s+(?:de\s+)?(\d{2,4})$/);
  if (esMonthYear && SPANISH_MONTHS[esMonthYear[1]]) {
    const month = SPANISH_MONTHS[esMonthYear[1]];
    const year = esMonthYear[2].length === 2 ? `20${esMonthYear[2]}` : esMonthYear[2];
    return `${year}-${month}-01`;
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime()) && parsed.getUTCFullYear() >= 1990 && parsed.getUTCFullYear() <= 2100) {
    return parsed.toISOString().slice(0, 10);
  }

  if (options?.lenient) return '';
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
  whatsapp: [
    'whatsapp',
    'wsp',
    'wa',
    'nro whatsapp',
    'numero whatsapp',
    'telefono whatsapp',
    'telefono / whatsapp',
    'telefono whatsapp',
    'cel whatsapp',
    'whatsapp business',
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
  email: [
    'mail correo electronico',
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
    'ocupacion',
    'profesion',
    'rubro actual',
    'trabajo',
    'empresa actual',
    'actividad',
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
    'sectores de interes',
    'sector de interes',
    'interes rubro',
  ],
  franchise_interests: [
    'franquicias de interes',
    'franquicia de interes',
    'franquicias',
    'marca de interes',
    'marcas de interes',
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
    'detalles',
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
  description: ['descripcion de la actividad', 'descripcion', 'actividad comercial', 'actividad'],
  approx_start_date: [
    'fecha de inicio aprox',
    'fecha de inicio aproximada',
    'fecha inicio aprox',
    'inicio aprox',
    'fecha de inicio',
    'fecha inicio',
  ],
  start_year: ['ano de inicio', 'anio de inicio', 'ano inicio', 'anio inicio', 'ano'],
  trajectory: ['trayectoria', 'historia', 'antiguedad'],
  total_stores: [
    'cantidad de locales',
    'locales totales',
    'total locales',
    'cantidad locales',
    'locales',
    'sucursales totales',
    'total sucursales',
  ],
  own_branches: ['sucursales propias', 'locales propios', 'propias'],
  franchises: ['franquicias', 'locales franquiciados', 'sucursales franquiciadas'],
  locations: ['localizacion de sucursales', 'localizacion', 'ubicaciones', 'ciudades'],
  premises: ['tipo de local', 'formato de local', 'caracteristicas del local'],
  website: ['pagina web', 'sitio web', 'web', 'url', 'website'],
  instagram: ['link de instagram', 'link de ig', 'link ig', 'link instagram', 'instagram', 'ig', 'usuario instagram'],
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
    '1er contacto',
    '1 er contacto',
    'fecha del primer contacto',
    'fecha primer contacto',
    'fecha 1er contacto',
    'primer contacto',
    'fecha contacto',
  ],
  contact_channel: ['medio de contacto', 'canal'],
  contact_result: ['resultado del contacto', 'resultado'],
  meeting_date: ['fecha de reunion', 'fecha reunion', 'reunion'],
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
  sampleRows: Record<string, string>[] = [],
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

  function findExact(candidates: string[]): string {
    for (const alias of candidates) {
      const hit = normalizedCols.find((c) => !usedCols.has(c.raw) && c.norm === alias);
      if (hit) {
        usedCols.add(hit.raw);
        return hit.raw;
      }
    }
    return '';
  }

  function findFuzzy(candidates: string[]): string {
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

  const orderedKeys =
    table === 'brands'
      ? [
          'name',
          'sector',
          'subsector',
          'meeting_date',
          'first_contact',
          'prospected_by',
          'owner',
          'contact_position',
          'whatsapp',
          'phone',
          'email',
          'own_branches',
          'franchises',
          'total_stores',
          'instagram',
          'facebook',
          'tiktok',
          'website',
          'ig_followers',
          'province',
          'locations',
          'qualifies',
          'contacted',
          'contact_status',
          'contact_channel',
          'contact_result',
          'next_step',
          'approx_start_date',
          'start_year',
          'trajectory',
          'premises',
          'description',
          'observations',
        ]
      : [
          'name',
          'email',
          'whatsapp',
          'phone',
          'city',
          'province',
          'capital',
          'estimated_investment',
          'investment_range',
          'franchise_interests',
          'interests',
          'interest_level',
          'activity',
          'experience',
          'source',
          'entry_date',
          'last_contact_at',
          'next_action',
          'observations',
        ];

  const orderedFields = [
    ...orderedKeys.map((k) => fields.find((f) => f.key === k)).filter((f): f is Field => Boolean(f)),
    ...fields.filter((f) => !orderedKeys.includes(f.key)),
  ];

  // Pass 1: exact matches across all fields before any fuzzy match steals a column
  for (const f of orderedFields) {
    const keyLookup = table === 'brands' && f.key === 'name' ? 'brand_name' : f.key;
    const aliases = Array.from(
      new Set([
        normalizeHeader(f.label),
        normalizeHeader(f.key),
        ...(FIELD_SYNONYMS[keyLookup] ?? []),
      ]),
    );
    mapping[f.key] = findExact(aliases);
  }

  // Pass 2: fuzzy matches for remaining unmapped fields
  for (const f of orderedFields) {
    if (mapping[f.key]) continue;
    const keyLookup = table === 'brands' && f.key === 'name' ? 'brand_name' : f.key;
    const aliases = Array.from(
      new Set([
        normalizeHeader(f.label),
        normalizeHeader(f.key),
        ...(FIELD_SYNONYMS[keyLookup] ?? []),
      ]),
    );
    mapping[f.key] = findFuzzy(aliases);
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

  const statusCol = findExact(FIELD_SYNONYMS.status) || findFuzzy(FIELD_SYNONYMS.status);
  const advisorCol =
    table === 'investors'
      ? findExact(FIELD_SYNONYMS.advisor) || findFuzzy(FIELD_SYNONYMS.advisor)
      : '';

  // Pass 3: Content-aware verification & automatic column repair from sample rows
  if (sampleRows.length > 0) {
    const sample = sampleRows.slice(0, 30);
    type ColProfile = {
      col: string;
      norm: string;
      nonEmpty: number;
      emailRatio: number;
      phoneRatio: number;
      igRatio: number;
      urlRatio: number;
      provinceRatio: number;
      dateRatio: number;
    };

    const profiles: ColProfile[] = normalizedCols.map(({ raw, norm }) => {
      const vals = sample
        .map((r) => cleanBlankToken(r[raw]))
        .filter(Boolean);
      const n = vals.length;
      if (n === 0) {
        return {
          col: raw,
          norm,
          nonEmpty: 0,
          emailRatio: 0,
          phoneRatio: 0,
          igRatio: 0,
          urlRatio: 0,
          provinceRatio: 0,
          dateRatio: 0,
        };
      }
      let emails = 0;
      let phones = 0;
      let igs = 0;
      let urls = 0;
      let provs = 0;
      let dates = 0;
      for (const v of vals) {
        if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(v)) emails++;
        const digits = v.replace(/\D/g, '');
        if (!/@/.test(v) && !/[a-zA-Z]{4,}/.test(v.replace(/tel|cel|wsp|whatsapp|wa/gi, '')) && digits.length >= 7 && digits.length <= 15) {
          phones++;
        }
        if (/instagram\.com|instagr\.am|^@[a-zA-Z0-9._]{2,}/i.test(v)) igs++;
        else if (/^(https?:\/\/|www\.)/i.test(v) && !/facebook\.com|tiktok\.com|wa\.me/i.test(v)) urls++;
        const provCheck = PROVINCE_MAP.some(([re]) => re.test(normalizeHeader(v)) || re.test(v));
        if (provCheck) provs++;
        if (parseFlexibleDate(v, { lenient: true })) dates++;
      }
      return {
        col: raw,
        norm,
        nonEmpty: n,
        emailRatio: emails / n,
        phoneRatio: phones / n,
        igRatio: igs / n,
        urlRatio: urls / n,
        provinceRatio: provs / n,
        dateRatio: dates / n,
      };
    });

    const profileOf = (colName: string) => profiles.find((p) => p.col === colName);
    const assignIfBetter = (
      fieldKey: string,
      scoreFn: (p: ColProfile) => number,
      minScore = 0.45,
    ) => {
      if (!fields.some((f) => f.key === fieldKey)) return;
      const curCol = mapping[fieldKey];
      const curProf = curCol ? profileOf(curCol) : undefined;
      if (curProf && curProf.nonEmpty > 0 && scoreFn(curProf) >= 0.3) return;

      const best = profiles
        .filter((p) => !usedCols.has(p.col) && p.nonEmpty > 0 && scoreFn(p) >= minScore)
        .sort((a, b) => scoreFn(b) - scoreFn(a))[0];
      if (best) {
        if (curCol) usedCols.delete(curCol);
        mapping[fieldKey] = best.col;
        usedCols.add(best.col);
      }
    };

    // Repair swapped Email <-> Phone/other columns if content clearly proves it
    const mappedEmailProf = mapping.email ? profileOf(mapping.email) : undefined;
    const mappedPhoneProf = mapping.phone ? profileOf(mapping.phone) : undefined;
    if (
      mappedEmailProf &&
      mappedPhoneProf &&
      mappedEmailProf.nonEmpty > 0 &&
      mappedPhoneProf.nonEmpty > 0 &&
      mappedEmailProf.phoneRatio >= 0.5 &&
      mappedPhoneProf.emailRatio >= 0.5
    ) {
      const tmp = mapping.email;
      mapping.email = mapping.phone;
      mapping.phone = tmp;
    }

    assignIfBetter('email', (p) => p.emailRatio);
    assignIfBetter('whatsapp', (p) => (p.norm.includes('wa') || p.norm.includes('wsp') || p.norm.includes('whatsapp') ? p.phoneRatio : 0));
    assignIfBetter('phone', (p) => p.phoneRatio);
    assignIfBetter('province', (p) => p.provinceRatio);
    if (table === 'brands') {
      assignIfBetter('instagram', (p) => p.igRatio);
      assignIfBetter('website', (p) => p.urlRatio);
      assignIfBetter('first_contact', (p) => p.dateRatio);
    } else {
      assignIfBetter('entry_date', (p) => p.dateRatio);
    }
  }

  return {
    mapping,
    combineNameWith,
    extraMapping: {
      status: statusCol,
      advisor: advisorCol,
    },
  };
}

// ---------- Data Cleaning & Reorganization Engine ----------

const PROVINCE_MAP: Array<[RegExp, string]> = [
  [/^(caba|capital federal|cap\.?\s*fed\.?|ciudad autonoma de buenos aires|ciudad de buenos aires|autonomous city of buenos aires)$/i, 'CABA'],
  [/^(bs\.?\s*as\.?|buenos aires|provincia de buenos aires|pba|gba|gran buenos aires|amba)$/i, 'Buenos Aires'],
  [/^(cordoba|córdoba|cba\.?)$/i, 'Córdoba'],
  [/^(santa fe|sta\.?\s*fe)$/i, 'Santa Fe'],
  [/^(mendoza|mza\.?)$/i, 'Mendoza'],
  [/^(tucuman|tucumán)$/i, 'Tucumán'],
  [/^(entre rios|entre ríos)$/i, 'Entre Ríos'],
  [/^(rio negro|río negro)$/i, 'Río Negro'],
  [/^(neuquen|neuquén|nqn)$/i, 'Neuquén'],
  [/^salta$/i, 'Salta'],
  [/^san juan$/i, 'San Juan'],
  [/^san luis$/i, 'San Luis'],
  [/^misiones$/i, 'Misiones'],
  [/^corrientes$/i, 'Corrientes'],
  [/^chaco$/i, 'Chaco'],
  [/^chubut$/i, 'Chubut'],
  [/^jujuy$/i, 'Jujuy'],
  [/^la pampa$/i, 'La Pampa'],
  [/^la rioja$/i, 'La Rioja'],
  [/^catamarca$/i, 'Catamarca'],
  [/^formosa$/i, 'Formosa'],
  [/^santiago del estero$/i, 'Santiago del Estero'],
  [/^santa cruz$/i, 'Santa Cruz'],
  [/^(tierra del fuego|tdf)$/i, 'Tierra del Fuego'],
];

const CITY_TO_PROVINCE: Record<string, string> = {
  rosario: 'Santa Fe',
  'santa fe capital': 'Santa Fe',
  rafaela: 'Santa Fe',
  'mar del plata': 'Buenos Aires',
  'la plata': 'Buenos Aires',
  'bahia blanca': 'Buenos Aires',
  tandil: 'Buenos Aires',
  tigre: 'Buenos Aires',
  'san isidro': 'Buenos Aires',
  'vicente lopez': 'Buenos Aires',
  quilmes: 'Buenos Aires',
  lomas: 'Buenos Aires',
  'villa carlos paz': 'Córdoba',
  'rio cuarto': 'Córdoba',
  bariloche: 'Río Negro',
  'san carlos de bariloche': 'Río Negro',
  posadas: 'Misiones',
  resistencia: 'Chaco',
  parana: 'Entre Ríos',
  ushuaia: 'Tierra del Fuego',
  palermo: 'CABA',
  belgrano: 'CABA',
  recoleta: 'CABA',
  caballito: 'CABA',
};

const SECTOR_CANONICAL: Record<string, string> = {
  gastronomia: 'Gastronomía',
  'gastronomia y bebidas': 'Gastronomía',
  alimentos: 'Gastronomía',
  comida: 'Gastronomía',
  restaurante: 'Gastronomía',
  restaurantes: 'Gastronomía',
  cafeteria: 'Cafetería',
  cafe: 'Cafetería',
  heladeria: 'Heladería',
  heladerias: 'Heladería',
  panaderia: 'Panadería',
  indumentaria: 'Indumentaria',
  ropa: 'Indumentaria',
  moda: 'Indumentaria',
  calzado: 'Calzado',
  estetica: 'Estética y Belleza',
  belleza: 'Estética y Belleza',
  peluqueria: 'Estética y Belleza',
  educacion: 'Educación',
  capacitacion: 'Educación',
  tecnologia: 'Tecnología',
  servicios: 'Servicios',
  salud: 'Salud',
  farmacia: 'Salud',
  comercio: 'Comercio',
  retail: 'Comercio',
  hogar: 'Hogar y Deco',
  decoracion: 'Hogar y Deco',
  construccion: 'Construcción',
  inmobiliaria: 'Inmobiliaria',
  automotor: 'Automotor',
  fitness: 'Fitness y Deporte',
  deportes: 'Fitness y Deporte',
  entretenimiento: 'Entretenimiento',
  mascotas: 'Mascotas',
  veterinaria: 'Mascotas',
};

function toSmartTitleCase(text: string): string {
  const minor = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'en', 'con', 'para', 'a']);
  return text
    .trim()
    .split(/\s+/)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && minor.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

export function normalizeProvinceValue(raw: string): { province: string; rescuedCity?: string } {
  const clean = cleanBlankToken(raw);
  if (!clean) return { province: '' };
  const ascii = normalizeHeader(clean);
  for (const [pattern, target] of PROVINCE_MAP) {
    if (pattern.test(ascii) || pattern.test(clean)) {
      return { province: target };
    }
  }
  if (CITY_TO_PROVINCE[ascii]) {
    return {
      province: CITY_TO_PROVINCE[ascii],
      rescuedCity: toSmartTitleCase(clean),
    };
  }
  if (clean === clean.toLowerCase() || clean === clean.toUpperCase()) {
    return { province: toSmartTitleCase(clean) };
  }
  return { province: clean };
}

export function normalizeSectorValue(raw: string): string {
  const clean = cleanBlankToken(raw);
  if (!clean) return '';
  const ascii = normalizeHeader(clean);
  if (SECTOR_CANONICAL[ascii]) return SECTOR_CANONICAL[ascii];
  if (clean === clean.toLowerCase() || clean === clean.toUpperCase()) {
    return toSmartTitleCase(clean);
  }
  return clean;
}

function extractEmail(text: string): string | null {
  const m = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return m ? m[0].toLowerCase() : null;
}

function normalizePhoneText(raw: string): string {
  const clean = cleanBlankToken(raw)
    .replace(/^(tel(?:éfono|efono)?|cel(?:ular)?|wsp|whatsapp|wa)\s*[:.-]?\s*/i, '')
    .trim();
  if (!clean) return '';
  // Reject non-phone words
  const digits = clean.replace(/\D/g, '');
  if (digits.length < 6) return '';
  return clean;
}

function normalizeSocialLink(raw: string, platform: 'instagram' | 'facebook' | 'tiktok'): string {
  const clean = cleanBlankToken(raw);
  if (!clean) return '';
  if (/^(no|no tiene|sin redes|ninguna)$/i.test(clean)) return '';
  const stripTracking = (u: string) => u.split('?')[0].replace(/\/+$/, '');
  if (/^https?:\/\//i.test(clean)) return stripTracking(clean);
  if (clean.includes(`${platform}.com`)) return stripTracking(`https://${clean}`);
  if (platform === 'instagram') {
    const handle = clean.replace(/^@+/, '').replace(/\s+/g, '');
    if (handle && /^[a-zA-Z0-9._]{2,60}$/.test(handle)) {
      return `https://instagram.com/${handle}`;
    }
  }
  return clean;
}

function normalizeWebsiteUrl(raw: string): string {
  const clean = cleanBlankToken(raw);
  if (!clean) return '';
  if (/^(no|no tiene|sin web|ninguna)$/i.test(clean)) return '';
  if (!clean.includes('.') || /\s/.test(clean)) return '';
  const withProto = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
  return withProto.replace(/\?utm_[^#]*/i, '').replace(/\/+$/, '');
}

function normalizeYesNoSelect(raw: string, kind: 'qualifies' | 'contacted'): string {
  const clean = cleanBlankToken(raw);
  if (!clean) return '';
  const n = normalizeHeader(clean);
  if (['si', 's', 'yes', 'true', '1', 'apto', 'apta', 'califica', 'contactado', 'contactada'].includes(n)) {
    return 'Sí';
  }
  if (['no', 'false', '0', 'no califica', 'no apto', 'no apta', 'sin contactar'].includes(n)) {
    return 'No';
  }
  if (kind === 'qualifies') {
    if (['a revisar', 'revisar', 'evaluar', 'a evaluar', 'duda', 'quizas'].includes(n)) {
      return 'A revisar';
    }
    if (['pendiente', 'pendiente de evaluar', 'sin evaluar'].includes(n)) {
      return 'Pendiente de evaluar';
    }
  }
  if (kind === 'contacted') {
    if (['en proceso', 'pendiente', 'iniciado', 'en curso'].includes(n)) {
      return 'En proceso';
    }
  }
  return clean;
}

function matchStageName(rawStatus: string, validStageNames: string[]): string {
  const clean = cleanBlankToken(rawStatus);
  if (!clean) return '';
  const norm = normalizeHeader(clean);
  const direct = validStageNames.find((s) => normalizeHeader(s) === norm);
  if (direct) return direct;
  // Common shorthand aliases
  if (norm.includes('derivad') && norm.includes('venta')) {
    return validStageNames.find((s) => normalizeHeader(s).includes('venta')) ?? clean;
  }
  if (norm === 'contactado' || norm === 'contactada') {
    return validStageNames.find((s) => normalizeHeader(s).startsWith('contactad')) ?? clean;
  }
  if (norm === 'respondio' || norm === 'contesto') {
    return validStageNames.find((s) => normalizeHeader(s) === 'respondio') ?? clean;
  }
  if (norm === 'no califica' || norm === 'descartado' || norm === 'descartada') {
    return (
      validStageNames.find((s) => ['descartada', 'no interesado'].includes(normalizeHeader(s))) ??
      clean
    );
  }
  return clean;
}

export type FieldChange = {
  field: string;
  label: string;
  before: string;
  after: string;
  reason: string;
};

export type CleanupSuggestion = {
  id: string;
  name: string;
  changes: FieldChange[];
  cleanedRecord: Record<string, JsonValue>;
};

export function organizeAndCleanRecord(
  table: 'brands' | 'investors',
  input: Record<string, JsonValue>,
  validStageNames: string[] = [],
): { cleaned: Record<string, JsonValue>; changes: FieldChange[] } {
  const changes: FieldChange[] = [];
  const rawDetails =
    input.details && typeof input.details === 'object' && !Array.isArray(input.details)
      ? { ...(input.details as Record<string, JsonValue>) }
      : {};

  const out: Record<string, JsonValue> = {
    ...input,
    details: rawDetails,
  };

  const getField = (key: string, isMain: boolean): string => {
    const val = isMain ? out[key] : rawDetails[key];
    if (val === undefined || val === null) return '';
    return String(val);
  };

  const fieldMap = new Map<string, Field>();
  const activeFields = table === 'brands' ? brandFields : investorFields;
  activeFields.forEach((f) => fieldMap.set(f.key, f));

  const setField = (key: string, nextVal: JsonValue, reason: string) => {
    const f = fieldMap.get(key);
    const isMain = f ? Boolean(f.main) : ['name', 'status', 'sector', 'province', 'city', 'own_branches', 'franchises', 'first_contact', 'capital'].includes(key);
    const label = f?.label ?? (key === 'status' ? 'Etapa / Estado' : key === 'in_sales' ? 'Derivada a Ventas' : key);
    const prevRaw = isMain ? out[key] : rawDetails[key];
    const prevStr = prevRaw === undefined || prevRaw === null ? '' : String(prevRaw);
    const nextStr = nextVal === undefined || nextVal === null ? '' : String(nextVal);
    if (prevStr === nextStr) return;

    changes.push({
      field: key,
      label,
      before: prevStr || '(vacío)',
      after: nextStr || '(vacío)',
      reason,
    });

    if (isMain) {
      out[key] = nextVal;
    } else if (nextVal === '' || nextVal === null) {
      delete rawDetails[key];
    } else {
      rawDetails[key] = nextVal;
    }
  };

  // 1. Clean garbage tokens & whitespace across string fields
  for (const f of activeFields) {
    if (f.type === 'number') continue;
    const cur = getField(f.key, Boolean(f.main));
    if (!cur) continue;
    const scrubbed = cleanBlankToken(cur);
    if (scrubbed !== cur) {
      setField(f.key, f.type === 'date' && !scrubbed ? null : scrubbed, 'Limpieza de valor vacío o basura');
    }
  }

  // 2. Clean name
  const curName = cleanBlankToken(getField('name', true));
  if (curName) {
    const collapsed = curName.replace(/\s+/g, ' ').trim();
    if (collapsed !== getField('name', true)) {
      setField('name', collapsed, 'Espacios normalizados');
    }
  }

  // 3. Rescue misplaced emails from phone/whatsapp/website/instagram/owner/prospected_by/sector
  let curEmail = cleanBlankToken(getField('email', false)).toLowerCase();
  if (curEmail) {
    const extracted = extractEmail(curEmail);
    if (extracted && extracted !== curEmail) {
      curEmail = extracted;
      setField('email', extracted, 'Email normalizado');
    } else if (!extracted && normalizePhoneText(curEmail)) {
      // Phone number mistakenly put in email column!
      const rescuedPhone = normalizePhoneText(curEmail);
      if (!getField('phone', false)) {
        setField('phone', rescuedPhone, 'Teléfono reubicado desde Mail');
      } else if (!getField('whatsapp', false)) {
        setField('whatsapp', rescuedPhone, 'WhatsApp reubicado desde Mail');
      }
      curEmail = '';
      setField('email', '', 'Campo Mail no contenía un email válido');
    }
  }

  const emailDonorKeys = [
    'phone',
    'whatsapp',
    'website',
    'instagram',
    'owner',
    'prospected_by',
    'contact_status',
  ];
  for (const donor of emailDonorKeys) {
    const f = fieldMap.get(donor);
    if (!f) continue;
    const val = getField(donor, Boolean(f.main));
    if (!val) continue;
    const found = extractEmail(val);
    if (found) {
      if (!curEmail) {
        curEmail = found;
        setField('email', found, `Email reubicado desde ${f.label}`);
      }
      const remainder = cleanBlankToken(val.replace(found, '').replace(/^[,;/\-\s]+|[,;/\-\s]+$/g, ''));
      setField(donor, remainder, `Se quitó email de ${f.label}`);
    }
  }

  // 4. Separate misplaced URLs / social links in website, instagram, facebook, tiktok, phone
  const webDonor = getField('website', false);
  if (webDonor) {
    const lowerWeb = webDonor.toLowerCase();
    if (lowerWeb.includes('instagram.com') || lowerWeb.includes('instagr.am') || webDonor.trim().startsWith('@')) {
      const igNorm = normalizeSocialLink(webDonor, 'instagram');
      if (!getField('instagram', false) && igNorm) {
        setField('instagram', igNorm, 'Instagram reubicado desde Página web');
      }
      setField('website', '', 'Se quitó link de Instagram de Página web');
    } else if (lowerWeb.includes('facebook.com') || lowerWeb.includes('fb.com')) {
      const fbNorm = normalizeSocialLink(webDonor, 'facebook');
      if (table === 'brands' && !getField('facebook', false) && fbNorm) {
        setField('facebook', fbNorm, 'Facebook reubicado desde Página web');
      }
      setField('website', '', 'Se quitó link de Facebook de Página web');
    } else if (lowerWeb.includes('tiktok.com')) {
      const ttNorm = normalizeSocialLink(webDonor, 'tiktok');
      if (table === 'brands' && !getField('tiktok', false) && ttNorm) {
        setField('tiktok', ttNorm, 'TikTok reubicado desde Página web');
      }
      setField('website', '', 'Se quitó link de TikTok de Página web');
    } else if (lowerWeb.includes('wa.me/') || lowerWeb.includes('whatsapp.com')) {
      const digits = webDonor.replace(/\D/g, '');
      if (digits.length >= 7 && !getField('whatsapp', false)) {
        setField('whatsapp', digits, 'WhatsApp extraído desde link');
      }
      setField('website', '', 'Se quitó link de WhatsApp de Página web');
    } else {
      const normWeb = normalizeWebsiteUrl(webDonor);
      if (normWeb !== webDonor) {
        setField('website', normWeb, normWeb ? 'URL normalizada con https://' : 'Web inválida limpiada');
      }
    }
  }

  if (table === 'brands') {
    const curIg = getField('instagram', false);
    if (curIg) {
      const lowerIg = curIg.toLowerCase();
      if (lowerIg.includes('facebook.com')) {
        if (!getField('facebook', false)) {
          setField('facebook', normalizeSocialLink(curIg, 'facebook'), 'Facebook reubicado desde Instagram');
        }
        setField('instagram', '', 'Se quitó link de Facebook de Instagram');
      } else if (lowerIg.includes('tiktok.com')) {
        if (!getField('tiktok', false)) {
          setField('tiktok', normalizeSocialLink(curIg, 'tiktok'), 'TikTok reubicado desde Instagram');
        }
        setField('instagram', '', 'Se quitó link de TikTok de Instagram');
      } else {
        const normIg = normalizeSocialLink(curIg, 'instagram');
        if (normIg !== curIg) {
          setField('instagram', normIg, 'Link de Instagram normalizado');
        }
      }
    }
  }

  // 5. Phone / WhatsApp cleaning
  const curPhone = getField('phone', false);
  if (curPhone) {
    if (curPhone.includes('instagram.com')) {
      if (table === 'brands' && !getField('instagram', false)) {
        setField('instagram', normalizeSocialLink(curPhone, 'instagram'), 'Instagram reubicado desde Teléfono');
      }
      setField('phone', '', 'Se quitó Instagram de Teléfono');
    } else {
      const normPhone = normalizePhoneText(curPhone);
      if (normPhone !== curPhone) {
        setField('phone', normPhone, normPhone ? 'Teléfono limpiado' : 'Teléfono inválido limpiado');
      }
    }
  }

  const curWa = getField('whatsapp', false);
  if (curWa) {
    const normWa = normalizePhoneText(curWa);
    if (normWa !== curWa) {
      setField('whatsapp', normWa, normWa ? 'WhatsApp limpiado' : 'WhatsApp inválido limpiado');
    }
  }

  // 6. Province, City & Sector canonicalization
  if (table === 'investors') {
    const rawCity = getField('city', true);
    if (rawCity) {
      // Handle "Ciudad, Provincia" or "Ciudad - Provincia" combined in city
      const commaParts = rawCity.split(/\s*[,|-]\s*/).map((s) => s.trim()).filter(Boolean);
      if (commaParts.length === 2 && !getField('province', true)) {
        const rightProv = normalizeProvinceValue(commaParts[1]);
        if (rightProv.province) {
          setField('city', toSmartTitleCase(commaParts[0]), 'Ciudad separada de Provincia');
          setField('province', rightProv.province, 'Provincia extraída desde Localidad');
        }
      } else {
        const curCity = getField('city', true);
        if (curCity === curCity.toLowerCase() || curCity === curCity.toUpperCase()) {
          setField('city', toSmartTitleCase(curCity), 'Formato de ciudad normalizado');
        }
        if (!getField('province', true)) {
          const inferred = CITY_TO_PROVINCE[normalizeHeader(curCity)];
          if (inferred) {
            setField('province', inferred, 'Provincia inferida desde Ciudad');
          }
        }
      }
    }
  }

  const curProv = getField('province', true);
  if (curProv) {
    const { province: normProv, rescuedCity } = normalizeProvinceValue(curProv);
    if (normProv !== curProv) {
      setField('province', normProv, 'Provincia normalizada');
    }
    if (rescuedCity) {
      if (table === 'investors' && !getField('city', true)) {
        setField('city', rescuedCity, 'Ciudad reubicada desde Provincia');
      } else if (table === 'brands' && !getField('locations', false)) {
        setField('locations', rescuedCity, 'Localidad reubicada desde Provincia');
      }
    }
  }

  if (table === 'brands') {
    const curSec = getField('sector', true);
    if (curSec) {
      const normSec = normalizeSectorValue(curSec);
      if (normSec !== curSec) {
        setField('sector', normSec, 'Rubro normalizado');
      }
    }

    const curQual = getField('qualifies', false);
    if (curQual) {
      const normQual = normalizeYesNoSelect(curQual, 'qualifies');
      if (normQual !== curQual) {
        setField('qualifies', normQual, 'Califica normalizado');
      }
    }

    const curCont = getField('contacted', false);
    if (curCont) {
      const normCont = normalizeYesNoSelect(curCont, 'contacted');
      if (normCont !== curCont) {
        setField('contacted', normCont, 'Contactado normalizado');
      }
    }

    // Numbers & total stores consistency
    const own = Math.max(0, Math.min(100000, Number(out.own_branches ?? 0) || 0));
    const fran = Math.max(0, Math.min(100000, Number(out.franchises ?? 0) || 0));
    const total = Math.max(0, Number(rawDetails.total_stores ?? 0) || 0);
    if (own + fran > 0 && total === 0) {
      setField('total_stores', own + fran, 'Calculado desde propias + franquicias');
    }
  }

  // 7. Date field cleanup
  for (const f of activeFields) {
    if (f.type !== 'date') continue;
    const cur = getField(f.key, Boolean(f.main));
    if (!cur) continue;
    const normDate = parseFlexibleDate(cur, { lenient: true });
    if (normDate && normDate !== cur) {
      setField(f.key, normDate, 'Fecha normalizada a AAAA-MM-DD');
    } else if (!normDate && cur) {
      // Rescue unparseable note from date column into observations
      const existingObs = getField('observations', false);
      const rescuedNote = `${f.label}: ${cur}`;
      if (!existingObs.includes(cur)) {
        setField(
          'observations',
          existingObs ? `${existingObs} | ${rescuedNote}` : rescuedNote,
          `Texto en fecha rescatado desde ${f.label}`,
        );
      }
      setField(f.key, null, `Texto no válido quitado de ${f.label}`);
    }
  }

  // 8. Status / Stage normalization & in_sales sync
  const curStatus = cleanBlankToken(String(out.status ?? ''));
  if (curStatus && validStageNames.length > 0) {
    const matchedStage = matchStageName(curStatus, validStageNames);
    if (matchedStage !== curStatus) {
      setField('status', matchedStage, 'Etapa unificada con el pipeline');
    }
  }
  if (table === 'brands' && String(out.status ?? '') === 'Derivada al área de Ventas' && !out.in_sales) {
    setField('in_sales', true, 'Sincronizado con etapa Derivada al área de Ventas');
  }

  return { cleaned: out, changes };
}

export function analyzeRecordsCleanup(
  table: 'brands' | 'investors',
  records: RecordData[],
  validStageNames: string[],
): {
  suggestions: CleanupSuggestion[];
  duplicateGroups: Array<{ key: string; label: string; ids: string[]; names: string[] }>;
} {
  const suggestions: CleanupSuggestion[] = [];
  const nameGroups = new Map<string, RecordData[]>();
  const emailGroups = new Map<string, RecordData[]>();

  for (const rec of records) {
    const { cleaned, changes } = organizeAndCleanRecord(
      table,
      rec as unknown as Record<string, JsonValue>,
      validStageNames,
    );
    if (changes.length > 0) {
      suggestions.push({
        id: rec.id,
        name: String(cleaned.name ?? rec.name ?? 'Sin nombre'),
        changes,
        cleanedRecord: cleaned,
      });
    }

    const normName = normalizeHeader(String(cleaned.name ?? rec.name ?? ''));
    if (normName) {
      const list = nameGroups.get(normName) ?? [];
      list.push(rec);
      nameGroups.set(normName, list);
    }

    const recDetails = cleaned.details as Record<string, JsonValue> | undefined;
    const normEmail = String(recDetails?.email ?? rec.details?.email ?? '')
      .trim()
      .toLowerCase();
    if (normEmail) {
      const list = emailGroups.get(normEmail) ?? [];
      list.push(rec);
      emailGroups.set(normEmail, list);
    }
  }

  const duplicateGroups: Array<{ key: string; label: string; ids: string[]; names: string[] }> = [];
  nameGroups.forEach((list, k) => {
    if (list.length > 1) {
      duplicateGroups.push({
        key: `name:${k}`,
        label: `Nombre repetido: ${list[0]?.name ?? k}`,
        ids: list.map((r) => r.id),
        names: list.map((r) => r.name ?? 'Sin nombre'),
      });
    }
  });
  emailGroups.forEach((list, k) => {
    if (list.length > 1) {
      duplicateGroups.push({
        key: `email:${k}`,
        label: `Email repetido: ${k}`,
        ids: list.map((r) => r.id),
        names: list.map((r) => r.name ?? 'Sin nombre'),
      });
    }
  });

  return { suggestions, duplicateGroups };
}

export function importPayload(
  row: Record<string, string>,
  fields: Field[],
  mapping: Record<string, string>,
  options?: {
    combineNameWith?: string;
    extraMapping?: { status?: string; advisor?: string };
    resolveAdvisorId?: (rawAdvisor: string) => string | null;
    table?: 'brands' | 'investors';
    validStageNames?: string[];
  },
): { payload: Record<string, JsonValue>; cleanedChanges: FieldChange[] } {
  const payload: Record<string, JsonValue> = {};
  const details: Record<string, JsonValue> = {};
  const mappedKeys: string[] = [];

  for (const f of fields) {
    const col = mapping[f.key];
    if (col) mappedKeys.push(f.key);
    let raw = cleanBlankToken(col ? row[col] : '');

    if (f.key === 'name' && options?.combineNameWith) {
      const lastPart = cleanBlankToken(row[options.combineNameWith]);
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
      if (raw) {
        const parsedDate = parseFlexibleDate(raw, { lenient: true });
        if (parsedDate) {
          v = parsedDate;
        } else {
          // Rescue non-date text from Excel date column into observations rather than failing the row
          const curObs = typeof details.observations === 'string' ? details.observations : '';
          const note = `${f.label}: ${raw}`;
          details.observations = curObs ? `${curObs} | ${note}` : note;
          v = null;
        }
      } else {
        v = null;
      }
    }

    if (f.main) payload[f.key] = v;
    else if (v !== '' && v !== null) details[f.key] = v;
  }

  const statusCol = options?.extraMapping?.status;
  if (statusCol) {
    const rawStatus = cleanBlankToken(row[statusCol]);
    if (rawStatus) payload.status = rawStatus;
  }

  const advisorCol = options?.extraMapping?.advisor;
  if (advisorCol && options?.resolveAdvisorId) {
    const rawAdvisor = cleanBlankToken(row[advisorCol]);
    if (rawAdvisor) {
      const matchedId = options.resolveAdvisorId(rawAdvisor);
      if (matchedId) payload.advisor_id = matchedId;
    }
  }

  payload.details = details;
  payload._mappedKeys = mappedKeys;

  const targetTable = options?.table ?? (fields.some((f) => f.key === 'sector') ? 'brands' : 'investors');
  const { cleaned, changes } = organizeAndCleanRecord(
    targetTable,
    payload,
    options?.validStageNames ?? [],
  );
  cleaned._mappedKeys = mappedKeys;
  return { payload: cleaned, cleanedChanges: changes };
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

export interface BackupArchiveAsset {
  path: string;
  blob: Blob;
  source: 'document_version' | 'message_attachment';
  recordId: string;
  fileName: string;
  mimeType: string;
}

export interface BackupArchiveMissingAsset {
  source: 'document_version' | 'message_attachment';
  recordId: string;
  fileName: string;
  reason: string;
}

export interface BackupZipResult {
  fileName: string;
  sizeBytes: number;
  checksumSha256: string;
  totalRecords: number;
  collectionsIncluded: string[];
  counts: Record<string, number>;
  assetsIncluded: number;
  assetsMissing: number;
  assetsBytes: number;
}

export async function computeBytesSha256(bytes: Uint8Array): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', bytes.buffer as ArrayBuffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // ignore subtle failure
  }
  return '';
}

export async function buildBackupZip(
  collections: Record<string, unknown[]>,
  options?: {
    exportedBy?: string;
    triggerMode?: 'manual' | 'scheduled';
    organizationId?: string;
    organizationName?: string;
    assets?: BackupArchiveAsset[];
    missingAssets?: BackupArchiveMissingAsset[];
  },
): Promise<BackupZipResult> {
  const { zipSync, strToU8 } = await import('fflate');
  const counts = Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length]));
  const collectionsIncluded = Object.keys(collections);
  const totalRecords = Object.values(counts).reduce((acc, n) => acc + n, 0);

  const dataFiles: Record<string, Uint8Array> = {};
  const collectionChecksums: Record<string, string> = {};
  for (const [name, list] of Object.entries(collections)) {
    const bytes = strToU8(JSON.stringify(list, null, 2));
    dataFiles['datos/' + name + '.json'] = bytes;
    const hash = await computeBytesSha256(bytes);
    if (hash) collectionChecksums[name] = hash;
  }

  const archiveFiles: Record<string, Uint8Array> = {};
  const includedAssets: Array<{
    path: string;
    source: BackupArchiveAsset['source'];
    record_id: string;
    file_name: string;
    mime_type: string;
    size_bytes: number;
    sha256: string | null;
  }> = [];
  let assetsBytes = 0;

  for (const asset of options?.assets ?? []) {
    const safeParts = asset.path
      .replace(/\\/g, '/')
      .split('/')
      .filter((part) => part && part !== '.' && part !== '..')
      .map((part) => part.replace(/[^\w.\-() ]+/g, '_').trim().replace(/\s+/g, '_'));
    let archivePath = safeParts.join('/');
    if (!archivePath.startsWith('archivos/')) archivePath = 'archivos/' + archivePath;
    if (archivePath === 'archivos/' || archivePath === 'archivos') continue;

    const bytes = new Uint8Array(await asset.blob.arrayBuffer());
    if (bytes.byteLength === 0) continue;
    const originalPath = archivePath;
    let suffix = 1;
    while (archiveFiles[archivePath] || dataFiles[archivePath]) {
      const dot = originalPath.lastIndexOf('.');
      archivePath = dot > originalPath.lastIndexOf('/') + 1
        ? originalPath.slice(0, dot) + '-' + suffix++ + originalPath.slice(dot)
        : originalPath + '-' + suffix++;
    }
    archiveFiles[archivePath] = bytes;
    assetsBytes += bytes.byteLength;
    includedAssets.push({
      path: archivePath,
      source: asset.source,
      record_id: asset.recordId,
      file_name: asset.fileName,
      mime_type: asset.mimeType,
      size_bytes: bytes.byteLength,
      sha256: (await computeBytesSha256(bytes)) || null,
    });
  }

  const missingAssets = options?.missingAssets ?? [];
  const assetsManifest = {
    schema_version: 1,
    included: includedAssets,
    missing: missingAssets,
    note: 'Los enlaces externos se conservan en datos/message_attachments.json; no se descargan porque pueden ser temporales o requerir autenticación.',
  };

  const manifest = {
    app: 'BELIRA',
    schema_version: 'etapa-7-backup-2',
    organization_id: options?.organizationId || null,
    organization_name: options?.organizationName || null,
    exported_at: new Date().toISOString(),
    exported_by: options?.exportedBy || null,
    trigger_mode: options?.triggerMode || 'manual',
    total_records: totalRecords,
    counts,
    collection_checksums: collectionChecksums,
    assets_included: includedAssets.length,
    assets_missing: missingAssets.length,
    assets_bytes: assetsBytes,
  };

  const restoreInstructions = [
    'BELIRA CRM — CONTENIDO DEL RESPALDO',
    '',
    '1. respaldo.json contiene los datos generales del respaldo y los conteos por colección.',
    '2. datos/*.json contiene los registros exportados de cada colección de Firestore.',
    '3. archivos/documentos contiene los binarios descargados de las versiones documentales.',
    '4. archivos/adjuntos-mensajes contiene los adjuntos que estaban incrustados como data URL.',
    '5. manifiesto_archivos.json enumera los archivos incluidos y los que no pudieron incorporarse.',
    '',
    'IMPORTANTE:',
    '- Este ZIP es una copia de seguridad; no restaura datos automáticamente.',
    '- No importes los JSON directamente sobre una base en producción sin revisar IDs, organización y permisos.',
    '- Los adjuntos que solo tenían una URL externa se conservan como metadatos/URL en datos/message_attachments.json.',
    '- Verificá el ZIP desde BELIRA antes de guardarlo como copia definitiva.',
  ].join('\n');

  const files: Record<string, Uint8Array> = {
    'respaldo.json': strToU8(JSON.stringify(manifest, null, 2)),
    'manifiesto_archivos.json': strToU8(JSON.stringify(assetsManifest, null, 2)),
    'LEEME_RESTAURACION.txt': strToU8(restoreInstructions),
    ...dataFiles,
    ...archiveFiles,
  };
  const zipped = zipSync(files, { level: 6 });
  const zipBytes = new Uint8Array(zipped);
  const checksumSha256 = await computeBytesSha256(zipBytes);
  const fileName = 'respaldo-belira-' + new Date().toISOString().slice(0, 10) + '.zip';
  download(fileName, zipBytes, 'application/zip');

  return {
    fileName,
    sizeBytes: zipBytes.byteLength,
    checksumSha256,
    totalRecords,
    collectionsIncluded,
    counts,
    assetsIncluded: includedAssets.length,
    assetsMissing: missingAssets.length,
    assetsBytes,
  };
}

export interface BackupVerificationReport {
  valid: boolean;
  assetsComplete: boolean;
  fileName: string;
  fileSizeBytes: number;
  zipSha256: string;
  app: string | null;
  exportedAt: string | null;
  exportedBy: string | null;
  totalRecords: number;
  counts: Record<string, number>;
  assetsIncluded: number;
  missingAssets: string[];
  checksumMismatches: string[];
  errors: string[];
}

export async function inspectBackupZip(file: File): Promise<BackupVerificationReport> {
  const { unzipSync, strFromU8 } = await import('fflate');
  const buf = await file.arrayBuffer();
  const zipBytes = new Uint8Array(buf);
  const zipSha256 = await computeBytesSha256(zipBytes);

  const errors: string[] = [];
  const checksumMismatches: string[] = [];
  const missingAssets: string[] = [];
  let counts: Record<string, number> = {};
  let totalRecords = 0;
  let app: string | null = null;
  let exportedAt: string | null = null;
  let exportedBy: string | null = null;
  let assetsIncluded = 0;

  try {
    const entries = unzipSync(zipBytes);
    const manifestEntry = entries['respaldo.json'];
    let manifestChecksums: Record<string, string> = {};

    if (!manifestEntry) {
      errors.push('Falta el archivo respaldo.json en la raíz del ZIP.');
    } else {
      const manifest = JSON.parse(strFromU8(manifestEntry)) as {
        app?: string;
        exported_at?: string;
        exported_by?: string | null;
        collection_checksums?: Record<string, string>;
      };
      app = manifest.app ?? null;
      exportedAt = manifest.exported_at ?? null;
      exportedBy = manifest.exported_by ?? null;
      manifestChecksums = manifest.collection_checksums ?? {};
    }

    for (const [entryPath, rawBytes] of Object.entries(entries)) {
      if (!entryPath.startsWith('datos/') || !entryPath.endsWith('.json')) continue;
      const colName = entryPath.slice('datos/'.length, -'.json'.length);
      try {
        const parsed = JSON.parse(strFromU8(rawBytes));
        if (!Array.isArray(parsed)) {
          errors.push('La colección ' + colName + ' no contiene un listado válido.');
          continue;
        }
        counts[colName] = parsed.length;
        totalRecords += parsed.length;
        if (manifestChecksums[colName]) {
          const actualHash = await computeBytesSha256(rawBytes);
          if (actualHash && actualHash !== manifestChecksums[colName]) {
            checksumMismatches.push(colName);
          }
        }
      } catch {
        errors.push('No se pudo leer el JSON de ' + colName + '.');
      }
    }

    if (Object.keys(counts).length === 0) {
      errors.push('El archivo ZIP no contiene colecciones bajo datos/*.json.');
    }

    const assetsManifestEntry = entries['manifiesto_archivos.json'];
    if (assetsManifestEntry) {
      try {
        const assetsManifest = JSON.parse(strFromU8(assetsManifestEntry)) as {
          included?: Array<{ path: string; sha256?: string | null }>;
          missing?: Array<{ source?: string; recordId?: string; fileName?: string; reason?: string }>;
        };
        const included = assetsManifest.included ?? [];
        assetsIncluded = included.length;
        for (const asset of included) {
          const assetBytes = entries[asset.path];
          if (!assetBytes) {
            errors.push('Falta el archivo binario ' + asset.path + '.');
            continue;
          }
          if (asset.sha256) {
            const actualHash = await computeBytesSha256(assetBytes);
            if (actualHash && actualHash !== asset.sha256) checksumMismatches.push(asset.path);
          }
        }
        for (const item of assetsManifest.missing ?? []) {
          missingAssets.push((item.fileName || item.recordId || 'Archivo') + ': ' + (item.reason || 'No incluido'));
        }
      } catch {
        errors.push('El manifiesto de archivos está dañado o no tiene un formato válido.');
      }
    }
  } catch {
    errors.push('El archivo no es un ZIP válido o está dañado.');
  }

  return {
    valid: errors.length === 0 && checksumMismatches.length === 0,
    assetsComplete: missingAssets.length === 0,
    fileName: file.name,
    fileSizeBytes: file.size,
    zipSha256,
    app,
    exportedAt,
    exportedBy,
    totalRecords,
    counts,
    assetsIncluded,
    missingAssets,
    checksumMismatches,
    errors,
  };
}

export async function exportAuditSheet(
  headers: string[],
  rows: unknown[][],
  fileBaseName: string,
  format: 'csv' | 'xlsx',
) {
  const safeRows = rows.map((row) => row.map((cell) => safeCell(cell)));
  if (format === 'csv') {
    download(
      `${fileBaseName}.csv`,
      '\uFEFF' + Papa.unparse({ fields: headers, data: safeRows }),
      'text/csv;charset=utf-8',
    );
    return;
  }
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Auditoria');
  sheet.addRow(headers);
  sheet.addRows(safeRows);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((c) => {
    c.width = 24;
  });
  const data = await book.xlsx.writeBuffer();
  download(
    `${fileBaseName}.xlsx`,
    new Uint8Array(data),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  );
}
