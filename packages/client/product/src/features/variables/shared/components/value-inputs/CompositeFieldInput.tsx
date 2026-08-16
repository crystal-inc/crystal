import { useId } from 'react';
import type { TokenCompositeField } from '@repo/engine/tokens';
import { asPureReference } from '@repo/engine/variables';
import { rgbaToCss, cssToRgba, rgbaToHex, BLACK } from '@repo/paint';
import { ReferenceInput } from '@/features/editor/ui/values/ReferenceInput';
import {
  VariableInput,
  VariableSelect,
} from '@/features/editor/ui/values/VariableInput';
import {
  compositeFieldControl,
  compositeFieldLabel,
  defaultCompositeFieldSource,
} from '../../domain/tokenAuthoring';

const fieldClass = 'flex-1 min-w-0';

interface CompositeFieldInputProps {
  field: TokenCompositeField;
  /** The authored source for this part, or `''` when the part is absent. */
  source: string;
  /** Commit the part. `''` means "not set" — an optional part is then removed. */
  onChange: (source: string) => void;
  /** Label column width, so a group of fields lines up. */
  labelWidth?: string;
}

/**
 * ONE composite field, authored the way the registry says its Token type is.
 *
 * The control, its options and its fallback all come from the field's schema —
 * so Typography's `fontSize` gets the font-size autocomplete rather than a
 * generic dimension one, Box Shadow's `blendMode` gets the blend-mode list, and
 * a field the registry adds is authorable with no change here.
 */
export function CompositeFieldInput({
  field,
  source,
  onChange,
  labelWidth = 'w-24',
}: CompositeFieldInputProps) {
  const id = useId();
  const control = compositeFieldControl(field);
  const referencePath = asPureReference(source);

  return (
    <div className='flex items-center gap-2'>
      <label
        htmlFor={id}
        className={`text-caption text-[var(--foreground-muted)] ${labelWidth} shrink-0`}
      >
        {compositeFieldLabel(field.key)}
      </label>
      <ReferenceInput
        referencePath={referencePath}
        expectedType={field.type}
        onSetReference={(path) => onChange(`{${path}}`)}
        onClearReference={() =>
          onChange(defaultCompositeFieldSource(field, control))
        }
      >
        {control.kind === 'select' ? (
          <VariableSelect
            id={id}
            className={fieldClass}
            value={source}
            onChange={(event) => onChange(event.target.value)}
          >
            {/* An optional enumerated field must be able to say "not set":
             *  without this a select would author a value the designer never
             *  chose, which is exactly the phantom part §9 forbids. */}
            {field.required ? null : <option value=''>—</option>}
            {control.options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </VariableSelect>
        ) : control.kind === 'color' ? (
          <ColorFieldInput id={id} source={source} onChange={onChange} />
        ) : control.kind === 'toggle' ? (
          <input
            id={id}
            type='checkbox'
            className='accent-[var(--foreground)]'
            checked={source === 'true'}
            onChange={(event) =>
              onChange(event.target.checked ? 'true' : 'false')
            }
          />
        ) : (
          <VariableInput
            id={id}
            className={fieldClass}
            {...(control.kind === 'number' ? { inputMode: 'decimal' as const } : {})}
            value={source}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </ReferenceInput>
    </div>
  );
}

function ColorFieldInput({
  id,
  source,
  onChange,
}: {
  id: string;
  source: string;
  onChange: (source: string) => void;
}) {
  const rgba = cssToRgba(source) ?? BLACK;

  return (
    <div className='flex items-center gap-1.5 flex-1 min-w-0'>
      <span
        aria-hidden='true'
        className='w-5 h-5 rounded border border-[var(--panel-separator)] shrink-0'
        style={{ backgroundColor: rgbaToCss(rgba) }}
      />
      <VariableInput
        id={id}
        className={fieldClass}
        value={rgbaToHex(rgba)}
        onChange={(event) => {
          const parsed = cssToRgba(event.target.value);
          if (parsed) onChange(rgbaToHex(parsed));
        }}
      />
    </div>
  );
}
