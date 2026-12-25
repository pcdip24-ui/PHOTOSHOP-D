import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles, ChevronRight, User, ImagePlus, Trash2 } from 'lucide-react';
import { PdLogo } from './PdLogo';
import { loadAndResizeAvatarFile } from '../utils/avatar';

export interface MenuItemConfig {
  label: string;
  shortcut?: string;
  action?: () => void;
  disabled?: boolean;
  checked?: boolean;
  divider?: boolean;
  submenu?: MenuItemConfig[];
}

export interface TopMenuDefinition {
  id: string;
  label: string;
  items: MenuItemConfig[];
}

interface TopMenuBarProps {
  menus: TopMenuDefinition[];
  onOpenAiStudio: () => void;
  onOpenTemplates: () => void;
  onGoHome?: () => void;
  documentName?: string;
  onOpenAdmin?: () => void;
  profileAvatar?: string | null;
  onUpdateProfileAvatar?: (dataUrl: string | null) => void;
}

interface SubmenuState {
  key: string;
  items: MenuItemConfig[];
  anchorRect: DOMRect;
  level: number;
}

const MENU_MIN_WIDTH = 236;
const VIEWPORT_PAD = 8;

interface FloatingMenuPanelProps {
  items: MenuItemConfig[];
  anchorRect: DOMRect;
  isSubmenu?: boolean;
  level: number;
  activeSubmenuKey: string | null;
  onOpenSubmenu: (sub: SubmenuState) => void;
  onCloseSubmenuFromLevel: (level: number) => void;
  onExecute: (item: MenuItemConfig) => void;
  onRegisterPanel: (level: number, el: HTMLDivElement | null) => void;
  onCancelSubmenuClose: () => void;
  onScheduleSubmenuClose: (level: number) => void;
}

