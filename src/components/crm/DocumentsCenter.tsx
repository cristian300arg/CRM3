import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Archive,
  ChevronRight,
  Cloud,
  Download,
  Eye,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  FolderPlus,
  HardDrive,
  History,
  Info,
  Link2,
  LoaderCircle,
  Lock,
  MessageCircle,
  Pencil,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import {
  archiveDocument,
  archiveDocumentFolder,
  fetchDocumentLogs,
  permanentlyDeleteDocument,
  recordDocumentTransferEvent,
  restoreDocumentVersion,
  saveDocumentFolder,
  updateDocumentDetailsAndPermissions,
  uploadDocumentNewVersion,
  uploadNewDocument,
} from '../../lib/crm/db';
import {
  DOCUMENT_ACCEPT_ATTR,
  MAX_FIREBASE_STORAGE_FILE_BYTES,
  MAX_FIRESTORE_CHUNKED_FILE_BYTES,
  getFileExtension,
  loadDocumentVersionBlob,
  validateDocumentFile,
} from '../../lib/crm/docStorage';
import {
  channelNames,
  dateLabel,
  documentAccessLabels,
  documentCategories,
  documentFolderScopeLabels,
  type DocumentAccessMode,
  type DocumentFolderScope,
  type RecordData,
} from '../../lib/crm/model';
import { Button, ConfirmDialog, Empty, Loading, Modal, PageTitle } from './Common';
import {
  DocumentPreviewModal,
  formatFileSize,
  triggerBlobDownload,
} from './DocumentPreviewModal';

const STORAGE_RULES_SNIPPET = `rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    match /belira_docs/{docId}/{allPaths=**} {
      allow read, write: if request.auth != null
        && request.auth.token.email_verified == true;
    }
  }
}`;

function DocTypeIcon({ mimeType, fileName }: { mimeType?: string; fileName?: string }) {
  const mime = (mimeType || '').toLowerCase();
  const ext = getFileExtension(fileName || '');
  if (mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)) {
    return <FileImage size={18} className="text-sky-400 shrink-0" />;
  }
  if (mime === 'application/pdf' || ext === 'pdf') {
    return <FileText size={18} className="text-rose-400 shrink-0" />;
  }
  if (['csv', 'xlsx', 'xls', 'ods'].includes(ext) || mime.includes('spreadsheet')) {
    return <FileSpreadsheet size={18} className="text-emerald-400 shrink-0" />;
  }
  if (mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'm4a', 'aac'].includes(ext)) {
    return <FileAudio size={18} className="text-amber-400 shrink-0" />;
  }
  if (mime.startsWith('video/') || ['mp4', 'mov', 'webm'].includes(ext)) {
    return <FileVideo size={18} className="text-violet-400 shrink-0" />;
  }
  if (['zip', 'rar'].includes(ext)) {
    return <FileArchive size={18} className="text-orange-400 shrink-0" />;
  }
  if (['json', 'md', 'txt'].includes(ext)) {
    return <FileCode2 size={18} className="text-indigo-400 shrink-0" />;
  }
  return <FileText size={18} className="text-primary shrink-0" />;
}

function logActionLabel(action?: string): string {
  const map: Record<string, string> = {
    UPLOAD: 'Subida inicial',
    NEW_VERSION: 'Nueva versión subida',
    UPDATE: 'Metadatos / vínculos actualizados',
    PERMISSIONS: 'Permisos modificados',
    DOWNLOAD: 'Archivo descargado',
    PREVIEW: 'Vista previa en línea',
    RESTORE_VERSION: 'Versión restaurada',
    ARCHIVE: 'Enviado a papelera',
    RESTORE_DOC: 'Restaurado desde papelera',
    DELETE: 'Eliminación definitiva',
  };
  return (action && map[action]) || action || 'Evento';
}

function computeDocAccess(
  docRecord: RecordData,
  uid: string,
  isAdmin: boolean,
): { canEdit: boolean; canManagePerms: boolean } {
  const isCreator = docRecord.created_by === uid;
  const canManagePerms = isAdmin || isCreator;
  const editUids = Array.isArray(docRecord.edit_uids) ? docRecord.edit_uids : [];
  const canEdit =
    canManagePerms || Boolean(docRecord.allow_team_edit) || editUids.includes(uid);
  return { canEdit, canManagePerms };
}

type CenterSection =
  | 'all'
  | 'folders'
  | 'brands'
  | 'investors'
  | 'contacts'
  | 'projects'
  | 'conversations'
  | 'shared'
  | 'trash';

