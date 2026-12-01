import { doc, getDoc } from 'firebase/firestore';
import { getBlob, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import Papa from 'papaparse';
import ExcelJS from 'exceljs';
import { db, handleFirestoreError, OperationType, storage } from '../firebase';
import type { DocumentStorageProvider, RecordData } from './model';

export const MAX_FIRESTORE_CHUNKED_FILE_BYTES = 8 * 1024 * 1024; // 8 MB in Firestore chunks
export const MAX_FIREBASE_STORAGE_FILE_BYTES = 25 * 1024 * 1024; // 25 MB in Firebase Storage
export const CHUNK_BASE64_LEN = 600_000; // < 700,000 rule limit & 1 MB Firestore doc limit

export const BLOCKED_DOCUMENT_EXTENSIONS = new Set([
  'exe',
  'bat',
  'cmd',
  'msi',
  'sh',
  'ps1',
  'vbs',
  'js',
  'mjs',
  'cjs',
  'scr',
  'dll',
  'com',
  'pif',
  'hta',
  'jar',
  'apk',
  'svg',
]);

export const ALLOWED_DOCUMENT_EXTENSIONS = new Set([
  'pdf',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'csv',
  'ppt',
  'pptx',
  'txt',
  'md',
  'rtf',
  'odt',
  'ods',
  'odp',
  'json',
  'zip',
  'rar',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'aac',
  'webm',
  'mp4',
  'mov',
]);

export const DOCUMENT_ACCEPT_ATTR = Array.from(ALLOWED_DOCUMENT_EXTENSIONS)
  .map((ext) => `.${ext}`)
  .join(',');

export function sanitizeStorageFileName(name: string): string {
  const clean = (name || 'documento')
    .trim()
    .replace(/[^\w.\-() ]+/g, '_')
    .replace(/\s+/g, '_');
  return (clean || 'documento').slice(0, 180);
}

export function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().trim().split('.');
  return parts.length > 1 ? parts.pop() || '' : '';
}

export function inferDocumentMimeType(file: File): string {
  if (file.type && file.type.trim()) {
    return file.type.trim().slice(0, 120);
  }
  const ext = getFileExtension(file.name);
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    txt: 'text/plain',
    md: 'text/markdown',
    json: 'application/json',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    zip: 'application/zip',
  };
  return map[ext] || 'application/octet-stream';
}

export function validateDocumentFile(file: File): {
  fileName: string;
  mimeType: string;
  fileSize: number;
  ext: string;
} {
  const fileName = (file.name || '').trim().slice(0, 255);
  if (!fileName) {
    throw new Error('Seleccioná un archivo con nombre válido.');
  }
  const ext = getFileExtension(fileName);
  if (!ext || BLOCKED_DOCUMENT_EXTENSIONS.has(ext) || !ALLOWED_DOCUMENT_EXTENSIONS.has(ext)) {
    throw new Error(
      `Formato .${ext || '?'} no permitido. Permitidos: PDF, Office (DOCX, XLSX, PPTX, CSV), texto/JSON, imágenes, audio, video y ZIP/RAR.`,
    );
  }
  if (!file.size || file.size <= 0) {
    throw new Error('El archivo está vacío (0 bytes).');
  }
  if (file.size > MAX_FIREBASE_STORAGE_FILE_BYTES) {
    throw new Error(
      `El archivo supera el límite máximo permitido de ${Math.round(MAX_FIREBASE_STORAGE_FILE_BYTES / (1024 * 1024))} MB.`,
    );
  }
  return {
    fileName,
    mimeType: inferDocumentMimeType(file),
    fileSize: file.size,
    ext,
  };
}

