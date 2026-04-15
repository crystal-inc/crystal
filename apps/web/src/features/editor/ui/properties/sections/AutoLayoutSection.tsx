import { ArrowDown, ArrowRight, Plus, Minus } from 'lucide-react';
import { useAutoLayout } from '../hooks/useAutoLayout';
import { Properties } from '../index';
import { ScrubInput } from '@repo/ui-kit/inputs/ScrubInput';
import type { PrimaryAxisAlign, CrossAxisAlign } from '@repo/engine/layout';

const PRIMARY_OPTIONS: PrimaryAxisAlign[] = ['min', 'center', 'max', 'space-between'];
const CROSS_OPTIONS: CrossAxisAlign[] = ['min', 'center', 'max'];

export function AutoLayoutSection({ nodeId }: { nodeId: string }) {
  const {
    hasAutoLayout, layout, addAutoLayout, removeAutoLayout,
    setMode, setPrimaryAxisAlign, setCrossAxisAlign, setGap,
    setPaddingTop, setPaddingRight, setPaddingBottom, setPaddingLeft,
  } = useAutoLayout(nodeId);

  if (!hasAutoLayout) {
    return (
      <Properties.Section label="Auto layout">
        <button
          type="button"
          onClick={addAutoLayout}
          className="flex items-center gap-1.5 w-full px-2 py-1.5 text-xs text-foreground-muted hover:text-foreground hover:bg-surface-hover rounded-md transition-colors cursor-pointer"
        >
          <Plus size={14} />
          Add auto layout
        </button>
      </Properties.Section>
    );
  }

  return (
    <Properties.Section
      label="Auto layout"
      action={
        <button
          type="button"
          onClick={removeAutoLayout}
          className="flex items-center justify-center w-5 h-5 rounded text-foreground-muted hover:text-foreground hover:bg-surface-hover transition-colors cursor-pointer"
          title="Remove auto layout"
        >
          <Minus size={12} />
        </button>
      }
    >
      {/* Direction + Gap */}
      <div className="flex gap-1">
        <button
          type="button"
          onClick={() => setMode('horizontal')}
          className={`flex items-center justify-center w-7 h-7 rounded-md transition-colors cursor-pointer ${
            layout!.mode === 'horizontal'
              ? 'bg-accent text-white'
              : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
          }`}
          title="Horizontal"
        >
          <ArrowRight size={14} />
        </button>
        <button
          type="button"
          onClick={() => setMode('vertical')}
          className={`flex items-center justify-center w-7 h-7 rounded-md transition-colors cursor-pointer ${
            layout!.mode === 'vertical'
              ? 'bg-accent text-white'
              : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
          }`}
          title="Vertical"
        >
          <ArrowDown size={14} />
        </button>
        <div className="flex-1">
          <ScrubInput label="Gap" value={layout!.gap} onChange={setGap} min={0} />
        </div>
      </div>

      {/* Alignment */}
      <Properties.Row label="Align">
        <div className="flex gap-1">
          {PRIMARY_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setPrimaryAxisAlign(opt)}
              className={`flex-1 px-1.5 py-1 text-[10px] rounded transition-colors cursor-pointer ${
                layout!.primaryAxisAlign === opt
                  ? 'bg-accent text-white'
                  : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
              }`}
              title={opt === 'space-between' ? 'Space between' : opt.charAt(0).toUpperCase() + opt.slice(1)}
            >
              {opt === 'space-between' ? 'SB' : opt[0]!.toUpperCase()}
            </button>
          ))}
        </div>
      </Properties.Row>

      <Properties.Row label="Cross">
        <div className="flex gap-1">
          {CROSS_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setCrossAxisAlign(opt)}
              className={`flex-1 px-1.5 py-1 text-[10px] rounded transition-colors cursor-pointer ${
                layout!.crossAxisAlign === opt
                  ? 'bg-accent text-white'
                  : 'text-foreground-muted hover:text-foreground hover:bg-surface-hover'
              }`}
              title={opt.charAt(0).toUpperCase() + opt.slice(1)}
            >
              {opt[0]!.toUpperCase()}
            </button>
          ))}
        </div>
      </Properties.Row>

      {/* Padding */}
      <Properties.Grid>
        <ScrubInput label="T" value={layout!.paddingTop} onChange={setPaddingTop} min={0} />
        <ScrubInput label="R" value={layout!.paddingRight} onChange={setPaddingRight} min={0} />
        <ScrubInput label="B" value={layout!.paddingBottom} onChange={setPaddingBottom} min={0} />
        <ScrubInput label="L" value={layout!.paddingLeft} onChange={setPaddingLeft} min={0} />
      </Properties.Grid>
    </Properties.Section>
  );
}