const FloatingMenuPanel: React.FC<FloatingMenuPanelProps> = ({
  items,
  anchorRect,
  isSubmenu = false,
  level,
  activeSubmenuKey,
  onOpenSubmenu,
  onCloseSubmenuFromLevel,
  onExecute,
  onRegisterPanel,
  onCancelSubmenuClose,
  onScheduleSubmenuClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number; ready: boolean }>({
    left: isSubmenu ? anchorRect.right - 2 : anchorRect.left,
    top: isSubmenu ? anchorRect.top - 4 : anchorRect.bottom + 2,
    maxHeight: Math.max(120, window.innerHeight - (isSubmenu ? anchorRect.top : anchorRect.bottom) - VIEWPORT_PAD),
    ready: false,
  });

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const measuredW = Math.max(MENU_MIN_WIDTH, el.offsetWidth);
    const measuredH = el.scrollHeight;

    let left = isSubmenu ? anchorRect.right - 2 : anchorRect.left;
    if (isSubmenu && left + measuredW > vw - VIEWPORT_PAD) {
      left = Math.max(VIEWPORT_PAD, anchorRect.left - measuredW + 2);
    } else if (!isSubmenu && left + measuredW > vw - VIEWPORT_PAD) {
      left = Math.max(VIEWPORT_PAD, vw - measuredW - VIEWPORT_PAD);
    }
    if (left < VIEWPORT_PAD) left = VIEWPORT_PAD;

    let top = isSubmenu ? anchorRect.top - 4 : anchorRect.bottom + 2;
    let maxHeight = vh - top - VIEWPORT_PAD;
    if (isSubmenu && measuredH > maxHeight) {
      top = Math.max(VIEWPORT_PAD, vh - Math.min(measuredH, vh - VIEWPORT_PAD * 2) - VIEWPORT_PAD);
      maxHeight = vh - top - VIEWPORT_PAD;
    } else if (!isSubmenu && maxHeight < 140) {
      top = Math.max(VIEWPORT_PAD, anchorRect.top - Math.min(measuredH, anchorRect.top - VIEWPORT_PAD) - 2);
      maxHeight = Math.max(140, anchorRect.top - top - 2);
    }

    setPos({
      left: Math.round(left),
      top: Math.round(top),
      maxHeight: Math.max(120, Math.round(maxHeight)),
      ready: true,
    });
  }, [anchorRect, isSubmenu, items]);

  useEffect(() => {
    onRegisterPanel(level, panelRef.current);
    return () => onRegisterPanel(level, null);
  }, [level, onRegisterPanel]);

  return (
    <div
      ref={panelRef}
      role="menu"
      style={{
        position: 'fixed',
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        maxHeight: `${pos.maxHeight}px`,
        zIndex: 999 + level,
        visibility: pos.ready ? 'visible' : 'hidden',
      }}
      onMouseEnter={onCancelSubmenuClose}
      onMouseLeave={() => {
        if (isSubmenu) {
          onScheduleSubmenuClose(level);
        }
      }}
      className="min-w-[236px] overflow-y-auto bg-[#2b2b2b] border border-[#4a4a4a] rounded-[4px] shadow-[0_12px_32px_rgba(0,0,0,0.6)] py-1 text-[12px] text-[#e5e5e5] select-none"
    >
      {items.map((item, idx) => {
        if (item.divider) {
          return <div key={`div_${idx}`} role="separator" className="my-1 border-t border-[#3f3f3f]" />;
        }
        const hasSub = Boolean(item.submenu && item.submenu.length > 0);
        const itemKey = `${level}_${item.label}_${idx}`;
        const isSubOpen = hasSub && activeSubmenuKey === itemKey;

        return (
          <button
            key={itemKey}
            type="button"
            role="menuitem"
            aria-haspopup={hasSub ? 'menu' : undefined}
            aria-expanded={hasSub ? isSubOpen : undefined}
            aria-checked={item.checked !== undefined ? item.checked : undefined}
            disabled={item.disabled}
            onMouseEnter={(e) => {
              onCancelSubmenuClose();
              if (hasSub && !item.disabled) {
                const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                onOpenSubmenu({
                  key: itemKey,
                  items: item.submenu!,
                  anchorRect: rect,
                  level: level + 1,
                });
              } else {
                onCloseSubmenuFromLevel(level + 1);
              }
            }}
            onClick={(e) => {
              if (item.disabled) return;
              if (hasSub) {
                const rect = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                onOpenSubmenu({
                  key: itemKey,
                  items: item.submenu!,
                  anchorRect: rect,
                  level: level + 1,
                });
                return;
              }
              onExecute(item);
            }}
            className={`w-full px-2.5 py-[5px] flex items-center justify-between gap-5 text-left transition-colors ${
              item.disabled
                ? 'text-[#6e6e6e] cursor-default'
                : isSubOpen
                  ? 'bg-[#3875d7] text-white cursor-pointer'
                  : 'hover:bg-[#3875d7] hover:text-white cursor-pointer'
            }`}
          >
            <span className="flex items-center gap-2 whitespace-nowrap">
              <span className="w-3 text-center text-[11px] leading-none">{item.checked ? '✓' : ''}</span>
              <span>{item.label}</span>
            </span>
            {hasSub ? (
              <ChevronRight className="w-3.5 h-3.5 opacity-80 shrink-0" />
            ) : item.shortcut ? (
              <span className="text-[11px] font-mono opacity-65 tabular-nums shrink-0">{item.shortcut}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
};

const TopMenuBarInner: React.FC<TopMenuBarProps> = ({
  menus,
  onOpenAiStudio,
  onOpenTemplates,
  onGoHome,
  documentName,
  onOpenAdmin,
  profileAvatar,
  onUpdateProfileAvatar,
}) => {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [submenus, setSubmenus] = useState<SubmenuState[]>([]);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const profileInputRef = useRef<HTMLInputElement | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const panelRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const closeTimerRef = useRef<number | null>(null);

  const closeAllMenus = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setOpenMenuId(null);
    setAnchorRect(null);
    setSubmenus([]);
  }, []);

  const cancelSubmenuClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleSubmenuClose = useCallback((level: number) => {
    cancelSubmenuClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setSubmenus((prev) => prev.filter((s) => s.level < level));
    }, 180);
  }, [cancelSubmenuClose]);

  const registerPanel = useCallback((level: number, el: HTMLDivElement | null) => {
    if (el) {
      panelRefs.current.set(level, el);
    } else {
      panelRefs.current.delete(level);
    }
  }, []);

  const openMenuById = useCallback((id: string) => {
    const btn = buttonRefs.current[id];
    if (!btn) return;
    cancelSubmenuClose();
    setOpenMenuId(id);
    setAnchorRect(btn.getBoundingClientRect());
    setSubmenus([]);
  }, [cancelSubmenuClose]);

  const handleOpenSubmenu = useCallback((sub: SubmenuState) => {
    cancelSubmenuClose();
    setSubmenus((prev) => [...prev.filter((s) => s.level < sub.level), sub]);
  }, [cancelSubmenuClose]);

  const handleCloseSubmenuFromLevel = useCallback((level: number) => {
    cancelSubmenuClose();
    setSubmenus((prev) => prev.filter((s) => s.level < level));
  }, [cancelSubmenuClose]);

  const handleExecuteItem = useCallback((item: MenuItemConfig) => {
    closeAllMenus();
    if (item.action && !item.disabled) {
      item.action();
    }
  }, [closeAllMenus]);

  useEffect(() => {
    if (!openMenuId) return;

    const handlePointerDownOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (barRef.current?.contains(target)) return;
      for (const el of panelRefs.current.values()) {
        if (el.contains(target)) return;
      }
      closeAllMenus();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeAllMenus();
      }
    };

    const handleViewportChange = () => {
      closeAllMenus();
    };

    window.addEventListener('mousedown', handlePointerDownOutside, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    return () => {
      window.removeEventListener('mousedown', handlePointerDownOutside, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [openMenuId, closeAllMenus]);

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [profileMenuOpen]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  const activeMenu = openMenuId ? menus.find((m) => m.id === openMenuId) ?? null : null;

  return (
    <>
      <header
        ref={barRef}
        className="h-9 bg-[#1b1d21] border-b border-[#2b2e36] px-2 sm:px-3 flex items-center justify-between gap-2 select-none shrink-0 z-40 min-w-0"
      >
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
          <button
            type="button"
            onClick={onGoHome}
            title="Back to Home Screen"
            className="flex items-center gap-1.5 sm:gap-2 pr-1.5 sm:pr-2 border-r border-[#2e323b] hover:opacity-90 transition-opacity cursor-pointer shrink-0"
          >
            <PdLogo size={20} />
            <span className="hidden md:inline text-[12.5px] font-semibold tracking-tight text-white whitespace-nowrap">
              PHOTOSHOP D
            </span>
          </button>

          <nav
            role="menubar"
            aria-label="Application Menu"
            className="flex items-center gap-0.5 overflow-x-auto scrollbar-none min-w-0"
          >
            {menus.map((menu) => {
              const isOpen = openMenuId === menu.id;
              return (
                <button
                  key={menu.id}
                  ref={(el) => {
                    buttonRefs.current[menu.id] = el;
                  }}
                  type="button"
                  role="menuitem"
                  data-menu-id={menu.id}
                  aria-haspopup="menu"
                  aria-expanded={isOpen}
                  onClick={() => {
                    if (isOpen) {
                      closeAllMenus();
                    } else {
                      openMenuById(menu.id);
                    }
                  }}
                  onMouseEnter={() => {
                    if (openMenuId !== null && openMenuId !== menu.id) {
                      openMenuById(menu.id);
                    }
                  }}
                  className={`shrink-0 px-1.5 sm:px-2.5 py-1 rounded text-[11.5px] sm:text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    isOpen
                      ? 'bg-[#3875d7] text-white'
                      : 'text-[#cbd5e1] hover:bg-[#2c3038] hover:text-white'
                  }`}
                >
                  {menu.label}
                </button>
              );
            })}
            {onOpenAdmin && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeAllMenus();
                  onOpenAdmin();
                }}
                className="shrink-0 px-2 sm:px-2.5 py-1 rounded text-[11.5px] sm:text-[12px] font-medium text-emerald-300 hover:bg-emerald-900/50 hover:text-emerald-200 transition-colors whitespace-nowrap cursor-pointer"
              >
                Admin
              </button>
            )}
          </nav>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {documentName && (
            <span className="hidden xl:inline text-[11px] text-[#94a3b8] truncate max-w-[180px] mr-1">
              {documentName}
            </span>
          )}
          <button
            type="button"
            onClick={onOpenTemplates}
            className="hidden sm:inline-flex px-2 sm:px-2.5 py-1 rounded text-[11.5px] sm:text-[12px] font-medium text-[#cbd5e1] bg-[#252830] hover:bg-[#30343e] border border-[#323640] transition-colors whitespace-nowrap cursor-pointer"
          >
            Templates
          </button>
          <button
            type="button"
            onClick={onOpenAiStudio}
            className="px-2 sm:px-2.5 py-1 rounded text-[11.5px] sm:text-[12px] font-medium text-white bg-[#2563eb] hover:bg-[#1d4ed8] flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">AI Studio</span>
            <span className="sm:hidden">AI</span>
          </button>

          {/* Profile Picture Round Avatar & Gallery Upload */}
          <div ref={profileMenuRef} className="relative flex items-center">
            <input
              ref={profileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file || !onUpdateProfileAvatar) return;
                void loadAndResizeAvatarFile(file)
                  .then((dataUrl) => {
                    onUpdateProfileAvatar(dataUrl);
                    setProfileMenuOpen(false);
                  })
                  .catch(() => {
                    // ignore invalid image
                  });
              }}
            />
            <button
              type="button"
              onClick={() => setProfileMenuOpen((v) => !v)}
              title="Profile Picture (Add from Gallery)"
              aria-label="Profile Picture Menu"
              className="w-7 h-7 rounded-full overflow-hidden bg-[#2563eb] hover:ring-2 hover:ring-blue-400 border border-[#3b82f6]/70 flex items-center justify-center text-white text-xs font-bold transition-all shadow cursor-pointer shrink-0"
            >
              {profileAvatar ? (
                <img src={profileAvatar} alt="Profile" className="w-full h-full object-cover" />
              ) : (
                <User className="w-4 h-4 text-white" />
              )}
            </button>

            {profileMenuOpen && (
              <div
                role="menu"
                aria-label="Profile Picture Options"
                className="absolute right-0 top-9 z-[1200] w-56 rounded-xl bg-[#1e2026] border border-[#323640] shadow-2xl p-2 text-xs text-[#e2e8f0]"
              >
                <div className="flex items-center gap-2.5 p-2 mb-1.5 border-b border-[#2b2e38]">
                  <div className="w-9 h-9 rounded-full overflow-hidden bg-[#2563eb]/30 border border-[#3b82f6]/60 flex items-center justify-center shrink-0">
                    {profileAvatar ? (
                      <img src={profileAvatar} alt="Profile Preview" className="w-full h-full object-cover" />
                    ) : (
                      <User className="w-4 h-4 text-[#93c5fd]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">Profile Picture</div>
                    <div className="text-[10px] text-[#94a3b8]">Round Avatar Preview</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => profileInputRef.current?.click()}
                  className="w-full px-2.5 py-2 rounded-lg hover:bg-[#2563eb] hover:text-white flex items-center gap-2 text-left transition-colors cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                  <span>{profileAvatar ? 'Change Photo from Gallery' : 'Add Photo from Gallery'}</span>
                </button>
                {profileAvatar && onUpdateProfileAvatar && (
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateProfileAvatar(null);
                      setProfileMenuOpen(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg hover:bg-red-950/60 text-red-300 flex items-center gap-2 text-left transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Remove Photo</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {activeMenu &&
        anchorRect &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <FloatingMenuPanel
              items={activeMenu.items}
              anchorRect={anchorRect}
              level={0}
              activeSubmenuKey={submenus.find((s) => s.level === 1)?.key ?? null}
              onOpenSubmenu={handleOpenSubmenu}
              onCloseSubmenuFromLevel={handleCloseSubmenuFromLevel}
              onExecute={handleExecuteItem}
              onRegisterPanel={registerPanel}
              onCancelSubmenuClose={cancelSubmenuClose}
              onScheduleSubmenuClose={scheduleSubmenuClose}
            />
            {submenus.map((sub) => (
              <FloatingMenuPanel
                key={sub.key}
                items={sub.items}
                anchorRect={sub.anchorRect}
                isSubmenu
                level={sub.level}
                activeSubmenuKey={submenus.find((s) => s.level === sub.level + 1)?.key ?? null}
                onOpenSubmenu={handleOpenSubmenu}
                onCloseSubmenuFromLevel={handleCloseSubmenuFromLevel}
                onExecute={handleExecuteItem}
                onRegisterPanel={registerPanel}
                onCancelSubmenuClose={cancelSubmenuClose}
                onScheduleSubmenuClose={scheduleSubmenuClose}
              />
            ))}
          </>,
          document.body
        )}
    </>
  );
};

export const TopMenuBar = React.memo(TopMenuBarInner);
