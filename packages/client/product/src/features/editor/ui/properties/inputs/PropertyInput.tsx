import { useId, useState, type ReactNode } from 'react';
import { Input } from '@repo/ui-kit/inputs/Input';
import { cn } from '@repo/ui-kit/utils/cn';
import { resizeCursorValue } from '@repo/renderer/cursors';
import { bindingTargetKey, type BindingTarget } from '@repo/engine/tokens';
import type { SceneTarget } from '@repo/engine/scene';
import { useOwnedLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import {
  createTokenTypeForTarget,
  numberTokenValue,
} from '@/features/editor/core/values/binding';
import { formatFieldNumber } from '@/features/editor/core/values/resolve/format';
import { BoundTokenPill } from '@/features/editor/ui/values/binding/BoundTokenPill';
import { FieldTokenMenu } from '@/features/editor/ui/values/binding/FieldTokenMenu';
import { FieldTokenOverlays } from '@/features/editor/ui/values/binding/FieldTokenOverlays';
import { FieldTokenTrigger } from '@/features/editor/ui/values/binding/FieldTokenTrigger';
import { IdleValueCell } from '@/features/editor/ui/values/binding/IdleValueCell';
import { useFieldTokenBinding } from '@/features/editor/ui/values/binding/useFieldTokenBinding';
import { SourceablePropertyInput } from '@/features/editor/ui/values/SourceablePropertyInput';
import type { NumberEditBinding } from './NumberEditBinding';
import { propertyScrubSnapStep } from './propertyScrubSnapStep';

const PROPERTY_RESIZE_CURSOR = resizeCursorValue(0);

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
  sceneTarget?: SceneTarget;
  target?: BindingTarget;
  /** Hide the add-token shortcut, but keep existing bindings manageable. */
  showUnboundTokenPicker?: boolean;
  /** Multi-selection: render empty value with `"Mixed"` placeholder. */
  mixed?: boolean;
  /** Optional popover contents (e.g. per-node value list) shown when the input
   * is focused while `mixed` is true. Focus-transparent — never steals focus. */
  mixedDetails?: ReactNode;
  /** Idle text for composite values; edits still start from the numeric `value`. */
  displayValueOverride?: string;
  /** Optional domain text command, handled before numeric/source parsing. */
  onSpecialTextCommit?: (text: string) => boolean;
  /** Accessible name for the input element — falls back to a string `label`
   * if present. Forwarded to `<Input.Value aria-label=…>` so DOM tests can
   * query via `getByLabelText`. (Camel-cased to match idiomatic React prop
   * APIs — `aria-*` on the wire, `ariaLabel` on the boundary.) */
  ariaLabel?: string;
  /** Id of the element describing this field; set on the input itself. */
  ariaDescribedBy?: string;
  /** Visible field name, when it differs from the accessible name. */
  labelTooltip?: string;
  /** Domain-owned lifecycle for fields whose preview is not a node patch. */
  editBinding?: NumberEditBinding;
  /** Discard invalid authored text without retaining a diagnostic source. */
  invalidSourcePolicy?: 'retain' | 'discard';
  bindingSize?: 'default' | 'compact';
}

