import { useComponentSection } from '../hooks/useComponentSection';
import {
  usePageActions,
  useSelectionActions,
} from '@/features/editor/core/hooks';
import { Select } from '@repo/ui-kit/inputs/Select';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { Button } from '@repo/ui-kit/buttons/Button';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { Properties } from '../index';
import { ComponentPropertiesEditor } from './ComponentPropertiesEditor';
import { nodeSceneTarget } from '@repo/engine/scene';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';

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
    <Properties.Row label={label}>
      <InputRow className='w-32'>
        <input
          {...bindings}
          aria-label={label}
          className='min-w-0 flex-1 border-none bg-transparent text-right text-label text-foreground outline-none'
        />
      </InputRow>
    </Properties.Row>
  );
}

export function ComponentSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const data = useComponentSection(selection);
  const { select } = useSelectionActions();
  const { setActivePage } = usePageActions();

  if (!data) return null;

  if (data.type === 'instance') {
    return (
      <Properties.Section label={data.componentName}>
        <Properties.Stack>
          {data.sourceOptions.length > 0 && (
            <PropertyDecisionBoundary
              availability={selection.property(
                PROPERTY_TARGET.instance.componentSetId,
              )}
            >
              <Select
                aria-label='Swap component'
                value={data.componentSetId}
                onChange={data.swapSource}
                options={data.sourceOptions}
                className='w-full'
              />
            </PropertyDecisionBoundary>
          )}
          {data.axes.length > 0
            ? // Grouped per-axis dropdowns — one Select per VARIANT axis.
              data.axes.map((axis) => (
                <PropertyDecisionBoundary
                  key={axis.def.id}
                  availability={selection.property(
                    PROPERTY_TARGET.instance.variantId,
                  )}
                >
                  <Select
                    aria-label={axis.def.name}
                    value={axis.value}
                    onChange={(value) => data.setAxis(axis.def.id, value)}
                    options={axis.options}
                    className='w-full'
                  />
                </PropertyDecisionBoundary>
              ))
            : // Opaque / imported set (no derivable axes) → flat variant selector.
              data.variants.length > 0 && (
                <PropertyDecisionBoundary
                  availability={selection.property(
                    PROPERTY_TARGET.instance.variantId,
                  )}
                >
                  <Select
                    aria-label='Variant'
                    value={data.variantId}
                    onChange={data.switchVariant}
                    options={data.variants.map((v) => ({
                      value: v.id,
                      label: v.name,
                    }))}
                    className='w-full'
                  />
                </PropertyDecisionBoundary>
              )}
          {/* Typed BOOLEAN properties → a toggle per prop, per-instance. */}
          {data.booleans.map((b) => (
            <PropertyDecisionBoundary
              key={b.def.id}
              availability={selection.property(
                PROPERTY_TARGET.componentProperties.value(b.def.id),
              )}
            >
              <Properties.Field>
                <Properties.Row label={b.def.name}>
                  <Toggle
                    aria-label={b.def.name}
                    checked={b.value}
                    onChange={(checked) => data.setBoolean(b.def.id, checked)}
                  />
                </Properties.Row>
              </Properties.Field>
            </PropertyDecisionBoundary>
          ))}
          {/* Typed TEXT properties → a text input per prop, per-instance (CP-D). */}
          {data.texts.map((t) => (
            <PropertyDecisionBoundary
              key={t.def.id}
              availability={selection.property(
                PROPERTY_TARGET.componentProperties.value(t.def.id),
              )}
            >
              <Properties.Field>
                <TextPropertyInput
                  label={t.def.name}
                  value={t.value}
                  onCommit={(next) => data.setText(t.def.id, next)}
                />
              </Properties.Field>
            </PropertyDecisionBoundary>
          ))}
          {/* Typed INSTANCE_SWAP properties → a component picker per prop
              (preferred targets first), per-instance. */}
          {data.swaps.map((s) => (
            <PropertyDecisionBoundary
              key={s.def.id}
              availability={selection.property(
                PROPERTY_TARGET.componentProperties.value(s.def.id),
              )}
            >
              <Properties.Field>
                <Properties.Row label={s.def.name}>
                  <Select
                    aria-label={s.def.name}
                    value={s.value}
                    onChange={(value) => data.setSwap(s.def.id, value)}
                    options={s.options}
                    className='w-32'
                  />
                </Properties.Row>
              </Properties.Field>
            </PropertyDecisionBoundary>
          ))}
          {/* "Apply instance-swap property" — on a NESTED instance being authored
              inside a component definition, bind its identity to a swap def. */}
          {(data.applySwapDefs.length > 0 || data.mainComponentRef) && (
            <Properties.Field>
              <Properties.Row label='Instance swap'>
                <Select
                  aria-label='Apply instance-swap property'
                  value={data.mainComponentRef ?? ''}
                  onChange={(value) =>
                    data.bindMainComponent(value === '' ? null : value)
                  }
                  options={[
                    { value: '', label: 'None' },
                    ...data.applySwapDefs.map((d) => ({
                      value: d.id,
                      label: d.name,
                    })),
                  ]}
                  className='w-32'
                />
              </Properties.Row>
            </Properties.Field>
          )}
          {/* Override actions moved under the three dots; navigation stays in
              the row, within reach. */}
          {data.goToComponent && (
            <div className='flex gap-1.5'>
              <Button
                variant='ghost'
                onClick={() => {
                  const source = data.goToComponent!;
                  setActivePage(source.pageId);
                  select(nodeSceneTarget(source.nodeId));
                }}
              >
                Go to Component
              </Button>
            </div>
          )}
        </Properties.Stack>
      </Properties.Section>
    );
  }

  if (data.type === 'componentSet') {
    return (
      <>
        <Properties.Section label='Component Set'>
          <Properties.Stack>
            {data.variants.map((v) => (
              <span key={v.id} className='text-label text-foreground-muted'>
                {v.name}
              </span>
            ))}
            <Button
              variant='ghost'
              className='justify-start'
              onClick={data.addVariant}
            >
              + Add Variant
            </Button>
            {!data.hasVariantProperties && (
              <Button
                variant='ghost'
                className='justify-start'
                onClick={() => void data.createVariantProperties()}
              >
                Create variant properties
              </Button>
            )}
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
      <Properties.Section label='Component Property'>
        <Properties.Stack>
          {showBoolean && (
            <Select
              aria-label='Apply boolean property'
              value={data.visibleRef ?? ''}
              onChange={(value) =>
                data.bindVisible(value === '' ? null : value)
              }
              options={[
                { value: '', label: 'None' },
                ...data.booleanDefs.map((d) => ({
                  value: d.id,
                  label: d.name,
                })),
              ]}
              className='w-full'
            />
          )}
          {showText && (
            <Select
              aria-label='Apply text property'
              value={data.charactersRef ?? ''}
              onChange={(value) =>
                data.bindCharacters(value === '' ? null : value)
              }
              options={[
                { value: '', label: 'None' },
                ...data.textDefs.map((d) => ({ value: d.id, label: d.name })),
              ]}
              className='w-full'
            />
          )}
        </Properties.Stack>
      </Properties.Section>
    );
  }

  // Component/variant
  if (!data.addVariant) return null;

  return (
    <Properties.Section label='Component'>
      <Properties.Stack>
        <Button
          variant='ghost'
          className='justify-start'
          onClick={data.addVariant}
        >
          + Add Variant
        </Button>
      </Properties.Stack>
    </Properties.Section>
  );
}