export async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 128);
    }
  } catch {
    // ignore if subtle unavailable
  }
  return '';
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface PreparedCloudUpload {
  provider: DocumentStorageProvider;
  storagePath: string | null;
  storageUrl: string | null;
  chunkCount: number;
  chunks: string[];
  checksum: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export async function uploadDocumentBinaryToCloud(params: {
  docId: string;
  versionId: string;
  versionNumber: number;
  file: File;
  uploadedByUid: string;
}): Promise<PreparedCloudUpload> {
  const validated = validateDocumentFile(params.file);
  const buffer = await params.file.arrayBuffer();
  const checksum = await computeSha256Hex(buffer);

  // Attempt 1: Firebase Storage (permanent cloud object bucket)
  if (storage) {
    try {
      storage.maxUploadRetryTime = 5000;
      storage.maxOperationRetryTime = 5000;
      const safeName = sanitizeStorageFileName(validated.fileName);
      const storagePath = `belira_docs/${params.docId}/v${params.versionNumber}_${params.versionId}_${safeName}`;
      const storageRef = ref(storage, storagePath);
      await uploadBytes(storageRef, buffer, {
        contentType: validated.mimeType,
        customMetadata: {
          documentId: params.docId,
          versionId: params.versionId,
          versionNumber: String(params.versionNumber),
          uploadedBy: params.uploadedByUid,
          checksum,
        },
      });
      const storageUrl = await getDownloadURL(storageRef).catch(() => null);
      return {
        provider: 'firebase_storage',
        storagePath,
        storageUrl,
        chunkCount: 0,
        chunks: [],
        checksum,
        fileName: validated.fileName,
        mimeType: validated.mimeType,
        fileSize: validated.fileSize,
      };
    } catch {
      // Fall through cleanly to Cloud Firestore chunked persistence if Storage bucket/rules aren't enabled yet
    }
  }

  // Attempt 2: Permanent Cloud Firestore chunked storage (survives all server restarts)
  if (validated.fileSize > MAX_FIRESTORE_CHUNKED_FILE_BYTES) {
    throw new Error(
      `El archivo pesa ${(validated.fileSize / (1024 * 1024)).toFixed(1)} MB. Sin reglas activas en Firebase Storage, el límite en Cloud Firestore es 8 MB (activá Firebase Storage para archivos de hasta 25 MB).`,
    );
  }

  const base64 = arrayBufferToBase64(buffer);
  const chunks: string[] = [];
  for (let i = 0; i < base64.length; i += CHUNK_BASE64_LEN) {
    chunks.push(base64.slice(i, i + CHUNK_BASE64_LEN));
  }
  if (chunks.length === 0) {
    throw new Error('No se pudo codificar el archivo para guardarlo en la nube.');
  }
  if (chunks.length > 40) {
    throw new Error('El archivo excede el máximo de fragmentos permitidos en Cloud Firestore.');
  }

  return {
    provider: 'firestore_chunks',
    storagePath: null,
    storageUrl: null,
    chunkCount: chunks.length,
    chunks,
    checksum,
    fileName: validated.fileName,
    mimeType: validated.mimeType,
    fileSize: validated.fileSize,
  };
}

export async function loadDocumentVersionBlob(version: RecordData): Promise<Blob> {
  const mime = version.mime_type || 'application/octet-stream';

  if (version.storage_provider === 'firebase_storage') {
    if (storage && version.storage_path) {
      try {
        return await getBlob(ref(storage, version.storage_path));
      } catch {
        // try direct signed URL fallback below
      }
    }
    if (version.storage_url) {
      const res = await fetch(version.storage_url);
      if (res.ok) return res.blob();
    }
    throw new Error('No se pudo descargar el archivo desde Firebase Storage.');
  }

  const chunkCount = Number(version.chunk_count ?? 0);
  if (!chunkCount || chunkCount <= 0) {
    throw new Error('Esta versión no tiene fragmentos binarios disponibles.');
  }

  const snaps = await Promise.all(
    Array.from({ length: chunkCount }, async (_, idx) => {
      const chunkId = `${version.id}_${idx}`;
      try {
        return await getDoc(doc(db, 'document_chunks', chunkId));
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `document_chunks/${chunkId}`);
      }
    }),
  );

  const base64Parts: string[] = [];
  for (let i = 0; i < snaps.length; i++) {
    const snap = snaps[i];
    if (!snap.exists()) {
      throw new Error(`Falta el fragmento ${i + 1} del documento en la base de datos.`);
    }
    const chunkData = snap.data()?.data;
    if (typeof chunkData !== 'string') {
      throw new Error(`El fragmento ${i + 1} del documento es inválido.`);
    }
    base64Parts.push(chunkData);
  }

  const bytes = base64ToUint8Array(base64Parts.join(''));
  return new Blob([bytes.buffer as ArrayBuffer], { type: mime });
}

export type PreviewKind = 'image' | 'pdf' | 'audio' | 'video' | 'text' | 'table' | 'unsupported';

export function detectPreviewKind(mimeType: string, fileName: string): PreviewKind {
  const mime = (mimeType || '').toLowerCase();
  const ext = getFileExtension(fileName);
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) {
    return 'image';
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return 'pdf';
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac'].includes(ext)) {
    return 'audio';
  }
  if (mime.startsWith('video/') || ['mp4', 'mov', 'webm'].includes(ext)) {
    return 'video';
  }
  if (['csv', 'xlsx', 'xls'].includes(ext) || mime === 'text/csv') {
    return 'table';
  }
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    ['txt', 'md', 'json', 'rtf'].includes(ext)
  ) {
    return 'text';
  }
  return 'unsupported';
}

export async function extractSpreadsheetPreview(
  blob: Blob,
  fileName: string,
): Promise<{ sheetName: string; rows: string[][] }> {
  const ext = getFileExtension(fileName);
  if (ext === 'csv') {
    const text = await blob.text();
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: true });
    const rows = (parsed.data || []).slice(0, 60).map((row) =>
      (Array.isArray(row) ? row : [String(row)]).slice(0, 14).map((cell) => String(cell ?? '')),
    );
    return { sheetName: 'CSV', rows };
  }

  if (ext === 'xlsx') {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await blob.arrayBuffer());
    const ws = wb.worksheets[0];
    if (!ws) return { sheetName: 'Hoja 1', rows: [] };
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber > 60) return;
      const vals: string[] = [];
      for (let col = 1; col <= Math.min(ws.columnCount || 14, 14); col++) {
        const cell = row.getCell(col);
        vals.push(cell.text ? cell.text : String(cell.value ?? ''));
      }
      rows.push(vals);
    });
    return { sheetName: ws.name || 'Hoja 1', rows };
  }

  return { sheetName: ext.toUpperCase(), rows: [] };
}