export function PropertyInput({
  label,
  value,
  onChange,
  suffix,
  min,
  max,
  step,
  precision,
  readOnly,
  variant,
  className,
  nodeId,
  sceneTarget,
  target,
  showUnboundTokenPicker = true,
  mixed,
  mixedDetails,
  displayValueOverride,
  onSpecialTextCommit,
  ariaLabel,
  ariaDescribedBy,
  labelTooltip,
  editBinding,
  invalidSourcePolicy,
  bindingSize,
}: PropertyInputProps) {
  const inputId = useId();
  // The field's box anchors its picker and editor. Held as state (a callback
  // ref) so handlers built during render may read it.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const { begin, end, cancel } = useOwnedLiveEditSession();
  const stringLabel = typeof label === 'string' ? label : undefined;

  // A field is "sourceable" only when it carries both a node id and a binding
  // target — then advanced values (math, units, refs) and Token binding make
  // sense. Without a target the plain-number fast path stays.
  const sourceable = !!(nodeId && target);
  const fieldName =
    ariaLabel ??
    stringLabel ??
    (target ? bindingTargetKey(target) : 'property');
  const tokenType = target ? createTokenTypeForTarget(target) : null;
  const field = useFieldTokenBinding({
    nodeId,
    target,
    sceneTarget,
    currentValue:
      sourceable && showUnboundTokenPicker && !mixed && tokenType !== null
        ? numberTokenValue(tokenType, value, suffix)
        : null,
  });
  const boundPath = sourceable ? field.boundPath : null;
  const offersBinding =
    sourceable && (boundPath !== null || showUnboundTokenPicker);
  const anchor = () => root?.getBoundingClientRect() ?? new DOMRect();

  // An atomic binding shows its pill over the idle value, and the pill is then
  // the field's binding readout and control. A part of a composite style keeps
  // showing its number (the style is named in the section header), so its
  // trigger stays pinned beside the label. Unbound, the trigger appears beside
  // the label on hover. The label itself stays the plain scrub handle.
  //
  // A labelled field puts the trigger over the empty left edge of its
  // right-aligned value, reserving no width. A field with no label (a paint's
  // opacity) is too narrow for that — the value would run under it — so its
  // trigger keeps a small slot of its own where a label would sit.
  const labelled = Boolean(label);
  const pill = boundPath !== null && !field.fromComposite;
  const valueOverlay = pill ? (
    <BoundTokenPill
      size={bindingSize}
      path={boundPath}
      openLabel={`Token binding: ${fieldName}`}
      openValue={boundPath}
      openRef={field.triggerRef}
      detachLabel={`Detach token from ${fieldName}`}
      onOpen={field.openPicker}
      onDetach={field.detach}
    />
  ) : null;
  const trigger =
    offersBinding && !pill ? (
      <FieldTokenTrigger
        binding={field}
        triggerRef={field.triggerRef}
        fieldLabel={fieldName}
        pinned={boundPath !== null}
        placement={labelled ? 'value-start' : 'inline'}
        className={labelled ? undefined : 'w-3'}
        anchor={anchor}
      />
    ) : null;
  const valueLeading = labelled ? trigger : null;
  const beforeValue = labelled ? null : trigger;

  const plainInputAriaLabel =
    ariaLabel !== undefined && ariaLabel !== stringLabel
      ? ariaLabel
      : undefined;
  const fieldTooltip = labelTooltip ?? ariaLabel ?? stringLabel;

  const plain = (
    <Input.Provider
      value={value}
      onChange={editBinding?.write ?? onChange}
      onScrubStart={editBinding?.begin ?? begin}
      onScrubEnd={editBinding?.end ?? end}
      onScrubCancel={editBinding?.cancel ?? cancel}
      min={min}
      max={max}
      step={step}
      precision={precision}
      shiftSnapStep={propertyScrubSnapStep(target, step)}
      readOnly={readOnly}
      mixed={mixed}
      mixedDetails={mixedDetails}
      displayValueOverride={displayValueOverride}
      onSpecialTextCommit={onSpecialTextCommit}
    >
      <Input.Root
        variant={variant}
        className={cn('group/field', className)}
        tooltip={fieldTooltip}
      >
        {label && (
          <Input.DragLabel
            htmlFor={stringLabel === undefined ? undefined : inputId}
            cursor={PROPERTY_RESIZE_CURSOR}
          >
            {label}
          </Input.DragLabel>
        )}
        {beforeValue}
        {valueOverlay || valueLeading ? (
          <IdleValueCell
            overlay={valueOverlay}
            leading={valueLeading}
            className='min-w-0'
          >
            <Input.Value
              id={inputId}
              aria-label={plainInputAriaLabel}
              aria-describedby={ariaDescribedBy}
              fadeText
            />
          </IdleValueCell>
        ) : (
          <Input.Value
            id={inputId}
            aria-label={plainInputAriaLabel}
            aria-describedby={ariaDescribedBy}
            fadeText
          />
        )}
        {suffix && <Input.Suffix>{suffix}</Input.Suffix>}
      </Input.Root>
    </Input.Provider>
  );

  if (!sourceable || !nodeId || !target) return plain;

  const body = readOnly ? (
    plain
  ) : (
    <SourceablePropertyInput
      nodeId={nodeId}
      sceneTarget={sceneTarget ?? { kind: 'node', nodeId }}
      target={target}
      value={value}
      onChange={onChange}
      label={label}
      suffix={suffix}
      min={min}
      max={max}
      step={step}
      precision={precision}
      mixed={mixed}
      className={className}
      variant={variant}
      inputId={inputId}
      ariaLabel={ariaLabel}
      ariaDescribedBy={ariaDescribedBy}
      labelTooltip={fieldTooltip}
      valueLeading={valueLeading}
      beforeValue={beforeValue}
      valueOverlay={valueOverlay}
      onTokenPickerRequest={
        offersBinding ? () => field.openPicker(anchor()) : undefined
      }
      editBinding={editBinding}
      invalidSourcePolicy={invalidSourcePolicy}
      displayValueOverride={displayValueOverride}
      onSpecialTextCommit={onSpecialTextCommit}
    />
  );

  return (
    <>
      <FieldTokenMenu
        className='min-w-0'
        onBind={offersBinding ? () => field.openPicker(anchor()) : null}
        onCreate={
          field.createFromValue ? () => field.createFromValue?.(anchor()) : null
        }
        copyText={
          mixed
            ? null
            : `${formatFieldNumber(value, precision ?? 0)}${suffix ?? ''}`
        }
      >
        <div ref={setRoot} className='min-w-0'>
          {body}
        </div>
      </FieldTokenMenu>
      <FieldTokenOverlays
        binding={field}
        accepts={{ kind: 'binding', target }}
        sceneTarget={sceneTarget ?? { kind: 'node', nodeId }}
      />
    </>
  );
}
