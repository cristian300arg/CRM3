import { generateId, type MediaKind, type MessageType } from './model';

export const MAX_INLINE_DATA_URL_CHARS = 700_000;
export const MAX_RAW_UPLOAD_BYTES = 460 * 1024;

export interface PendingAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  mediaKind: MediaKind;
  dataUrl: string | null;
  externalUrl?: string | null;
  gmailMessageId?: string | null;
  gmailAttachmentId?: string | null;
  oversized?: boolean;
}

export function classifyMediaKind(mimeType: string, fileName = ''): MediaKind {
  const mime = (mimeType || '').toLowerCase();
  const ext = fileName.toLowerCase().split('.').pop() || '';
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) {
    return 'image';
  }
  if (
    mime.startsWith('audio/') ||
    ['mp3', 'wav', 'ogg', 'opus', 'm4a', 'aac', 'webm', 'oga', 'amr'].includes(ext)
  ) {
    if (mime.startsWith('video/')) return 'video';
    return 'audio';
  }
  if (mime.startsWith('video/') || ['mp4', 'mov', 'avi', 'mkv'].includes(ext)) {
    return 'video';
  }
  return 'file';
}

export function formatFileSize(bytes?: number | null): string {
  const n = Number(bytes ?? 0);
  if (!n || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer el archivo.'));
      }
    };
    reader.onerror = () => reject(new Error('Error al leer el archivo.'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo procesar la imagen.'));
    img.src = src;
  });
}

export async function compressImageToDataUrl(
  file: File,
): Promise<{ dataUrl: string; mimeType: string; size: number }> {
  const rawUrl = await blobToDataUrl(file);
  if (file.type === 'image/gif' && rawUrl.length <= MAX_INLINE_DATA_URL_CHARS) {
    return { dataUrl: rawUrl, mimeType: 'image/gif', size: file.size };
  }

  const img = await loadImageElement(rawUrl);
  const maxDimension = 1280;
  let width = img.naturalWidth || img.width || 800;
  let height = img.naturalHeight || img.height || 600;

  if (width > maxDimension || height > maxDimension) {
    const ratio = Math.min(maxDimension / width, maxDimension / height);
    width = Math.max(1, Math.round(width * ratio));
    height = Math.max(1, Math.round(height * ratio));
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: rawUrl.slice(0, MAX_INLINE_DATA_URL_CHARS), mimeType: file.type || 'image/jpeg', size: file.size };
  }

  for (const scale of [1, 0.75, 0.55]) {
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const quality of [0.82, 0.68, 0.52]) {
      const candidate = canvas.toDataURL('image/jpeg', quality);
      if (candidate.length <= MAX_INLINE_DATA_URL_CHARS) {
        const approxBytes = Math.round((candidate.length * 3) / 4);
        return { dataUrl: candidate, mimeType: 'image/jpeg', size: approxBytes };
      }
    }
  }

  const fallback = canvas.toDataURL('image/jpeg', 0.4);
  return {
    dataUrl: fallback.length <= MAX_INLINE_DATA_URL_CHARS ? fallback : '',
    mimeType: 'image/jpeg',
    size: file.size,
  };
}

export const MAX_AVATAR_DATA_URL_CHARS = 180_000;

export async function readAvatarSourceDataUrl(file: File): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  const ext = (file.name || '').toLowerCase().split('.').pop() || '';
  const isSupportedImage =
    ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'image/bmp'].includes(mime) ||
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].includes(ext);

  if (!isSupportedImage) {
    throw new Error('Seleccioná una imagen válida en formato JPG, PNG o WebP.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('La imagen supera los 15 MB permitidos.');
  }
  return blobToDataUrl(file);
}

