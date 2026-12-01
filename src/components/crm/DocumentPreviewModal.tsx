import { useEffect, useState } from 'react';
import {
  Download,
  FileSpreadsheet,
  FileText,
  LoaderCircle,
  ZoomIn,
  ZoomOut,
  X,
} from 'lucide-react';
import { useCrm } from '../../lib/crm/CrmContext';
import { recordDocumentTransferEvent } from '../../lib/crm/db';
import {
  detectPreviewKind,
  extractSpreadsheetPreview,
  loadDocumentVersionBlob,
  type PreviewKind,
} from '../../lib/crm/docStorage';
import { dateLabel, type RecordData } from '../../lib/crm/model';
import { Button } from './Common';

export function formatFileSize(bytes?: number | null): string {
  const n = Number(bytes ?? 0);
  if (!n || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName || 'documento';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function DocumentPreviewModal({
  open,
  docRecord,
  versionRecord,
  onClose,
  onDownload,
}: {
  open: boolean;
  docRecord: RecordData | null;
  versionRecord?: RecordData | null;
  onClose: () => void;
  onDownload?: (docRecord: RecordData, versionRecord: RecordData | null) => Promise<void>;
}) {
  const { access, authorName } = useCrm();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewKind, setPreviewKind] = useState<PreviewKind>('unsupported');
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string>('');
  const [sheetData, setSheetData] = useState<{ sheetName: string; rows: string[][] } | null>(null);
  const [imageZoom, setImageZoom] = useState(1);
  const [downloading, setDownloading] = useState(false);

  const effectiveVersion = versionRecord ?? null;
  const targetFileName = String(effectiveVersion?.file_name || docRecord?.file_name || 'documento');
  const targetMime = String(effectiveVersion?.mime_type || docRecord?.mime_type || 'application/octet-stream');
  const targetSize = Number(effectiveVersion?.file_size ?? docRecord?.file_size ?? 0);
  const versionNumber = Number(effectiveVersion?.version_number ?? docRecord?.current_version ?? 1);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !docRecord || !effectiveVersion) {
      return;
    }

    let active = true;
    let createdUrl: string | null = null;

    setLoading(true);
    setError(null);
    setObjectUrl(null);
    setTextContent('');
    setSheetData(null);
    setImageZoom(1);

    const kind = detectPreviewKind(targetMime, targetFileName);
    setPreviewKind(kind);

    recordDocumentTransferEvent(access, docRecord, effectiveVersion, 'PREVIEW').catch(() => undefined);

    if (kind === 'unsupported') {
      setLoading(false);
      return;
    }

    loadDocumentVersionBlob(effectiveVersion)
      .then(async (blob) => {
        if (!active) return;
        if (kind === 'image' || kind === 'pdf' || kind === 'audio' || kind === 'video') {
          createdUrl = URL.createObjectURL(blob);
          setObjectUrl(createdUrl);
        } else if (kind === 'text') {
          const raw = await blob.text();
          if (!active) return;
          setTextContent(raw.slice(0, 120_000));
        } else if (kind === 'table') {
          const parsed = await extractSpreadsheetPreview(blob, targetFileName);
          if (!active) return;
          setSheetData(parsed);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'No se pudo cargar la vista previa.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [open, docRecord?.id, effectiveVersion?.id, access, targetMime, targetFileName]);

  if (!open || !docRecord) return null;

  async function handleDownloadClick() {
    if (!docRecord) return;
    setDownloading(true);
    try {
      if (onDownload) {
        await onDownload(docRecord, effectiveVersion);
      } else if (effectiveVersion) {
        const blob = await loadDocumentVersionBlob(effectiveVersion);
        triggerBlobDownload(blob, targetFileName);
        await recordDocumentTransferEvent(access, docRecord, effectiveVersion, 'DOWNLOAD').catch(
          () => undefined,
        );
      }
    } catch {
      // toast handled by parent or ignored
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 backdrop-blur-xs"
      style={{ backgroundColor: 'var(--overlay)' }}
      role="dialog"
      aria-modal="true"
      aria-label={`Vista previa de ${docRecord.title || targetFileName}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="panel w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b flex flex-wrap items-center justify-between gap-3 bg-card/80 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-bold truncate">
                {docRecord.title || targetFileName}
              </h2>
              <span className="badge text-[11px]" data-tone="primary">
                v{versionNumber}
              </span>
              {docRecord.category && <span className="badge text-[11px]">{docRecord.category}</span>}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5 truncate">
              {targetFileName} · {formatFileSize(targetSize)} · Subido por{' '}
              {authorName(effectiveVersion?.uploaded_by || docRecord.created_by)} ·{' '}
              {dateLabel(effectiveVersion?.created_at || docRecord.updated_at, true)}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {previewKind === 'image' && objectUrl && (
              <div className="hidden sm:flex items-center gap-1 border rounded-lg px-1.5 py-0.5 bg-secondary/50">
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  aria-label="Alejar"
                  onClick={() => setImageZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                >
                  <ZoomOut size={14} />
                </Button>
                <span className="text-xs tabular-nums w-11 text-center">
                  {Math.round(imageZoom * 100)}%
                </span>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-7 w-7"
                  aria-label="Acercar"
                  onClick={() => setImageZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                >
                  <ZoomIn size={14} />
                </Button>
              </div>
            )}

            <Button size="sm" onClick={() => void handleDownloadClick()} disabled={downloading}>
              {downloading ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : (
                <Download size={15} />
              )}
              Descargar
            </Button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar vista previa"
              className="p-2 rounded-lg text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-auto p-4 sm:p-6 bg-background/60 min-h-[340px] flex flex-col">
          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 py-14">
              <LoaderCircle size={28} className="animate-spin text-primary" />
              <p className="text-sm text-muted-foreground">
                Cargando vista previa segura desde la nube…
              </p>
            </div>
          ) : error ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 py-12 text-center">
              <FileText size={34} className="text-destructive" />
              <p className="text-sm font-semibold">{error}</p>
              <Button size="sm" variant="outline" onClick={() => void handleDownloadClick()}>
                <Download size={14} />
                Intentar descargar archivo
              </Button>
            </div>
          ) : previewKind === 'image' && objectUrl ? (
            <div className="flex-1 flex items-center justify-center overflow-auto">
              <img
                src={objectUrl}
                alt={docRecord.title || targetFileName}
                className="max-w-full max-h-[70dvh] rounded-lg border shadow-md object-contain transition-transform"
                style={{ transform: `scale(${imageZoom})` }}
              />
            </div>
          ) : previewKind === 'pdf' && objectUrl ? (
            <iframe
              src={objectUrl}
              title={docRecord.title || targetFileName}
              className="w-full h-[70dvh] rounded-lg border bg-white"
            />
          ) : previewKind === 'audio' && objectUrl ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 py-12">
              <div className="panel p-6 w-full max-w-md space-y-4 text-center">
                <p className="font-semibold text-sm truncate">{targetFileName}</p>
                <audio controls src={objectUrl} className="w-full" />
              </div>
            </div>
          ) : previewKind === 'video' && objectUrl ? (
            <div className="flex-1 flex items-center justify-center">
              <video
                controls
                src={objectUrl}
                className="max-w-full max-h-[70dvh] rounded-lg border bg-black"
              />
            </div>
          ) : previewKind === 'text' ? (
            <pre className="w-full flex-1 rounded-xl border bg-card p-4 text-xs font-mono whitespace-pre-wrap break-words overflow-auto leading-relaxed">
              {textContent || '(Archivo vacío)'}
            </pre>
          ) : previewKind === 'table' && sheetData ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                  <FileSpreadsheet size={15} className="text-primary" />
                  Hoja: {sheetData.sheetName}
                </span>
                <span>Mostrando hasta 60 filas y 14 columnas</span>
              </div>
              {sheetData.rows.length === 0 ? (
                <div className="panel p-8 text-center text-sm text-muted-foreground">
                  No se pudieron extraer filas visibles de esta planilla (podés descargarla para verla completa).
                </div>
              ) : (
                <div className="panel overflow-auto max-h-[64dvh]">
                  <table className="crm-table text-xs">
                    <tbody>
                      {sheetData.rows.map((row, rIdx) => (
                        <tr
                          key={rIdx}
                          className={rIdx === 0 ? 'bg-secondary/60 font-semibold' : ''}
                        >
                          {row.map((cell, cIdx) => (
                            <td key={cIdx} className="py-2 px-3 whitespace-nowrap max-w-[240px] truncate">
                              {cell}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-3 py-12 text-center max-w-md mx-auto">
              <div className="empty-icon">
                <FileText size={24} />
              </div>
              <h3 className="font-semibold text-base">
                Vista previa en línea no disponible para este formato
              </h3>
              <p className="text-sm text-muted-foreground">
                Los archivos <span className="font-semibold text-foreground">{targetMime}</span> se conservan de forma segura en la nube y requieren descarga para editarse o abrirse en su aplicación nativa.
              </p>
              <Button onClick={() => void handleDownloadClick()} disabled={downloading}>
                <Download size={15} />
                Descargar {targetFileName}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
