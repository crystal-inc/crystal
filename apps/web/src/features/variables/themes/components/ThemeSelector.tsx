import { useState, useRef, useEffect } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  useVariableThemes,
  useVariableThemeGroups,
  useActiveVariableThemes,
  useVariableActions,
} from '../../shared/hooks';
import { ManageThemesModal } from './ManageThemesModal';

export function ThemeSelector() {
  const themes = useVariableThemes();
  const groups = useVariableThemeGroups();
  const activeThemes = useActiveVariableThemes();
  const { setActiveVariableTheme } = useVariableActions();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  // Close dropdown on outside click
  useEffect(() => {
    if (!dropdownOpen) return;
    function handlePointerDown(e: PointerEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [dropdownOpen]);

  if (groups.size === 0) {
    return (
      <>
        <button
          type="button"
          className="h-7 px-2 rounded-md text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={() => setManageOpen(true)}
        >
          + Theme
        </button>
        <ManageThemesModal open={manageOpen} onClose={() => setManageOpen(false)} />
      </>
    );
  }

  // Build active theme label
  const activeNames: string[] = [];
  for (const [, themeId] of activeThemes) {
    const theme = themes.get(themeId);
    if (theme) activeNames.push(theme.name);
  }
  const label = activeNames.length > 0 ? activeNames.join(', ') : 'No theme';

  return (
    <>
      <div ref={wrapperRef} className="relative">
        <button
          type="button"
          className="flex items-center gap-1 h-7 px-2 rounded-md text-[11px] text-[var(--foreground)] bg-[var(--panel-input-bg)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={() => setDropdownOpen((v) => !v)}
        >
          <span className="max-w-[120px] truncate">{label}</span>
          <ChevronDown size={12} />
        </button>

        {dropdownOpen && (
          <div className="absolute right-0 top-full mt-1 w-48 rounded-lg bg-[var(--glass-bg)] border border-[var(--glass-border)] shadow-lg backdrop-blur-[var(--glass-blur)] z-10 py-1">
            {[...groups.values()].map((group) => (
              <div key={group.id}>
                <div className="px-3 pt-2 pb-1 text-[10px] font-medium text-[var(--foreground-muted)] uppercase tracking-wide">
                  {group.name}
                </div>
                {group.themeIds.map((themeId) => {
                  const theme = themes.get(themeId);
                  if (!theme) return null;
                  const isActive = activeThemes.get(group.id) === themeId;
                  return (
                    <button
                      type="button"
                      key={themeId}
                      className={`w-full text-left px-3 py-1 text-[11px] transition-colors ${
                        isActive
                          ? 'text-[var(--foreground)] bg-[var(--surface-hover)]'
                          : 'text-[var(--foreground)] hover:bg-[var(--surface-hover)]'
                      }`}
                      onClick={() => {
                        setActiveVariableTheme(group.id, themeId);
                        setDropdownOpen(false);
                      }}
                    >
                      {isActive && <span className="mr-1">✓</span>}
                      {theme.name}
                    </button>
                  );
                })}
              </div>
            ))}

            {/* Manage link */}
            <div className="border-t border-[var(--panel-separator)] mt-1 pt-1">
              <button
                type="button"
                className="w-full text-left px-3 py-1 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                onClick={() => {
                  setDropdownOpen(false);
                  setManageOpen(true);
                }}
              >
                Manage Themes…
              </button>
            </div>
          </div>
        )}
      </div>

      <ManageThemesModal open={manageOpen} onClose={() => setManageOpen(false)} />
    </>
  );
}
