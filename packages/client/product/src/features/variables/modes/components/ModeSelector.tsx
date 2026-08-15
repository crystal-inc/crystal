import { useState } from 'react';
import { ChevronDown } from '@repo/ui-kit/icons';
import {
  useVariableModes,
  useVariableCollections,
  useActiveVariableModes,
  useVariableActions,
} from '@/features/editor/core/variables';
import { FloatingPortal, useOverlay } from '@repo/ui-kit/overlays';
import { ManageModesModal } from './ManageModesModal';
import { runNotifiedAction } from '../../shared/domain/runNotifiedAction';

export function ModeSelector() {
  const modes = useVariableModes();
  const collections = useVariableCollections();
  const activeModes = useActiveVariableModes();
  const { selectTheme, unselectTheme } = useVariableActions();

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

  if (collections.size === 0) {
    return (
      <>
        <button
          type="button"
          className="h-7 px-2 rounded-md text-label text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={() => setManageOpen(true)}
        >
          + Theme
        </button>
        <ManageModesModal open={manageOpen} onClose={() => setManageOpen(false)} />
      </>
    );
  }

  // Build active mode label
  const activeNames: string[] = [];
  for (const [, modeId] of activeModes) {
    const mode = modes.get(modeId);
    if (mode) activeNames.push(mode.name);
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
            {[...collections.values()].map((collection) => (
              <div key={collection.id}>
                <div className="px-3 pt-2 pb-1 text-caption font-medium text-[var(--foreground-muted)]">
                  {collection.name}
                </div>
                {collection.modeIds.map((modeId) => {
                  const mode = modes.get(modeId);
                  if (!mode) return null;
                  const isActive = activeModes.get(collection.id) === modeId;
                  return (
                    <button
                      type="button"
                      key={modeId}
                      className={`w-full text-left px-3 py-1 text-label transition-colors ${
                        isActive
                          ? 'text-[var(--foreground)] bg-[var(--surface-hover)]'
                          : 'text-[var(--foreground)] hover:bg-[var(--surface-hover)]'
                      }`}
                      onClick={() => {
                        // Click the ACTIVE mode → deselect. Click another → switch.
                        // Dropdown stays open — multiple collections may each
                        // need a mode pick in one session.
                        // Reported like every other Token/Theme command — a
                        // bare floating promise here was an unhandled
                        // rejection with no feedback.
                        void runNotifiedAction(
                          isActive ? 'clear the Theme' : 'switch Theme',
                          () =>
                            isActive
                              ? unselectTheme(collection.id)
                              : selectTheme(collection.id, modeId),
                        );
                      }}
                      title={isActive ? 'Click again to deselect' : undefined}
                    >
                      {isActive && <span className="mr-1">✓</span>}
                      {mode.name}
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
                Manage Themes…
              </button>
            </div>
          </div>
          </FloatingPortal>
        )}
      </div>

      <ManageModesModal open={manageOpen} onClose={() => setManageOpen(false)} />
    </>
  );
}
