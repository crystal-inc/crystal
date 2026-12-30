import { type ReactNode } from 'react';
import { Component, Eye, Minus, Replace, Type } from '@repo/ui-kit/icons';
import { PropertySelect } from '../components/PropertySelect';
import type { VariantAxis, VariantAxisId } from '@repo/engine/scene';
import { InlineNotice } from '@repo/ui-kit/feedback/InlineNotice';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { cn } from '@repo/ui-kit/utils/cn';
import type {
  ComponentPropertyDef,
  ComponentPropertyType,
} from '@repo/engine/nodes';
import type { ComponentProperties } from '../hooks/useComponentProperties';
import { Properties } from '../index';

const TYPE_ICON: Record<ComponentPropertyType, typeof Eye> = {
  boolean: Eye,
  text: Type,
  instanceSwap: Replace,
};

const INPUT_CLASS =
  'min-w-0 flex-1 border-none bg-transparent text-control text-foreground outline-none';

/** Ready to type over. One function, so that React calls it once per focus. */
function focusAndSelect(input: HTMLInputElement | null): void {
  input?.focus();
  input?.select();
}

/**
 * A text field committed on blur/Enter through `useDraftEditor` rather than on
 * every keystroke: N characters would otherwise be N undo entries.
 */
function DraftInput({
  ariaLabel,
  value,
  onCommit,
  onTakeFocus,
}: {
  ariaLabel: string;
  value: string;
  onCommit: (v: string) => void;
  /** Given while the field is to take focus by itself; called once it has. */
  onTakeFocus?: () => void;
}): ReactNode {
  const { bindings } = useDraftEditor<string>({ external: value, onCommit });
  return (
    <input
      aria-label={ariaLabel}
      {...bindings}
      ref={onTakeFocus && focusAndSelect}
      onFocus={onTakeFocus}
      className={INPUT_CLASS}
    />
  );
}

/** A line of a property's field, on the field's own surface. */
const LINE_CLASS = 'min-w-0 bg-transparent shadow-none';

/** What a property is: its value or its default. */
function ValueLine({ children }: { children: ReactNode }) {
  return (
    <InputRow
      className={cn(
        LINE_CLASS,
        // The line over it runs straight, from edge to edge of the field.
        'relative before:absolute before:inset-x-px before:top-0 before:h-px before:bg-[var(--panel-separator)]',
      )}
    >
      {children}
    </InputRow>
  );
}

/** The quiet word before a typed value: what the value is. */
function Caption({ children }: { children: string }) {
  return <span className='shrink-0 text-app-label-muted'>{children}</span>;
}

/**
 * One property as one field: its kind and (renamable) name, and under a thin
 * line what it is. Each has a line of its own, as side by side both would be
 * cut short. Remove sits in the gutter, as on a Fill row.
 */
function PropertyRow({
  icon: Icon,
  name,
  onTakeFocus,
  onRename,
  onRemove,
  children,
}: {
  icon: typeof Eye;
  name: string;
  /** Given while its name is to take focus; called once it has. */
  onTakeFocus?: () => void;
  onRename: (name: string) => void;
  onRemove: () => void;
  /** Its `ValueLine`, where it has one. */
  children?: ReactNode;
}) {
  return (
    <Properties.Field
      gutter={
        <IconButton
          icon={Minus}
          variant='compact'
          tooltip='Delete property'
          ariaLabel={`Delete ${name}`}
          onClick={onRemove}
        />
      }
    >
      <div
        className={cn(
          'flex min-w-0 flex-col rounded-md has-[[data-menu-side=bottom]]:rounded-b-none',
          FIELD_SURFACE_CLASS,
        )}
      >
        <InputRow className={LINE_CLASS}>
          <Icon size={14} className='shrink-0 text-app-label-muted' />
          <DraftInput
            ariaLabel={`${name} name`}
            value={name}
            onTakeFocus={onTakeFocus}
            onCommit={(next) => {
              const trimmed = next.trim();
              if (trimmed && trimmed !== name) onRename(trimmed);
            }}
          />
        </InputRow>
        {children}
      </div>
    </Properties.Field>
  );
}

