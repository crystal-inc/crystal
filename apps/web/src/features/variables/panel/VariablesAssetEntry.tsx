import { useRef, useState } from 'react';
import { Boxes } from 'lucide-react';
import { useVariableManagerVisibility } from '../manager/hooks/useVariableManagerVisibility';
import { anchorBesideTrigger, clampAnchorToViewport } from '../shared/modalAnchor';
import { VariablesPopover } from './popover';

/**
 * The Assets-tab "Variables" entry: a single trigger row that opens the glass
 * `VariablesPopover` beside the panel. Owns the popover's open/anchor state and
 * the pop-out wiring to the advanced `VariableManager`.
 *
 * Anchor math is the SAME beside-the-panel + on-screen clamp the manager
 * pop-out uses (`anchorBesideTrigger` → `clampAnchorToViewport`): the popover
 * sits just outside the enclosing `<aside>`, aligned to the trigger's top, and
 * never escapes the viewport.
 */
export function VariablesAssetEntry() {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const { toggle } = useVariableManagerVisibility();

  function openPopover(triggerEl: HTMLElement) {
    setAnchor(
      clampAnchorToViewport(anchorBesideTrigger(triggerEl), {
        width: window.innerWidth,
        height: window.innerHeight,
      }),
    );
  }

  // ⤢ pop-out — open the advanced manager beside the panel AND dismiss the
  // popover so the two surfaces never overlap.
  function handlePopOut() {
    toggle(triggerRef);
    setAnchor(null);
  }

  return (
    <div className="px-2">
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => openPopover(e.currentTarget)}
        className="flex items-center gap-1.5 w-full text-left h-7 px-2 rounded-md cursor-pointer transition-colors text-[11px] text-foreground hover:bg-foreground/4"
      >
        <span className="shrink-0 text-foreground-muted">
          <Boxes size={12} />
        </span>
        <span className="truncate">Variables</span>
      </button>

      {anchor && (
        <VariablesPopover
          anchor={anchor}
          onClose={() => setAnchor(null)}
          onPopOut={handlePopOut}
        />
      )}
    </div>
  );
}
