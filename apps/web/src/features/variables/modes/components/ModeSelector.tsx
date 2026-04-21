import { useState, useRef, useEffect } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  useVariableModes,
  useVariableCollections,
  useActiveVariableModes,
  useVariableActions,
} from '../../shared/hooks';
import { ManageModesModal } from './ManageModesModal';

export function ModeSelector() {
  const modes = useVariableModes();
  const collections = useVariableCollections();
  const activeModes = useActiveVariableModes();
  const { setActiveVariableMode, clearActiveVariableMode } = useVariableActions();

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

  if (collections.size === 0) {
    return (
      <>
        <button
          type="button"
          className="h-7 px-2 rounded-md text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
          onClick={() => setManageOpen(true)}
        >
          + Mode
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
  const label = activeNames.length > 0 ? activeNames.join(', ') : 'No mode';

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
            {[...collections.values()].map((collection) => (
              <div key={collection.id}>
                <div className="px-3 pt-2 pb-1 text-[10px] font-medium text-[var(--foreground-muted)] uppercase tracking-wide">
                  {collection.name}
                </div>
                {/* Explicit "None" option lets users clear the collection's active mode. */}
                <button
                  type="button"
                  className={`w-full text-left px-3 py-1 text-[11px] transition-colors ${
                    !activeModes.has(collection.id)
                      ? 'text-[var(--foreground)] bg-[var(--surface-hover)]'
                      : 'text-[var(--foreground-muted)] hover:bg-[var(--surface-hover)]'
                  }`}
                  onClick={() => {
                    clearActiveVariableMode(collection.id);
                    setDropdownOpen(false);
                  }}
                >
                  {!activeModes.has(collection.id) && <span className="mr-1">✓</span>}
                  <span className="italic">None</span>
                </button>
                {collection.modeIds.map((modeId) => {
                  const mode = modes.get(modeId);
                  if (!mode) return null;
                  const isActive = activeModes.get(collection.id) === modeId;
                  return (
                    <button
                      type="button"
                      key={modeId}
                      className={`w-full text-left px-3 py-1 text-[11px] transition-colors ${
                        isActive
                          ? 'text-[var(--foreground)] bg-[var(--surface-hover)]'
                          : 'text-[var(--foreground)] hover:bg-[var(--surface-hover)]'
                      }`}
                      onClick={() => {
                        // Click the ACTIVE mode → deselect. Click another → switch.
                        if (isActive) {
                          clearActiveVariableMode(collection.id);
                        } else {
                          setActiveVariableMode(collection.id, modeId);
                        }
                        setDropdownOpen(false);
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
                className="w-full text-left px-3 py-1 text-[11px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition-colors"
                onClick={() => {
                  setDropdownOpen(false);
                  setManageOpen(true);
                }}
              >
                Manage Modes…
              </button>
            </div>
          </div>
        )}
      </div>

      <ManageModesModal open={manageOpen} onClose={() => setManageOpen(false)} />
    </>
  );
}
