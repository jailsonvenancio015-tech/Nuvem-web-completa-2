import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Database,
  Download,
  Eye,
  FileSpreadsheet,
  Keyboard,
  LayoutGrid,
  Link2,
  LogOut,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  User,
} from 'lucide-react';
import type {
  CloudUserAccount,
  FolderCardStyle,
  FontChoice,
  ShareAccessLevel,
  SharePageStyle,
  ThemeMode,
  UiDensity,
  UserPreferences,
} from '../types/cloud';
import {
  ACCENT_PRESETS,
  contrastTextForHex,
  DEFAULT_PREFERENCES,
  SHARE_DURATION_PRESETS,
  SHARE_STYLE_OPTIONS,
  VIEW_MODE_OPTIONS,
} from '../utils/cloudUtils';
import { updateProfile } from '../services/cloudApi';
import { PWAInstallPanel } from './PWAInstallPanel';

export type SettingsTab = 'profile' | 'appearance' | 'organization' | 'links' | 'data' | 'app' | 'account';

interface SettingsViewProps {
  user: CloudUserAccount;
  initialTab?: SettingsTab;
  onUserUpdated: (user: CloudUserAccount) => void;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
  onPickAvatarFile: (file: File) => void;
  onLogout: () => Promise<void>;
  onExportJson: () => void;
  onExportCsv: () => void;
  onOpenTools: (tab?: 'organize' | 'cleanup' | 'batch' | 'links' | 'data') => void;
  onNotice?: (message: string) => void;
}

