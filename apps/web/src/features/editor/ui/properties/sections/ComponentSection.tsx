import { useComponentSection } from '../hooks/useComponentSection';
import { useSelectionActions } from '@/features/editor/core/hooks';
import { Select } from '@repo/ui-kit/inputs/Select';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { Properties } from '../index';
import { ComponentPropertiesEditor } from './ComponentPropertiesEditor';

/** Per-instance TEXT property input — draft + commit-on-Enter/blur (CP-D). */
function TextPropertyInput({
  label,
  value,
  onCommit,
}: {
  label: string;
  value: string;
  onCommit: (next: string) => void;
}) {
  const { bindings } = useDraftEditor<string>({ external: value, onCommit });
  return (
    <label className="flex items-center justify-between gap-2 text-[11px] text-foreground-muted">
      <span className="truncate">{label}</span>
      <input
        {...bindings}
        aria-label={label}
        className="w-32 rounded bg-[var(--panel-input-bg)] px-1.5 py-0.5 text-foreground outline-none"
      />
    </label>
  );
}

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
          {/* Typed BOOLEAN properties → a toggle per prop, per-instance. */}
          {data.booleans.map((b) => (
            <label
              key={b.def.id}
              className="flex items-center justify-between gap-2 text-[11px] text-foreground-muted"
            >
              <span className="truncate">{b.def.name}</span>
              <input
                type="checkbox"
                aria-label={b.def.name}
                checked={b.value}
                onChange={(e) => data.setBoolean(b.def.id, e.target.checked)}
              />
            </label>
          ))}
          {/* Typed TEXT properties → a text input per prop, per-instance (CP-D). */}
          {data.texts.map((t) => (
            <TextPropertyInput
              key={t.def.id}
              label={t.def.name}
              value={t.value}
              onCommit={(next) => data.setText(t.def.id, next)}
            />
          ))}
          {/* Typed INSTANCE_SWAP properties → a component picker per prop
              (preferred targets first), per-instance. */}
          {data.swaps.map((s) => (
            <label
              key={s.def.id}
              className="flex items-center justify-between gap-2 text-[11px] text-foreground-muted"
            >
              <span className="truncate">{s.def.name}</span>
              <Select
                aria-label={s.def.name}
                value={s.value}
                onChange={(value) => data.setSwap(s.def.id, value)}
                options={s.options}
                className="w-32"
              />
            </label>
          ))}
          {/* "Apply instance-swap property" — on a NESTED instance being authored
              inside a component definition, bind its identity to a swap def. */}
          {(data.applySwapDefs.length > 0 || data.mainComponentRef) && (
            <label className="flex items-center justify-between gap-2 text-[11px] text-foreground-muted">
              <span className="truncate">Instance swap</span>
              <Select
                aria-label="Apply instance-swap property"
                value={data.mainComponentRef ?? ''}
                onChange={(value) => data.bindMainComponent(value === '' ? null : value)}
                options={[
                  { value: '', label: 'None' },
                  ...data.applySwapDefs.map((d) => ({ value: d.id, label: d.name })),
                ]}
                className="w-32"
              />
            </label>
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
      <>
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
        <ComponentPropertiesEditor setId={data.setId} />
      </>
    );
  }

  if (data.type === 'child') {
    // Apply-to-layer: bind this child's visibility to a boolean property, and (on a
    // TEXT child) its content to a text property. Only shown when there's something
    // to bind (a def exists) or an existing binding to reveal.
    const showBoolean = data.booleanDefs.length > 0 || data.visibleRef !== null;
    const showText = data.textDefs.length > 0 || data.charactersRef !== null;
    if (!showBoolean && !showText) return null;
    return (
      <Properties.Section label="Component Property">
        <Properties.Stack gap="1">
          {showBoolean && (
            <Select
              aria-label="Apply boolean property"
              value={data.visibleRef ?? ''}
              onChange={(value) => data.bindVisible(value === '' ? null : value)}
              options={[
                { value: '', label: 'None' },
                ...data.booleanDefs.map((d) => ({ value: d.id, label: d.name })),
              ]}
              className="w-full"
            />
          )}
          {showText && (
            <Select
              aria-label="Apply text property"
              value={data.charactersRef ?? ''}
              onChange={(value) => data.bindCharacters(value === '' ? null : value)}
              options={[
                { value: '', label: 'None' },
                ...data.textDefs.map((d) => ({ value: d.id, label: d.name })),
              ]}
              className="w-full"
            />
          )}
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