export async function renderAvatarDataUrl(
  sourceDataUrl: string,
  options?: {
    zoom?: number;
    offsetX?: number;
    offsetY?: number;
    rotationDeg?: number;
  },
): Promise<string> {
  const img = await loadImageElement(sourceDataUrl);
  const naturalW = img.naturalWidth || img.width || 256;
  const naturalH = img.naturalHeight || img.height || 256;

  const zoom = Math.min(3, Math.max(1, options?.zoom ?? 1));
  const offsetX = Math.min(1, Math.max(-1, options?.offsetX ?? 0));
  const offsetY = Math.min(1, Math.max(-1, options?.offsetY ?? 0));
  const rotationDeg = ((options?.rotationDeg ?? 0) % 360 + 360) % 360;
  const quarterTurns = Math.round(rotationDeg / 90) % 4;
  const rotatedDims = quarterTurns % 2 === 1;
  const effW = rotatedDims ? naturalH : naturalW;
  const effH = rotatedDims ? naturalW : naturalH;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Tu navegador no permite procesar imágenes.');
  }

  for (const outSize of [256, 192, 144]) {
    canvas.width = outSize;
    canvas.height = outSize;
    ctx.clearRect(0, 0, outSize, outSize);
    ctx.fillStyle = '#080808';
    ctx.fillRect(0, 0, outSize, outSize);

    // Base scale covers the square cleanly
    const coverScale = Math.max(outSize / effW, outSize / effH);
    const drawScale = coverScale * zoom;
    const drawnW = effW * drawScale;
    const drawnH = effH * drawScale;
    const maxPanX = Math.max(0, (drawnW - outSize) / 2);
    const maxPanY = Math.max(0, (drawnH - outSize) / 2);

    ctx.save();
    ctx.translate(outSize / 2 + offsetX * maxPanX, outSize / 2 + offsetY * maxPanY);
    ctx.rotate((quarterTurns * Math.PI) / 2);
    ctx.scale(drawScale, drawScale);
    ctx.drawImage(img, -naturalW / 2, -naturalH / 2, naturalW, naturalH);
    ctx.restore();

    for (const quality of [0.86, 0.72, 0.56]) {
      const candidate = canvas.toDataURL('image/jpeg', quality);
      if (
        candidate.length <= MAX_AVATAR_DATA_URL_CHARS &&
        /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(candidate)
      ) {
        return candidate;
      }
    }
  }

  throw new Error('No se pudo comprimir la foto al tamaño máximo permitido.');
}

export async function prepareUploadAttachment(file: File): Promise<PendingAttachment> {
  const fileName = (file.name || 'archivo').trim().slice(0, 255);
  const rawMime = (file.type || 'application/octet-stream').trim().slice(0, 120);
  const mediaKind = classifyMediaKind(rawMime, fileName);

  if (mediaKind === 'image') {
    const compressed = await compressImageToDataUrl(file);
    if (compressed.dataUrl) {
      return {
        id: generateId(),
        fileName,
        mimeType: compressed.mimeType,
        fileSize: compressed.size,
        mediaKind: 'image',
        dataUrl: compressed.dataUrl,
      };
    }
    return {
      id: generateId(),
      fileName,
      mimeType: rawMime,
      fileSize: file.size,
      mediaKind: 'image',
      dataUrl: null,
      oversized: true,
    };
  }

  if (file.size <= MAX_RAW_UPLOAD_BYTES) {
    const dataUrl = await blobToDataUrl(file);
    if (dataUrl.length <= MAX_INLINE_DATA_URL_CHARS) {
      return {
        id: generateId(),
        fileName,
        mimeType: rawMime,
        fileSize: file.size,
        mediaKind,
        dataUrl,
      };
    }
  }

  return {
    id: generateId(),
    fileName,
    mimeType: rawMime,
    fileSize: file.size,
    mediaKind,
    dataUrl: null,
    oversized: true,
  };
}

export async function blobToPreparedAttachment(
  blob: Blob,
  fileName: string,
): Promise<PendingAttachment> {
  const mimeType = (blob.type || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const dataUrl = await blobToDataUrl(blob);
  const oversized = dataUrl.length > MAX_INLINE_DATA_URL_CHARS;
  return {
    id: generateId(),
    fileName: fileName.slice(0, 255),
    mimeType,
    fileSize: blob.size,
    mediaKind: 'audio',
    dataUrl: oversized ? null : dataUrl,
    oversized,
  };
}

export function computeMessageType(
  attachments: Array<{ mediaKind: MediaKind }>,
): MessageType {
  if (!attachments.length) return 'text';
  const kinds = Array.from(new Set(attachments.map((a) => a.mediaKind)));
  if (kinds.length === 1) return kinds[0];
  return 'mixed';
}

export function defaultAttachmentContentPlaceholder(
  attachments: Array<{ mediaKind: MediaKind; fileName: string }>,
): string {
  if (attachments.length === 0) return '';
  if (attachments.length === 1) {
    const a = attachments[0];
    if (a.mediaKind === 'image') return `[Imagen adjunta: ${a.fileName}]`;
    if (a.mediaKind === 'audio') return `[Audio adjunto: ${a.fileName}]`;
    if (a.mediaKind === 'video') return `[Video adjunto: ${a.fileName}]`;
    return `[Archivo adjunto: ${a.fileName}]`;
  }
  return `[${attachments.length} archivos adjuntos: ${attachments.map((a) => a.fileName).join(', ')}]`.slice(
    0,
    500,
  );
}
