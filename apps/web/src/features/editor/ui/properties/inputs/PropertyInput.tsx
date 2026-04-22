import { useState, type ReactNode } from 'react';
import { Braces } from 'lucide-react';
import { Input } from '@repo/ui-kit/inputs/Input';
import type { BindingTarget } from '@repo/engine/variables';
import {
  useNodeBindings,
  getBindingForTarget,
  useDetachOnEdit,
  useBindingUnresolved,
} from '@/features/variables/shared/hooks';
import { applyVariableBinding, removeVariableBinding } from '@/features/editor/core/operations/variables';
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
  const bindings = useNodeBindings(nodeId ?? '');
  const detach = useDetachOnEdit(nodeId ?? '');
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  const hasBinding = !!(nodeId && target);
  const binding = hasBinding ? getBindingForTarget(bindings, target) : undefined;
  const unresolved = useBindingUnresolved(binding?.variablePath);

  function handleChange(v: number) {
    if (hasBinding) detach(target);
    onChange(v);
  }

  function openPicker(e: React.MouseEvent) {
    setAnchorRect((e.currentTarget as HTMLElement).getBoundingClientRect());
  }

  function handleBind(variablePath: string) {
    if (hasBinding) applyVariableBinding(nodeId, target, variablePath);
    setAnchorRect(null);
  }

  function handleDetach() {
    if (hasBinding) removeVariableBinding(nodeId, target);
    setAnchorRect(null);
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
              <span
                className="flex items-center gap-1"
                title={unresolved ? `{${binding.variablePath}} — unresolved` : undefined}
              >
                {unresolved && (
                  <span className="w-1.5 h-1.5 rounded-full bg-red-400 shrink-0" aria-hidden />
                )}
                <span
                  className={`px-1 py-0.5 rounded text-[9px] font-mono truncate ${
                    unresolved
                      ? 'bg-red-500/15 text-red-400 border border-red-400/40'
                      : 'bg-[var(--surface-hover)] text-[var(--foreground-muted)]'
                  }`}
                >
                  {`{${binding.variablePath}}`}
                </span>
              </span>
            </Input.Action>
          ) : hasBinding ? (
            <Input.HoverAction onClick={openPicker}>
              <Braces size={10} />
            </Input.HoverAction>
          ) : null}
          {suffix && <Input.Suffix>{suffix}</Input.Suffix>}
        </Input.Root>
      </Input.Provider>

      {anchorRect && hasBinding && (
        <VariablePicker
          target={target}
          anchorRect={anchorRect}
          currentBinding={binding?.variablePath}
          onBind={handleBind}
          onDetach={handleDetach}
          onClose={() => setAnchorRect(null)}
        />
      )}
    </>
  );
}
