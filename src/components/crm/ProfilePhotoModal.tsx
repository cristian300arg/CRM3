import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type PointerEvent } from 'react';
import {
  Camera,
  LoaderCircle,
  Move,
  Pencil,
  RotateCw,
  Save,
  Trash2,
  Upload,
  ZoomIn,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { updateMyAvatar } from '../../lib/crm/db';
import { readAvatarSourceDataUrl, renderAvatarDataUrl } from '../../lib/crm/media';
import { safeAvatarUrl, userInitials } from '../../lib/crm/model';
import { Button, Modal } from './Common';

export function UserAvatar({
  name,
  avatarUrl,
  sizeClass = 'size-10',
  textClass = 'text-xs',
  showOnline = false,
  onlineDotClass = 'size-2.5',
  showEditPencil = false,
}: {
  name: string;
  avatarUrl?: string | null;
  sizeClass?: string;
  textClass?: string;
  showOnline?: boolean;
  onlineDotClass?: string;
  showEditPencil?: boolean;
}) {
  const safeSrc = safeAvatarUrl(avatarUrl);
  return (
    <span
      className={`relative inline-flex ${sizeClass} shrink-0 rounded-full border items-center justify-center font-bold shadow-md overflow-visible`}
      style={{
        background: 'var(--avatar-bg)',
        borderColor: 'var(--avatar-border)',
        color: 'var(--avatar-text)',
      }}
    >
      {safeSrc ? (
        <img
          src={safeSrc}
          alt={name}
          className="size-full rounded-full object-cover"
        />
      ) : (
        <span className={textClass}>{userInitials(name)}</span>
      )}
      {showEditPencil && (
        <span
          className="absolute -top-1 -right-1 size-[18px] rounded-full bg-card border border-primary/80 text-primary flex items-center justify-center shadow-sm ring-2 ring-background"
          aria-hidden="true"
        >
          <Pencil size={9} strokeWidth={2.4} />
        </span>
      )}
      {showOnline && (
        <span
          className={`absolute bottom-0 right-0 ${onlineDotClass} rounded-full bg-[#22c55e] ring-2 ring-background`}
          aria-hidden="true"
        />
      )}
    </span>
  );
}

export function ProfilePhotoModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { access, authorName, myAvatarUrl, refreshTables } = useCrm();
  const displayUserName = authorName(access.uid);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
  } | null>(null);

  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [dragOver, setDragOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [imageVersion, setImageVersion] = useState(0);

  useEffect(() => {
    if (!open) return;
    setSourceUrl(myAvatarUrl);
    setZoom(1);
    setOffsetX(0);
    setOffsetY(0);
    setRotationDeg(0);
  }, [open, myAvatarUrl]);

  useEffect(() => {
    if (!open || !sourceUrl) {
      loadedImageRef.current = null;
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      loadedImageRef.current = img;
      setImageVersion((v) => v + 1);
    };
    img.onerror = () => {
      if (cancelled) return;
      loadedImageRef.current = null;
      toast.error('No se pudo cargar la imagen seleccionada.');
    };
    img.src = sourceUrl;
    return () => {
      cancelled = true;
    };
  }, [open, sourceUrl]);

  useEffect(() => {
    if (!open) return;
    const canvas = previewCanvasRef.current;
    const img = loadedImageRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = 224;
    const naturalW = img.naturalWidth || img.width || size;
    const naturalH = img.naturalHeight || img.height || size;
    const quarterTurns = (((rotationDeg % 360) + 360) % 360) / 90;
    const rotatedDims = Math.round(quarterTurns) % 2 === 1;
    const effW = rotatedDims ? naturalH : naturalW;
    const effH = rotatedDims ? naturalW : naturalH;

    const coverScale = Math.max(size / effW, size / effH);
    const drawScale = coverScale * zoom;
    const drawnW = effW * drawScale;
    const drawnH = effH * drawScale;
    const maxPanX = Math.max(0, (drawnW - size) / 2);
    const maxPanY = Math.max(0, (drawnH - size) / 2);

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#07060d';
    ctx.fillRect(0, 0, size, size);
    ctx.save();
    ctx.translate(size / 2 + offsetX * maxPanX, size / 2 + offsetY * maxPanY);
    ctx.rotate((Math.round(quarterTurns) * Math.PI) / 2);
    ctx.scale(drawScale, drawScale);
    ctx.drawImage(img, -naturalW / 2, -naturalH / 2, naturalW, naturalH);
    ctx.restore();
  }, [open, sourceUrl, zoom, offsetX, offsetY, rotationDeg, imageVersion]);

  async function handleFileSelected(file: File) {
    try {
      const dataUrl = await readAvatarSourceDataUrl(file);
      setSourceUrl(dataUrl);
      setZoom(1);
      setOffsetX(0);
      setOffsetY(0);
      setRotationDeg(0);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo cargar la foto.');
    }
  }

  function onFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void handleFileSelected(file);
  }

  function onDropFile(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileSelected(file);
  }

  function onCanvasPointerDown(e: PointerEvent<HTMLCanvasElement>) {
    if (!sourceUrl || zoom <= 1.01) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origOffsetX: offsetX,
      origOffsetY: offsetY,
    };
  }

  function onCanvasPointerMove(e: PointerEvent<HTMLCanvasElement>) {
    const drag = dragStateRef.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startX) / 80;
    const dy = (e.clientY - drag.startY) / 80;
    setOffsetX(Math.max(-1, Math.min(1, drag.origOffsetX + dx)));
    setOffsetY(Math.max(-1, Math.min(1, drag.origOffsetY + dy)));
  }

  function onCanvasPointerUp(e: PointerEvent<HTMLCanvasElement>) {
    if (dragStateRef.current) {
      dragStateRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  }

  async function handleSave() {
    if (!sourceUrl) return;
    setBusy(true);
    try {
      const rendered = await renderAvatarDataUrl(sourceUrl, {
        zoom,
        offsetX,
        offsetY,
        rotationDeg,
      });
      await updateMyAvatar(access, rendered);
      await refreshTables(['profiles']);
      toast.success('Tu foto de perfil se guardó correctamente.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la foto.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    setBusy(true);
    try {
      await updateMyAvatar(access, null);
      await refreshTables(['profiles']);
      toast.success('Foto eliminada. Volviste a usar tus iniciales.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo quitar la foto.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title="Foto de perfil"
      description="Cargá una imagen o editá el encuadre, zoom y rotación de tu foto actual."
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
        className="hidden"
        onChange={onFileInputChange}
      />

      <div className="space-y-5">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDropFile}
          className={`rounded-xl border border-dashed p-5 flex flex-col items-center gap-3 transition-colors ${
            dragOver ? 'border-primary bg-primary/10' : 'border-border bg-secondary/40'
          }`}
        >
          {sourceUrl ? (
            <div className="relative">
              <canvas
                ref={previewCanvasRef}
                width={224}
                height={224}
                onPointerDown={onCanvasPointerDown}
                onPointerMove={onCanvasPointerMove}
                onPointerUp={onCanvasPointerUp}
                onPointerCancel={onCanvasPointerUp}
                className={`size-44 rounded-full border-2 border-primary/70 shadow-lg bg-background ${
                  zoom > 1.01 ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
                }`}
              />
              <span className="absolute bottom-2 right-2 size-4 rounded-full bg-[#22c55e] ring-2 ring-background" />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="group relative size-36 rounded-full border-2 border-primary/50 flex flex-col items-center justify-center hover:border-primary transition-all"
              style={{
                background: 'var(--avatar-bg)',
                color: 'var(--avatar-text)',
              }}
            >
              <span className="text-3xl font-bold">{userInitials(displayUserName)}</span>
              <span className="mt-1 inline-flex items-center gap-1 text-[11px] opacity-80 group-hover:opacity-100">
                <Camera size={12} />
                Subir foto
              </span>
            </button>
          )}

          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              {sourceUrl ? 'Elegir otra foto' : 'Cargar foto desde archivo'}
            </Button>
            {(sourceUrl || myAvatarUrl) && (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => void handleRemove()}
              >
                <Trash2 size={14} />
                Quitar foto
              </Button>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground text-center">
            {sourceUrl
              ? zoom > 1.01
                ? 'Arrastrá sobre la foto para reencuadrarla o ajustá los controles debajo.'
                : 'Usá el zoom para acercar y arrastrar el encuadre, o rotá la imagen.'
              : 'Formatos admitidos: JPG, PNG o WebP. También podés arrastrar una foto acá.'}
          </p>
        </div>

        {sourceUrl && (
          <div className="space-y-3 rounded-xl border border-border bg-secondary/40 p-4">
            <div className="flex items-center gap-3">
              <ZoomIn size={15} className="text-primary shrink-0" />
              <label htmlFor="avatar-zoom" className="text-xs font-medium text-foreground w-14 shrink-0">
                Zoom ({zoom.toFixed(1)}x)
              </label>
              <input
                id="avatar-zoom"
                type="range"
                min={1}
                max={2.8}
                step={0.05}
                value={zoom}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setZoom(next);
                  if (next <= 1.01) {
                    setOffsetX(0);
                    setOffsetY(0);
                  }
                }}
                className="flex-1 accent-primary"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => setRotationDeg((deg) => (deg + 90) % 360)}
                >
                  <RotateCw size={14} />
                  Rotar 90°
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setZoom(1);
                    setOffsetX(0);
                    setOffsetY(0);
                    setRotationDeg(0);
                  }}
                >
                  <Move size={14} />
                  Centrar
                </Button>
              </div>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void handleSave()}
              >
                {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
                Guardar foto
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
