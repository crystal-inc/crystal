import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useComponentSection } from '../hooks/useComponentSection';
import {
  usePageActions,
  useSelectionActions,
} from '@/features/editor/core/hooks';
import { PropertySelect } from '../components/PropertySelect';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { Toggle } from '@repo/ui-kit/inputs/Toggle';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import { ArrowRight, Component, Plus } from '@repo/ui-kit/icons';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { useState } from 'react';
import { hasComponent } from '@repo/engine/nodes';
import { devTrace } from '@repo/shared';
import { cn } from '@repo/ui-kit/utils/cn';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { Properties } from '../index';
import {
  ComponentPropertiesEditor,
  type SelectedVariant,
} from './ComponentPropertiesEditor';
import type { ComponentPropertyType } from '@repo/engine/nodes';
import { useComponentProperties } from '../hooks/useComponentProperties';
import { nodeSceneTarget, type VariantAxis } from '@repo/engine/scene';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';
import { PropertyDecisionBoundary } from '../PropertyDecisionBoundary';
import { PROPERTY_TARGET } from '../propertyTargets';

/**
 * A labelled instance control: the name in a fixed column, the control filling
 * the rest, so a long property name truncates instead of squeezing the field.
 */
function InstanceRow({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className='flex min-w-0 items-center gap-2'>
      <OverflowFadeText
        title={label}
        className='w-[72px] shrink-0 text-control text-foreground-secondary'
      >
        {label}
      </OverflowFadeText>
      <div className='min-w-0 flex-1'>{children}</div>
    </div>
  );
}

/** Per-instance TEXT property: draft + commit-on-Enter/blur (CP-D). */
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
    <InstanceRow label={label}>
      <InputRow className='min-w-0'>
        <input
          {...bindings}
          aria-label={label}
          className='min-w-0 flex-1 border-none bg-transparent text-control text-foreground outline-none'
        />
      </InputRow>
    </InstanceRow>
  );
}

/**
 * Per-instance BOOLEAN property: the same small check as Clip content, in the
 * labelled row the other instance controls use, so it starts where they do.
 */
function BooleanPropertyCheck({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <InstanceRow label={label}>
      <div className='flex h-control items-center'>
        <Toggle aria-label={label} checked={checked} onChange={onChange} />
      </div>
    </InstanceRow>
  );
}

/**
 * A component's variants as rows, the selected one marked, each a click away.
 * One list for both sides of a component: the set and any of its variants.
 */
