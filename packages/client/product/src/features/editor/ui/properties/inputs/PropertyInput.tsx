import { useId, type ReactNode } from 'react';
import { Braces } from '@repo/ui-kit/icons';
import { Input } from '@repo/ui-kit/inputs/Input';
import { resizeCursorValue } from '@repo/renderer/cursors';
import {
  asPureReference,
  bindingTargetKey,
  type BindingTarget,
} from '@repo/engine/tokens';
import { useOwnedLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { useTokenPicker } from '@/features/editor/core/values/hooks';
import { TokenBindingPill } from '@/features/editor/ui/values/binding/TokenBindingPill';
import { SourceablePropertyInput } from '@/features/editor/ui/values/SourceablePropertyInput';
import { TokenPicker } from '@/features/tokens/picker/components/TokenPicker';
import type { NumberEditBinding } from './NumberEditBinding';
import type { SceneTarget } from '@repo/engine/scene';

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
  /** Domain-owned lifecycle for fields whose preview is not a node patch. */
  editBinding?: NumberEditBinding;
  /** Discard invalid authored text without retaining a diagnostic source. */
  invalidSourcePolicy?: 'retain' | 'discard';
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
  editBinding,
  invalidSourcePolicy,
}: PropertyInputProps) {
  const inputId = useId();
  const {
    binding,
    anchorRect,
    openPicker,
    closePicker,
    bind,
    setSource,
    detach: detachBinding,
  } = useTokenPicker(nodeId, target, sceneTarget);
  const { begin, end, cancel } = useOwnedLiveEditSession();
  const stringLabel = typeof label === 'string' ? label : undefined;
  const inputAriaLabel =
    ariaLabel !== undefined && ariaLabel !== stringLabel
      ? ariaLabel
      : undefined;

  // A field is "sourceable" only when it carries both a node id and a binding
  // target — then advanced values (math, units, refs) + the token picker
  // make sense. Without a target there's nowhere to store a source string, so
  // the plain-number fast path stays.
  const sourceable = !!(nodeId && target);
  const boundPath = binding ? asPureReference(binding.source) : null;
  const bindingAccessibleName = `Token binding: ${
    ariaLabel ?? stringLabel ?? (target ? bindingTargetKey(target) : 'property')
  }`;

  // The token picker affordance — a pill when a pure-reference binding
  // exists, else a hover-only `Braces` trigger. Rendered INSIDE the input row
  // (the sourceable path slots it into `SourceablePropertyInput`'s `Input.Root`
  // via the `affordance` prop; the plain path renders it directly).
  const affordance =
    boundPath !== null ? (
      <Input.Action
        aria-label={bindingAccessibleName}
        value={boundPath}
        onClick={openPicker}
        className='max-w-[60px] flex-1 justify-end'
      >
        <TokenBindingPill path={boundPath} />
      </Input.Action>
    ) : showUnboundTokenPicker ? (
      <Input.HoverAction
        aria-label={bindingAccessibleName}
        value='unbound'
        onClick={openPicker}
      >
        <Braces size={10} />
      </Input.HoverAction>
    ) : null;

  // The picker popover — shared by both paths once an anchor rect is set.
  const picker = anchorRect && sourceable && target && (
    <TokenPicker
      target={target}
      sceneTarget={sceneTarget ?? { kind: 'node', nodeId }}
      anchorRect={anchorRect}
      currentBinding={boundPath ?? undefined}
      currentSource={binding?.source}
      onBind={bind}
      onSourceCommit={setSource}
      onDetach={detachBinding}
      onClose={closePicker}
    />
  );

  // Sourceable: delegate the value cell + scrub to SourceablePropertyInput
  // (it owns px↔source editing, fail-closed commit, the quiet `=` glyph, and
  // the scrub-collapse). It keeps the `=` glyph suppressed for a pure-reference
  // source, and the pill renders in its place via `affordance` — so there's
  // never a pill + glyph double-up. A read-only field has no advanced editing,
  // so it falls back to the plain path below.
  if (sourceable && nodeId && target && !readOnly) {
    return (
      <>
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
          ariaLabel={inputAriaLabel}
          affordance={affordance}
          editBinding={editBinding}
          invalidSourcePolicy={invalidSourcePolicy}
          displayValueOverride={displayValueOverride}
          onSpecialTextCommit={onSpecialTextCommit}
        />
        {picker}
      </>
    );
  }

  // Non-sourceable (no node/target) or read-only: the original plain-number
  // path, unchanged. Still surfaces the picker affordance when sourceable
  // (read-only fields can still be bound/unbound from a token).
  return (
    <>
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
        readOnly={readOnly}
        mixed={mixed}
        mixedDetails={mixedDetails}
        displayValueOverride={displayValueOverride}
        onSpecialTextCommit={onSpecialTextCommit}
      >
        <Input.Root variant={variant} className={className}>
          {label && (
            <Input.DragLabel
              htmlFor={stringLabel === undefined ? undefined : inputId}
              cursor={PROPERTY_RESIZE_CURSOR}
            >
              {label}
            </Input.DragLabel>
          )}
          <Input.Value id={inputId} aria-label={inputAriaLabel} />
          {sourceable && affordance}
          {suffix && <Input.Suffix>{suffix}</Input.Suffix>}
        </Input.Root>
      </Input.Provider>

      {picker}
    </>
  );
}