const TABS: Array<{
  id: SettingsTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}> = [
  { id: 'profile', label: 'Perfil', shortLabel: 'Perfil', icon: User },
  { id: 'appearance', label: 'Aparência', shortLabel: 'Visual', icon: Palette },
  { id: 'organization', label: 'Organização', shortLabel: 'Grade', icon: LayoutGrid },
  { id: 'links', label: 'Links', shortLabel: 'Links', icon: Link2 },
  { id: 'data', label: 'Backup', shortLabel: 'Dados', icon: Database },
  { id: 'app', label: 'App / PWA', shortLabel: 'App', icon: Smartphone },
  { id: 'account', label: 'Conta', shortLabel: 'Conta', icon: ShieldCheck },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  user,
  initialTab = 'profile',
  onUserUpdated,
  onUpdatePreferences,
  onPickAvatarFile,
  onLogout,
  onExportJson,
  onExportCsv,
  onOpenTools,
  onNotice,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [name, setName] = useState(user.name);
  const [bio, setBio] = useState(user.bio);
  const [welcomeDraft, setWelcomeDraft] = useState(user.preferences.defaultShareWelcome || '');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savedLinksNotice, setSavedLinksNotice] = useState(false);
  const [linksError, setLinksError] = useState<string | null>(null);
  const [resetDone, setResetDone] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const prefs = user.preferences;

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const scrollActiveIntoView = () => {
      tabRefs.current[activeTab]?.scrollIntoView({
        behavior: 'auto',
        inline: 'center',
        block: 'nearest',
      });
    };
    scrollActiveIntoView();
    window.addEventListener('resize', scrollActiveIntoView);
    return () => window.removeEventListener('resize', scrollActiveIntoView);
  }, [activeTab]);

  useEffect(() => {
    setName(user.name);
    setBio(user.bio);
  }, [user.name, user.bio]);

  useEffect(() => {
    setWelcomeDraft(user.preferences.defaultShareWelcome || '');
  }, [user.preferences.defaultShareWelcome]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    if (name.trim().length < 2) {
      setProfileError('O nome de exibição precisa ter pelo menos 2 caracteres.');
      return;
    }
    setSavingProfile(true);
    try {
      const updated = await updateProfile({ name: name.trim(), bio: bio.trim() });
      onUserUpdated(updated);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setProfileError(
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Não foi possível salvar o perfil.'
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setProfileError(null);
    try {
      const updated = await updateProfile({ avatarUrl: '' });
      onUserUpdated(updated);
    } catch (err) {
      setProfileError(
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Não foi possível remover a foto.'
      );
    }
  };

  const handleSaveWelcome = async () => {
    setLinksError(null);
    try {
      await onUpdatePreferences({ defaultShareWelcome: welcomeDraft.trim().slice(0, 180) });
      setSavedLinksNotice(true);
      setTimeout(() => setSavedLinksNotice(false), 2000);
    } catch (err) {
      setLinksError(
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Não foi possível salvar a mensagem.'
      );
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5 pb-16 sm:pb-10">
      {/* Compact Header */}
      <div>
        <h2 className="text-xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
          Configurações
        </h2>
        <p className="text-sm mt-0.5" style={{ color: 'var(--text-muted)' }}>
          Ajuste seu espaço, visual e padrão de envio de forma rápida.
        </p>
      </div>

      {/* Minimalist Floating Segmented Tab Bar */}
      <div
        role="tablist"
        aria-label="Seções de configuração"
        className="flex overflow-x-auto no-scrollbar items-center sm:justify-between gap-1 p-1 rounded-2xl floating-panel"
      >
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[44px] sm:h-10 min-w-[60px] sm:min-w-0 px-2.5 sm:px-3 py-1.5 sm:py-0 rounded-xl text-[11px] sm:text-xs font-semibold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 whitespace-nowrap shrink-0 transition-all ${
                active ? 'shadow-sm' : 'hover:bg-black/5 dark:hover:bg-white/5'
              }`}
              style={{
                backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                color: active ? 'var(--accent)' : 'var(--text-secondary)',
              }}
            >
              <Icon size={15} className="shrink-0" />
              <span className="sm:hidden">{tab.shortLabel}</span>
              <span className="hidden sm:inline">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* ==================== TAB: PERFIL ==================== */}
      {activeTab === 'profile' && (
        <form onSubmit={handleSaveProfile} className="surface-card p-5 sm:p-6 space-y-5 animate-fade-in">
          <div className="flex items-center gap-4">
            <div className="relative shrink-0">
              <div
                className="w-18 h-18 sm:w-20 sm:h-20 rounded-full overflow-hidden flex items-center justify-center text-white text-2xl font-bold"
                style={{
                  backgroundColor: prefs.accentColor || user.accentColor || '#2563EB',
                  border: '2px solid var(--border-color)',
                }}
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  user.name.slice(0, 1).toUpperCase()
                )}
              </div>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                aria-label="Alterar foto de perfil"
                className="absolute -bottom-1 -right-1 w-9 h-9 rounded-full btn-accent flex items-center justify-center shadow-md border-2 border-[var(--bg-surface)] active:scale-95 transition-transform"
              >
                <Camera size={15} />
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) onPickAvatarFile(file);
                }}
              />
            </div>

            <div className="min-w-0 space-y-1">
              <h3 className="text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                {user.name}
              </h3>
              <p className="text-xs font-mono truncate" style={{ color: 'var(--text-muted)' }}>
                @{user.handle}
              </p>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="h-8 px-3 rounded-lg text-xs font-semibold hover:bg-[var(--bg-hover)] whitespace-nowrap"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
                >
                  Trocar foto
                </button>
                {user.avatarUrl && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveAvatar()}
                    aria-label="Remover foto de perfil"
                    className="h-8 w-8 rounded-lg flex items-center justify-center text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                    title="Remover foto"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="profile-name"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                Nome de exibição
              </label>
              <input
                id="profile-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full h-11 px-3.5 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
            <div>
              <label
                htmlFor="profile-bio"
                className="block text-xs font-medium mb-1.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                Descrição do espaço
              </label>
              <input
                id="profile-bio"
                type="text"
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Ex: Projetos e arquivos pessoais"
                className="w-full h-11 px-3.5 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              />
            </div>
          </div>

          {profileError && (
            <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
              {profileError}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingProfile}
              className="h-10 px-5 rounded-xl text-sm font-semibold btn-accent flex items-center gap-2 disabled:opacity-60 active:scale-95 transition-transform"
            >
              {savedNotice && <Check size={16} />}
              <span>{savingProfile ? 'Salvando...' : savedNotice ? 'Salvo' : 'Salvar perfil'}</span>
            </button>
          </div>
        </form>
      )}

      {/* ==================== TAB: APARÊNCIA ==================== */}
      {activeTab === 'appearance' && (
        <div className="surface-card p-5 sm:p-6 space-y-6 animate-fade-in">
          <div>
            <p className="text-xs font-semibold mb-2.5" style={{ color: 'var(--text-secondary)' }}>
              Tema da plataforma
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { id: 'light', label: 'Claro', icon: Sun },
                  { id: 'dark', label: 'Escuro', icon: Moon },
                  { id: 'amoled', label: 'AMOLED', icon: Moon },
                  { id: 'system', label: 'Sistema', icon: Monitor },
                ] as Array<{ id: ThemeMode; label: string; icon: React.ComponentType<{ size?: number }> }>
              ).map((opt) => {
                const Icon = opt.icon;
                const active = prefs.theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void onUpdatePreferences({ theme: opt.id })}
                    className="h-11 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      border: active ? '1.5px solid var(--accent)' : '1px solid transparent',
                      color: active ? 'var(--accent)' : 'var(--text-primary)',
                    }}
                  >
                    <Icon size={15} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2.5">
              <p className="text-xs font-semibold" style={{ color: 'var(--text-secondary)' }}>
                Cor de destaque
              </p>
              <label className="flex items-center gap-2 text-[11px] font-mono cursor-pointer" style={{ color: 'var(--text-muted)' }}>
                <span>{prefs.accentColor.toUpperCase()}</span>
                <input
                  type="color"
                  value={prefs.accentColor}
                  onChange={(e) => void onUpdatePreferences({ accentColor: e.target.value })}
                  className="w-6 h-6 rounded-md cursor-pointer border-0 bg-transparent p-0"
                  aria-label="Cor personalizada"
                />
              </label>
            </div>
            <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
              {ACCENT_PRESETS.map((preset) => {
                const active = prefs.accentColor.toLowerCase() === preset.hex.toLowerCase();
                return (
                  <button
                    key={preset.hex}
                    type="button"
                    onClick={() => void onUpdatePreferences({ accentColor: preset.hex })}
                    className="flex flex-col items-center gap-1 group"
                  >
                    <span
                      className="w-10 h-10 rounded-full flex items-center justify-center transition-transform group-active:scale-95"
                      style={{
                        backgroundColor: preset.hex,
                        border: active ? '2px solid var(--text-primary)' : '1px solid rgba(0,0,0,0.08)',
                      }}
                    >
                      {active && <Check size={16} color={contrastTextForHex(preset.hex)} strokeWidth={2.6} />}
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {preset.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
            <div>
              <p className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Densidade
              </p>
              <select
                value={prefs.density}
                onChange={(e) => void onUpdatePreferences({ density: e.target.value as UiDensity })}
                className="w-full h-11 px-3 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="compact">Compacta</option>
                <option value="standard">Padrão</option>
                <option value="comfortable">Confortável</option>
              </select>
            </div>
            <div>
              <p className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Estilo das pastas
              </p>
              <select
                value={prefs.folderStyle}
                onChange={(e) =>
                  void onUpdatePreferences({ folderStyle: e.target.value as FolderCardStyle })
                }
                className="w-full h-11 px-3 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="tinted">Cor suave</option>
                <option value="solid">Cor sólida</option>
                <option value="minimal">Minimalista</option>
              </select>
            </div>
            <div>
              <p className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                Tipografia
              </p>
              <select
                value={prefs.fontChoice}
                onChange={(e) =>
                  void onUpdatePreferences({ fontChoice: e.target.value as FontChoice })
                }
                className="w-full h-11 px-3 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              >
                <option value="jakarta">Plus Jakarta Sans</option>
                <option value="dm">DM Sans</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB: ORGANIZAÇÃO ==================== */}
      {activeTab === 'organization' && (
        <div className="surface-card p-5 sm:p-6 space-y-5 animate-fade-in">
          <div>
            <p className="text-xs font-semibold mb-2.5" style={{ color: 'var(--text-secondary)' }}>
              Formato padrão da grade
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {VIEW_MODE_OPTIONS.map((opt) => {
                const active = prefs.defaultViewMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void onUpdatePreferences({ defaultViewMode: opt.id })}
                    className="p-2.5 rounded-xl text-left transition-colors"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      border: active ? '1.5px solid var(--accent)' : '1px solid transparent',
                    }}
                  >
                    <p
                      className="text-xs font-semibold truncate"
                      style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                    >
                      {opt.label}
                    </p>
                    <p className="text-[11px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {opt.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="divide-y pt-1" style={{ borderColor: 'var(--border-color)' }}>
            <ToggleRow
              label="Mostrar extensões (.jpg, .pdf, .md)"
              checked={prefs.showFileExtensions}
              onChange={(v) => void onUpdatePreferences({ showFileExtensions: v })}
            />
            <ToggleRow
              label="Confirmar antes de excluir de vez"
              checked={prefs.confirmBeforeDelete}
              onChange={(v) => void onUpdatePreferences({ confirmBeforeDelete: v })}
            />
          </div>
        </div>
      )}

      {/* ==================== TAB: LINKS DE ENVIO ==================== */}
      {activeTab === 'links' && (
        <div className="surface-card p-5 sm:p-6 space-y-6 animate-fade-in">
          <div>
            <p className="text-xs font-semibold mb-1" style={{ color: 'var(--text-secondary)' }}>
              Estilo padrão da página de acesso
            </p>
            <p className="text-xs mb-3" style={{ color: 'var(--text-muted)' }}>
              Quem abrir seus links verá os arquivos neste visual.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {SHARE_STYLE_OPTIONS.map((opt) => {
                const active = (prefs.defaultShareStyle || 'card') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      void onUpdatePreferences({ defaultShareStyle: opt.id as SharePageStyle })
                    }
                    className="p-3 rounded-2xl text-left transition-all space-y-2.5"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                      border: active ? '1.5px solid var(--accent)' : '1px solid var(--border-color)',
                    }}
                  >
                    {/* Tiny visual preview */}
                    <div
                      className={`h-12 rounded-xl p-2 flex flex-col justify-between ${
                        opt.id === 'immersive'
                          ? 'bg-slate-900 border border-slate-700'
                          : opt.id === 'minimal'
                          ? 'bg-white dark:bg-slate-800 border border-dashed border-slate-300 dark:border-slate-600'
                          : 'bg-white dark:bg-slate-800 shadow-sm border border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: prefs.accentColor }}
                        />
                        <span
                          className={`h-1.5 w-12 rounded-full ${
                            opt.id === 'immersive' ? 'bg-white/40' : 'bg-slate-300 dark:bg-slate-600'
                          }`}
                        />
                      </div>
                      <span
                        className="h-2.5 w-full rounded-md"
                        style={{ backgroundColor: prefs.accentColor, opacity: 0.85 }}
                      />
                    </div>
                    <div>
                      <p
                        className="text-xs font-bold"
                        style={{ color: active ? 'var(--accent)' : 'var(--text-primary)' }}
                      >
                        {opt.label}
                      </p>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {opt.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <p className="text-xs font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>
                Permissão padrão
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'view', label: 'Só ver', icon: Eye },
                    { id: 'download', label: 'Ver e baixar', icon: Download },
                  ] as Array<{ id: ShareAccessLevel; label: string; icon: React.ComponentType<{ size?: number }> }>
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = (prefs.defaultShareAccess || 'view') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => void onUpdatePreferences({ defaultShareAccess: opt.id })}
                      className="h-10 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
                      style={{
                        backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-subtle)',
                        border: active ? '1.5px solid var(--accent)' : '1px solid transparent',
                        color: active ? 'var(--accent)' : 'var(--text-primary)',
                      }}
                    >
                      <Icon size={14} />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="default-share-hours"
                className="block text-xs font-semibold mb-2"
                style={{ color: 'var(--text-secondary)' }}
              >
                Duração padrão do link
              </label>
              <select
                id="default-share-hours"
                value={prefs.defaultShareHours ?? 168}
                onChange={(e) =>
                  void onUpdatePreferences({ defaultShareHours: Number(e.target.value) })
                }
                className="w-full h-10 px-3 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              >
                {SHARE_DURATION_PRESETS.map((p) => (
                  <option key={p.hours} value={p.hours}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="divide-y" style={{ borderColor: 'var(--border-color)' }}>
            <ToggleRow
              label="Exigir nome do visitante ao abrir o link"
              checked={prefs.defaultRequireVisitorName ?? true}
              onChange={(v) => void onUpdatePreferences({ defaultRequireVisitorName: v })}
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor="default-share-welcome"
              className="block text-xs font-semibold"
              style={{ color: 'var(--text-secondary)' }}
            >
              Mensagem de boas-vindas padrão
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="default-share-welcome"
                type="text"
                maxLength={180}
                value={welcomeDraft}
                onChange={(e) => setWelcomeDraft(e.target.value)}
                placeholder="Ex: Arquivo enviado com segurança pela minha nuvem."
                className="flex-1 h-10 px-3.5 rounded-xl text-sm outline-none"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  border: '1px solid var(--border-color)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                onClick={() => void handleSaveWelcome()}
                className="h-10 px-4 rounded-xl text-xs font-semibold btn-accent flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {savedLinksNotice && <Check size={14} />}
                <span>{savedLinksNotice ? 'Salvo' : 'Salvar'}</span>
              </button>
            </div>
            {linksError && (
              <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                {linksError}
              </p>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB: DADOS E BACKUP ==================== */}
      {activeTab === 'data' && (
        <div className="surface-card p-5 sm:p-6 space-y-5 animate-fade-in">
          <div>
            <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              Backup, relatórios e manutenção
            </p>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Exporte seus registros, instale o app no dispositivo ou abra diagnósticos.
            </p>
          </div>

          <PWAInstallPanel compact onNotice={onNotice} />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onExportJson}
              className="p-3.5 rounded-2xl text-left flex items-center gap-3 btn-accent"
            >
              <Download size={18} className="shrink-0" />
              <div>
                <p className="text-xs font-bold">Exportar catálogo (.json)</p>
                <p className="text-[11px] opacity-85">Lista estruturada com verificações</p>
              </div>
            </button>
            <button
              type="button"
              onClick={onExportCsv}
              className="p-3.5 rounded-2xl text-left flex items-center gap-3 hover:bg-[var(--bg-hover)]"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
            >
              <FileSpreadsheet size={18} style={{ color: 'var(--accent)' }} className="shrink-0" />
              <div>
                <p className="text-xs font-bold">Exportar planilha (.csv)</p>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Compatível com Excel e Planilhas
                </p>
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onOpenTools('cleanup')}
              className="h-11 px-4 rounded-2xl text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)]"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
            >
              <ShieldCheck size={15} style={{ color: 'var(--accent)' }} />
              <span>Abrir limpeza e integridade</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await onUpdatePreferences(DEFAULT_PREFERENCES);
                setResetDone(true);
                setTimeout(() => setResetDone(false), 2200);
              }}
              className="h-11 px-4 rounded-2xl text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[var(--bg-hover)]"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
            >
              {resetDone ? <Check size={15} className="text-emerald-600" /> : <RotateCcw size={15} />}
              <span>{resetDone ? 'Padrões restaurados' : 'Restaurar padrões visuais'}</span>
            </button>
          </div>

          <div className="space-y-2 pt-2" style={{ borderTop: '1px solid var(--border-color)' }}>
            <p className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
              <Keyboard size={14} />
              <span>Atalhos de teclado</span>
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {[
                { k: 'Ctrl / ⌘ + K', v: 'Busca e comandos rápidos' },
                { k: 'M', v: 'Abrir ou fechar menu' },
                { k: 'T', v: 'Central de ferramentas' },
                { k: 'U', v: 'Enviar arquivo' },
                { k: 'N', v: 'Nova nota' },
                { k: 'Esc', v: 'Fechar painéis ou limpar seleção' },
              ].map((s) => (
                <div
                  key={s.k}
                  className="px-3 py-2 rounded-xl flex items-center justify-between gap-2"
                  style={{ backgroundColor: 'var(--bg-subtle)' }}
                >
                  <span style={{ color: 'var(--text-secondary)' }}>{s.v}</span>
                  <kbd className="font-mono text-[10px] font-bold shrink-0" style={{ color: 'var(--text-primary)' }}>
                    {s.k}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB: APP / PWA ==================== */}
      {activeTab === 'app' && <PWAInstallPanel onNotice={onNotice} />}

      {/* ==================== TAB: CONTA ==================== */}
      {activeTab === 'account' && (
        <div className="space-y-4 animate-fade-in">
          <div className="surface-card p-5 space-y-2">
            <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
              Dados da conta privada
            </p>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Seus arquivos permanecem preservados em formato protegido dentro do seu espaço pessoal,
              disponíveis sempre que você entrar novamente.
            </p>
            <p className="text-xs font-mono pt-1" style={{ color: 'var(--text-secondary)' }}>
              @{user.handle} · ID {user.appId}
            </p>
          </div>

          <div className="surface-card p-5 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                Encerrar sessão
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Nenhum arquivo é perdido ao sair.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="h-10 px-4 rounded-xl text-sm font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2 shrink-0 whitespace-nowrap"
            >
              <LogOut size={16} />
              <span>Sair</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const ToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer select-none">
    <span className="text-sm" style={{ color: 'var(--text-primary)' }}>
      {label}
    </span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-11 h-6 rounded-full p-0.5 transition-colors shrink-0"
      style={{ backgroundColor: checked ? 'var(--accent)' : 'var(--border-strong)' }}
    >
      <span
        className={`block w-5 h-5 rounded-full bg-white shadow transition-transform duration-150 ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </label>
);
