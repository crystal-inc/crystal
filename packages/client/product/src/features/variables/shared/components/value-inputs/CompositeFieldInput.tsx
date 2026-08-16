import { useId, type ReactElement } from 'react';
import type { TokenCompositeField } from '@repo/engine/tokens';
import { asPureReference } from '@repo/engine/variables';
import { rgbaToCss, cssToRgba, rgbaToHex8, BLACK } from '@repo/paint';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { ReferenceInput } from '@/features/editor/ui/values/ReferenceInput';
import {
  VariableInput,
  VariableSelect,
} from '@/features/editor/ui/values/VariableInput';
import {
  compositeFieldControl,
  compositeFieldLabel,
  defaultCompositeFieldSource,
  type CompositeFieldControl,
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
        {renderControl({ control, field, id, source, onChange })}
      </ReferenceInput>
    </div>
  );
}

/**
 * The control itself, chosen EXHAUSTIVELY over the authoring vocabulary.
 *
 * A `switch` with no `default`, returning `ReactElement` rather than
 * `ReactNode`. Both halves are load-bearing: without the `default` a new
 * control kind falls through, and `ReactNode` ADMITS the `undefined` that
 * falling through produces — so annotating the narrower type is what turns a
 * silently-rendered text box into a compile error. The claim this file makes,
 * that a kind the registry adds is authorable here without a change, is only
 * true because adding one fails to compile until it is handled.
 */
function renderControl({
  control,
  field,
  id,
  source,
  onChange,
}: {
  control: CompositeFieldControl;
  field: TokenCompositeField;
  id: string;
  source: string;
  onChange: (source: string) => void;
}): ReactElement {
  switch (control.kind) {
    case 'select':
      return (
        <VariableSelect
          id={id}
          className={fieldClass}
          value={source}
          onChange={(event) => onChange(event.target.value)}
        >
          {/* An optional enumerated field must be able to say "not set":
           *  without this a select would author a value the designer never
           *  chose, and a part nobody filled in must not be persisted. */}
          {field.required ? null : <option value=''>—</option>}
          {control.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </VariableSelect>
      );

    case 'color':
      return <ColorFieldInput id={id} source={source} onChange={onChange} />;

    case 'toggle':
      return (
        <input
          id={id}
          type='checkbox'
          className='accent-[var(--foreground)]'
          checked={source === 'true'}
          onChange={(event) =>
            onChange(event.target.checked ? 'true' : 'false')
          }
        />
      );

    case 'number':
      return (
        <VariableInput
          id={id}
          className={fieldClass}
          inputMode='decimal'
          value={source}
          onChange={(event) => onChange(event.target.value)}
        />
      );

    case 'text':
      return (
        <VariableInput
          id={id}
          className={fieldClass}
          value={source}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
}

/**
 * A colour part, shown and written as EIGHT-digit hex.
 *
 * Alpha is part of the value: the registry's own Box Shadow default is
 * `#00000040`, and a six-digit round trip would both hide that from the author
 * and flatten every shadow to fully opaque the first time anyone edited its
 * colour.
 *
 * It holds a DRAFT while the field has focus, through the same `useDraftEditor`
 * every other structured input here uses. Normalizing on each keystroke instead
 * would make the field untypable: `#ff0000` parses after six characters, so the
 * control would rewrite itself to `#ff0000ff` and the alpha digits the author
 * was still typing would land after it. The draft commits on blur or Enter, and
 * a value that does not parse is KEPT so the typo can be fixed rather than
 * silently discarded.
 */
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
  const { error, bindings } = useDraftEditor<string, string>({
    external: rgbaToHex8(rgba),
    // Any CSS colour is accepted — named colours, `rgb()`, six-digit hex — and
    // normalized to eight-digit hex on the way out.
    parse: (input) => {
      const parsed = cssToRgba(input.trim());
      return parsed
        ? { ok: true, value: rgbaToHex8(parsed) }
        : { ok: false, error: 'Not a colour' };
    },
    onCommit: onChange,
  });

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
        aria-invalid={error !== null || undefined}
        title={error ?? undefined}
        {...bindings}
      />
    </div>
  );
}
