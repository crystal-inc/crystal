import { type ReactNode } from 'react';
import { Braces } from 'lucide-react';
import { Input } from '@repo/ui-kit/inputs/Input';
import { asPureReference, type BindingTarget } from '@repo/engine/variables';
import {
  useDetachOnEdit,
  useVariablePicker,
} from '@/features/editor/core/values/hooks';
import { VariableBindingPill } from '@/features/variables/shared/components/VariableBindingPill';
import { VariablePicker } from '@/features/variables/picker/components/VariablePicker';

interface PropertyInputProps {
  label?: ReactNode;
  value: number;
  onChange: (v: number) => void;
  suffix?: string;
  min?: number;
  max?: number;
  step?: number;
  precision?: number;
  readOnly?: boolean;
  variant?: 'default' | 'inline';
  className?: string;
  nodeId?: string;
  target?: BindingTarget;
  /** Multi-selection: render empty value with `"Mixed"` placeholder. */
  mixed?: boolean;
  /** Optional popover contents (e.g. per-node value list) shown when the input
   * is focused while `mixed` is true. Focus-transparent — never steals focus. */
  mixedDetails?: ReactNode;
  /** Accessible name for the input element — falls back to a string `label`
   * if present. Forwarded to `<Input.Value aria-label=…>` so DOM tests can
   * query via `getByLabelText`. (Camel-cased to match idiomatic React prop
   * APIs — `aria-*` on the wire, `ariaLabel` on the boundary.) */
  ariaLabel?: string;
}

export function PropertyInput({
  label, value, onChange, suffix, min, max, step, precision,
  readOnly, variant, className, nodeId, target, mixed, mixedDetails,
  ariaLabel,
}: PropertyInputProps) {
  const detach = useDetachOnEdit(nodeId ?? '');
  const { binding, anchorRect, openPicker, closePicker, bind, detach: detachBinding } =
    useVariablePicker(nodeId, target);

  const hasBinding = !!(nodeId && target);
  const boundPath = binding ? asPureReference(binding.source) : null;

  function handleChange(v: number) {
    if (hasBinding && target) detach(target);
    onChange(v);
  }

  return (
    <>
      <Input.Provider
        value={value}
        onChange={hasBinding ? handleChange : onChange}
        min={min}
        max={max}
        step={step}
        precision={precision}
        readOnly={readOnly}
        mixed={mixed}
        mixedDetails={mixedDetails}
      >
        <Input.Root variant={variant} className={className}>
          {label && <Input.DragLabel>{label}</Input.DragLabel>}
          <Input.Value aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)} />
          {hasBinding && boundPath !== null ? (
            <Input.Action onClick={openPicker} className="max-w-[60px]">
              <VariableBindingPill path={boundPath} />
            </Input.Action>
          ) : hasBinding ? (
            <Input.HoverAction onClick={openPicker}>
              <Braces size={10} />
            </Input.HoverAction>
          ) : null}
          {suffix && <Input.Suffix>{suffix}</Input.Suffix>}
        </Input.Root>
      </Input.Provider>

      {anchorRect && hasBinding && target && (
        <VariablePicker
          target={target}
          anchorRect={anchorRect}
          currentBinding={boundPath ?? undefined}
          onBind={bind}
          onDetach={detachBinding}
          onClose={closePicker}
        />
      )}
    </>
  );
}
