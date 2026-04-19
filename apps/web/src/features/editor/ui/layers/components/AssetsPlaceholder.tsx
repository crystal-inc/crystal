import { useState } from 'react';
import { Braces } from 'lucide-react';
import { VariableManager } from '@/features/variables/manager/components/VariableManager';

/** Assets tab content — entry point for Variables manager. */
export function LayersAssetsPlaceholder() {
  const [anchor, setAnchor] = useState<{ x: number; y: number } | undefined>();

  return (
    <>
      <div className="px-3 py-2">
        <button
          type="button"
          onClick={(e) => setAnchor({ x: e.clientX, y: e.clientY })}
          className="flex items-center gap-2 w-full px-2 py-1.5 rounded-md text-left text-xs text-foreground-muted hover:text-foreground hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
        >
          <Braces size={14} />
          <span>Variables</span>
        </button>
      </div>
      <VariableManager
        open={!!anchor}
        onClose={() => setAnchor(undefined)}
        anchor={anchor}
      />
    </>
  );
}
