import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface ContextMenuItem {
  id: string;
  label?: string;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  onSelect?: () => void;
}

interface ContextMenuProps {
  open: boolean;
  x: number;
  y: number;
  title?: string;
  items: ContextMenuItem[];
  onClose: () => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  open,
  x,
  y,
  title,
  items,
  onClose,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  const actionableIndices = items
    .map((item, idx) => (!item.divider && !item.disabled ? idx : -1))
    .filter((idx) => idx >= 0);

  useLayoutEffect(() => {
    if (!open) return;
    setActiveIndex(-1);
    const el = menuRef.current;
    const width = el?.offsetWidth || 236;
    const height = el?.offsetHeight || 220;
    const pad = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(pad, Math.min(x, vw - width - pad));
    const top = Math.max(pad, Math.min(y, vh - height - pad));
    setPos({ left, top });
  }, [open, x, y, items.length]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      onClose();
    };
    const handleScroll = () => onClose();
    const handleResize = () => onClose();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (actionableIndices.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => {
          const curPos = actionableIndices.indexOf(prev);
          const nextPos = curPos < 0 ? 0 : (curPos + 1) % actionableIndices.length;
          return actionableIndices[nextPos];
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) => {
          const curPos = actionableIndices.indexOf(prev);
          const nextPos =
            curPos <= 0 ? actionableIndices.length - 1 : curPos - 1;
          return actionableIndices[nextPos];
        });
      } else if (e.key === 'Enter' && activeIndex >= 0) {
        const chosen = items[activeIndex];
        if (chosen && !chosen.divider && !chosen.disabled && chosen.onSelect) {
          e.preventDefault();
          onClose();
          chosen.onSelect();
        }
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onClose, activeIndex, actionableIndices, items]);

  if (!open || items.length === 0) return null;

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={title || 'Menu de contexto'}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        transformOrigin: 'top left',
      }}
      className="fixed z-[90] min-w-[228px] max-w-[272px] rounded-2xl p-1.5 floating-popover animate-bubble-open select-none"
    >
      {title && (
        <div
          className="px-2.5 pt-1.5 pb-1.5 mb-0.5 text-[11px] font-semibold truncate"
          style={{
            color: 'var(--text-muted)',
            borderBottom: '1px solid var(--border-color)',
          }}
        >
          {title}
        </div>
      )}
      <div className="space-y-0.5">
        {items.map((item, idx) => {
          if (item.divider) {
            return (
              <div
                key={item.id}
                role="separator"
                className="my-1 h-px"
                style={{ backgroundColor: 'var(--border-color)' }}
              />
            );
          }
          const Icon = item.icon;
          const highlighted = idx === activeIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onMouseEnter={() => setActiveIndex(idx)}
              onClick={() => {
                if (item.disabled) return;
                onClose();
                item.onSelect?.();
              }}
              className={`w-full h-9 px-2.5 rounded-xl flex items-center justify-between gap-3 text-left text-xs font-medium transition-colors disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed ${
                item.danger ? 'text-red-600 dark:text-red-400' : ''
              }`}
              style={{
                backgroundColor: highlighted
                  ? item.danger
                    ? 'rgba(239, 68, 68, 0.1)'
                    : 'var(--bg-hover)'
                  : 'transparent',
                color: item.danger ? undefined : 'var(--text-primary)',
              }}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {Icon && <Icon size={14} className="shrink-0 opacity-85" />}
                <span className="truncate">{item.label}</span>
              </span>
              {item.shortcut && (
                <kbd
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-subtle)',
                    color: 'var(--text-muted)',
                  }}
                >
                  {item.shortcut}
                </kbd>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
};
