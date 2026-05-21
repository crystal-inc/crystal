import { useRef } from 'react';
import { Braces } from 'lucide-react';
import { useVariableManagerVisibility } from '@/features/variables/manager/hooks/useVariableManagerVisibility';

/** Assets tab content — toggle button for Variables manager. */
export function LayersAssetsPlaceholder() {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { toggle } = useVariableManagerVisibility();

  return (
    <div className="px-3 py-2">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => toggle(buttonRef)}
        className="flex items-center gap-2 w-full px-2 py-1.5 rounded-md text-left text-[11px] text-foreground-muted hover:text-foreground hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
      >
        <Braces size={14} />
        <span>Variables</span>
      </button>
    </div>
  );
}
