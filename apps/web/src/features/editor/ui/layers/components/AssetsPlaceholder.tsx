import { useRef, useState } from 'react';
import { Braces } from 'lucide-react';
import { VariableManager } from '@/features/variables/manager/components/VariableManager';

/** Assets tab content — entry point for Variables manager. */
export function LayersAssetsPlaceholder() {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | undefined>();

  function handleOpen() {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    setAnchor({ x: rect.right + 8, y: rect.top });
  }

  return (
    <>
      <div className="px-3 py-2">
        <button
          ref={buttonRef}
          type="button"
          onClick={handleOpen}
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
