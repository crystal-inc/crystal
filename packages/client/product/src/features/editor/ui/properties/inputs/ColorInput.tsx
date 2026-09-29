import { useRef, useState } from 'react';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { cssToRgba, rgbaToHex, rgbaToHex8, type Paint } from '@repo/paint';
import {
  ColorSwatch,
  type ColorPickerCapabilities,
  type ColorPickerExtraTab,
  type ColorSwatchAppearance,
} from '@repo/ui-kit/color';
import {
  applyColorModifier,
  makeEvalContext,
  type BindingTarget,
} from '@repo/engine/tokens';
import type { BindingEditIntent } from '@repo/engine/operations';
import { useOwnedLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { setColorBase } from '@/features/editor/core/operations/values';
import { colorTokenValue } from '@/features/editor/core/values/binding';
import { BoundTokenPill } from '@/features/editor/ui/values/binding/BoundTokenPill';
import { FieldTokenMenu } from '@/features/editor/ui/values/binding/FieldTokenMenu';
import { FieldTokenOverlays } from '@/features/editor/ui/values/binding/FieldTokenOverlays';
import { useFieldTokenBinding } from '@/features/editor/ui/values/binding/useFieldTokenBinding';
import { ColorAdvancedSection } from '@/features/editor/ui/values/color/ColorAdvancedSection';
import { EditorColorPickerPopover } from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { TokenPickerBody } from '@/features/tokens/picker/components/TokenPickerBody';
import { imagePaintPreviewSrc } from '@/features/editor/core/images/imagePaintPreview';

const DEFAULT_COLOR_INPUT_PICKER: ColorPickerCapabilities = {
  paintTypes: ['solid'],
  solidOpacity: 'color-alpha',
  documentColors: false,
  advanced: false,
  placement: 'inspector-sidecar',
};

interface ColorInputProps {
  paint: Paint;
  opacity: number;
  onPaintChange: (paint: Paint, opacity: number) => void;
  nodeId?: string;
  target?: BindingTarget;
  capabilities?: ColorPickerCapabilities;
  swatchSize?: number;
  swatchAppearance?: ColorSwatchAppearance;
  showHexPrefix?: boolean;
  valueAlign?: 'left' | 'right';
  ariaLabel?: string;
}
type ColorPickerTab = 'paint' | 'tokens';

function isOkResult(result: unknown): boolean {
  return (
    typeof result === 'object' &&
    result !== null &&
    'ok' in result &&
    result.ok === true
  );
}

export function ColorInput({
  paint,
  opacity,
  onPaintChange,
  nodeId,
  target,
  capabilities = DEFAULT_COLOR_INPUT_PICKER,
  swatchSize = 18,
  swatchAppearance,
  showHexPrefix = true,
  valueAlign = 'right',
  ariaLabel = 'Edit color',
}: ColorInputProps) {
  const doc = useWorkspaceDoc();
  // A color drag fires onChange every frame; open a batch-on-release session so
  // the whole drag lands as one undo entry. Both the source and resolved paint
  // are written into the active gesture overlay.
  const { begin, end, cancel, write } = useOwnedLiveEditSession();
  const interactionActive = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const opened = useRef(0);
  const [colorPicker, setColorPicker] = useState<{
    readonly anchor: HTMLElement;
    readonly tab: ColorPickerTab;
    /** Remounts the picker per opening, so each one starts on its own tab. */
    readonly key: number;
  } | null>(null);

  const hasBinding = !!(nodeId && target);
  const field = useFieldTokenBinding({
    nodeId,
    target,
    currentValue: colorTokenValue(paint),
  });
  const binding = field.binding;
  const boundPath = hasBinding ? field.boundPath : null;
  // Named after the PROPERTY — `Token binding: Fill 1 color` — matching every
  // other bound property, so one lookup finds a binding whatever its type.
  const bindingAccessibleName = `Token binding: ${ariaLabel}`;

  // A PLAIN color carrying a modifier: the entry's `source` is a hex LITERAL (not
  // a token reference) and a modifier rides on it. In that case the swatch /
  // fill shows the RESOLVED (modified) color, but the picker must edit the BASE
  // hex — otherwise editing would compound the modifier. Bound colors (with or
  // without a modifier) are NOT base-edited here: their base is the token, and
  // editing through the picker detaches (current behavior).
  const literalModifier =
    binding && binding.modifier && boundPath === null ? binding.source : null;
  const baseRgba = literalModifier ? cssToRgba(literalModifier) : undefined;
  const pickerPaint: Paint = baseRgba
    ? { type: 'solid', color: baseRgba }
    : paint;
  const previewSrc = imagePaintPreviewSrc(doc, paint);

  const hexText =
    paint.type === 'solid'
      ? rgbaToHex(paint.color)
          .toUpperCase()
          .slice(showHexPrefix ? 0 : 1)
      : paint.type;

  function openColorPicker(anchor: HTMLElement, tab: ColorPickerTab) {
    opened.current += 1;
    setColorPicker({ anchor, tab, key: opened.current });
  }
  function closeColorPicker() {
    interactionActive.current = false;
    cancel();
    setColorPicker(null);
  }
  const fieldAnchor = () =>
    rootRef.current?.getBoundingClientRect() ?? new DOMRect();
  const openTokens = () => {
    if (rootRef.current) openColorPicker(rootRef.current, 'tokens');
  };

  function bindingRemovalIntent(): BindingEditIntent | null {
    if (!binding || !target || !nodeId) return null;
    return {
      kind: 'clear-binding',
      target: { kind: 'node', nodeId },
      binding: target,
    };
  }

  function handlePaintChange(p: Paint, o: number) {
    if (literalModifier && target && nodeId && p.type === 'solid') {
      if (interactionActive.current && binding?.modifier) {
        // During a drag, both halves are overlay patches: the literal source and
        // the modifier-resolved paint. The node live-edit projection merges these component keys
        // and commits their final values in one atomic on pointer-up.
        const source = rgbaToHex8(p.color);
        write('Edit color modifier', [
          {
            kind: 'set-binding-source',
            target: { kind: 'node', nodeId },
            binding: target,
            source: { ...binding, source },
          },
        ]);
        const resolved =
          applyColorModifier(
            p.color,
            binding.modifier,
            makeEvalContext(doc.tokenStore.getResolutionContext(), new Set()),
          ) ?? p.color;
        onPaintChange({ type: 'solid', color: resolved }, o);
        return;
      }
      // Discrete hex entry/blur: preserve the existing single operation, which
      // rewrites the source and resolved paint together in one atomic.
      void setColorBase({ nodeId, target, source: rgbaToHex8(p.color) });
      if (o !== opacity) onPaintChange(paint, o);
      return;
    }
    const detachIntent = bindingRemovalIntent();
    if (!detachIntent) {
      onPaintChange(p, o);
      return;
    }
    if (interactionActive.current) {
      write('Edit color', [detachIntent]);
      onPaintChange(p, o);
      return;
    }

    // Discrete edits use the same owner as a drag so binding removal and the
    // replacement paint enter one canonical workspace action.
    begin();
    write('Edit color', [detachIntent]);
    onPaintChange(p, o);
    end();
  }

  // Spec §5.1: the colour picker gains a Tokens tab — the same list the
  // floating picker shows, bound to this colour Property.
  const tokensTab: ColorPickerExtraTab | undefined =
    hasBinding && nodeId && target
      ? {
          title: 'Tokens',
          icon: (
            <SelectPoint3d aria-hidden='true' size={16} strokeWidth={1.5} />
          ),
          initiallyActive: colorPicker?.tab === 'tokens',
          content: (
            <TokenPickerBody
              accepts={{ kind: 'binding', target }}
              sceneTarget={{ kind: 'node', nodeId }}
              currentPath={boundPath}
              currentSource={binding?.source}
              onSourceCommit={async (source) => {
                const result = await field.setSource(source);
                // Close only once the source landed; a rejected source keeps
                // the tab open with the user's text (the failure is notified).
                if (isOkResult(result)) closeColorPicker();
                return result;
              }}
              onPick={(token) => {
                field.pick(token);
                closeColorPicker();
              }}
              onDetach={() => {
                field.detach();
                closeColorPicker();
              }}
              onCreateFromValue={
                field.createFromValue
                  ? () => {
                      const anchor = fieldAnchor();
                      closeColorPicker();
                      field.createFromValue?.(anchor);
                    }
                  : undefined
              }
            />
          ),
        }
      : undefined;

  const valueText = (
    <span
      className={`flex-1 truncate text-label tracking-wide text-foreground-secondary ${
        valueAlign === 'left' ? 'text-left' : 'text-right'
      }`}
    >
      {hexText}
    </span>
  );

  // The value area is the colour's binding control: unbound, its hex opens the
  // Tokens tab; bound directly, the Token pill stands in its place. A colour
  // driven by a composite style (Stroke / Shadow style) keeps showing its hex —
  // the style is named in the section header — and its readout carries the
  // style path, as every other part of a style does. None adds width or moves
  // on hover.
  const pillPath = boundPath !== null && !field.fromComposite ? boundPath : null;
  const valueArea = !hasBinding ? (
    valueText
  ) : pillPath !== null ? (
    <BoundTokenPill
      path={pillPath}
      openLabel={bindingAccessibleName}
      openValue={pillPath}
      detachLabel={`Detach token from ${ariaLabel}`}
      onOpen={openTokens}
      onDetach={field.detach}
      className={valueAlign === 'left' ? undefined : 'ml-auto'}
    />
  ) : (
    <button
      type='button'
      // The same pair every other bound property publishes: the name says
      // WHICH property, the value says to what (`unbound`, or the style driving it).
      aria-label={bindingAccessibleName}
      value={boundPath ?? 'unbound'}
      title={boundPath === null ? 'Bind token' : `From style ${boundPath}`}
      onClick={(event) => openColorPicker(event.currentTarget, 'tokens')}
      className='flex min-w-0 flex-1 items-center outline-none'
    >
      {valueText}
    </button>
  );

  const swatchAndValue = (
    <div
      ref={rootRef}
      className='flex items-center gap-1.5 flex-1 group min-w-0'
    >
      <ColorSwatch
        paint={paint}
        imagePreviewSrc={previewSrc}
        size={swatchSize}
        appearance={swatchAppearance}
        onClick={(event) =>
          openColorPicker(
            event.currentTarget as HTMLElement,
            boundPath !== null ? 'tokens' : 'paint',
          )
        }
        ariaLabel={ariaLabel}
        value={paint.type === 'solid' ? rgbaToHex(paint.color) : undefined}
      />
      {valueArea}
    </div>
  );

  return (
    <>
      {hasBinding ? (
        <FieldTokenMenu
          className='flex min-w-0 flex-1'
          onBind={openTokens}
          onCreate={
            field.createFromValue
              ? () => field.createFromValue?.(fieldAnchor())
              : null
          }
          copyText={paint.type === 'solid' ? hexText : null}
        >
          {swatchAndValue}
        </FieldTokenMenu>
      ) : (
        swatchAndValue
      )}
      {colorPicker && (
        <EditorColorPickerPopover
          key={colorPicker.key}
          anchorElement={colorPicker.anchor}
          paint={pickerPaint}
          opacity={opacity}
          capabilities={capabilities}
          extraTab={tokensTab}
          onChange={handlePaintChange}
          onClose={closeColorPicker}
          onInteractionStart={() => {
            interactionActive.current = true;
            begin();
          }}
          onInteractionEnd={() => {
            interactionActive.current = false;
            end();
          }}
          onInteractionCancel={() => {
            interactionActive.current = false;
            cancel();
          }}
          advanced={
            nodeId && target ? (
              <ColorAdvancedSection
                nodeId={nodeId}
                target={target}
                paint={paint}
              />
            ) : undefined
          }
        />
      )}
      {hasBinding && nodeId && target ? (
        <FieldTokenOverlays
          binding={field}
          accepts={{ kind: 'binding', target }}
          sceneTarget={{ kind: 'node', nodeId }}
        />
      ) : null}
    </>
  );
}
