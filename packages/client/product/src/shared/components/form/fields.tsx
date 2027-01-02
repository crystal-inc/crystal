import type { ReactNode } from 'react';
import { FIELD_SURFACE_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { Select, type SelectNode } from '@repo/ui-kit/inputs/Select';
import { cn } from '@repo/ui-kit/utils/cn';

/** The shape a form's field and its select share. */
const FIELD_SHAPE_CLASS = cn(
  FIELD_SURFACE_CLASS,
  'w-full min-w-0 rounded-[8px] px-3 text-body font-normal text-foreground outline-none placeholder:text-app-label-muted aria-invalid:ring-1 aria-invalid:ring-danger',
);

/** A one-line text field, raised like every other field and button. The caret is its focus. */
export const FORM_FIELD_CLASS = cn(
  FIELD_SHAPE_CLASS,
  'h-[30px] disabled:opacity-50',
);

/** What a dialog asks for: the inspector's field, taller, since here it is the one thing to fill in. */
export const DIALOG_FIELD_CLASS = cn(
  FIELD_SHAPE_CLASS,
  'h-9 px-2.5 disabled:opacity-50',
);

/** A field that takes several lines. */
export const FORM_TEXT_AREA_CLASS = cn(
  FIELD_SHAPE_CLASS,
  'min-h-[60px] py-[5px] leading-5 disabled:opacity-50',
);

/** A segmented control at a field's height and corners, the choices not taken in lighter text. */
const SEGMENTS_SHAPE_CLASS =
  'h-[30px] rounded-[8px] [&>button]:h-full [&>button[aria-pressed=false]:not(:hover)]:text-[var(--app-menu-fg)] [&>button[aria-pressed=true]]:rounded-[8px] [&>button:first-child]:rounded-l-[8px] [&>button:last-child]:rounded-r-[8px]';

/** A segmented control as one of the fields around it: their fill and edge too. */
export const FORM_SEGMENTS_CLASS = cn(
  SEGMENTS_SHAPE_CLASS,
  'bg-[var(--app-field-bg)] shadow-[var(--app-control-shadow)]',
);

/**
 * A segmented control on a dialog's card. It keeps its own well: a field's fill is the card's
 * colour, and the chosen segment would not show on it.
 */
export const DIALOG_SEGMENTS_CLASS = SEGMENTS_SHAPE_CLASS;

/** The name standing over a field. */
export const FORM_LABEL_CLASS =
  'text-label font-medium leading-4 text-app-menu';

/** A form's field under its name. The name is a label unless the field names itself. */
export function FormField({
  label,
  named = false,
  className,
  children,
}: {
  label: string;
  /** The field carries its own accessible name; the one over it is for the eye. */
  named?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const Frame = named ? 'div' : 'label';
  return (
    <Frame className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className={FORM_LABEL_CLASS} aria-hidden={named || undefined}>
        {label}
      </span>
      {children}
    </Frame>
  );
}

/** What stands in a field's place, under its name, when it cannot be changed here. */
export function ReadOnlyField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className='flex min-w-0 flex-col gap-1'>
      <span className={FORM_LABEL_CLASS}>{label}</span>
      <span className='flex h-[30px] items-center text-body'>{children}</span>
    </div>
  );
}

interface FormSelectProps<Value extends string> {
  label: string;
  value: Value;
  options: SelectNode[];
  disabled?: boolean;
  placeholder?: string;
  leadingIcon?: ReactNode;
  className?: string;
  onChange(value: NoInfer<Value>): void;
}

/** A form's choice of one value, without a name over it. */
export function FormSelect<Value extends string>({
  label,
  options,
  className,
  onChange,
  ...props
}: FormSelectProps<Value>) {
  return (
    <Select
      {...props}
      aria-label={label}
      options={options}
      // The options are the caller's own, so what comes back is one of its values.
      onChange={(value) => onChange(value as Value)}
      chevronSize={12}
      className={cn(
        FIELD_SHAPE_CLASS,
        'h-[30px] pr-8 focus-visible:ring-2 focus-visible:ring-foreground/30 aria-disabled:opacity-50',
        className,
      )}
    />
  );
}

/** A form's choice of one value under its name. */
export function SelectField<Value extends string>({
  className,
  ...props
}: FormSelectProps<Value>) {
  return (
    <FormField label={props.label} named className={className}>
      <FormSelect {...props} />
    </FormField>
  );
}
