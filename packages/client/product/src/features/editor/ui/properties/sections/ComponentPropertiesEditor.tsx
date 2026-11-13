import { type ReactNode } from 'react';
import { Eye, Minus, Replace, Type } from '@repo/ui-kit/icons';
import { PropertySelect } from '../components/PropertySelect';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import type {
  ComponentPropertyDef,
  ComponentPropertyType,
} from '@repo/engine/nodes';
import { useComponentProperties } from '../hooks/useComponentProperties';
import { Properties } from '../index';

const TYPE_ICON: Record<ComponentPropertyType, typeof Eye> = {
  boolean: Eye,
  text: Type,
  instanceSwap: Replace,
};

const INPUT_CLASS =
  'min-w-0 flex-1 border-none bg-transparent text-control text-foreground outline-none';

/**
 * A text field committed on blur/Enter through `useDraftEditor` rather than on
 * every keystroke — N characters would otherwise be N undo entries.
 */
function DraftInput({
  ariaLabel,
  value,
  onCommit,
  autoFocus,
}: {
  ariaLabel: string;
  value: string;
  onCommit: (v: string) => void;
  autoFocus?: boolean;
}): ReactNode {
  const { bindings } = useDraftEditor<string>({ external: value, onCommit });
  return (
    <input
      aria-label={ariaLabel}
      {...bindings}
      autoFocus={autoFocus}
      onFocus={autoFocus ? (e) => e.currentTarget.select() : undefined}
      className={INPUT_CLASS}
    />
  );
}

/** The quiet "Default" caption a default-value control leads with. */
const DEFAULT_CAPTION = (
  <span className='shrink-0 text-control text-app-label-muted'>Default</span>
);

/**
 * One property in two lines: a field holding its kind and its (renamable)
 * name, and under it the default — full width, so neither is ever truncated.
 * Remove sits in the gutter, as on a Fill row.
 */
function PropertyRow({
  def,
  componentSets,
  focusName,
  onRename,
  onDefaultChange,
  onRemove,
}: {
  def: ComponentPropertyDef;
  componentSets: readonly { id: string; name: string }[];
  focusName: boolean;
  onRename: (name: string) => void;
  onDefaultChange: (value: string | boolean) => void;
  onRemove: () => void;
}) {
  const Icon = TYPE_ICON[def.type];
  return (
    <Properties.Field
      gutter={
        <IconButton
          icon={Minus}
          variant='compact'
          tooltip='Delete property'
          ariaLabel={`Delete ${def.name}`}
          onClick={onRemove}
        />
      }
    >
      <div className='flex min-w-0 flex-col gap-1'>
        <InputRow className='min-w-0'>
          <Icon size={14} className='shrink-0 text-app-label-muted' />
          <DraftInput
            ariaLabel={`${def.name} name`}
            value={def.name}
            autoFocus={focusName}
            onCommit={(next) => {
              const trimmed = next.trim();
              if (trimmed && trimmed !== def.name) onRename(trimmed);
            }}
          />
        </InputRow>
        {def.type === 'boolean' && (
          <PropertySelect
            aria-label={`${def.name} default`}
            leadingIcon={DEFAULT_CAPTION}
            value={def.defaultValue === true ? 'true' : 'false'}
            onChange={(v) => onDefaultChange(v === 'true')}
            options={[
              { value: 'true', label: 'True' },
              { value: 'false', label: 'False' },
            ]}
            className='w-full'
          />
        )}
        {def.type === 'text' && (
          <InputRow className='min-w-0'>
            {DEFAULT_CAPTION}
            <DraftInput
              ariaLabel={`${def.name} default`}
              value={
                typeof def.defaultValue === 'string' ? def.defaultValue : ''
              }
              onCommit={onDefaultChange}
            />
          </InputRow>
        )}
        {def.type === 'instanceSwap' && (
          <PropertySelect
            aria-label={`${def.name} default`}
            leadingIcon={DEFAULT_CAPTION}
            value={typeof def.defaultValue === 'string' ? def.defaultValue : ''}
            onChange={onDefaultChange}
            options={componentSets.map((s) => ({ value: s.id, label: s.name }))}
            className='w-full'
          />
        )}
      </div>
    </Properties.Field>
  );
}

/**
 * The component's typed properties — boolean, text and instance swap — as
 * Fill-style rows inside the Component section. They are created from the
 * section header's "+" (already named, so there is no form), renamed and
 * re-defaulted in place. Every write routes through `core/operations`
 * (`doc.atomic`), so each change is one undo step; delete CASCADES (strips
 * dangling refs + instance values) in the op layer.
 */
export function ComponentPropertiesEditor({
  setId,
  focusDefId,
}: {
  setId: string;
  /** The property just created — its name is focused for typing over. */
  focusDefId: string | null;
}) {
  const data = useComponentProperties(setId);
  if (!data || data.properties.length === 0) return null;

  return (
    <div className='flex flex-col gap-1'>
      <Properties.Label>Properties</Properties.Label>
      <Properties.Stack gap='2'>
        {data.properties.map((def) => (
          <PropertyRow
            key={def.id}
            def={def}
            componentSets={data.componentSets}
            focusName={def.id === focusDefId}
            onRename={(name) => data.editProperty(def.id, { name })}
            onDefaultChange={(defaultValue) =>
              data.editProperty(def.id, { defaultValue })
            }
            onRemove={() => data.removeProperty(def.id)}
          />
        ))}
      </Properties.Stack>
    </div>
  );
}