export function DocumentsCenter() {
  const { access, data, loading, authorName, navigate, refreshTables } = useCrm();

  const [section, setSection] = useState<CenterSection>('all');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [formatFilter, setFormatFilter] = useState<'all' | 'pdf' | 'image' | 'sheet' | 'doc' | 'media'>('all');
  const [entityFilterId, setEntityFilterId] = useState('');

  // Modals & drawers
  const [uploadOpen, setUploadOpen] = useState(false);
  const [folderModal, setFolderModal] = useState<RecordData | null | false>(false);
  const [inspectorDocId, setInspectorDocId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    doc: RecordData;
    version: RecordData | null;
  } | null>(null);
  const [infraModalOpen, setInfraModalOpen] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<RecordData | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);

  // Sync deep-links from query params (?doc=..., ?conversationId=..., ?brandId=..., ?investorId=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qDoc = params.get('doc');
    const qBrand = params.get('brandId');
    const qInvestor = params.get('investorId');
    const qConv = params.get('conversationId');
    if (qDoc) {
      setInspectorDocId(qDoc);
    }
    if (qConv) {
      setSection('conversations');
      setEntityFilterId(qConv);
    } else if (qBrand) {
      setSection('brands');
      setEntityFilterId(qBrand);
    } else if (qInvestor) {
      setSection('investors');
      setEntityFilterId(qInvestor);
    }
  }, []);

  const activeFolders = useMemo(
    () => data.document_folders.filter((f) => !f.archived),
    [data.document_folders],
  );
  const archivedFolders = useMemo(
    () => data.document_folders.filter((f) => Boolean(f.archived)),
    [data.document_folders],
  );
  const activeDocs = useMemo(
    () => data.documents.filter((d) => !d.archived),
    [data.documents],
  );
  const archivedDocs = useMemo(
    () => data.documents.filter((d) => Boolean(d.archived)),
    [data.documents],
  );

  const entityMaps = useMemo(() => {
    const brands = new Map(data.brands.map((b) => [b.id, b]));
    const investors = new Map(data.investors.map((i) => [i.id, i]));
    const contacts = new Map(data.contacts.map((c) => [c.id, c]));
    const folders = new Map(data.document_folders.map((f) => [f.id, f]));
    const convs = new Map(data.conversations.map((cv) => [cv.id, cv]));
    const opps = new Map(data.opportunities.map((o) => [o.id, o]));
    return { brands, investors, contacts, folders, convs, opps };
  }, [
    data.brands,
    data.investors,
    data.contacts,
    data.document_folders,
    data.conversations,
    data.opportunities,
  ]);

  const versionsByDoc = useMemo(() => {
    const map = new Map<string, RecordData[]>();
    for (const v of data.document_versions) {
      const docId = String(v.document_id || '');
      if (!docId) continue;
      const list = map.get(docId) ?? [];
      list.push(v);
      map.set(docId, list);
    }
    map.forEach((list) =>
      list.sort((a, b) => Number(b.version_number ?? 0) - Number(a.version_number ?? 0)),
    );
    return map;
  }, [data.document_versions]);

  const currentVersionOf = (docRecord: RecordData): RecordData | null => {
    const list = versionsByDoc.get(docRecord.id) ?? [];
    if (docRecord.current_version_id) {
      const exact = list.find((v) => v.id === docRecord.current_version_id);
      if (exact) return exact;
    }
    return list[0] ?? null;
  };

  // Breadcrumb path for selected folder
  const folderBreadcrumbs = useMemo(() => {
    const crumbs: RecordData[] = [];
    let curId = selectedFolderId;
    const seen = new Set<string>();
    while (curId && !seen.has(curId)) {
      seen.add(curId);
      const found = entityMaps.folders.get(curId);
      if (!found) break;
      crumbs.unshift(found);
      curId = found.parent_folder_id || null;
    }
    return crumbs;
  }, [selectedFolderId, entityMaps.folders]);

  const childFolders = useMemo(() => {
    if (section !== 'folders') return [];
    return activeFolders.filter(
      (f) => (f.parent_folder_id || null) === (selectedFolderId || null),
    );
  }, [activeFolders, section, selectedFolderId]);

  const distinctProjects = useMemo(() => {
    const set = new Set<string>();
    activeDocs.forEach((d) => {
      if (d.project_name) set.add(String(d.project_name));
    });
    activeFolders.forEach((f) => {
      if (f.project_name) set.add(String(f.project_name));
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [activeDocs, activeFolders]);

  const filteredDocs = useMemo(() => {
    const base = section === 'trash' ? archivedDocs : activeDocs;
    const term = search.trim().toLowerCase();

    return base.filter((d) => {
      if (section === 'folders') {
        if ((d.folder_id || null) !== (selectedFolderId || null)) return false;
      } else if (section === 'brands') {
        if (!d.brand_id) return false;
        if (entityFilterId && d.brand_id !== entityFilterId) return false;
      } else if (section === 'investors') {
        if (!d.investor_id) return false;
        if (entityFilterId && d.investor_id !== entityFilterId) return false;
      } else if (section === 'contacts') {
        if (!d.contact_id) return false;
        if (entityFilterId && d.contact_id !== entityFilterId) return false;
      } else if (section === 'projects') {
        if (!d.project_name && !d.opportunity_id) return false;
        if (entityFilterId && d.project_name !== entityFilterId) return false;
      } else if (section === 'conversations') {
        if (!d.conversation_id) return false;
        if (entityFilterId && d.conversation_id !== entityFilterId) return false;
      } else if (section === 'shared') {
        const shared = Array.isArray(d.shared_with) ? d.shared_with : [];
        const isShared =
          d.access_mode === 'restricted' &&
          (shared.includes(access.uid) || (d.created_by === access.uid && shared.length > 0));
        if (!isShared) return false;
      }

      if (categoryFilter !== 'all' && d.category !== categoryFilter) return false;

      if (formatFilter !== 'all') {
        const ext = getFileExtension(d.file_name || '');
        const mime = (d.mime_type || '').toLowerCase();
        if (formatFilter === 'pdf' && ext !== 'pdf' && mime !== 'application/pdf') return false;
        if (
          formatFilter === 'image' &&
          !mime.startsWith('image/') &&
          !['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].includes(ext)
        ) {
          return false;
        }
        if (formatFilter === 'sheet' && !['csv', 'xlsx', 'xls', 'ods'].includes(ext)) return false;
        if (
          formatFilter === 'doc' &&
          !['doc', 'docx', 'ppt', 'pptx', 'txt', 'md', 'rtf', 'odt', 'odp', 'json'].includes(ext)
        ) {
          return false;
        }
        if (
          formatFilter === 'media' &&
          !mime.startsWith('audio/') &&
          !mime.startsWith('video/') &&
          !['mp3', 'wav', 'ogg', 'm4a', 'aac', 'mp4', 'mov', 'webm'].includes(ext)
        ) {
          return false;
        }
      }

      if (term) {
        const brandName = d.brand_id ? entityMaps.brands.get(d.brand_id)?.name ?? '' : '';
        const invName = d.investor_id ? entityMaps.investors.get(d.investor_id)?.name ?? '' : '';
        const contactName = d.contact_id ? entityMaps.contacts.get(d.contact_id)?.name ?? '' : '';
        const folderName = d.folder_id ? entityMaps.folders.get(d.folder_id)?.name ?? '' : '';
        const tagsStr = Array.isArray(d.tags) ? d.tags.join(' ') : '';
        const haystack = [
          d.title,
          d.file_name,
          d.description,
          d.category,
          d.project_name,
          brandName,
          invName,
          contactName,
          folderName,
          tagsStr,
          authorName(d.created_by),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(term)) return false;
      }

      return true;
    });
  }, [
    section,
    archivedDocs,
    activeDocs,
    selectedFolderId,
    entityFilterId,
    categoryFilter,
    formatFilter,
    search,
    access.uid,
    entityMaps,
    authorName,
  ]);

  const totalStorageBytes = useMemo(
    () => data.document_versions.reduce((sum, v) => sum + Number(v.file_size ?? 0), 0),
    [data.document_versions],
  );

  const storageProviderCounts = useMemo(() => {
    let storageBucket = 0;
    let firestoreCloud = 0;
    activeDocs.forEach((d) => {
      if (d.storage_provider === 'firebase_storage') storageBucket++;
      else firestoreCloud++;
    });
    return { storageBucket, firestoreCloud };
  }, [activeDocs]);

  const inspectedDoc = useMemo(
    () => (inspectorDocId ? data.documents.find((d) => d.id === inspectorDocId) ?? null : null),
    [data.documents, inspectorDocId],
  );

  async function handleDownloadVersion(docRecord: RecordData, versionRecord: RecordData | null) {
    const v = versionRecord ?? currentVersionOf(docRecord);
    if (!v) {
      toast.error('No se encontró la versión binaria del documento.');
      return;
    }
    try {
      const blob = await loadDocumentVersionBlob(v);
      triggerBlobDownload(blob, v.file_name || docRecord.file_name || 'documento');
      await recordDocumentTransferEvent(access, docRecord, v, 'DOWNLOAD').catch(() => undefined);
      await refreshTables(['documents']);
      toast.success(`Descarga iniciada (${v.file_name || docRecord.file_name}).`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo descargar el archivo.');
    }
  }

  async function handleRestoreDoc(docRecord: RecordData) {
    setBusy(true);
    try {
      await archiveDocument(access, docRecord, false);
      await refreshTables(['documents', 'audit_logs']);
      toast.success('Documento restaurado desde la papelera.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo restaurar el documento.');
    } finally {
      setBusy(false);
    }
  }

  async function handleArchiveDocConfirm() {
    if (!archiveTarget) return;
    setBusy(true);
    try {
      await archiveDocument(access, archiveTarget, true);
      await refreshTables(['documents', 'audit_logs']);
      if (inspectorDocId === archiveTarget.id) setInspectorDocId(null);
      setArchiveTarget(null);
      toast.success('Documento enviado a la papelera de recuperación (conservación manual).');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo archivar el documento.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePermanentDeleteConfirm() {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      const vers = versionsByDoc.get(deleteTarget.id) ?? [];
      await permanentlyDeleteDocument(access, deleteTarget, vers);
      await refreshTables(['documents', 'document_versions', 'audit_logs']);
      if (inspectorDocId === deleteTarget.id) setInspectorDocId(null);
      setDeleteTarget(null);
      toast.success('Documento y todas sus versiones eliminados definitivamente.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo eliminar definitivamente.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading label="Cargando Centro Documental…" />;

  const sectionItems: Array<{ id: CenterSection; label: string; count: number }> = [
    { id: 'all', label: 'Todos activos', count: activeDocs.length },
    { id: 'folders', label: 'Carpetas', count: activeFolders.length },
    { id: 'brands', label: 'Por Marca', count: activeDocs.filter((d) => d.brand_id).length },
    { id: 'investors', label: 'Por Inversor', count: activeDocs.filter((d) => d.investor_id).length },
    { id: 'contacts', label: 'Por Contacto', count: activeDocs.filter((d) => d.contact_id).length },
    {
      id: 'projects',
      label: 'Por Proyecto',
      count: activeDocs.filter((d) => d.project_name || d.opportunity_id).length,
    },
    {
      id: 'conversations',
      label: 'De Conversaciones',
      count: activeDocs.filter((d) => d.conversation_id).length,
    },
    {
      id: 'shared',
      label: 'Compartidos específicos',
      count: activeDocs.filter((d) => d.access_mode === 'restricted').length,
    },
    { id: 'trash', label: 'Papelera / Recuperación', count: archivedDocs.length + archivedFolders.length },
  ];

  return (
    <>
      <PageTitle
        eyebrow="CENTRO DOCUMENTAL COMPARTIDO"
        title="Documentos y Almacenamiento"
        description="Biblioteca persistente en la nube con carpetas, permisos por usuario, vista previa en línea, historial de versiones y conservación manual."
        actions={
          <>
            <Button variant="outline" onClick={() => setInfraModalOpen(true)}>
              <Cloud size={15} />
              Nube y Conservación Manual
            </Button>
            <Button variant="outline" onClick={() => setFolderModal(null)}>
              <FolderPlus size={15} />
              Nueva carpeta
            </Button>
            <Button onClick={() => setUploadOpen(true)}>
              <Upload size={15} />
              Subir documento
            </Button>
          </>
        }
      />

      {/* Top Cloud & Retention Status Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        <div className="panel p-4 flex items-center gap-3">
          <div className="size-10 rounded-xl bg-accent border border-primary/30 text-primary flex items-center justify-center shrink-0">
            <FileText size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-xl font-bold tabular-nums">{activeDocs.length}</p>
            <p className="text-xs text-muted-foreground truncate">Documentos activos</p>
          </div>
        </div>

        <div className="panel p-4 flex items-center gap-3">
          <div className="size-10 rounded-xl bg-accent border border-primary/30 text-primary flex items-center justify-center shrink-0">
            <History size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-xl font-bold tabular-nums">{data.document_versions.length}</p>
            <p className="text-xs text-muted-foreground truncate">Versiones históricas</p>
          </div>
        </div>

        <div className="panel p-4 flex items-center gap-3">
          <div className="size-10 rounded-xl bg-accent border border-primary/30 text-primary flex items-center justify-center shrink-0">
            <HardDrive size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-xl font-bold tabular-nums">{formatFileSize(totalStorageBytes)}</p>
            <p className="text-xs text-muted-foreground truncate">Almacenamiento persistente</p>
          </div>
        </div>

        <div className="panel p-4 flex items-center gap-3">
          <div className="size-10 rounded-xl bg-success-soft border border-emerald-500/30 text-success flex items-center justify-center shrink-0">
            <ShieldCheck size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-foreground">Política MANUAL</p>
            <p className="text-xs text-muted-foreground truncate">
              Sin borrado automático ni RAM temporal
            </p>
          </div>
        </div>
      </div>

      {/* Main Split Workspace: Left Navigation + Main Library */}
      <div className="grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)] gap-5 items-start">
        {/* Left Organizer Rail */}
        <aside className="panel p-3 space-y-1">
          <p className="px-2.5 pt-1 pb-2 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            Organización
          </p>
          {sectionItems.map((it) => {
            const active = section === it.id;
            return (
              <button
                key={it.id}
                type="button"
                onClick={() => {
                  setSection(it.id);
                  setEntityFilterId('');
                  if (it.id !== 'folders') setSelectedFolderId(null);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'text-foreground hover:bg-secondary/70'
                }`}
              >
                <span className="truncate">{it.label}</span>
                <span
                  className={`text-[11px] px-1.5 py-0.5 rounded-full tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-secondary text-muted-foreground'
                  }`}
                >
                  {it.count}
                </span>
              </button>
            );
          })}

          {activeFolders.length > 0 && (
            <div className="pt-3 mt-2 border-t space-y-1">
              <p className="px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                Carpetas rápidas
              </p>
              <div className="max-h-64 overflow-y-auto space-y-0.5">
                {activeFolders.slice(0, 18).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setSection('folders');
                      setSelectedFolderId(f.id);
                    }}
                    className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors ${
                      section === 'folders' && selectedFolderId === f.id
                        ? 'bg-accent text-primary font-semibold'
                        : 'text-muted-foreground hover:bg-secondary/60 hover:text-foreground'
                    }`}
                  >
                    <Folder size={14} className="shrink-0 text-primary" />
                    <span className="truncate">{f.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* Right Workspace: Search + Filters + Folders + Documents Table */}
        <section className="space-y-4 min-w-0">
          {/* Search & Filters */}
          <div className="panel p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_180px_165px] gap-2.5">
              <div className="relative">
                <Search
                  size={15}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  className="field pl-9 h-10 text-sm"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Buscar por título, archivo, marca, inversor, proyecto, etiqueta o autor…"
                />
              </div>

              <select
                className="field h-10 text-xs"
                aria-label="Filtrar por categoría"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option value="all">Categoría: Todas</option>
                {documentCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                className="field h-10 text-xs"
                aria-label="Filtrar por tipo de archivo"
                value={formatFilter}
                onChange={(e) =>
                  setFormatFilter(
                    e.target.value as 'all' | 'pdf' | 'image' | 'sheet' | 'doc' | 'media',
                  )
                }
              >
                <option value="all">Formato: Todos</option>
                <option value="pdf">PDF</option>
                <option value="doc">Documentos / Presentaciones</option>
                <option value="sheet">Planillas (XLSX / CSV)</option>
                <option value="image">Imágenes</option>
                <option value="media">Audio y Video</option>
              </select>
            </div>

            {/* Entity sub-filter when browsing by Brand/Investor/Contact/Project/Conversation */}
            {(section === 'brands' ||
              section === 'investors' ||
              section === 'contacts' ||
              section === 'projects' ||
              section === 'conversations') && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs font-semibold text-muted-foreground">
                  Filtrar {section === 'brands' ? 'Marca' : section === 'investors' ? 'Inversor' : section === 'contacts' ? 'Contacto' : section === 'projects' ? 'Proyecto' : 'Conversación'}:
                </span>
                <select
                  className="field h-8 text-xs w-auto min-w-[240px]"
                  value={entityFilterId}
                  onChange={(e) => setEntityFilterId(e.target.value)}
                >
                  <option value="">Todos</option>
                  {section === 'brands' &&
                    data.brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  {section === 'investors' &&
                    data.investors.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name}
                      </option>
                    ))}
                  {section === 'contacts' &&
                    data.contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  {section === 'projects' &&
                    distinctProjects.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  {section === 'conversations' &&
                    data.conversations.map((cv) => {
                      const bName = cv.brand_id ? entityMaps.brands.get(cv.brand_id)?.name : null;
                      const iName = cv.investor_id
                        ? entityMaps.investors.get(cv.investor_id)?.name
                        : null;
                      return (
                        <option key={cv.id} value={cv.id}>
                          {channelNames[cv.channel || ''] || cv.channel} · {bName || iName || cv.external_account || cv.id}
                        </option>
                      );
                    })}
                </select>
                {entityFilterId && (
                  <Button size="sm" variant="ghost" onClick={() => setEntityFilterId('')}>
                    Limpiar filtro
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Folders View & Breadcrumbs */}
          {section === 'folders' && (
            <div className="panel p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <nav aria-label="Ruta de carpetas" className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setSelectedFolderId(null)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold ${
                      selectedFolderId === null
                        ? 'bg-accent text-primary'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <FolderOpen size={14} />
                    Raíz documental
                  </button>
                  {folderBreadcrumbs.map((crumb) => (
                    <span key={crumb.id} className="inline-flex items-center gap-1.5">
                      <ChevronRight size={13} className="text-muted-foreground" />
                      <button
                        type="button"
                        onClick={() => setSelectedFolderId(crumb.id)}
                        className={`px-2 py-1 rounded-md font-semibold ${
                          selectedFolderId === crumb.id
                            ? 'bg-accent text-primary'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        {crumb.name}
                      </button>
                    </span>
                  ))}
                </nav>

                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setFolderModal(null)}>
                    <FolderPlus size={14} />
                    Nueva subcarpeta aquí
                  </Button>
                  <Button size="sm" onClick={() => setUploadOpen(true)}>
                    <Upload size={14} />
                    Subir a esta carpeta
                  </Button>
                </div>
              </div>

              {childFolders.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  No hay subcarpetas dentro de esta ubicación.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                  {childFolders.map((f) => {
                    const docCount = activeDocs.filter((d) => d.folder_id === f.id).length;
                    const canEditFolder = access.isAdmin || f.created_by === access.uid;
                    return (
                      <div
                        key={f.id}
                        className="rounded-xl border bg-card/70 hover:border-primary/45 p-3 flex items-center justify-between gap-2 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedFolderId(f.id)}
                          className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                        >
                          <div className="size-9 rounded-lg bg-accent text-primary flex items-center justify-center shrink-0">
                            <Folder size={17} />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold truncate">{f.name}</p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {documentFolderScopeLabels[(f.scope as DocumentFolderScope) || 'general'] || 'General'} · {docCount} doc(s)
                            </p>
                          </div>
                        </button>
                        {canEditFolder && (
                          <div className="flex items-center gap-0.5 shrink-0">
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              aria-label="Editar carpeta"
                              onClick={() => setFolderModal(f)}
                            >
                              <Pencil size={13} />
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7"
                              aria-label="Archivar carpeta"
                              onClick={async () => {
                                await archiveDocumentFolder(access, f, true);
                                await refreshTables(['document_folders']);
                                if (selectedFolderId === f.id) setSelectedFolderId(null);
                                toast.success('Carpeta enviada a papelera.');
                              }}
                            >
                              <Archive size={13} />
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Archived Folders Recovery Strip when in Papelera */}
          {section === 'trash' && archivedFolders.length > 0 && (
            <div className="panel p-4 space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Carpetas archivadas ({archivedFolders.length})
              </p>
              <div className="flex flex-wrap gap-2">
                {archivedFolders.map((f) => (
                  <div
                    key={f.id}
                    className="inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs bg-card/70"
                  >
                    <Folder size={14} className="text-muted-foreground" />
                    <span className="font-medium">{f.name}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await archiveDocumentFolder(access, f, false);
                        await refreshTables(['document_folders']);
                        toast.success('Carpeta restaurada.');
                      }}
                      className="text-primary font-semibold hover:underline"
                    >
                      Restaurar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Documents List */}
          <div className="panel overflow-hidden">
            {filteredDocs.length === 0 ? (
              <Empty
                title={
                  section === 'trash'
                    ? 'La papelera de recuperación está vacía'
                    : 'No hay documentos que coincidan'
                }
                action={section === 'trash' ? undefined : () => setUploadOpen(true)}
                actionLabel="Subir primer documento"
              >
                <span>
                  {section === 'trash'
                    ? 'Los documentos enviados a papelera permanecen recuperables hasta que los elimines manualmente.'
                    : 'Subí contratos, manuales, presentaciones, audios o comprobantes y organizalos por ficha, carpeta o conversación.'}
                </span>
              </Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="crm-table">
                  <thead>
                    <tr>
                      <th>Documento</th>
                      <th>Organización y vínculos</th>
                      <th>Permisos</th>
                      <th>Versión y tamaño</th>
                      <th>Último movimiento</th>
                      <th className="text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDocs.map((d) => {
                      const curVer = currentVersionOf(d);
                      const brand = d.brand_id ? entityMaps.brands.get(d.brand_id) : null;
                      const investor = d.investor_id ? entityMaps.investors.get(d.investor_id) : null;
                      const contact = d.contact_id ? entityMaps.contacts.get(d.contact_id) : null;
                      const folder = d.folder_id ? entityMaps.folders.get(d.folder_id) : null;
                      const perms = computeDocAccess(d, access.uid, access.isAdmin);
                      const accessMode = (d.access_mode as DocumentAccessMode) || 'workspace';

                      return (
                        <tr key={d.id}>
                          <td className="min-w-[240px]">
                            <button
                              type="button"
                              onClick={() => setInspectorDocId(d.id)}
                              className="flex items-start gap-3 text-left group w-full"
                            >
                              <div className="mt-0.5">
                                <DocTypeIcon mimeType={d.mime_type} fileName={d.file_name} />
                              </div>
                              <div className="min-w-0">
                                <p className="font-semibold text-sm group-hover:text-primary transition-colors truncate max-w-[280px]">
                                  {d.title || d.file_name}
                                </p>
                                <p className="text-xs text-muted-foreground truncate max-w-[280px]">
                                  {d.file_name} · {d.category || 'Otro'}
                                </p>
                              </div>
                            </button>
                          </td>

                          <td className="min-w-[200px]">
                            <div className="flex flex-wrap gap-1">
                              {folder && (
                                <span className="badge text-[11px]">
                                  <Folder size={11} />
                                  {folder.name}
                                </span>
                              )}
                              {brand && (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/marcas/${brand.id}?tab=documentos`)}
                                  className="badge text-[11px] hover:border-primary/50"
                                  data-tone="primary"
                                >
                                  Marca: {brand.name}
                                </button>
                              )}
                              {investor && (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/leads/${investor.id}`)}
                                  className="badge text-[11px] hover:border-primary/50"
                                  data-tone="success"
                                >
                                  Inversor: {investor.name}
                                </button>
                              )}
                              {contact && (
                                <span className="badge text-[11px]">Contacto: {contact.name}</span>
                              )}
                              {d.project_name && (
                                <span className="badge text-[11px]">Proy: {d.project_name}</span>
                              )}
                              {d.conversation_id && (
                                <span className="badge text-[11px]">
                                  <MessageCircle size={11} />
                                  Conversación
                                </span>
                              )}
                              {!folder &&
                                !brand &&
                                !investor &&
                                !contact &&
                                !d.project_name &&
                                !d.conversation_id && (
                                  <span className="text-xs text-muted-foreground">General</span>
                                )}
                            </div>
                          </td>

                          <td>
                            <span
                              className="badge text-[11px]"
                              data-tone={
                                accessMode === 'private'
                                  ? 'warning'
                                  : accessMode === 'restricted'
                                    ? 'primary'
                                    : ''
                              }
                            >
                              {accessMode === 'private' ? (
                                <Lock size={11} />
                              ) : accessMode === 'restricted' ? (
                                <Share2 size={11} />
                              ) : (
                                <Users size={11} />
                              )}
                              {documentAccessLabels[accessMode]}
                            </span>
                          </td>

                          <td className="whitespace-nowrap">
                            <p className="text-xs font-semibold tabular-nums">
                              v{d.current_version ?? 1} · {formatFileSize(d.file_size)}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {d.storage_provider === 'firebase_storage'
                                ? 'Firebase Storage'
                                : 'Cloud Firestore'}
                            </p>
                          </td>

                          <td className="whitespace-nowrap">
                            <p className="text-xs font-medium">
                              {authorName(d.updated_by || d.created_by)}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              {dateLabel(d.updated_at || d.created_at, true)}
                            </p>
                          </td>

                          <td className="text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <Button
                                size="icon"
                                variant="ghost"
                                title="Vista previa sin descargar"
                                aria-label="Vista previa"
                                onClick={() => setPreviewTarget({ doc: d, version: curVer })}
                              >
                                <Eye size={15} />
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                title="Descargar archivo"
                                aria-label="Descargar"
                                onClick={() => void handleDownloadVersion(d, curVer)}
                              >
                                <Download size={15} />
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                title="Versiones, permisos y actividad"
                                aria-label="Detalles y versiones"
                                onClick={() => setInspectorDocId(d.id)}
                              >
                                <Info size={15} />
                              </Button>
                              {section === 'trash' ? (
                                <>
                                  {perms.canEdit && (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      disabled={busy}
                                      onClick={() => void handleRestoreDoc(d)}
                                    >
                                      <RotateCcw size={13} />
                                      Restaurar
                                    </Button>
                                  )}
                                  {perms.canManagePerms && (
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      title="Eliminar definitivamente"
                                      aria-label="Eliminar definitivamente"
                                      onClick={() => setDeleteTarget(d)}
                                    >
                                      <Trash2 size={15} className="text-destructive" />
                                    </Button>
                                  )}
                                </>
                              ) : (
                                perms.canEdit && (
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    title="Enviar a papelera de recuperación"
                                    aria-label="Archivar"
                                    onClick={() => setArchiveTarget(d)}
                                  >
                                    <Archive size={15} />
                                  </Button>
                                )
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Upload Modal */}
      <UploadDocumentModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        defaultFolderId={section === 'folders' ? selectedFolderId : null}
        defaultBrandId={section === 'brands' && entityFilterId ? entityFilterId : null}
        defaultInvestorId={section === 'investors' && entityFilterId ? entityFilterId : null}
        defaultConversationId={section === 'conversations' && entityFilterId ? entityFilterId : null}
      />

      {/* Folder Modal */}
      {folderModal !== false && (
        <FolderEditorModal
          open
          folder={folderModal}
          defaultParentId={section === 'folders' ? selectedFolderId : null}
          onClose={() => setFolderModal(false)}
        />
      )}

      {/* Inspector Modal (Details, Permissions, Version History, Activity Logs) */}
      <DocumentInspectorModal
        open={Boolean(inspectedDoc)}
        docRecord={inspectedDoc}
        onClose={() => setInspectorDocId(null)}
        onPreview={(docRec, verRec) => setPreviewTarget({ doc: docRec, version: verRec })}
        onDownload={handleDownloadVersion}
        onArchive={(docRec) => setArchiveTarget(docRec)}
      />

      {/* Safe Inline Document Preview Modal */}
      <DocumentPreviewModal
        open={Boolean(previewTarget)}
        docRecord={previewTarget?.doc ?? null}
        versionRecord={previewTarget?.version ?? null}
        onClose={() => setPreviewTarget(null)}
        onDownload={handleDownloadVersion}
      />

      {/* Storage Infrastructure & Manual Retention Info Modal */}
      <Modal
        open={infraModalOpen}
        onClose={() => setInfraModalOpen(false)}
        title="Infraestructura en la nube y conservación manual"
        description="Estado real del almacenamiento permanente de BELIRA sin memoria temporal del servidor."
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4 text-sm">
          <div className="rounded-xl border border-emerald-500/30 bg-success-soft p-3.5 space-y-1">
            <p className="font-bold text-success flex items-center gap-2">
              <ShieldCheck size={16} />
              Política de conservación: MANUAL · Persistencia permanente garantizada
            </p>
            <p className="text-xs text-foreground/90">
              Ningún archivo se guarda en RAM ni disco temporal del servidor. Si el servidor se reinicia o escala, todos los documentos y versiones continúan disponibles en Firebase. No hay expiración ni purga automática: solo se envían a papelera o eliminan manualmente.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div className="panel p-3.5 space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-wider text-primary">
                Cloud Firestore (Activo ahora)
              </p>
              <p className="text-xs text-muted-foreground">
                Almacena binarios segmentados en documentos dedicados (`document_chunks`) con reglas RBAC y checksum SHA-256. Soporta archivos hasta{' '}
                <strong>{Math.round(MAX_FIRESTORE_CHUNKED_FILE_BYTES / (1024 * 1024))} MB</strong>.
              </p>
              <p className="text-xs font-semibold">
                Docs almacenados aquí: {storageProviderCounts.firestoreCloud}
              </p>
            </div>

            <div className="panel p-3.5 space-y-1.5">
              <p className="text-xs font-bold uppercase tracking-wider text-primary">
                Firebase Storage Bucket (Hasta {Math.round(MAX_FIREBASE_STORAGE_FILE_BYTES / (1024 * 1024))} MB)
              </p>
              <p className="text-xs text-muted-foreground">
                El código intenta subir primero a Firebase Storage (`belira_docs/...`). Si el bucket aún no tiene `storage.rules` habilitadas en la consola, respalda automáticamente en Firestore sin perder tu carga.
              </p>
              <p className="text-xs font-semibold">
                Docs en Storage Bucket: {storageProviderCounts.storageBucket}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold">
                Reglas recomendadas si activás Firebase Storage en Firebase Console:
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  navigator.clipboard?.writeText(STORAGE_RULES_SNIPPET).catch(() => undefined);
                  toast.success('Reglas de Storage copiadas.');
                }}
              >
                Copiar storage.rules
              </Button>
            </div>
            <pre className="rounded-lg border bg-secondary/40 p-3 text-[11px] font-mono overflow-x-auto">
              {STORAGE_RULES_SNIPPET}
            </pre>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => !busy && setArchiveTarget(null)}
        onConfirm={() => void handleArchiveDocConfirm()}
        title="¿Enviar documento a la papelera de recuperación?"
        description={
          archiveTarget
            ? `"${archiveTarget.title || archiveTarget.file_name}" pasará a Papelera / Recuperación. Con la política MANUAL podrás restaurarlo en cualquier momento sin pérdida de datos.`
            : ''
        }
        confirmLabel="Enviar a papelera"
        busy={busy}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => !busy && setDeleteTarget(null)}
        onConfirm={() => void handlePermanentDeleteConfirm()}
        title="¿Eliminar documento definitivamente?"
        description={
          deleteTarget
            ? `Se eliminará "${deleteTarget.title || deleteTarget.file_name}" y todas sus versiones históricas de la nube. Esta acción queda registrada en auditoría.`
            : ''
        }
        confirmLabel="Eliminar definitivamente"
        destructive
        busy={busy}
      />
    </>
  );
}

/* ============================================================================
   Embeddable Panel for Brand / Investor / Lead Detail Tabs
   ============================================================================ */
export function EntityDocumentsPanel({
  kind,
  entityId,
}: {
  kind: 'brands' | 'investors';
  entityId: string;
}) {
  const { access, data, authorName, navigate, refreshTables } = useCrm();
  const [uploadOpen, setUploadOpen] = useState(false);
  const [inspectorDocId, setInspectorDocId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    doc: RecordData;
    version: RecordData | null;
  } | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);

  const entityDocs = useMemo(
    () =>
      data.documents.filter((d) =>
        !d.archived && (kind === 'brands' ? d.brand_id === entityId : d.investor_id === entityId),
      ),
    [data.documents, kind, entityId],
  );

  const versionsByDoc = useMemo(() => {
    const map = new Map<string, RecordData[]>();
    for (const v of data.document_versions) {
      const docId = String(v.document_id || '');
      if (!docId) continue;
      const list = map.get(docId) ?? [];
      list.push(v);
      map.set(docId, list);
    }
    map.forEach((list) =>
      list.sort((a, b) => Number(b.version_number ?? 0) - Number(a.version_number ?? 0)),
    );
    return map;
  }, [data.document_versions]);

  const currentVersionOf = (docRecord: RecordData): RecordData | null => {
    const list = versionsByDoc.get(docRecord.id) ?? [];
    if (docRecord.current_version_id) {
      const exact = list.find((v) => v.id === docRecord.current_version_id);
      if (exact) return exact;
    }
    return list[0] ?? null;
  };

  async function handleDownloadVersion(docRecord: RecordData, versionRecord: RecordData | null) {
    const v = versionRecord ?? currentVersionOf(docRecord);
    if (!v) return;
    try {
      const blob = await loadDocumentVersionBlob(v);
      triggerBlobDownload(blob, v.file_name || docRecord.file_name || 'documento');
      await recordDocumentTransferEvent(access, docRecord, v, 'DOWNLOAD').catch(() => undefined);
      await refreshTables(['documents']);
      toast.success('Descarga iniciada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo descargar el archivo.');
    }
  }

  const inspectedDoc = inspectorDocId
    ? data.documents.find((d) => d.id === inspectorDocId) ?? null
    : null;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div>
          <h2 className="font-semibold">Documentos asociados ({entityDocs.length})</h2>
          <p className="text-xs text-muted-foreground">
            Archivos guardados en la nube con historial de versiones y vista previa directa.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              navigate(
                `/documentos?${kind === 'brands' ? 'brandId' : 'investorId'}=${encodeURIComponent(entityId)}`,
              )
            }
          >
            <FolderOpen size={14} />
            Ver en Centro Documental
          </Button>
          <Button size="sm" onClick={() => setUploadOpen(true)}>
            <Upload size={14} />
            Subir documento
          </Button>
        </div>
      </div>

      <div className="panel">
        {entityDocs.length === 0 ? (
          <Empty
            title="Sin documentos vinculados a esta ficha"
            action={() => setUploadOpen(true)}
            actionLabel="Subir documento"
          >
            <span>Podés subir contratos, presentaciones, presupuestos o comprobantes directamente aquí.</span>
          </Empty>
        ) : (
          <div className="divide-y">
            {entityDocs.map((d) => {
              const curVer = currentVersionOf(d);
              const perms = computeDocAccess(d, access.uid, access.isAdmin);
              return (
                <div
                  key={d.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => setInspectorDocId(d.id)}
                    className="flex items-start gap-3 text-left min-w-0 flex-1 group"
                  >
                    <DocTypeIcon mimeType={d.mime_type} fileName={d.file_name} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-sm group-hover:text-primary truncate">
                          {d.title || d.file_name}
                        </p>
                        <span className="badge text-[10.5px]" data-tone="primary">
                          v{d.current_version ?? 1}
                        </span>
                        {d.category && <span className="badge text-[10.5px]">{d.category}</span>}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5 truncate">
                        {d.file_name} · {formatFileSize(d.file_size)} ·{' '}
                        {authorName(d.updated_by || d.created_by)} ·{' '}
                        {dateLabel(d.updated_at || d.created_at, true)}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setPreviewTarget({ doc: d, version: curVer })}
                    >
                      <Eye size={14} />
                      Ver
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      title="Descargar"
                      aria-label="Descargar"
                      onClick={() => void handleDownloadVersion(d, curVer)}
                    >
                      <Download size={15} />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      title="Versiones, permisos y actividad"
                      aria-label="Detalles"
                      onClick={() => setInspectorDocId(d.id)}
                    >
                      <Info size={15} />
                    </Button>
                    {perms.canEdit && (
                      <Button
                        size="icon"
                        variant="ghost"
                        title="Enviar a papelera"
                        aria-label="Archivar"
                        onClick={() => setArchiveTarget(d)}
                      >
                        <Archive size={15} />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <UploadDocumentModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        defaultBrandId={kind === 'brands' ? entityId : null}
        defaultInvestorId={kind === 'investors' ? entityId : null}
      />

      <DocumentInspectorModal
        open={Boolean(inspectedDoc)}
        docRecord={inspectedDoc}
        onClose={() => setInspectorDocId(null)}
        onPreview={(docRec, verRec) => setPreviewTarget({ doc: docRec, version: verRec })}
        onDownload={handleDownloadVersion}
        onArchive={(docRec) => setArchiveTarget(docRec)}
      />

      <DocumentPreviewModal
        open={Boolean(previewTarget)}
        docRecord={previewTarget?.doc ?? null}
        versionRecord={previewTarget?.version ?? null}
        onClose={() => setPreviewTarget(null)}
        onDownload={handleDownloadVersion}
      />

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        onClose={() => !busy && setArchiveTarget(null)}
        onConfirm={async () => {
          if (!archiveTarget) return;
          setBusy(true);
          try {
            await archiveDocument(access, archiveTarget, true);
            await refreshTables(['documents']);
            setArchiveTarget(null);
            toast.success('Documento enviado a papelera de recuperación.');
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'No se pudo archivar.');
          } finally {
            setBusy(false);
          }
        }}
        title="¿Enviar documento a la papelera?"
        description="Podrás restaurarlo desde Centro Documental > Papelera / Recuperación."
        confirmLabel="Enviar a papelera"
        busy={busy}
      />
    </>
  );
}

/* ============================================================================
   Upload Document Modal
   ============================================================================ */
function UploadDocumentModal({
  open,
  onClose,
  defaultFolderId = null,
  defaultBrandId = null,
  defaultInvestorId = null,
  defaultConversationId = null,
}: {
  open: boolean;
  onClose: () => void;
  defaultFolderId?: string | null;
  defaultBrandId?: string | null;
  defaultInvestorId?: string | null;
  defaultConversationId?: string | null;
}) {
  const { access, data, refreshTables } = useCrm();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>('Contrato');
  const [description, setDescription] = useState('');
  const [folderId, setFolderId] = useState(defaultFolderId ?? '');
  const [brandId, setBrandId] = useState(defaultBrandId ?? '');
  const [investorId, setInvestorId] = useState(defaultInvestorId ?? '');
  const [contactId, setContactId] = useState('');
  const [opportunityId, setOpportunityId] = useState('');
  const [conversationId, setConversationId] = useState(defaultConversationId ?? '');
  const [projectName, setProjectName] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [accessMode, setAccessMode] = useState<DocumentAccessMode>('workspace');
  const [allowTeamEdit, setAllowTeamEdit] = useState(true);
  const [sharedWith, setSharedWith] = useState<string[]>([]);
  const [editUids, setEditUids] = useState<string[]>([]);
  const [changeNote, setChangeNote] = useState('Subida inicial');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setTitle('');
    setCategory('Contrato');
    setDescription('');
    setFolderId(defaultFolderId ?? '');
    setBrandId(defaultBrandId ?? '');
    setInvestorId(defaultInvestorId ?? '');
    setContactId('');
    setOpportunityId('');
    setConversationId(defaultConversationId ?? '');
    setProjectName('');
    setTagsRaw('');
    setAccessMode('workspace');
    setAllowTeamEdit(true);
    setSharedWith([]);
    setEditUids([]);
    setChangeNote('Subida inicial');
  }, [open, defaultFolderId, defaultBrandId, defaultInvestorId, defaultConversationId]);

  const activeFolders = useMemo(
    () => data.document_folders.filter((f) => !f.archived),
    [data.document_folders],
  );

  const teamMembers = useMemo(
    () => data.profiles.filter((p) => (p.uid || p.id) !== access.uid),
    [data.profiles, access.uid],
  );

  function handleSelectFile(candidate: File | null) {
    if (!candidate) return;
    try {
      const validated = validateDocumentFile(candidate);
      setFile(candidate);
      if (!title.trim()) {
        setTitle(validated.fileName.replace(/\.[^.]+$/, ''));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Archivo inválido.');
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file) {
      toast.error('Seleccioná un archivo para subir.');
      return;
    }
    setBusy(true);
    try {
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await uploadNewDocument(access, {
        file,
        title: title.trim() || undefined,
        description: description.trim(),
        category,
        folder_id: folderId || null,
        brand_id: brandId || null,
        investor_id: investorId || null,
        contact_id: contactId || null,
        opportunity_id: opportunityId || null,
        conversation_id: conversationId || null,
        project_name: projectName.trim() || null,
        tags,
        access_mode: accessMode,
        allow_team_edit: accessMode === 'private' ? false : allowTeamEdit,
        shared_with: sharedWith,
        edit_uids: editUids,
        change_note: changeNote.trim() || 'Subida inicial',
      });
      await refreshTables(['documents', 'document_versions', 'audit_logs']);
      toast.success(
        `Documento guardado en ${res.storageProvider === 'firebase_storage' ? 'Firebase Storage' : 'Cloud Firestore'} (conservación manual).`,
      );
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo subir el documento.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title="Subir documento al Centro Documental"
      description="Almacenamiento permanente en la nube con validación de formato, permisos y control de versiones."
      maxWidth="max-w-2xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            handleSelectFile(e.dataTransfer.files?.[0] ?? null);
          }}
          className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
            dragging ? 'border-primary bg-accent/40' : 'border-border bg-secondary/25'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={DOCUMENT_ACCEPT_ATTR}
            className="hidden"
            onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
          />
          {file ? (
            <div className="space-y-1.5">
              <p className="font-semibold text-sm text-foreground">{file.name}</p>
              <p className="text-xs text-muted-foreground">
                {formatFileSize(file.size)} · {file.type || 'Archivo validado'}
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
              >
                Cambiar archivo
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <Upload size={22} className="mx-auto text-primary" />
              <p className="text-sm font-semibold">
                Arrastrá un archivo aquí o seleccioná desde tu dispositivo
              </p>
              <p className="text-xs text-muted-foreground">
                PDF, Office (DOCX, XLSX, PPTX, CSV), imágenes, audios, videos, TXT/JSON y ZIP/RAR. Hasta 8 MB en Cloud Firestore (o 25 MB con Storage Bucket activo).
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
              >
                Elegir archivo
              </Button>
            </div>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="doc-up-title">
              Título del documento *
            </label>
            <input
              id="doc-up-title"
              className="field"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Contrato de Franquicia 2026"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="doc-up-cat">
              Categoría
            </label>
            <select
              id="doc-up-cat"
              className="field"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {documentCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="field-label" htmlFor="doc-up-desc">
            Descripción / Observaciones
          </label>
          <textarea
            id="doc-up-desc"
            className="field h-20"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Resumen del contenido, vigencia o alcance…"
          />
        </div>

        {/* Organization & CRM Links */}
        <div className="rounded-xl border p-3.5 bg-secondary/20 space-y-3">
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Link2 size={13} className="text-primary" />
            Organización por carpeta y fichas del CRM
          </p>
          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="field-label text-xs" htmlFor="doc-up-folder">
                Carpeta
              </label>
              <select
                id="doc-up-folder"
                className="field h-9 text-xs"
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
              >
                <option value="">Sin carpeta (Raíz)</option>
                {activeFolders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label text-xs" htmlFor="doc-up-project">
                Proyecto / Obra
              </label>
              <input
                id="doc-up-project"
                className="field h-9 text-xs"
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
                placeholder="Ej: Expansión Córdoba 2026"
              />
            </div>

            <div>
              <label className="field-label text-xs" htmlFor="doc-up-brand">
                Marca asociada
              </label>
              <select
                id="doc-up-brand"
                className="field h-9 text-xs"
                value={brandId}
                onChange={(e) => setBrandId(e.target.value)}
              >
                <option value="">Ninguna</option>
                {data.brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label text-xs" htmlFor="doc-up-investor">
                Inversor / Lead asociado
              </label>
              <select
                id="doc-up-investor"
                className="field h-9 text-xs"
                value={investorId}
                onChange={(e) => setInvestorId(e.target.value)}
              >
                <option value="">Ninguno</option>
                {data.investors.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label text-xs" htmlFor="doc-up-contact">
                Contacto específico
              </label>
              <select
                id="doc-up-contact"
                className="field h-9 text-xs"
                value={contactId}
                onChange={(e) => setContactId(e.target.value)}
              >
                <option value="">Ninguno</option>
                {data.contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="field-label text-xs" htmlFor="doc-up-opp">
                Oportunidad / Negocio
              </label>
              <select
                id="doc-up-opp"
                className="field h-9 text-xs"
                value={opportunityId}
                onChange={(e) => setOpportunityId(e.target.value)}
              >
                <option value="">Ninguna</option>
                {data.opportunities.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="field-label text-xs" htmlFor="doc-up-conv">
                Conversación vinculada
              </label>
              <select
                id="doc-up-conv"
                className="field h-9 text-xs"
                value={conversationId}
                onChange={(e) => setConversationId(e.target.value)}
              >
                <option value="">Ninguna</option>
                {data.conversations.map((cv) => {
                  const b = cv.brand_id ? data.brands.find((x) => x.id === cv.brand_id)?.name : null;
                  const inv = cv.investor_id
                    ? data.investors.find((x) => x.id === cv.investor_id)?.name
                    : null;
                  return (
                    <option key={cv.id} value={cv.id}>
                      {channelNames[cv.channel || ''] || cv.channel} · {b || inv || cv.external_account || cv.id}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>
        </div>

        {/* Permissions & Sharing */}
        <div className="rounded-xl border p-3.5 bg-secondary/20 space-y-3">
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <Lock size={13} className="text-primary" />
            Control de acceso y compartir con el equipo
          </p>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="field-label text-xs" htmlFor="doc-up-access">
                Visibilidad
              </label>
              <select
                id="doc-up-access"
                className="field h-9 text-xs"
                value={accessMode}
                onChange={(e) => setAccessMode(e.target.value as DocumentAccessMode)}
              >
                <option value="workspace">Todo el equipo autorizado</option>
                <option value="restricted">Solo usuarios seleccionados (+ admin)</option>
                <option value="private">Privado (solo vos y admin)</option>
              </select>
            </div>

            <div>
              <label className="field-label text-xs" htmlFor="doc-up-tags">
                Etiquetas (separadas por coma)
              </label>
              <input
                id="doc-up-tags"
                className="field h-9 text-xs"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="legal, vigente, 2026"
              />
            </div>
          </div>

          {accessMode === 'restricted' && teamMembers.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold">Usuarios con acceso para ver / descargar:</p>
              <div className="grid sm:grid-cols-2 gap-1.5 max-h-28 overflow-y-auto">
                {teamMembers.map((m) => {
                  const uid = String(m.uid || m.id);
                  const checked = sharedWith.includes(uid);
                  return (
                    <label
                      key={uid}
                      className="flex items-center gap-2 text-xs px-2 py-1 rounded border bg-card/70 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        className="accent-primary"
                        checked={checked}
                        onChange={() =>
                          setSharedWith((prev) =>
                            checked ? prev.filter((x) => x !== uid) : [...prev, uid],
                          )
                        }
                      />
                      <span className="truncate">{m.display_name || m.email}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {accessMode !== 'private' && (
            <div className="space-y-2 pt-1">
              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-primary"
                  checked={allowTeamEdit}
                  onChange={(e) => setAllowTeamEdit(e.target.checked)}
                />
                Permitir que usuarios con lectura puedan editar metadatos y subir nuevas versiones
              </label>

              {!allowTeamEdit && teamMembers.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">
                    Editores específicos autorizados (los demás solo podrán visualizar/descargar):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {teamMembers.map((m) => {
                      const uid = String(m.uid || m.id);
                      const checked = editUids.includes(uid);
                      return (
                        <label
                          key={uid}
                          className="inline-flex items-center gap-1.5 text-[11px] px-2 py-1 rounded border bg-card/70 cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            className="accent-primary"
                            checked={checked}
                            onChange={() =>
                              setEditUids((prev) =>
                                checked ? prev.filter((x) => x !== uid) : [...prev, uid],
                              )
                            }
                          />
                          <span>{m.display_name || m.email}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          <label className="field-label text-xs" htmlFor="doc-up-note">
            Nota de versión v1
          </label>
          <input
            id="doc-up-note"
            className="field h-9 text-xs"
            value={changeNote}
            onChange={(e) => setChangeNote(e.target.value)}
            placeholder="Subida inicial"
          />
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="submit" disabled={busy || !file}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <Upload size={15} />}
            Subir y guardar en la nube
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ============================================================================
   Create / Edit Folder Modal
   ============================================================================ */
function FolderEditorModal({
  open,
  folder,
  defaultParentId = null,
  onClose,
}: {
  open: boolean;
  folder: RecordData | null;
  defaultParentId?: string | null;
  onClose: () => void;
}) {
  const { access, data, refreshTables } = useCrm();
  const [name, setName] = useState(folder?.name ?? '');
  const [parentId, setParentId] = useState(folder?.parent_folder_id ?? defaultParentId ?? '');
  const [scope, setScope] = useState<DocumentFolderScope>(
    (folder?.scope as DocumentFolderScope) || 'general',
  );
  const [brandId, setBrandId] = useState(folder?.brand_id ?? '');
  const [investorId, setInvestorId] = useState(folder?.investor_id ?? '');
  const [contactId, setContactId] = useState(folder?.contact_id ?? '');
  const [projectName, setProjectName] = useState(folder?.project_name ?? '');
  const [accessMode, setAccessMode] = useState<DocumentAccessMode>(
    (folder?.access_mode as DocumentAccessMode) || 'workspace',
  );
  const [sharedWith, setSharedWith] = useState<string[]>(
    Array.isArray(folder?.shared_with) ? folder.shared_with : [],
  );
  const [busy, setBusy] = useState(false);

  const activeFolders = useMemo(
    () => data.document_folders.filter((f) => !f.archived && f.id !== folder?.id),
    [data.document_folders, folder?.id],
  );
  const teamMembers = useMemo(
    () => data.profiles.filter((p) => (p.uid || p.id) !== access.uid),
    [data.profiles, access.uid],
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await saveDocumentFolder(access, folder?.id ?? null, {
        name: name.trim(),
        parent_folder_id: parentId || null,
        scope,
        brand_id: brandId || null,
        investor_id: investorId || null,
        contact_id: contactId || null,
        project_name: projectName.trim() || null,
        access_mode: accessMode,
        shared_with: sharedWith,
      });
      await refreshTables(['document_folders', 'audit_logs']);
      toast.success(folder ? 'Carpeta actualizada.' : 'Carpeta creada.');
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la carpeta.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={folder ? `Editar carpeta · ${folder.name}` : 'Nueva carpeta documental'}
      description="Organizá documentos por marca, inversor, contacto o proyecto."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="field-label" htmlFor="fol-name">
            Nombre de la carpeta *
          </label>
          <input
            id="fol-name"
            className="field"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ej: Contratos vigentes"
          />
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="field-label" htmlFor="fol-parent">
              Carpeta contenedora
            </label>
            <select
              id="fol-parent"
              className="field"
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
            >
              <option value="">Raíz documental</option>
              {activeFolders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="fol-scope">
              Tipo de organización
            </label>
            <select
              id="fol-scope"
              className="field"
              value={scope}
              onChange={(e) => setScope(e.target.value as DocumentFolderScope)}
            >
              {(Object.keys(documentFolderScopeLabels) as DocumentFolderScope[]).map((k) => (
                <option key={k} value={k}>
                  {documentFolderScopeLabels[k]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {scope === 'brand' && (
          <div>
            <label className="field-label" htmlFor="fol-brand">
              Marca vinculada
            </label>
            <select
              id="fol-brand"
              className="field"
              value={brandId}
              onChange={(e) => setBrandId(e.target.value)}
            >
              <option value="">Seleccionar marca…</option>
              {data.brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {scope === 'investor' && (
          <div>
            <label className="field-label" htmlFor="fol-inv">
              Inversor vinculado
            </label>
            <select
              id="fol-inv"
              className="field"
              value={investorId}
              onChange={(e) => setInvestorId(e.target.value)}
            >
              <option value="">Seleccionar inversor…</option>
              {data.investors.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {scope === 'contact' && (
          <div>
            <label className="field-label" htmlFor="fol-cont">
              Contacto vinculado
            </label>
            <select
              id="fol-cont"
              className="field"
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
            >
              <option value="">Seleccionar contacto…</option>
              {data.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {scope === 'project' && (
          <div>
            <label className="field-label" htmlFor="fol-proj">
              Nombre del proyecto
            </label>
            <input
              id="fol-proj"
              className="field"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="Ej: Lanzamiento Zona Norte"
            />
          </div>
        )}

        <div>
          <label className="field-label" htmlFor="fol-acc">
            Permiso de carpeta
          </label>
          <select
            id="fol-acc"
            className="field"
            value={accessMode}
            onChange={(e) => setAccessMode(e.target.value as DocumentAccessMode)}
          >
            <option value="workspace">Todo el equipo autorizado</option>
            <option value="restricted">Solo usuarios seleccionados (+ admin)</option>
            <option value="private">Privada (solo vos y admin)</option>
          </select>
        </div>

        {accessMode === 'restricted' && teamMembers.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-semibold">Compartir carpeta con:</p>
            <div className="grid sm:grid-cols-2 gap-1.5 max-h-28 overflow-y-auto">
              {teamMembers.map((m) => {
                const uid = String(m.uid || m.id);
                const checked = sharedWith.includes(uid);
                return (
                  <label
                    key={uid}
                    className="flex items-center gap-2 text-xs px-2 py-1 rounded border bg-card/70 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={checked}
                      onChange={() =>
                        setSharedWith((prev) =>
                          checked ? prev.filter((x) => x !== uid) : [...prev, uid],
                        )
                      }
                    />
                    <span className="truncate">{m.display_name || m.email}</span>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <FolderPlus size={15} />}
            {folder ? 'Guardar cambios' : 'Crear carpeta'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ============================================================================
   Document Inspector Modal (Details, Permissions, Versions, Audit Logs)
   ============================================================================ */
function DocumentInspectorModal({
  open,
  docRecord,
  onClose,
  onPreview,
  onDownload,
  onArchive,
}: {
  open: boolean;
  docRecord: RecordData | null;
  onClose: () => void;
  onPreview: (docRec: RecordData, verRec: RecordData | null) => void;
  onDownload: (docRec: RecordData, verRec: RecordData | null) => Promise<void>;
  onArchive: (docRec: RecordData) => void;
}) {
  const { access, data, authorName, refreshTables } = useCrm();
  const [tab, setTab] = useState<'details' | 'permissions' | 'versions' | 'logs'>('details');
  const [logs, setLogs] = useState<RecordData[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Editable metadata & permissions state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Otro');
  const [folderId, setFolderId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [investorId, setInvestorId] = useState('');
  const [contactId, setContactId] = useState('');
  const [opportunityId, setOpportunityId] = useState('');
  const [conversationId, setConversationId] = useState('');
  const [projectName, setProjectName] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [accessMode, setAccessMode] = useState<DocumentAccessMode>('workspace');
  const [allowTeamEdit, setAllowTeamEdit] = useState(true);
  const [sharedWith, setSharedWith] = useState<string[]>([]);
  const [editUids, setEditUids] = useState<string[]>([]);

  // New version state
  const newVerInputRef = useRef<HTMLInputElement>(null);
  const [newVerFile, setNewVerFile] = useState<File | null>(null);
  const [newVerNote, setNewVerNote] = useState('');

  useEffect(() => {
    if (!open || !docRecord) return;
    setTab('details');
    setTitle(docRecord.title ?? '');
    setDescription(docRecord.description ?? '');
    setCategory(docRecord.category ?? 'Otro');
    setFolderId(docRecord.folder_id ?? '');
    setBrandId(docRecord.brand_id ?? '');
    setInvestorId(docRecord.investor_id ?? '');
    setContactId(docRecord.contact_id ?? '');
    setOpportunityId(docRecord.opportunity_id ?? '');
    setConversationId(docRecord.conversation_id ?? '');
    setProjectName(docRecord.project_name ?? '');
    setTagsRaw(Array.isArray(docRecord.tags) ? docRecord.tags.join(', ') : '');
    setAccessMode((docRecord.access_mode as DocumentAccessMode) || 'workspace');
    setAllowTeamEdit(Boolean(docRecord.allow_team_edit));
    setSharedWith(Array.isArray(docRecord.shared_with) ? docRecord.shared_with : []);
    setEditUids(Array.isArray(docRecord.edit_uids) ? docRecord.edit_uids : []);
    setNewVerFile(null);
    setNewVerNote('');
  }, [open, docRecord?.id]);

  const versions = useMemo(() => {
    if (!docRecord) return [];
    return data.document_versions
      .filter((v) => v.document_id === docRecord.id)
      .sort((a, b) => Number(b.version_number ?? 0) - Number(a.version_number ?? 0));
  }, [data.document_versions, docRecord]);

  useEffect(() => {
    if (!open || !docRecord || tab !== 'logs') return;
    setLogsLoading(true);
    fetchDocumentLogs(docRecord.id)
      .then(setLogs)
      .catch(() => setLogs([]))
      .finally(() => setLogsLoading(false));
  }, [open, docRecord?.id, tab]);

  if (!open || !docRecord) return null;

  const perms = computeDocAccess(docRecord, access.uid, access.isAdmin);
  const activeVersion =
    versions.find((v) => v.id === docRecord.current_version_id) ?? versions[0] ?? null;
  const activeFolders = data.document_folders.filter((f) => !f.archived);
  const teamMembers = data.profiles.filter((p) => (p.uid || p.id) !== docRecord.created_by);

  async function handleSaveDetailsOrPerms(e: FormEvent) {
    e.preventDefault();
    if (!docRecord) return;
    setBusy(true);
    try {
      await updateDocumentDetailsAndPermissions(access, docRecord, versions, {
        title: title.trim(),
        description: description.trim(),
        category,
        folder_id: folderId || null,
        brand_id: brandId || null,
        investor_id: investorId || null,
        contact_id: contactId || null,
        opportunity_id: opportunityId || null,
        conversation_id: conversationId || null,
        project_name: projectName.trim() || null,
        tags: tagsRaw
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        access_mode: accessMode,
        allow_team_edit: accessMode === 'private' ? false : allowTeamEdit,
        shared_with: sharedWith,
        edit_uids: editUids,
      });
      await refreshTables(['documents', 'document_versions', 'audit_logs']);
      toast.success('Cambios del documento guardados.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron guardar los cambios.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadVersion(e: FormEvent) {
    e.preventDefault();
    if (!docRecord || !newVerFile) return;
    setBusy(true);
    try {
      const res = await uploadDocumentNewVersion(access, docRecord, versions, {
        file: newVerFile,
        change_note: newVerNote.trim() || undefined,
      });
      await refreshTables(['documents', 'document_versions', 'audit_logs']);
      setNewVerFile(null);
      setNewVerNote('');
      toast.success(`Versión v${res.versionNumber} subida y marcada como activa.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo subir la nueva versión.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreVersion(targetVer: RecordData) {
    if (!docRecord) return;
    setBusy(true);
    try {
      await restoreDocumentVersion(access, docRecord, targetVer);
      await refreshTables(['documents', 'audit_logs']);
      toast.success(`Versión v${targetVer.version_number} restaurada como versión actual.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo restaurar la versión.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={docRecord.title || docRecord.file_name || 'Documento'}
      description={`${docRecord.file_name} · Versión v${docRecord.current_version ?? 1} · ${formatFileSize(docRecord.file_size)} · Conservación MANUAL`}
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4">
        {/* Quick Action Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>Subido por: <strong className="text-foreground">{authorName(docRecord.created_by)}</strong></span>
            <span>·</span>
            <span>Descargas: <strong className="text-foreground">{docRecord.download_count ?? 0}</strong></span>
            {docRecord.last_downloaded_by && (
              <>
                <span>·</span>
                <span>
                  Última descarga: {authorName(docRecord.last_downloaded_by)} (
                  {dateLabel(docRecord.last_downloaded_at, true)})
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => onPreview(docRecord, activeVersion)}
            >
              <Eye size={14} />
              Vista previa
            </Button>
            <Button
              size="sm"
              onClick={() => void onDownload(docRecord, activeVersion)}
            >
              <Download size={14} />
              Descargar
            </Button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="flex gap-5 border-b overflow-x-auto">
          {(
            [
              ['details', 'Detalles y vínculos'],
              ['permissions', 'Permisos y compartir'],
              ['versions', `Versiones (${versions.length})`],
              ['logs', 'Historial de actividad'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="detail-tab text-xs sm:text-sm font-semibold"
              data-active={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Tab 1: Details & Links */}
        {tab === 'details' && (
          <form onSubmit={handleSaveDetailsOrPerms} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="field-label text-xs" htmlFor="insp-title">
                  Título *
                </label>
                <input
                  id="insp-title"
                  className="field h-9 text-xs"
                  required
                  disabled={!perms.canEdit}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label text-xs" htmlFor="insp-cat">
                  Categoría
                </label>
                <select
                  id="insp-cat"
                  className="field h-9 text-xs"
                  disabled={!perms.canEdit}
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                >
                  {documentCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="field-label text-xs" htmlFor="insp-desc">
                Descripción
              </label>
              <textarea
                id="insp-desc"
                className="field h-20 text-xs"
                disabled={!perms.canEdit}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="field-label text-xs" htmlFor="insp-folder">
                  Carpeta
                </label>
                <select
                  id="insp-folder"
                  className="field h-9 text-xs"
                  disabled={!perms.canEdit}
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                >
                  <option value="">Raíz documental</option>
                  {activeFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label text-xs" htmlFor="insp-project">
                  Proyecto / Obra
                </label>
                <input
                  id="insp-project"
                  className="field h-9 text-xs"
                  disabled={!perms.canEdit}
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label text-xs" htmlFor="insp-brand">
                  Marca
                </label>
                <select
                  id="insp-brand"
                  className="field h-9 text-xs"
                  disabled={!perms.canEdit}
                  value={brandId}
                  onChange={(e) => setBrandId(e.target.value)}
                >
                  <option value="">Ninguna</option>
                  {data.brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label text-xs" htmlFor="insp-inv">
                  Inversor / Lead
                </label>
                <select
                  id="insp-inv"
                  className="field h-9 text-xs"
                  disabled={!perms.canEdit}
                  value={investorId}
                  onChange={(e) => setInvestorId(e.target.value)}
                >
                  <option value="">Ninguno</option>
                  {data.investors.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label text-xs" htmlFor="insp-contact">
                  Contacto
                </label>
                <select
                  id="insp-contact"
                  className="field h-9 text-xs"
                  disabled={!perms.canEdit}
                  value={contactId}
                  onChange={(e) => setContactId(e.target.value)}
                >
                  <option value="">Ninguno</option>
                  {data.contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label text-xs" htmlFor="insp-opp">
                  Negocio / Oportunidad
                </label>
                <select
                  id="insp-opp"
                  className="field h-9 text-xs"
                  disabled={!perms.canEdit}
                  value={opportunityId}
                  onChange={(e) => setOpportunityId(e.target.value)}
                >
                  <option value="">Ninguno</option>
                  {data.opportunities.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="field-label text-xs" htmlFor="insp-conv">
                  Conversación vinculada
                </label>
                <select
                  id="insp-conv"
                  className="field h-9 text-xs"
                  disabled={!perms.canEdit}
                  value={conversationId}
                  onChange={(e) => setConversationId(e.target.value)}
                >
                  <option value="">Ninguna</option>
                  {data.conversations.map((cv) => {
                    const b = cv.brand_id
                      ? data.brands.find((x) => x.id === cv.brand_id)?.name
                      : null;
                    const inv = cv.investor_id
                      ? data.investors.find((x) => x.id === cv.investor_id)?.name
                      : null;
                    return (
                      <option key={cv.id} value={cv.id}>
                        {channelNames[cv.channel || ''] || cv.channel} ·{' '}
                        {b || inv || cv.external_account || cv.id}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="field-label text-xs" htmlFor="insp-tags">
                  Etiquetas
                </label>
                <input
                  id="insp-tags"
                  className="field h-9 text-xs"
                  disabled={!perms.canEdit}
                  value={tagsRaw}
                  onChange={(e) => setTagsRaw(e.target.value)}
                />
              </div>
            </div>

            {docRecord.checksum && (
              <p className="text-[11px] font-mono text-muted-foreground break-all">
                SHA-256: {docRecord.checksum}
              </p>
            )}

            <div className="flex flex-wrap justify-between items-center gap-2 pt-3 border-t">
              {perms.canEdit && !docRecord.archived ? (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => onArchive(docRecord)}
                >
                  <Archive size={14} />
                  Enviar a papelera
                </Button>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {perms.canEdit
                    ? 'Documento actualmente archivado.'
                    : 'Solo lectura: no tenés permiso para editar este documento.'}
                </span>
              )}
              {perms.canEdit && (
                <Button type="submit" size="sm" disabled={busy}>
                  {busy && <LoaderCircle size={14} className="animate-spin" />}
                  Guardar detalles
                </Button>
              )}
            </div>
          </form>
        )}

        {/* Tab 2: Permissions & Sharing */}
        {tab === 'permissions' && (
          <form onSubmit={handleSaveDetailsOrPerms} className="space-y-4">
            {!perms.canManagePerms && (
              <div className="rounded-lg border p-3 text-xs text-muted-foreground bg-secondary/30">
                Solo quien subió el documento ({authorName(docRecord.created_by)}) o una cuenta administradora puede cambiar los permisos de acceso.
              </div>
            )}

            <div>
              <label className="field-label text-xs" htmlFor="perm-mode">
                Nivel de acceso
              </label>
              <select
                id="perm-mode"
                className="field h-9 text-xs"
                disabled={!perms.canManagePerms}
                value={accessMode}
                onChange={(e) => setAccessMode(e.target.value as DocumentAccessMode)}
              >
                <option value="workspace">Todo el equipo autorizado</option>
                <option value="restricted">Compartido solo con usuarios seleccionados (+ admin)</option>
                <option value="private">Privado (solo creador y admin)</option>
              </select>
            </div>

            {accessMode === 'restricted' && teamMembers.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold">Usuarios autorizados para ver / descargar:</p>
                <div className="grid sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                  {teamMembers.map((m) => {
                    const uid = String(m.uid || m.id);
                    const checked = sharedWith.includes(uid);
                    return (
                      <label
                        key={uid}
                        className="flex items-center gap-2 text-xs px-2.5 py-1.5 rounded border bg-card/70 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          className="accent-primary"
                          disabled={!perms.canManagePerms}
                          checked={checked}
                          onChange={() =>
                            setSharedWith((prev) =>
                              checked ? prev.filter((x) => x !== uid) : [...prev, uid],
                            )
                          }
                        />
                        <span className="truncate">{m.display_name || m.email}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {accessMode !== 'private' && (
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-primary"
                    disabled={!perms.canManagePerms}
                    checked={allowTeamEdit}
                    onChange={(e) => setAllowTeamEdit(e.target.checked)}
                  />
                  Todos los usuarios con lectura pueden editar y subir nuevas versiones
                </label>

                {!allowTeamEdit && teamMembers.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs text-muted-foreground">
                      Editores habilitados específicamente:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {teamMembers.map((m) => {
                        const uid = String(m.uid || m.id);
                        const checked = editUids.includes(uid);
                        return (
                          <label
                            key={uid}
                            className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded border bg-card/70 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              className="accent-primary"
                              disabled={!perms.canManagePerms}
                              checked={checked}
                              onChange={() =>
                                setEditUids((prev) =>
                                  checked ? prev.filter((x) => x !== uid) : [...prev, uid],
                                )
                              }
                            />
                            <span>{m.display_name || m.email}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {perms.canManagePerms && (
              <div className="flex justify-end pt-3 border-t">
                <Button type="submit" size="sm" disabled={busy}>
                  {busy && <LoaderCircle size={14} className="animate-spin" />}
                  Actualizar permisos
                </Button>
              </div>
            )}
          </form>
        )}

        {/* Tab 3: Version History */}
        {tab === 'versions' && (
          <div className="space-y-4">
            {perms.canEdit && (
              <form
                onSubmit={handleUploadVersion}
                className="rounded-xl border p-3.5 bg-secondary/20 space-y-3"
              >
                <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Subir nueva versión (conservará todas las anteriores)
                </p>
                <input
                  ref={newVerInputRef}
                  type="file"
                  accept={DOCUMENT_ACCEPT_ATTR}
                  className="hidden"
                  onChange={(e) => {
                    const candidate = e.target.files?.[0] ?? null;
                    if (!candidate) return;
                    try {
                      validateDocumentFile(candidate);
                      setNewVerFile(candidate);
                    } catch (err) {
                      toast.error(err instanceof Error ? err.message : 'Archivo inválido.');
                    }
                  }}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => newVerInputRef.current?.click()}
                  >
                    <Upload size={14} />
                    {newVerFile ? newVerFile.name : 'Seleccionar nuevo archivo'}
                  </Button>
                  <input
                    className="field h-8 text-xs flex-1 min-w-[200px]"
                    value={newVerNote}
                    onChange={(e) => setNewVerNote(e.target.value)}
                    placeholder="Nota del cambio (ej: Revisión legal firmada)…"
                  />
                  <Button type="submit" size="sm" disabled={busy || !newVerFile}>
                    {busy && <LoaderCircle size={14} className="animate-spin" />}
                    Publicar nueva versión
                  </Button>
                </div>
              </form>
            )}

            <div className="divide-y rounded-xl border">
              {versions.map((v) => {
                const isCurrent = v.id === docRecord.current_version_id;
                return (
                  <div
                    key={v.id}
                    className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold">Versión v{v.version_number}</span>
                        {isCurrent && (
                          <span className="badge text-[10.5px]" data-tone="success">
                            Activa actual
                          </span>
                        )}
                        <span className="text-muted-foreground">{v.file_name}</span>
                        <span className="text-muted-foreground">· {formatFileSize(v.file_size)}</span>
                      </div>
                      <p className="text-muted-foreground mt-0.5">
                        {v.change_note || 'Sin nota'} · Subida por {authorName(v.uploaded_by)} ·{' '}
                        {dateLabel(v.created_at, true)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onPreview(docRecord, v)}
                      >
                        <Eye size={13} />
                        Ver
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void onDownload(docRecord, v)}
                      >
                        <Download size={13} />
                      </Button>
                      {!isCurrent && perms.canEdit && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => void handleRestoreVersion(v)}
                        >
                          <RotateCcw size={13} />
                          Restaurar
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab 4: Immutable Activity Logs */}
        {tab === 'logs' && (
          <div className="space-y-2">
            {logsLoading ? (
              <Loading label="Cargando registro inmutable de actividad…" />
            ) : logs.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-8">
                Sin eventos registrados todavía para este documento.
              </p>
            ) : (
              <div className="divide-y rounded-xl border max-h-80 overflow-y-auto">
                {logs.map((log) => (
                  <div key={log.id} className="p-3 text-xs flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">
                        {logActionLabel(log.action)}
                        {log.version_number ? ` · v${log.version_number}` : ''}
                      </p>
                      <p className="text-muted-foreground mt-0.5">
                        {log.actor_name || log.actor_email || authorName(log.actor_id)}
                        {log.details ? ` — ${log.details}` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] text-muted-foreground whitespace-nowrap">
                      {dateLabel(log.occurred_at || log.created_at, true)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
