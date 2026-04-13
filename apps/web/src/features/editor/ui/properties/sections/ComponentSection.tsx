import { useComponentSection } from '../hooks/useComponentSection';
import { useSelection } from '@/features/editor/core/hooks';
import { Properties } from '../index';

export function ComponentSection({ nodeId }: { nodeId: string }) {
  const data = useComponentSection(nodeId);
  const { select } = useSelection();

  if (!data) return null;

  if (data.type === 'instance') {
    return (
      <Properties.Section label={data.componentName}>
        <Properties.Stack gap="1">
          {data.variants.length > 0 && (
            <select
              className="w-full text-[11px] bg-surface border border-border rounded px-2 py-1 text-foreground"
              value={data.activeVariantId}
              onChange={(e) => data.switchVariant(e.target.value)}
            >
              {data.variants.map((v) => (
                <option key={v.id} value={v.id}>{v.name}</option>
              ))}
            </select>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              className="text-[11px] text-foreground-muted hover:text-foreground transition-colors"
              onClick={data.detach}
            >
              Detach Instance
            </button>
            {data.goToComponent && (
              <button
                type="button"
                className="text-[11px] text-foreground-muted hover:text-foreground transition-colors"
                onClick={() => select(data.goToComponent!)}
              >
                Go to Component
              </button>
            )}
          </div>
        </Properties.Stack>
      </Properties.Section>
    );
  }

  if (data.type === 'componentSet') {
    return (
      <Properties.Section label="Component Set">
        <Properties.Stack gap="1">
          {data.variants.map((v) => (
            <span key={v.id} className="text-[11px] text-foreground-muted">{v.name}</span>
          ))}
          <button
            type="button"
            className="text-[11px] text-foreground-muted hover:text-foreground transition-colors"
            onClick={data.addVariant}
          >
            + Add Variant
          </button>
        </Properties.Stack>
      </Properties.Section>
    );
  }

  // Component/variant
  if (!data.addVariant) return null;

  return (
    <Properties.Section label="Component">
      <Properties.Stack gap="1">
        <button
          type="button"
          className="text-[11px] text-foreground-muted hover:text-foreground transition-colors"
          onClick={data.addVariant}
        >
          + Add Variant
        </button>
      </Properties.Stack>
    </Properties.Section>
  );
}
