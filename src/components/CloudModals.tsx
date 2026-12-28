import React, { useEffect, useState } from 'react';
import { FolderInput, Home, Trash2, X } from 'lucide-react';
import type { CloudFolder, FolderCardStyle } from '../types/cloud';
import { FolderGlyph } from './FolderIcon';

/* ---------------- ModalShell ---------------- */
const ModalShell: React.FC<{
  open: boolean;
  title: string;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}> = ({ open, title, onClose, maxWidth = 'sm:max-w-md', children }) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-[2px] animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${maxWidth} max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden animate-sheet-up shadow-2xl`}
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-color)',
        }}
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <div className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>
        <div
          className="px-5 py-3.5 flex items-center justify-between gap-2 shrink-0"
          style={{ borderBottom: '1px solid var(--border-color)' }}
        >
          <h2 className="text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="w-10 h-10 rounded-xl flex items-center justify-center hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
};

/* ---------------- NewNoteModal ---------------- */
export const NewNoteModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onCreate: (payload: { title: string; format: 'md' | 'txt'; content: string }) => Promise<void>;
}> = ({ open, onClose, onCreate }) => {
  const [title, setTitle] = useState('');
  const [format, setFormat] = useState<'md' | 'txt'>('md');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTitle('');
      setFormat('md');
      setContent('');
      setError(null);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Informe um título para a nota.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onCreate({ title: title.trim(), format, content });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar nota.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open={open} title="Nova nota ou documento" onClose={onClose} maxWidth="sm:max-w-lg">
      <form onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden">
        <div className="p-5 space-y-4 overflow-y-auto flex-1">
          <div className="flex gap-2.5">
            <div className="flex-1">
              <label htmlFor="note-title" className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
                Título
              </label>
              <input
                id="note-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex: Ata da reunião"
                autoFocus
                className="w-full h-11 px-3.5 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
            <div className="w-28">
              <label htmlFor="note-format" className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
                Formato
              </label>
              <select
                id="note-format"
                value={format}
                onChange={(e) => setFormat(e.target.value === 'txt' ? 'txt' : 'md')}
                className="w-full h-11 px-3 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="md">.md</option>
                <option value="txt">.txt</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="note-content" className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
              Conteúdo
            </label>
            <textarea
              id="note-content"
              rows={7}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Escreva suas anotações, listas ou texto aqui..."
              className="w-full p-3.5 rounded-xl text-sm outline-none resize-y leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-subtle)',
                border: '1px solid var(--border-color)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          {error && <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>}
        </div>

        <div
          className="px-5 py-3.5 pb-safe flex justify-end gap-2.5"
          style={{ borderTop: '1px solid var(--border-color)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-xl text-sm font-medium hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="h-11 px-5 rounded-xl text-sm font-semibold btn-accent disabled:opacity-60"
          >
            {saving ? 'Salvando...' : 'Salvar nota'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

/* ---------------- RenameModal ---------------- */
export const RenameModal: React.FC<{
  open: boolean;
  itemLabel: string;
  initialName: string;
  initialDescription?: string;
  onClose: () => void;
  onSave: (name: string, description: string) => Promise<void>;
}> = ({ open, itemLabel, initialName, initialDescription = '', onClose, onSave }) => {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(initialName);
      setDescription(initialDescription);
    }
  }, [open, initialName, initialDescription]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave(name.trim(), description.trim());
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open={open} title={`Renomear ${itemLabel}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="p-5 space-y-4">
        <div>
          <label htmlFor="rename-input" className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
            Nome
          </label>
          <input
            id="rename-input"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            className="w-full h-11 px-3.5 rounded-xl text-sm outline-none"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border-color)',
              color: 'var(--text-primary)',
            }}
          />
        </div>
        <div>
          <label htmlFor="rename-desc" className="block text-xs font-medium mb-1" style={{ color: 'var(--text-secondary)' }}>
            Descrição opcional
          </label>
          <input
            id="rename-desc"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full h-10 px-3.5 rounded-xl text-sm outline-none"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              border: '1px solid var(--border-color)',
              color: 'var(--text-primary)',
            }}
          />
        </div>
        <div className="flex justify-end gap-2.5 pt-2 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-xl text-sm font-medium hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving || !name.trim()}
            className="h-11 px-5 rounded-xl text-sm font-semibold btn-accent disabled:opacity-60"
          >
            {saving ? 'Salvando...' : 'Salvar'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

/* ---------------- MoveModal ---------------- */
export const MoveModal: React.FC<{
  open: boolean;
  folders: CloudFolder[];
  excludeFolderIds?: Set<string>;
  folderStyle?: FolderCardStyle;
  title?: string;
  onClose: () => void;
  onMove: (targetFolderId: string | null) => Promise<void>;
}> = ({
  open,
  folders,
  excludeFolderIds = new Set(),
  folderStyle = 'tinted',
  title = 'Mover para pasta',
  onClose,
  onMove,
}) => {
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const available = folders.filter((f) => f.trashedAt === null && !excludeFolderIds.has(f.id));

  const handleConfirm = async () => {
    setSaving(true);
    try {
      await onMove(selected);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell open={open} title={title} onClose={onClose}>
      <div className="p-4 space-y-2 max-h-[55vh] overflow-y-auto">
        <button
          type="button"
          onClick={() => setSelected(null)}
          className="w-full min-h-[48px] px-3 py-2 rounded-xl flex items-center gap-3 text-left transition-colors"
          style={{
            backgroundColor: selected === null ? 'var(--accent-soft)' : 'transparent',
            border: selected === null ? '1px solid var(--accent)' : '1px solid transparent',
            color: 'var(--text-primary)',
          }}
        >
          <div className="w-9 h-9 rounded-lg flex items-center justify-center surface-subtle">
            <Home size={18} style={{ color: 'var(--accent)' }} />
          </div>
          <span className="text-sm font-semibold">Meu Drive (Raiz)</span>
        </button>

        {available.map((folder) => {
          const active = selected === folder.id;
          return (
            <button
              key={folder.id}
              type="button"
              onClick={() => setSelected(folder.id)}
              className="w-full min-h-[48px] px-3 py-2 rounded-xl flex items-center gap-3 text-left transition-colors hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: active ? 'var(--accent-soft)' : 'transparent',
                border: active ? '1px solid var(--accent)' : '1px solid transparent',
                color: 'var(--text-primary)',
              }}
            >
              <FolderGlyph
                color={folder.color}
                iconName={folder.iconName}
                iconColor={folder.iconColor}
                size="sm"
                folderStyle={folderStyle}
              />
              <span className="text-sm font-medium truncate">{folder.name}</span>
            </button>
          );
        })}
      </div>
      <div
        className="px-5 py-3.5 pb-safe flex justify-end gap-2.5"
        style={{ borderTop: '1px solid var(--border-color)' }}
      >
        <button
          type="button"
          onClick={onClose}
          className="h-11 px-4 rounded-xl text-sm font-medium hover:bg-[var(--bg-hover)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={handleConfirm}
          className="h-11 px-5 rounded-xl text-sm font-semibold btn-accent flex items-center gap-2 disabled:opacity-60"
        >
          <FolderInput size={16} />
          <span>{saving ? 'Movendo...' : 'Mover aqui'}</span>
        </button>
      </div>
    </ModalShell>
  );
};

/* ---------------- ConfirmDeleteModal ---------------- */
export const ConfirmDeleteModal: React.FC<{
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirmar exclusão',
  danger = true,
  onClose,
  onConfirm,
}) => {
  const [busy, setBusy] = useState(false);

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalShell open={open} title={title} onClose={onClose} maxWidth="sm:max-w-sm">
      <div className="p-5 space-y-5 pb-safe">
        <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          {message}
        </p>
        <div className="flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-xl text-sm font-medium hover:bg-[var(--bg-hover)]"
            style={{ color: 'var(--text-secondary)' }}
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleConfirm}
            className={`h-11 px-5 rounded-xl text-sm font-semibold flex items-center gap-2 text-white disabled:opacity-60 ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'btn-accent'
            }`}
          >
            {danger && <Trash2 size={16} />}
            <span>{busy ? 'Processando...' : confirmLabel}</span>
          </button>
        </div>
      </div>
    </ModalShell>
  );
};
