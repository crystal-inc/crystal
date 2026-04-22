import { type ReactNode } from 'react';
import { Braces } from 'lucide-react';
import { Input } from '@repo/ui-kit/inputs/Input';
import type { BindingTarget } from '@repo/engine/variables';
import {
  useDetachOnEdit,
  useVariableBindingTrigger,
} from '@/features/variables/shared/hooks';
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
}

export function PropertyInput({
  label, value, onChange, suffix, min, max, step, precision,
  readOnly, variant, className, nodeId, target,
}: PropertyInputProps) {
  const detach = useDetachOnEdit(nodeId ?? '');
  const { binding, anchorRect, openPicker, closePicker, bind, detach: detachBinding } =
    useVariableBindingTrigger(nodeId, target);

  const hasBinding = !!(nodeId && target);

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
      >
        <Input.Root variant={variant} className={className}>
          {label && <Input.DragLabel>{label}</Input.DragLabel>}
          <Input.Value />
          {hasBinding && binding ? (
            <Input.Action onClick={openPicker} className="max-w-[60px]">
              <VariableBindingPill path={binding.variablePath} />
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
          currentBinding={binding?.variablePath}
          onBind={bind}
          onDetach={detachBinding}
          onClose={closePicker}
        />
      )}
    </>
  );
}
