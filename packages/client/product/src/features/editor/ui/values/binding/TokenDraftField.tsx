import { useRef, type ReactNode } from 'react';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import type { BindingTarget, TokenValue } from '@repo/engine/tokens';
import { BoundTokenPill } from './BoundTokenPill';
import { FieldTokenMenu } from './FieldTokenMenu';
import { FieldTokenOverlays } from './FieldTokenOverlays';
import { FieldTokenTrigger } from './FieldTokenTrigger';
import { useFieldTokenBinding } from './useFieldTokenBinding';

interface TokenDraftFieldProps {
  readonly nodeId: string | undefined;
  readonly target: BindingTarget | undefined;
  readonly fieldLabel: string;
  /** The field's own label element; the Token trigger sits just right of it. */
  readonly label: ReactNode;
  readonly currentValue: TokenValue | null;
  readonly copyText: string | null;
  /** The field's `<input>`; it must add `inputClassName` to its classes. */
  readonly renderInput: (inputClassName: string) => ReactNode;
}

/**
 * A draft-editor field (its own `<input>`, outside `Input`) with the stage-2
 * binding surfaces: a hover-revealed trigger just right of the label, the bound
 * pill over the idle value, right-click menu, picker and create editor. Line
 * height, letter spacing and the layout min/max limits share it.
 */
export function TokenDraftField({
  nodeId,
  target,
  fieldLabel,
  label,
  currentValue,
  copyText,
  renderInput,
}: TokenDraftFieldProps) {
  const field = useFieldTokenBinding({ nodeId, target, currentValue });
  const rowRef = useRef<HTMLDivElement>(null);
  const anchor = () => rowRef.current?.getBoundingClientRect() ?? new DOMRect();

  if (!nodeId || !target) {
    return (
      <InputRow className='group'>
        {label}
        {renderInput('')}
      </InputRow>
    );
  }

  const pill =
    field.boundPath !== null && !field.fromComposite ? field.boundPath : null;
  return (
    <>
      <FieldTokenMenu
        onBind={() => field.openPicker(anchor())}
        onCreate={
          field.createFromValue ? () => field.createFromValue?.(anchor()) : null
        }
        copyText={copyText}
      >
        <div ref={rowRef}>
          <InputRow className='group group/field'>
            {label}
            <div className='relative flex min-w-0 flex-1 items-center'>
              {pill === null ? (
                <FieldTokenTrigger
                  binding={field}
                  triggerRef={field.triggerRef}
                  fieldLabel={fieldLabel}
                  pinned={field.boundPath !== null}
                  anchor={anchor}
                />
              ) : null}
              {renderInput(
                pill === null ? 'peer' : 'peer opacity-0 focus:opacity-100',
              )}
              {pill === null ? null : (
                <span className='pointer-events-none absolute inset-0 flex items-center justify-end peer-focus:invisible [&>*]:pointer-events-auto'>
                  <BoundTokenPill
                    path={pill}
                    openLabel={`Token binding: ${fieldLabel}`}
                    openValue={pill}
                    openRef={field.triggerRef}
                    detachLabel={`Detach token from ${fieldLabel}`}
                    onOpen={field.openPicker}
                    onDetach={field.detach}
                  />
                </span>
              )}
            </div>
          </InputRow>
        </div>
      </FieldTokenMenu>
      <FieldTokenOverlays
        binding={field}
        accepts={{ kind: 'binding', target }}
        sceneTarget={{ kind: 'node', nodeId }}
        currentSource={field.binding?.source}
        onSourceCommit={field.setSource}
      />
    </>
  );
}
