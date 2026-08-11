import { useRef, useState } from 'react';
import { Braces } from '@repo/ui-kit/icons';
import { cssToRgba, rgbaToHex, rgbaToHex8, type Paint } from '@repo/paint';
import {
  ColorSwatch,
  type ColorPickerCapabilities,
  type ColorSwatchAppearance,
} from '@repo/ui-kit/color';
import { Input } from '@repo/ui-kit/inputs/Input';
import {
  applyColorModifier,
  asPureReference,
  bindingTargetKey,
  makeEvalContext,
  type BindingTarget,
} from '@repo/engine/variables';
import { useVariablePicker } from '@/features/editor/core/values/hooks';
import type { NodeLiveEditIntent } from '@repo/renderer';
import { useOwnedLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { setColorBase } from '@/features/editor/core/operations/values';
import { useSceneNode } from '@/features/editor/core/stores/scene';
import { VariableBindingPill } from '@/features/editor/ui/values/binding/VariableBindingPill';
import { ColorAdvancedSection } from '@/features/editor/ui/values/color/ColorAdvancedSection';
import { EditorColorPickerPopover } from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import { VariablePicker } from '@/features/variables/picker/components/VariablePicker';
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
  const node = useSceneNode(nodeId ?? '');
  // A color drag fires onChange every frame; open a batch-on-release session so
  // the whole drag lands as one undo entry. Both the source and resolved paint
  // are written into the active gesture overlay.
  const { begin, end, cancel, write } = useOwnedLiveEditSession();
  const interactionActive = useRef(false);
  const [colorAnchor, setColorAnchor] = useState<HTMLElement | null>(null);
  const {
    binding,
    anchorRect,
    openPicker,
    closePicker,
    bind,
    detach: detachBinding,
  } = useVariablePicker(nodeId, target);

  const hasBinding = !!(nodeId && target);
  const boundPath = binding ? asPureReference(binding.source) : null;

  // A PLAIN color carrying a modifier: the entry's `source` is a hex LITERAL (not
  // a variable reference) and a modifier rides on it. In that case the swatch /
  // fill shows the RESOLVED (modified) color, but the picker must edit the BASE
  // hex — otherwise editing would compound the modifier. Bound colors (with or
  // without a modifier) are NOT base-edited here: their base is the variable, and
  // editing through the picker detaches (current behavior).
  const literalModifier =
    binding && binding.modifier && boundPath === null ? binding.source : null;
  const baseRgba = literalModifier ? cssToRgba(literalModifier) : undefined;
  const pickerPaint: Paint = baseRgba
    ? { type: 'solid', color: baseRgba }
    : paint;
  const previewSrc = imagePaintPreviewSrc(doc, paint);

  function openColorPicker(e: React.MouseEvent) {
    setColorAnchor(e.currentTarget as HTMLElement);
  }

  function bindingRemovalIntent(): NodeLiveEditIntent | null {
    if (!binding || !target || !nodeId || !node) return null;
    const key = bindingTargetKey(target);
    const current = node.components.valueSources?.sources;
    if (!current?.[key]) return null;
    const sources = { ...current };
    delete sources[key];
    return {
      kind: 'node',
      id: nodeId,
      patch: { valueSources: { sources } },
    };
  }

  function handlePaintChange(p: Paint, o: number) {
    if (literalModifier && target && nodeId && p.type === 'solid') {
      if (interactionActive.current && binding?.modifier) {
        // During a drag, both halves are overlay patches: the literal source and
        // the modifier-resolved paint. The node live-edit projection merges these component keys
        // and commits their final values in one atomic on pointer-up.
        const source = rgbaToHex8(p.color);
        const sourceKey = bindingTargetKey(target);
        const sources = node?.components.valueSources?.sources ?? {};
        write('Edit color modifier', [
          {
            kind: 'node',
            id: nodeId,
            patch: {
              valueSources: {
                sources: { ...sources, [sourceKey]: { ...binding, source } },
              },
            },
          },
        ]);
        const resolved =
          applyColorModifier(
            p.color,
            binding.modifier,
            makeEvalContext(
              doc.variableStore.getResolutionContext(),
              new Set(),
            ),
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

  return (
    <div className='flex items-center gap-1.5 flex-1 group min-w-0'>
      <ColorSwatch
        paint={paint}
        imagePreviewSrc={previewSrc}
        size={swatchSize}
        appearance={swatchAppearance}
        onClick={openColorPicker}
        ariaLabel={ariaLabel}
        value={paint.type === 'solid' ? rgbaToHex(paint.color) : undefined}
      />
      {colorAnchor && (
        <EditorColorPickerPopover
          anchorElement={colorAnchor}
          paint={pickerPaint}
          opacity={opacity}
          capabilities={capabilities}
          onChange={handlePaintChange}
          onClose={() => {
            interactionActive.current = false;
            cancel();
            setColorAnchor(null);
          }}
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

      {hasBinding && boundPath !== null ? (
        <button
          onClick={openPicker}
          className='flex-1 flex items-center min-w-0 overflow-hidden'
        >
          <VariableBindingPill path={boundPath} className='max-w-[80px]' />
        </button>
      ) : (
        <span
          className={`flex-1 truncate text-label tracking-wide text-foreground-secondary ${
            valueAlign === 'left' ? 'text-left' : 'text-right'
          }`}
        >
          {paint.type === 'solid'
            ? rgbaToHex(paint.color)
                .toUpperCase()
                .slice(showHexPrefix ? 0 : 1)
            : paint.type}
        </span>
      )}

      {hasBinding && boundPath === null && (
        <Input.HoverAction
          aria-label='Bind color variable'
          className='-ml-1.5 group-hover:ml-0'
          onClick={openPicker}
        >
          <Braces size={10} />
        </Input.HoverAction>
      )}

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
    </div>
  );
}