/** What an instance starts with on a typed property. */
function DefaultValueLine({
  def,
  componentSets,
  onChange,
}: {
  def: ComponentPropertyDef;
  componentSets: readonly { id: string; name: string }[];
  onChange: (value: string | boolean) => void;
}) {
  const ariaLabel = `${def.name} default`;
  const text = typeof def.defaultValue === 'string' ? def.defaultValue : '';
  return (
    <ValueLine>
      {def.type === 'text' ? (
        <>
          <Caption>Default</Caption>
          <DraftInput ariaLabel={ariaLabel} value={text} onCommit={onChange} />
        </>
      ) : (
        <PropertySelect
          aria-label={ariaLabel}
          appearance='plain'
          leadingIcon='Default'
          className='min-w-0 flex-1 rounded-sm text-foreground focus-visible:-outline-offset-2'
          {...(def.type === 'boolean'
            ? {
                value: def.defaultValue === true ? 'true' : 'false',
                onChange: (value: string) => onChange(value === 'true'),
                options: [
                  { value: 'true', label: 'True' },
                  { value: 'false', label: 'False' },
                ],
              }
            : {
                value: text,
                onChange,
                options: componentSets.map(({ id, name }) => ({
                  value: id,
                  label: name,
                })),
              })}
        />
      )}
    </ValueLine>
  );
}

/** The variant being edited, and what it is on each variant property. */
export interface SelectedVariant {
  readonly id: string;
  readonly values: Readonly<Record<VariantAxisId, string>>;
  /** Another variant has every value this one has. */
  readonly sharesValues: boolean;
  readonly setValue: (axisId: VariantAxisId, value: string) => void;
}

/**
 * The selected variant's value: typed, new or known, or picked from those the
 * property already has.
 */
function VariantValueLine({
  axis,
  value,
  onChange,
}: {
  axis: VariantAxis;
  value: string;
  onChange: (value: string) => void;
}) {
  const change = (next: string) => {
    const trimmed = next.trim();
    if (trimmed && trimmed !== value) onChange(trimmed);
  };
  return (
    <ValueLine>
      <Caption>Value</Caption>
      <DraftInput
        ariaLabel={`${axis.name} value`}
        value={value}
        onCommit={change}
      />
      <PropertySelect
        aria-label={`${axis.name} value options`}
        appearance='plain'
        className='w-4 shrink-0 [&>span]:sr-only'
        value={value}
        options={axis.values.map((known) => ({ value: known, label: known }))}
        onChange={change}
      />
    </ValueLine>
  );
}

/**
 * The component's properties as Fill-style rows inside the Component section:
 * its variant properties, whose values belong to the variants, then the typed
 * ones (boolean, text and instance swap). They are created from the
 * section header's "+" (already named, so there is no form), renamed and
 * re-defaulted in place. Every write routes through `core/operations`
 * (`doc.atomic`), so each change is one undo step; delete CASCADES (strips
 * dangling refs + instance values) in the op layer.
 */
export function ComponentPropertiesEditor({
  properties: data,
  variantAxes,
  selectedVariant,
  focusDefId,
  onNameFocused,
}: {
  properties: ComponentProperties;
  variantAxes: readonly VariantAxis[];
  /** Absent while the set itself is selected. */
  selectedVariant?: SelectedVariant;
  /** The property just created: its name is focused for typing over, once. */
  focusDefId: string | null;
  onNameFocused: () => void;
}) {
  if (variantAxes.length === 0 && data.properties.length === 0) return null;

  return (
    <div className='flex flex-col gap-1'>
      <Properties.Label>Properties</Properties.Label>
      <Properties.Stack>
        {variantAxes.map((axis) => (
          <PropertyRow
            key={axis.id}
            icon={Component}
            name={axis.name}
            onTakeFocus={axis.id === focusDefId ? onNameFocused : undefined}
            onRename={(name) => void data.renameVariantAxis(axis.id, name)}
            onRemove={() => void data.removeVariantAxis(axis.id)}
          >
            {selectedVariant && (
              <VariantValueLine
                // Another variant's line starts fresh, never mid-typing.
                key={selectedVariant.id}
                axis={axis}
                value={selectedVariant.values[axis.id] ?? axis.defaultValue}
                onChange={(value) => selectedVariant.setValue(axis.id, value)}
              />
            )}
          </PropertyRow>
        ))}
        {selectedVariant?.sharesValues && (
          <InlineNotice
            appearance='plain'
            severity='info'
            className='text-caption text-app-label-muted'
          >
            Another variant has the same values, so instances can only pick one
            of them.
          </InlineNotice>
        )}
        {data.properties.map((def) => (
          <PropertyRow
            key={def.id}
            icon={TYPE_ICON[def.type]}
            name={def.name}
            onTakeFocus={def.id === focusDefId ? onNameFocused : undefined}
            onRename={(name) => data.editProperty(def.id, { name })}
            onRemove={() => data.removeProperty(def.id)}
          >
            <DefaultValueLine
              def={def}
              componentSets={data.componentSets}
              onChange={(defaultValue) =>
                data.editProperty(def.id, { defaultValue })
              }
            />
          </PropertyRow>
        ))}
      </Properties.Stack>
    </div>
  );
}