function VariantList({
  variants,
  currentId,
  onSelect,
}: {
  variants: readonly { id: string; name: string }[];
  currentId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <ul aria-label='Variants' className='flex flex-col gap-0.5'>
      {variants.map((variant) => {
        const current = variant.id === currentId;
        return (
          <li key={variant.id}>
            <button
              type='button'
              aria-current={current || undefined}
              onClick={() => onSelect(variant.id)}
              className={cn(
                'flex h-control w-full min-w-0 items-center gap-1.5 rounded-md px-2 text-left text-control transition-colors',
                current
                  ? 'bg-[var(--panel-well-bg)] text-foreground'
                  : 'text-foreground-secondary hover:bg-surface-hover hover:text-foreground',
              )}
            >
              <Component
                size={14}
                className='shrink-0 text-component'
                fill={current ? 'currentColor' : 'none'}
              />
              <OverflowFadeText>{variant.name}</OverflowFadeText>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The "+" on the Component section header: everything a component can grow;
 * another variant, or a typed property of each kind.
 */
function ComponentAddMenu({
  canAddInstanceSwap,
  onAddVariant,
  onAddVariantProperty,
  onAddProperty,
}: {
  canAddInstanceSwap: boolean;
  onAddVariant: () => void;
  onAddVariantProperty: () => void;
  onAddProperty: (type: ComponentPropertyType) => void;
}) {
  return (
    <ContextMenu>
      <ContextMenu.ButtonTrigger
        label='Add to component'
        className={SECTION_HEADER_ACTION_CLASS}
      >
        <Plus size={14} />
      </ContextMenu.ButtonTrigger>
      <ContextMenu.Content>
        <ContextMenu.Item onSelect={onAddVariant}>Variant</ContextMenu.Item>
        <ContextMenu.Separator />
        <ContextMenu.Item onSelect={onAddVariantProperty}>
          Variant property
        </ContextMenu.Item>
        <ContextMenu.Item onSelect={() => onAddProperty('boolean')}>
          Boolean property
        </ContextMenu.Item>
        <ContextMenu.Item onSelect={() => onAddProperty('text')}>
          Text property
        </ContextMenu.Item>
        <ContextMenu.Item
          onSelect={() => onAddProperty('instanceSwap')}
          disabled={!canAddInstanceSwap}
        >
          Instance swap property
        </ContextMenu.Item>
      </ContextMenu.Content>
    </ContextMenu>
  );
}

/** The first `Property N` the set does not already use. */
function nextPropertyName(taken: readonly { name: string }[]): string {
  const names = new Set(taken.map(({ name }) => name));
  let n = 1;
  while (names.has(`Property ${n}`)) n += 1;
  return `Property ${n}`;
}

/**
 * The one Component section of a component, whether the set or one of its
 * variants is selected: its variants, then its properties, all grown from the
 * header's "+". A property is created already named, like a Fill is added
 * already coloured, with its name focused for typing over.
 */
function ComponentAuthoringSection({
  setId,
  variants,
  onSelectVariant,
  onAddVariant,
  variantAxes,
  selectedVariant,
  footer,
}: {
  setId: string;
  variants: readonly { id: string; name: string }[];
  onSelectVariant: (id: string) => void;
  onAddVariant: () => void;
  variantAxes: readonly VariantAxis[];
  /** Absent while the set itself is selected. */
  selectedVariant?: SelectedVariant;
  footer?: React.ReactNode;
}) {
  const properties = useComponentProperties(setId);
  const [focusDefId, setFocusDefId] = useState<string | null>(null);
  const swapTarget = properties?.componentSets[0];

  const nextName = () =>
    nextPropertyName([...variantAxes, ...(properties?.properties ?? [])]);
  const addVariantProperty = async () => {
    const result = await properties?.addVariantAxis(nextName());
    if (result?.ok && result.data) setFocusDefId(result.data.axisId);
  };
  const addProperty = async (type: ComponentPropertyType) => {
    if (!properties) return;
    const name = nextName();
    const result =
      type === 'boolean'
        ? await properties.addBoolean(name, true)
        : type === 'text'
          ? await properties.addText(name, '')
          : swapTarget
            ? await properties.addInstanceSwap(name, swapTarget.id)
            : null;
    if (result?.ok && result.data) setFocusDefId(result.data.defId);
  };

  return (
    <Properties.Section
      label='Component'
      action={
        <ComponentAddMenu
          canAddInstanceSwap={swapTarget !== undefined}
          onAddVariant={onAddVariant}
          onAddVariantProperty={() => void addVariantProperty()}
          onAddProperty={(type) => void addProperty(type)}
        />
      }
    >
      <Properties.Stack>
        <div className='flex flex-col gap-1'>
          <Properties.Label>Variants</Properties.Label>
          <VariantList
            variants={variants}
            currentId={selectedVariant?.id ?? null}
            onSelect={onSelectVariant}
          />
          {footer}
        </div>
        {properties && (
          <ComponentPropertiesEditor
            properties={properties}
            variantAxes={variantAxes}
            selectedVariant={selectedVariant}
            focusDefId={focusDefId}
            onNameFocused={() => setFocusDefId(null)}
          />
        )}
      </Properties.Stack>
    </Properties.Section>
  );
}

export function ComponentSection({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const data = useComponentSection(selection);
  devTrace('properties-panel.component-section-render', () => {
    const target = selection.targets[0];
    return {
      targets: selection.targets.length,
      nodeId: target?.target.kind === 'node' ? target.target.nodeId : null,
      isVariant: target ? hasComponent(target.node, 'componentVariant') : false,
      isSet: target ? hasComponent(target.node, 'componentSet') : false,
      result: data?.type ?? null,
      showsAuthoring:
        data?.type === 'componentSet' ||
        (data?.type === 'component' && data.parentSetId !== null),
    };
  });
  const { select } = useSelectionActions();
  const { showPage } = usePageActions();

  if (!data) return null;

  if (data.type === 'instance') {
    const goToComponent = data.goToComponent;
    return (
      <Properties.Section
        label='Component'
        action={
          goToComponent ? (
            <Tooltip label='Go to Component' size='compact'>
              <button
                type='button'
                aria-label='Go to Component'
                className={SECTION_HEADER_ACTION_CLASS}
                onClick={() => {
                  showPage(goToComponent.pageId, () =>
                    select(nodeSceneTarget(goToComponent.nodeId)),
                  );
                }}
              >
                <ArrowRight size={14} />
              </button>
            </Tooltip>
          ) : undefined
        }
      >
        <Properties.Stack>
          {data.sourceOptions.length > 0 && (
            <PropertyDecisionBoundary
              availability={selection.property(
                PROPERTY_TARGET.instance.componentSetId,
              )}
            >
              <PropertySelect
                aria-label='Swap component'
                leadingIcon={<Component size={14} className='text-component' />}
                value={data.componentSetId}
                onChange={data.swapSource}
                options={data.sourceOptions}
                className='w-full'
              />
            </PropertyDecisionBoundary>
          )}
          {data.axes.length > 0
            ? // One labelled Select per VARIANT axis.
              data.axes.map((axis) => (
                <PropertyDecisionBoundary
                  key={axis.def.id}
                  availability={selection.property(
                    PROPERTY_TARGET.instance.variantId,
                  )}
                >
                  <InstanceRow label={axis.def.name}>
                    <PropertySelect
                      aria-label={axis.def.name}
                      value={axis.value}
                      onChange={(value) => data.setAxis(axis.def.id, value)}
                      options={axis.options}
                      className='w-full'
                    />
                  </InstanceRow>
                </PropertyDecisionBoundary>
              ))
            : // Opaque / imported set (no derivable axes) → flat variant selector.
              data.variants.length > 0 && (
                <PropertyDecisionBoundary
                  availability={selection.property(
                    PROPERTY_TARGET.instance.variantId,
                  )}
                >
                  <InstanceRow label='Variant'>
                    <PropertySelect
                      aria-label='Variant'
                      value={data.variantId}
                      onChange={data.switchVariant}
                      options={data.variants.map((v) => ({
                        value: v.id,
                        label: v.name,
                      }))}
                      className='w-full'
                    />
                  </InstanceRow>
                </PropertyDecisionBoundary>
              )}
          {/* Typed TEXT properties → a text field per prop, per-instance. */}
          {data.texts.map((t) => (
            <PropertyDecisionBoundary
              key={t.def.id}
              availability={selection.property(
                PROPERTY_TARGET.componentProperties.value(t.def.id),
              )}
            >
              <TextPropertyInput
                label={t.def.name}
                value={t.value}
                onCommit={(next) => data.setText(t.def.id, next)}
              />
            </PropertyDecisionBoundary>
          ))}
          {/* Typed INSTANCE_SWAP properties → a component picker per prop. */}
          {data.swaps.map((s) => (
            <PropertyDecisionBoundary
              key={s.def.id}
              availability={selection.property(
                PROPERTY_TARGET.componentProperties.value(s.def.id),
              )}
            >
              <InstanceRow label={s.def.name}>
                <PropertySelect
                  aria-label={s.def.name}
                  value={s.value}
                  onChange={(value) => data.setSwap(s.def.id, value)}
                  options={s.options}
                  className='w-full'
                />
              </InstanceRow>
            </PropertyDecisionBoundary>
          ))}
          {/* "Apply instance-swap property": on a NESTED instance being
              authored inside a component definition. */}
          {(data.applySwapDefs.length > 0 || data.mainComponentRef) && (
            <InstanceRow label='Instance swap'>
              <PropertySelect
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
                className='w-full'
              />
            </InstanceRow>
          )}
          {/* Typed BOOLEAN properties → a check per prop, like Clip content. */}
          {data.booleans.map((b) => (
            <PropertyDecisionBoundary
              key={b.def.id}
              availability={selection.property(
                PROPERTY_TARGET.componentProperties.value(b.def.id),
              )}
            >
              <BooleanPropertyCheck
                label={b.def.name}
                checked={b.value}
                onChange={(checked) => data.setBoolean(b.def.id, checked)}
              />
            </PropertyDecisionBoundary>
          ))}
        </Properties.Stack>
      </Properties.Section>
    );
  }

  if (data.type === 'componentSet') {
    return (
      <ComponentAuthoringSection
        setId={data.setId}
        variants={data.variants}
        onSelectVariant={(id) => select(nodeSceneTarget(id))}
        onAddVariant={data.addVariant}
        variantAxes={data.variantAxes}
        footer={
          data.variantAxes.length === 0 && (
            <button
              type='button'
              onClick={() => void data.createVariantProperties()}
              className='self-start px-2 text-caption text-app-label-muted transition-colors hover:text-foreground'
            >
              Create variant properties
            </button>
          )
        }
      />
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
            <PropertySelect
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
            <PropertySelect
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

  // A variant names its set unambiguously, so it shows, and edits, the same
  // Component section the set does; only the set itself is reached via layers.
  if (!data.addVariant || !data.parentSetId) return null;

  return (
    <ComponentAuthoringSection
      setId={data.parentSetId}
      variants={data.variants}
      onSelectVariant={(id) => select(nodeSceneTarget(id))}
      onAddVariant={data.addVariant}
      variantAxes={data.variantAxes}
      selectedVariant={{
        id: data.variantId,
        values: data.values,
        sharesValues: data.sharesValues,
        setValue: (axisId, value) => void data.setValue(axisId, value),
      }}
    />
  );
}
