import { useState } from 'react';
import { ChevronDown } from '@repo/ui-kit/icons';
import {
  useTokenThemes,
  useTokenThemeGroups,
  useActiveTokenThemes,
  useTokenActions,
} from '@/features/editor/core/tokens';
import { FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
import { ManageTokenThemesModal } from './ManageTokenThemesModal';
import { runNotifiedAction } from '@/shared/runNotifiedAction';

export function TokenThemeSelector() {
  const themes = useTokenThemes();
  const themeGroups = useTokenThemeGroups();
  const activeThemes = useActiveTokenThemes();
  const { selectTokenTheme, unselectTokenTheme } = useTokenActions();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [triggerEl, setTriggerEl] = useState<HTMLButtonElement | null>(null);

  const { setFloating, floatingStyles, getFloatingProps } = useOverlay({
    open: dropdownOpen,
    onOpenChange: (o) => { if (!o) setDropdownOpen(false); },
    anchor: triggerEl,
    placement: 'bottom-end',
    role: 'listbox',
  });

  if (themeGroups.size === 0) {
    return (
      <>
        <button
          type="button"
          className="h-7 px-2 rounded-md text-label text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={() => setManageOpen(true)}
        >
          + TokenTheme
        </button>
        <ManageTokenThemesModal open={manageOpen} onClose={() => setManageOpen(false)} />
      </>
    );
  }

  // Build active theme label
  const activeNames: string[] = [];
  for (const [, themeId] of activeThemes) {
    const tokenTheme = themes.get(themeId);
    if (tokenTheme) activeNames.push(tokenTheme.name);
  }
  const label = activeNames.length > 0 ? activeNames.join(', ') : 'No theme';

  return (
    <>
      <div className="relative">
        <button
          ref={setTriggerEl}
          type="button"
          className="flex items-center gap-1 h-7 px-2 rounded-md text-label text-[var(--foreground)] bg-[var(--panel-input-bg)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={() => setDropdownOpen((v) => !v)}
        >
          <span className="max-w-[120px] truncate">{label}</span>
          <ChevronDown size={12} />
        </button>

        {dropdownOpen && (
          <FloatingPortal>
          <div ref={setFloating} {...getFloatingProps()} style={floatingStyles} className="w-48 rounded-lg bg-[var(--glass-bg)] border border-[var(--glass-border)] shadow-lg backdrop-blur-[var(--glass-blur)] z-10 py-1">
            {[...themeGroups.values()].map((group) => (
              <div key={group.id}>
                <div className="px-3 pt-2 pb-1 text-caption font-medium text-[var(--foreground-muted)]">
                  {group.name}
                </div>
                {group.themeIds.map((themeId) => {
                  const tokenTheme = themes.get(themeId);
                  if (!tokenTheme) return null;
                  const isActive = activeThemes.get(group.id) === themeId;
                  return (
                    <button
                      type="button"
                      key={themeId}
                      className={`w-full text-left px-3 py-1 text-label transition-colors ${
                        isActive
                          ? 'text-[var(--foreground)] bg-[var(--surface-hover)]'
                          : 'text-[var(--foreground)] hover:bg-[var(--surface-hover)]'
                      }`}
                      onClick={() => {
                        // Click the ACTIVE theme → deselect. Click another → switch.
                        // Dropdown stays open — multiple themeGroups may each
                        // need a theme pick in one session.
                        // Reported like every other Token/Token Theme command — a
                        // bare floating promise here was an unhandled
                        // rejection with no feedback.
                        void runNotifiedAction(
                          isActive ? 'clear the Theme' : 'switch Theme',
                          () =>
                            isActive
                              ? unselectTokenTheme(group.id)
                              : selectTokenTheme(group.id, themeId),
                        );
                      }}
                      title={isActive ? 'Click again to deselect' : undefined}
                    >
                      {isActive && <span className="mr-1">✓</span>}
                      {tokenTheme.name}
                    </button>
                  );
                })}
              </div>
            ))}

            {/* Manage link */}
            <div className="border-t border-[var(--panel-separator)] mt-1 pt-1">
              <button
                type="button"
                className="w-full text-left px-3 py-1 text-label text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                onClick={() => {
                  setDropdownOpen(false);
                  setManageOpen(true);
                }}
              >
                Manage TokenThemes…
              </button>
            </div>
          </div>
          </FloatingPortal>
        )}
      </div>

      <ManageTokenThemesModal open={manageOpen} onClose={() => setManageOpen(false)} />
    </>
  );
}
