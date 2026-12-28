import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Download,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileText,
  FileVideo,
  FolderInput,
  MoreHorizontal,
  Palette,
  Pencil,
  RotateCcw,
  Share2,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  CloudFile,
  CloudFolder,
  CloudViewMode,
  FolderCardStyle,
} from '../types/cloud';
import {
  CATEGORY_COLORS,
  CATEGORY_LABELS,
  formatBytes,
  formatRelativePtBr,
  stripExtension,
} from '../utils/cloudUtils';
import { fetchFileBlob } from '../services/cloudApi';
import { FolderGlyph } from './FolderIcon';

// Shared in-memory thumbnail URL cache so scrolling/switching view modes is instantaneous
const thumbnailCache = new Map<string, string>();

const FileThumbnail: React.FC<{ file: CloudFile; className?: string }> = ({
  file,
  className = 'w-full h-full object-cover',
}) => {
  const [src, setSrc] = useState<string | null>(() => thumbnailCache.get(file.id) || null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (file.category !== 'image') return;
    const cached = thumbnailCache.get(file.id);
    if (cached) {
      setSrc(cached);
      return;
    }
    let alive = true;
    fetchFileBlob(file.id, false)
      .then((blob) => {
        if (!alive) return;
        const url = URL.createObjectURL(blob);
        thumbnailCache.set(file.id, url);
        setSrc(url);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [file.id, file.category]);

  if (file.category === 'image' && src && !failed) {
    return (
      <img
        src={src}
        alt={file.name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={className}
      />
    );
  }

  const color = CATEGORY_COLORS[file.category] || '#64748B';
  const Icon =
    file.category === 'image'
      ? FileImage
      : file.category === 'video'
      ? FileVideo
      : file.category === 'audio'
      ? FileAudio
      : file.category === 'code'
      ? FileCode2
      : file.category === 'archive'
      ? FileArchive
      : FileText;

  return (
    <div
      className="w-full h-full flex flex-col items-center justify-center p-3 gap-1.5"
      style={{ backgroundColor: `${color}14`, color }}
    >
      <Icon size={28} strokeWidth={1.7} />
      {file.extension && (
        <span className="text-[10px] font-mono font-semibold uppercase tracking-wide opacity-80">
          {file.extension}
        </span>
      )}
    </div>
  );
};

interface FileViewsProps {
  viewMode: CloudViewMode;
  folders: CloudFolder[];
  allFolders: CloudFolder[];
  files: CloudFile[];
  allFiles: CloudFile[];
  currentFolderId: string | null;
  folderStyle: FolderCardStyle;
  showExtensions: boolean;
  isTrash?: boolean;
  selectedFolderIds: Set<string>;
  selectedFileIds: Set<string>;
  onToggleSelectFolder: (id: string) => void;
  onToggleSelectFile: (id: string) => void;
  onOpenFolder: (folder: CloudFolder) => void;
  onOpenFile: (file: CloudFile) => void;
  onEditFolder: (folder: CloudFolder) => void;
  onShareFile: (file: CloudFile) => void;
  onDownloadFile: (file: CloudFile) => void;
  onToggleStarFolder: (folder: CloudFolder) => void;
  onToggleStarFile: (file: CloudFile) => void;
  onMoveFolder: (folder: CloudFolder) => void;
  onMoveFile: (file: CloudFile) => void;
  onRenameFile: (file: CloudFile) => void;
  onTrashFolder: (folder: CloudFolder) => void;
  onTrashFile: (file: CloudFile) => void;
  onRestoreFolder: (folder: CloudFolder) => void;
  onRestoreFile: (file: CloudFile) => void;
  onDeleteFolderForever: (folder: CloudFolder) => void;
  onDeleteFileForever: (file: CloudFile) => void;
  onDropFileOnFolder: (fileId: string, folderId: string) => void;
}

export const FileViews: React.FC<FileViewsProps> = ({
  viewMode,
  folders,
  allFolders,
  files,
  allFiles,
  folderStyle,
  showExtensions,
  isTrash = false,
  selectedFolderIds,
  selectedFileIds,
  onToggleSelectFolder,
  onToggleSelectFile,
  onOpenFolder,
  onOpenFile,
  onEditFolder,
  onShareFile,
  onDownloadFile,
  onToggleStarFolder,
  onToggleStarFile,
  onMoveFolder,
  onMoveFile,
  onRenameFile,
  onTrashFolder,
  onTrashFile,
  onRestoreFolder,
  onRestoreFile,
  onDeleteFolderForever,
  onDeleteFileForever,
  onDropFileOnFolder,
}) => {
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const [columnPath, setColumnPath] = useState<string[]>([]);

  useEffect(() => {
    if (!openMenuKey) return;
    const close = () => setOpenMenuKey(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [openMenuKey]);

  const folderCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of allFiles) {
      if (f.trashedAt === null && f.folderId) {
        map.set(f.folderId, (map.get(f.folderId) || 0) + 1);
      }
    }
    for (const sub of allFolders) {
      if (sub.trashedAt === null && sub.parentId) {
        map.set(sub.parentId, (map.get(sub.parentId) || 0) + 1);
      }
    }
    return map;
  }, [allFiles, allFolders]);

  const displayName = (file: CloudFile) =>
    showExtensions ? file.name : stripExtension(file.name);

  const renderFolderMenu = (folder: CloudFolder) => {
    const key = `fld-${folder.id}`;
    if (openMenuKey !== key) return null;
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute right-2 top-11 z-30 w-52 rounded-xl py-1.5 shadow-xl animate-fade-in"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-color)',
        }}
      >
        {isTrash ? (
          <>
            <MenuBtn icon={RotateCcw} label="Restaurar pasta" onClick={() => { setOpenMenuKey(null); onRestoreFolder(folder); }} />
            <MenuBtn icon={Trash2} label="Excluir definitivamente" danger onClick={() => { setOpenMenuKey(null); onDeleteFolderForever(folder); }} />
          </>
        ) : (
          <>
            <MenuBtn icon={Palette} label="Personalizar cor e ícone" onClick={() => { setOpenMenuKey(null); onEditFolder(folder); }} />
            <MenuBtn icon={Star} label={folder.starred ? 'Remover favorito' : 'Favoritar'} onClick={() => { setOpenMenuKey(null); onToggleStarFolder(folder); }} />
            <MenuBtn icon={FolderInput} label="Mover pasta" onClick={() => { setOpenMenuKey(null); onMoveFolder(folder); }} />
            <div className="my-1 h-px" style={{ backgroundColor: 'var(--border-color)' }} />
            <MenuBtn icon={Trash2} label="Mover para lixeira" danger onClick={() => { setOpenMenuKey(null); onTrashFolder(folder); }} />
          </>
        )}
      </div>
    );
  };

  const renderFileMenu = (file: CloudFile) => {
    const key = `fil-${file.id}`;
    if (openMenuKey !== key) return null;
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute right-2 top-11 z-30 w-52 rounded-xl py-1.5 shadow-xl animate-fade-in"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-color)',
        }}
      >
        {isTrash ? (
          <>
            <MenuBtn icon={RotateCcw} label="Restaurar arquivo" onClick={() => { setOpenMenuKey(null); onRestoreFile(file); }} />
            <MenuBtn icon={Trash2} label="Excluir definitivamente" danger onClick={() => { setOpenMenuKey(null); onDeleteFileForever(file); }} />
          </>
        ) : (
          <>
            <MenuBtn icon={Share2} label="Compartilhar e acessos" onClick={() => { setOpenMenuKey(null); onShareFile(file); }} />
            <MenuBtn icon={Download} label="Baixar original" onClick={() => { setOpenMenuKey(null); onDownloadFile(file); }} />
            <MenuBtn icon={Star} label={file.starred ? 'Remover favorito' : 'Favoritar'} onClick={() => { setOpenMenuKey(null); onToggleStarFile(file); }} />
            <MenuBtn icon={Pencil} label="Renomear" onClick={() => { setOpenMenuKey(null); onRenameFile(file); }} />
            <MenuBtn icon={FolderInput} label="Mover para pasta" onClick={() => { setOpenMenuKey(null); onMoveFile(file); }} />
            <div className="my-1 h-px" style={{ backgroundColor: 'var(--border-color)' }} />
            <MenuBtn icon={Trash2} label="Mover para lixeira" danger onClick={() => { setOpenMenuKey(null); onTrashFile(file); }} />
          </>
        )}
      </div>
    );
  };

  const handleDragStartFile = (e: React.DragEvent, file: CloudFile) => {
    e.dataTransfer.setData('text/pappo-file-id', file.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  const folderDropProps = (folder: CloudFolder) => ({
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('text/pappo-file-id')) {
        e.preventDefault();
        setDragOverFolderId(folder.id);
      }
    },
    onDragLeave: () => setDragOverFolderId(null),
    onDrop: (e: React.DragEvent) => {
      const fileId = e.dataTransfer.getData('text/pappo-file-id');
      setDragOverFolderId(null);
      if (fileId) {
        e.preventDefault();
        e.stopPropagation();
        onDropFileOnFolder(fileId, folder.id);
      }
    },
  });

  /* === 1. COLUMNS (MILLER TREE BROWSER) === */
  if (viewMode === 'columns') {
    const colRoots = [null, ...columnPath];
    return (
      <div className="surface-card overflow-x-auto flex divide-x min-h-[420px]" style={{ borderColor: 'var(--border-color)' }}>
        {colRoots.map((parentId, colIdx) => {
          const colFolders = allFolders.filter(
            (f) => f.trashedAt === null && f.parentId === parentId
          );
          const colFiles = allFiles.filter(
            (f) => f.trashedAt === null && f.folderId === parentId
          );
          const activeFolderId = columnPath[colIdx];
          return (
            <div key={parentId || 'root'} className="w-64 sm:w-72 shrink-0 p-2 space-y-0.5 max-h-[65vh] overflow-y-auto">
              {colFolders.length === 0 && colFiles.length === 0 ? (
                <p className="text-xs p-4 text-center" style={{ color: 'var(--text-muted)' }}>
                  Pasta vazia
                </p>
              ) : (
                <>
                  {colFolders.map((folder) => {
                    const isSelected = activeFolderId === folder.id;
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        data-folder-id={folder.id}
                        onClick={() => setColumnPath((prev) => [...prev.slice(0, colIdx), folder.id])}
                        onDoubleClick={() => onOpenFolder(folder)}
                        onAuxClick={(e) => {
                          if (e.button === 1) {
                            e.preventDefault();
                            onOpenFolder(folder);
                          }
                        }}
                        className="w-full min-h-[44px] px-2.5 py-2 rounded-xl flex items-center justify-between gap-2 text-left transition-colors hover:bg-[var(--bg-hover)] cursor-pointer"
                        style={{
                          backgroundColor: isSelected ? 'var(--accent-soft)' : 'transparent',
                        }}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FolderGlyph
                            color={folder.color}
                            iconName={folder.iconName}
                            iconColor={folder.iconColor}
                            size="xs"
                            folderStyle={folderStyle}
                          />
                          <span className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                            {folder.name}
                          </span>
                        </div>
                        <ChevronRight size={15} style={{ color: 'var(--text-muted)' }} className="shrink-0" />
                      </button>
                    );
                  })}
                  {colFiles.map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      data-file-id={file.id}
                      onClick={() => onOpenFile(file)}
                      onAuxClick={(e) => {
                        if (e.button === 1) {
                          e.preventDefault();
                          onOpenFile(file);
                        }
                      }}
                      className="w-full min-h-[44px] px-2.5 py-2 rounded-xl flex items-center gap-2.5 text-left hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                    >
                      <div className="w-6 h-6 rounded-md overflow-hidden shrink-0">
                        <FileThumbnail file={file} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm truncate" style={{ color: 'var(--text-primary)' }}>
                          {displayName(file)}
                        </p>
                        <p className="text-[11px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          {formatBytes(file.sizeBytes)}
                        </p>
                      </div>
                    </button>
                  ))}
                </>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  /* === 2. LIST DETAILED & 3. LIST COMPACT === */
  if (viewMode === 'list-detailed' || viewMode === 'list-compact') {
    const compact = viewMode === 'list-compact';
    return (
      <div className="surface-card overflow-visible">
        <div
          className={`hidden md:grid grid-cols-[minmax(0,1fr)_110px_110px_130px_84px] gap-3 px-4 py-2.5 text-xs font-semibold`}
          style={{ color: 'var(--text-muted)', borderBottom: '1px solid var(--border-color)' }}
        >
          <span>Nome</span>
          <span>Tipo</span>
          <span className="text-right">Tamanho</span>
          <span className="text-right">Modificado</span>
          <span className="text-right">Ações</span>
        </div>

        <div className="divide-y" style={{ borderColor: 'var(--border-color)' }}>
          {folders.map((folder) => {
            const selected = selectedFolderIds.has(folder.id);
            const dropActive = dragOverFolderId === folder.id;
            return (
              <div
                key={folder.id}
                data-folder-id={folder.id}
                {...folderDropProps(folder)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onOpenFolder(folder);
                  }
                }}
                className={`relative grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_110px_110px_130px_84px] items-center gap-3 px-3 sm:px-4 transition-colors cursor-pointer ${
                  compact ? 'min-h-[46px] py-1.5' : 'min-h-[58px] py-2.5'
                } hover:bg-[var(--bg-hover)]`}
                style={{
                  backgroundColor: dropActive
                    ? 'var(--accent-soft)'
                    : selected
                    ? 'var(--accent-soft)'
                    : undefined,
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    aria-label={selected ? `Desselecionar ${folder.name}` : `Selecionar ${folder.name}`}
                    onClick={() => onToggleSelectFolder(folder.id)}
                    className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors border ${
                      selected
                        ? 'btn-accent border-transparent'
                        : 'border-[var(--border-strong)] bg-transparent'
                    }`}
                  >
                    {selected && <Check size={13} strokeWidth={2.8} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenFolder(folder)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <FolderGlyph
                      color={folder.color}
                      iconName={folder.iconName}
                      iconColor={folder.iconColor}
                      size={compact ? 'xs' : 'sm'}
                      folderStyle={folderStyle}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {folder.name}
                      </p>
                      <p className="text-xs md:hidden tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {folderCounts.get(folder.id) || 0} itens · {formatRelativePtBr(folder.updatedAt)}
                      </p>
                    </div>
                  </button>
                </div>
                <span className="hidden md:inline text-xs" style={{ color: 'var(--text-muted)' }}>
                  Pasta
                </span>
                <span className="hidden md:inline text-xs text-right font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {(() => {
                    const count = folderCounts.get(folder.id) || 0;
                    return count === 1 ? '1 item' : `${count} itens`;
                  })()}
                </span>
                <span className="hidden md:inline text-xs text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {formatRelativePtBr(folder.updatedAt)}
                </span>
                <div className="flex items-center justify-end gap-0.5">
                  <button
                    type="button"
                    aria-label={`Favoritar pasta ${folder.name}`}
                    onClick={() => onToggleStarFolder(folder)}
                    className="w-9 h-9 rounded-lg hidden sm:flex items-center justify-center hover:bg-[var(--bg-subtle)]"
                  >
                    <Star
                      size={15}
                      className={folder.starred ? 'fill-amber-400 text-amber-400' : 'text-[var(--text-muted)]'}
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={`Opções de ${folder.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const key = `fld-${folder.id}`;
                      setOpenMenuKey((k) => (k === key ? null : key));
                    }}
                    className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-[var(--bg-subtle)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <MoreHorizontal size={17} />
                  </button>
                </div>
                {renderFolderMenu(folder)}
              </div>
            );
          })}

          {files.map((file) => {
            const selected = selectedFileIds.has(file.id);
            return (
              <div
                key={file.id}
                data-file-id={file.id}
                draggable={!isTrash}
                onDragStart={(e) => handleDragStartFile(e, file)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onOpenFile(file);
                  }
                }}
                className={`relative grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_110px_110px_130px_84px] items-center gap-3 px-3 sm:px-4 transition-colors cursor-pointer ${
                  compact ? 'min-h-[46px] py-1.5' : 'min-h-[58px] py-2.5'
                } hover:bg-[var(--bg-hover)]`}
                style={{
                  backgroundColor: selected ? 'var(--accent-soft)' : undefined,
                }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    aria-label={selected ? `Desselecionar ${file.name}` : `Selecionar ${file.name}`}
                    onClick={() => onToggleSelectFile(file.id)}
                    className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 transition-colors border ${
                      selected
                        ? 'btn-accent border-transparent'
                        : 'border-[var(--border-strong)] bg-transparent'
                    }`}
                  >
                    {selected && <Check size={13} strokeWidth={2.8} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenFile(file)}
                    className="flex items-center gap-3 min-w-0 flex-1 text-left"
                  >
                    <div className={`${compact ? 'w-7 h-7' : 'w-9 h-9'} rounded-lg overflow-hidden shrink-0 border border-black/5`}>
                      <FileThumbnail file={file} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate" style={{ color: 'var(--text-primary)' }}>
                        {displayName(file)}
                      </p>
                      <p className="text-xs md:hidden tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {formatBytes(file.sizeBytes)} · {formatRelativePtBr(file.updatedAt)}
                      </p>
                    </div>
                  </button>
                </div>
                <span className="hidden md:inline text-xs" style={{ color: 'var(--text-muted)' }}>
                  {CATEGORY_LABELS[file.category]}
                </span>
                <span className="hidden md:inline text-xs text-right font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {formatBytes(file.sizeBytes)}
                </span>
                <span className="hidden md:inline text-xs text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>
                  {formatRelativePtBr(file.updatedAt)}
                </span>
                <div className="flex items-center justify-end gap-0.5">
                  <button
                    type="button"
                    aria-label={`Compartilhar ${file.name}`}
                    onClick={() => onShareFile(file)}
                    className="w-9 h-9 rounded-lg hidden sm:flex items-center justify-center hover:bg-[var(--bg-subtle)]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <Share2 size={15} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Opções de ${file.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const key = `fil-${file.id}`;
                      setOpenMenuKey((k) => (k === key ? null : key));
                    }}
                    className="w-10 h-10 rounded-lg flex items-center justify-center hover:bg-[var(--bg-subtle)]"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <MoreHorizontal size={17} />
                  </button>
                </div>
                {renderFileMenu(file)}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  /* === 4. GALLERY (VISUAL SHOWCASE) === */
  if (viewMode === 'gallery') {
    return (
      <div className="space-y-6">
        {folders.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {folders.map((folder) => (
              <div
                key={folder.id}
                data-folder-id={folder.id}
                {...folderDropProps(folder)}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onOpenFolder(folder);
                  }
                }}
                className="relative surface-card p-3 flex items-center gap-3 hover:border-[var(--border-strong)] transition-colors cursor-pointer"
                style={{
                  borderColor: dragOverFolderId === folder.id ? 'var(--accent)' : undefined,
                }}
              >
                <button
                  type="button"
                  onClick={() => onOpenFolder(folder)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left"
                >
                  <FolderGlyph
                    color={folder.color}
                    iconName={folder.iconName}
                    iconColor={folder.iconColor}
                    size="sm"
                    folderStyle={folderStyle}
                  />
                  <span className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                    {folder.name}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Opções de ${folder.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    const key = `fld-${folder.id}`;
                    setOpenMenuKey((k) => (k === key ? null : key));
                  }}
                  className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-[var(--bg-hover)] shrink-0"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <MoreHorizontal size={16} />
                </button>
                {renderFolderMenu(folder)}
              </div>
            ))}
          </div>
        )}

        {files.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {files.map((file) => (
              <div
                key={file.id}
                data-file-id={file.id}
                onAuxClick={(e) => {
                  if (e.button === 1) {
                    e.preventDefault();
                    onOpenFile(file);
                  }
                }}
                className="relative group rounded-2xl overflow-hidden aspect-[4/3] surface-card cursor-pointer"
              >
                <button
                  type="button"
                  onClick={() => onOpenFile(file)}
                  className="w-full h-full block text-left"
                >
                  <FileThumbnail file={file} className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                  <div className="absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/80 via-black/35 to-transparent text-white">
                    <p className="text-sm font-semibold truncate">{displayName(file)}</p>
                    <p className="text-xs text-slate-200 tabular-nums">
                      {CATEGORY_LABELS[file.category]} · {formatBytes(file.sizeBytes)}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={`Opções de ${file.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    const key = `fil-${file.id}`;
                    setOpenMenuKey((k) => (k === key ? null : key));
                  }}
                  className="absolute top-3 right-3 w-9 h-9 rounded-xl bg-black/50 text-white flex items-center justify-center backdrop-blur-sm hover:bg-black/70"
                >
                  <MoreHorizontal size={17} />
                </button>
                {renderFileMenu(file)}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  /* === 5. GRID COMPACT, 6. GRID STANDARD, 7. GRID LARGE === */
  const folderGridCls =
    viewMode === 'grid-compact'
      ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3'
      : viewMode === 'grid-large'
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5'
      : 'grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 gap-4';

  const fileGridCls =
    viewMode === 'grid-compact'
      ? 'grid-cols-2 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-7 gap-3'
      : viewMode === 'grid-large'
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5'
      : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4';

  const thumbAspect =
    viewMode === 'grid-compact'
      ? 'aspect-square'
      : viewMode === 'grid-large'
      ? 'aspect-[4/3]'
      : 'aspect-[4/3]';

  return (
    <div className="space-y-8">
      {folders.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-xs font-semibold tracking-wide px-0.5" style={{ color: 'var(--text-muted)' }}>
            Pastas ({folders.length})
          </h3>
          <div className={`grid ${folderGridCls}`}>
            {folders.map((folder) => {
              const selected = selectedFolderIds.has(folder.id);
              const dropActive = dragOverFolderId === folder.id;
              return (
                <div
                  key={folder.id}
                  data-folder-id={folder.id}
                  {...folderDropProps(folder)}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onOpenFolder(folder);
                    }
                  }}
                  className={`relative surface-card transition-all duration-150 hover:border-[var(--border-strong)] group cursor-pointer ${
                    viewMode === 'grid-compact' ? 'p-3' : viewMode === 'grid-large' ? 'p-5' : 'p-4'
                  }`}
                  style={{
                    borderColor:
                      dropActive || selected ? 'var(--accent)' : 'var(--border-color)',
                    backgroundColor:
                      dropActive || selected ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onOpenFolder(folder)}
                    className={`w-full text-left flex ${
                      viewMode === 'grid-large'
                        ? 'flex-col items-start gap-4'
                        : viewMode === 'grid-compact'
                        ? 'flex-col sm:flex-row items-start sm:items-center gap-2.5'
                        : 'flex-col sm:flex-row items-start sm:items-center gap-3 sm:gap-3.5'
                    }`}
                  >
                    <FolderGlyph
                      color={folder.color}
                      iconName={folder.iconName}
                      iconColor={folder.iconColor}
                      size={viewMode === 'grid-compact' ? 'sm' : viewMode === 'grid-large' ? 'lg' : 'md'}
                      folderStyle={folderStyle}
                    />
                    <div className="min-w-0 flex-1 w-full sm:pr-7">
                      <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                        {folder.name}
                      </p>
                      <p className="text-xs mt-1 tabular-nums truncate flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                        <span>
                          {(() => {
                            const count = folderCounts.get(folder.id) || 0;
                            return count === 1 ? '1 item' : `${count} itens`;
                          })()}
                        </span>
                        {folder.starred && (
                          <Star size={11} className="fill-amber-400 text-amber-400 shrink-0" aria-label="Favorita" />
                        )}
                      </p>
                      {viewMode === 'grid-large' && folder.description && (
                        <p className="text-xs mt-1.5 line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                          {folder.description}
                        </p>
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    aria-label={`Opções de ${folder.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const key = `fld-${folder.id}`;
                      setOpenMenuKey((k) => (k === key ? null : key));
                    }}
                    className="absolute top-3 right-2.5 w-8 h-8 rounded-full flex items-center justify-center hover:bg-[var(--bg-hover)] transition-colors"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    <MoreHorizontal size={16} />
                  </button>
                  {renderFolderMenu(folder)}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {files.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-xs font-semibold tracking-wide px-0.5" style={{ color: 'var(--text-muted)' }}>
            Arquivos ({files.length})
          </h3>
          <div className={`grid ${fileGridCls}`}>
            {files.map((file) => {
              const selected = selectedFileIds.has(file.id);
              return (
                <div
                  key={file.id}
                  data-file-id={file.id}
                  draggable={!isTrash}
                  onDragStart={(e) => handleDragStartFile(e, file)}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onOpenFile(file);
                    }
                  }}
                  className="relative surface-card overflow-visible flex flex-col transition-all duration-150 hover:border-[var(--border-strong)] group cursor-pointer"
                  style={{
                    borderColor: selected ? 'var(--accent)' : 'var(--border-color)',
                    backgroundColor: selected ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onOpenFile(file)}
                    className={`w-full ${thumbAspect} overflow-hidden rounded-t-[17px] block`}
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <FileThumbnail file={file} />
                  </button>

                  {/* Select checkbox — clean on mobile photos unless selected or hovered */}
                  <button
                    type="button"
                    aria-label={selected ? `Desselecionar ${file.name}` : `Selecionar ${file.name}`}
                    onClick={() => onToggleSelectFile(file.id)}
                    className={`absolute top-2.5 left-2.5 w-7 h-7 rounded-full flex items-center justify-center transition-opacity border ${
                      selected
                        ? 'opacity-100 btn-accent border-transparent'
                        : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 bg-white/90 dark:bg-slate-900/90 border-black/15 dark:border-white/20 text-transparent'
                    }`}
                  >
                    <Check size={14} strokeWidth={2.8} />
                  </button>

                  {/* Menu button */}
                  <button
                    type="button"
                    aria-label={`Opções de ${file.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      const key = `fil-${file.id}`;
                      setOpenMenuKey((k) => (k === key ? null : key));
                    }}
                    className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full flex items-center justify-center bg-white/92 dark:bg-slate-900/88 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 shadow-sm transition-colors"
                  >
                    <MoreHorizontal size={15} />
                  </button>

                  {/* Metadata */}
                  <button
                    type="button"
                    onClick={() => onOpenFile(file)}
                    className={`w-full text-left flex-1 ${
                      viewMode === 'grid-compact' ? 'p-2.5' : 'p-3.5'
                    }`}
                  >
                    <p
                      className={`${
                        viewMode === 'grid-compact' ? 'text-xs' : 'text-sm'
                      } font-semibold truncate`}
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {displayName(file)}
                    </p>
                    <p className="text-[11px] mt-1 tabular-nums truncate" style={{ color: 'var(--text-muted)' }}>
                      {formatBytes(file.sizeBytes)} · {formatRelativePtBr(file.updatedAt)}
                      {file.starred ? ' · ★' : ''}
                    </p>
                    {viewMode === 'grid-large' && file.description && (
                      <p className="text-xs mt-1.5 line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                        {file.description}
                      </p>
                    )}
                  </button>

                  {renderFileMenu(file)}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};

const MenuBtn: React.FC<{
  icon: React.ComponentType<{ size?: number }>;
  label: string;
  danger?: boolean;
  onClick: () => void;
}> = ({ icon: Icon, label, danger, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-full px-3.5 py-2.5 text-sm flex items-center gap-2.5 text-left transition-colors hover:bg-[var(--bg-hover)] ${
      danger ? 'text-red-600 dark:text-red-400' : ''
    }`}
    style={danger ? undefined : { color: 'var(--text-primary)' }}
  >
    <Icon size={16} />
    <span className="truncate">{label}</span>
  </button>
);
