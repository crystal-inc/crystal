import { useComponentSection } from '../hooks/useComponentSection';
import { useSelectionActions } from '@/features/editor/core/hooks';
import { Select } from '@repo/ui-kit/inputs/Select';
import { Properties } from '../index';

export function ComponentSection({ nodeId }: { nodeId: string }) {
  const data = useComponentSection(nodeId);
  const { select } = useSelectionActions();

  if (!data) return null;

  if (data.type === 'instance') {
    return (
      <Properties.Section label={data.componentName}>
        <Properties.Stack gap="1">
          {data.axes.length > 0 ? (
            // Grouped per-axis dropdowns — one Select per VARIANT axis.
            data.axes.map((axis) => (
              <Select
                key={axis.def.id}
                aria-label={axis.def.name}
                value={axis.value}
                onChange={(value) => data.setAxis(axis.def.id, value)}
                options={axis.options}
                className="w-full"
              />
            ))
          ) : (
            // Opaque / imported set (no derivable axes) → flat variant selector.
            data.variants.length > 0 && (
              <Select
                aria-label="Variant"
                value={data.activeVariantId}
                onChange={data.switchVariant}
                options={data.variants.map((v) => ({ value: v.id, label: v.name }))}
                className="w-full"
              />
            )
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
