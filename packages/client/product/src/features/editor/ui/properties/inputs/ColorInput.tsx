import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useWorkspaceOperation } from '@/features/editor/core/hooks/useWorkspaceOperation';
import { useRef, useState } from 'react';
import type { PaintEditBinding } from './PaintEditBinding';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import {
  cssToRgba,
  hexToRgba,
  rgbaToHex,
  rgbaToHex8,
  type Paint,
  type RGBA,
} from '@repo/paint';
import {
  ColorSwatch,
  paintTypeLabel,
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
import type { ValueSource } from '@repo/engine/nodes';
import { setPropertySource } from '@repo/workspace';
import { notify } from '@repo/ui-kit/feedback/notify';
import { SECTION_HEADER_ACTION_CLASS } from '@repo/ui-kit/buttons/SectionAddButton';
import { HexInput } from '@repo/ui-kit/inputs/HexInput';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { cn } from '@repo/ui-kit/utils/cn';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { requireGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { resolveScenePageId } from '@/features/editor/core/engine/scenePage';
import { useOwnedLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useCanAuthorTokens } from '@/features/editor/core/hooks/useCanAuthorTokens';
import { setColorBase as setColorBaseRaw } from '@/features/editor/core/operations/values';
import {
  colorTokenValue,
  createTokenTypeForTarget,
  numberTokenValue,
} from '@/features/editor/core/values/binding';
import { BoundTokenPill } from '@/features/editor/ui/values/binding/BoundTokenPill';
import { FieldTokenMenu } from '@/features/editor/ui/values/binding/FieldTokenMenu';
import { FieldTokenTrigger } from '@/features/editor/ui/values/binding/FieldTokenTrigger';
import { FieldTokenOverlays } from '@/features/editor/ui/values/binding/FieldTokenOverlays';
import { useFieldTokenBinding } from '@/features/editor/ui/values/binding/useFieldTokenBinding';
import { ColorAdvancedSection } from '@/features/editor/ui/values/color/ColorAdvancedSection';
import { EditorColorPickerPopover } from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import {
  ColorPickerTokenList,
  colorPickerBindingTarget,
} from '@/features/editor/ui/values/color/ColorPickerTokenList';
import { TokenPickerBody } from '@/features/tokens/picker/components/TokenPickerBody';
import { useImagePaintPreviewSrc } from '@/features/editor/core/hooks/useImagePaintPreviewSrc';

const DEFAULT_COLOR_INPUT_PICKER: ColorPickerCapabilities = {
  paintTypes: ['solid'],
  solidOpacity: 'color-alpha',
  documentColors: false,
  advanced: false,
  placement: 'inspector-sidecar',
};

interface ColorInputProps {
  /** A domain-owned source writer, e.g. for a selection of appearance items. */
  editBinding?: PaintEditBinding;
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
  /** Id of the element describing the hex input. */
  ariaDescribedBy?: string;
  /** Renders the control in a panel row with a hover label. */
  rowTooltip?: string;
  /** The paint's opacity, bindable from inside the picker: its Token control
   *  sits at the end of the opacity slider, and opens the Tokens tab for it. */
  opacityBinding?: {
    readonly target: BindingTarget;
    readonly label: string;
    /** The displayed value, in percent. */
    readonly percent: number;
  };
}
type ColorPickerTab = 'paint' | 'tokens';
/** Which of the paint's properties the Tokens tab binds. */
type TokensFor = 'color' | 'opacity';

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
  ariaDescribedBy,
  rowTooltip,
  opacityBinding,
  editBinding,
}: ColorInputProps) {
  const setColorBase = useWorkspaceOperation(setColorBaseRaw);
  const doc = useWorkspaceDoc();
  const canAuthorTokens = useCanAuthorTokens();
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
    readonly tokensFor: TokensFor;
    /** Remounts the picker per opening, so each one starts on its own tab. */
    readonly key: number;
  } | null>(null);

  const hasBinding = !!(nodeId && target);
  const hasWholeColorBinding = hasBinding && paint.type === 'solid';
  const hasColorTokens = hasBinding && paint.type !== 'image';
  const field = useFieldTokenBinding({
    nodeId,
    target,
    currentValue: colorTokenValue(paint),
  });
  const binding = field.binding;
  const boundPath = hasBinding ? field.boundPath : null;
  const opacityTokenType = opacityBinding
    ? createTokenTypeForTarget(opacityBinding.target)
    : null;
  const opacityField = useFieldTokenBinding({
    nodeId,
    target: opacityBinding?.target,
    currentValue:
      opacityBinding && opacityTokenType !== null
        ? numberTokenValue(opacityTokenType, opacityBinding.percent, '%')
        : null,
  });
  const opacityBindable = !!(nodeId && opacityBinding);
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
  const baseRgba =
    editBinding?.paint.type === 'solid'
      ? editBinding.paint.color
      : literalModifier
        ? cssToRgba(literalModifier)
        : undefined;
  const pickerPaint: Paint = baseRgba
    ? { type: 'solid', color: baseRgba }
    : paint;
  const previewSrc = useImagePaintPreviewSrc(doc, paint);

  const hexText =
    paint.type === 'solid'
      ? rgbaToHex(paint.color)
          .toUpperCase()
          .slice(showHexPrefix ? 0 : 1)
      : paintTypeLabel(paint.type);

  function openColorPicker(
    tab: ColorPickerTab,
    tokensFor: TokensFor = 'color',
  ) {
    const anchor = rootRef.current;
    if (!anchor) return;
    if (colorPicker) {
      if (colorPicker.tab !== tab || colorPicker.tokensFor !== tokensFor) {
        setColorPicker({ ...colorPicker, tab, tokensFor });
      }
      return;
    }
    opened.current += 1;
    setColorPicker({ anchor, tab, tokensFor, key: opened.current });
  }
  function closeColorPicker() {
    interactionActive.current = false;
    cancel();
    setColorPicker(null);
  }
  const fieldAnchor = () =>
    rootRef.current?.getBoundingClientRect() ?? new DOMRect();
  const setColorSource = (
    sampleTarget: BindingTarget,
    source: ValueSource | null,
  ) => {
    const pageId = resolveScenePageId(
      doc,
      requireGraph(),
      useActivePageStore.getState().activePageId,
    );
    if (!nodeId || !pageId) return false;
    void runWorkspaceAction(
      doc,
      source ? 'Bind color' : 'Detach color',
      (mutation) =>
        setPropertySource(doc, mutation, {
          pageId,
          sceneTarget: { kind: 'node', nodeId },
          bindingTarget: sampleTarget,
          authoredSource: source?.source ?? null,
          modifier:
            source?.modifier ??
            (source &&
            sampleTarget.kind === 'effect' &&
            binding?.modifier?.type === 'alpha'
              ? binding.modifier
              : undefined),
          ...(sampleTarget.kind === 'fill' &&
          requireGraph().getNode(nodeId)?.components.text
            ? { textFillScope: true }
            : {}),
        }),
    )
      .then((result) => {
        if (!result.ok && result.error.code !== 'no-op')
          notify(result.error.message, { severity: 'error' });
      })
      .catch((error: unknown) =>
        notify(
          error instanceof Error ? error.message : 'Color binding failed',
          { severity: 'error' },
        ),
      );
    return true;
  };
  const createColorToken = (color: RGBA, addressed: BindingTarget) => {
    const anchor = fieldAnchor();
    closeColorPicker();
    void field.editor
      .openCreate({
        type: 'color',
        prefix: null,
        anchor,
        trigger: rootRef.current,
        value: { type: 'color', source: rgbaToHex8(color) },
        returnFocus: field.triggerRef,
        onCreated: (token) => {
          setColorSource(addressed, { source: `{${token.name}}` });
        },
      })
      .catch((error: unknown) =>
        notify(
          error instanceof Error
            ? error.message
            : 'Could not create a color token',
          { severity: 'error' },
        ),
      );
  };
  // Binding replaces the hex readout with a pill; its field stays mounted.
  const openTokens = () => {
    openColorPicker('tokens');
  };

  function bindingRemovalIntent(): BindingEditIntent | null {
    if (!binding || !target || !nodeId) return null;
    return {
      kind: 'clear-binding',
      target: { kind: 'node', nodeId },
      binding: target,
    };
  }

  function handlePaintChange(
    p: Paint,
    o: number,
    channel: 'paint' | 'rgb' = 'paint',
  ) {
    if (editBinding) {
      editBinding.write(
        channel === 'rgb' && p.type === 'solid'
          ? { kind: 'rgb', color: p.color }
          : { kind: 'paint', paint: p, opacity: o },
      );
      return;
    }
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

  // The opacity Token control opens the same Tokens tab, re-aimed at the
  // paint's opacity: a fresh picker on that tab, so the list matches it.
  const openOpacityTokens = () => {
    if (colorPicker) openColorPicker('tokens', 'opacity');
  };
  const opacityPillPath =
    opacityBindable &&
    opacityField.boundPath !== null &&
    !opacityField.fromComposite
      ? opacityField.boundPath
      : null;
  const opacityAccessory = !opacityBindable ? undefined : opacityPillPath !==
    null ? (
    <BoundTokenPill
      size='compact'
      maxWidth={96}
      path={opacityPillPath}
      openLabel={`Token binding: ${opacityBinding!.label}`}
      openValue={opacityPillPath}
      detachLabel={`Detach token from ${opacityBinding!.label}`}
      onOpen={openOpacityTokens}
      onDetach={opacityField.detach}
    />
  ) : (
    <Tooltip label='Bind opacity token' size='compact'>
      <button
        type='button'
        aria-label={`Token binding: ${opacityBinding!.label}`}
        value={opacityField.boundPath ?? 'unbound'}
        onClick={openOpacityTokens}
        className={SECTION_HEADER_ACTION_CLASS}
      >
        <SelectPoint3d aria-hidden='true' size={14} strokeWidth={1.5} />
      </button>
    </Tooltip>
  );

  const opacityTokensTab: ColorPickerExtraTab | undefined =
    colorPicker?.tokensFor === 'opacity' && opacityBindable && nodeId
      ? {
          title: 'Opacity tokens',
          icon: (
            <SelectPoint3d aria-hidden='true' size={16} strokeWidth={1.5} />
          ),
          initiallyActive: colorPicker.tab === 'tokens',
          content: (
            <TokenPickerBody
              accepts={{ kind: 'binding', target: opacityBinding!.target }}
              sceneTarget={{ kind: 'node', nodeId }}
              currentPath={opacityField.boundPath}
              onPick={opacityField.pick}
              onDetach={() => {
                opacityField.detach();
                closeColorPicker();
              }}
              onCreateFromValue={
                opacityField.createFromValue
                  ? () => {
                      const anchor = fieldAnchor();
                      closeColorPicker();
                      opacityField.createFromValue?.(anchor);
                    }
                  : undefined
              }
            />
          ),
        }
      : undefined;

  const tokensTab: ColorPickerExtraTab | undefined = opacityTokensTab
    ? opacityTokensTab
    : hasBinding && nodeId && target && paint.type !== 'image'
      ? {
          title: 'Tokens',
          icon: (
            <SelectPoint3d aria-hidden='true' size={16} strokeWidth={1.5} />
          ),
          initiallyActive: colorPicker?.tab === 'tokens',
          content: (context) => {
            const addressed = colorPickerBindingTarget(
              target,
              context.selectedGradientStopId,
            );
            const color = context.color;
            if (!addressed || !color) return null;
            return (
              <ColorPickerTokenList
                target={addressed}
                sceneTarget={{ kind: 'node', nodeId }}
                onPick={(token) => {
                  setColorSource(addressed, { source: `{${token.name}}` });
                }}
                onDetach={() => {
                  setColorSource(addressed, null);
                  closeColorPicker();
                }}
                onCreateFromValue={
                  canAuthorTokens
                    ? () => createColorToken(color, addressed)
                    : undefined
                }
              />
            );
          },
        }
      : undefined;

  const valueText = (
    <OverflowFadeText
      align={valueAlign === 'right' ? 'end' : 'start'}
      className='flex-1 text-control tracking-wide text-foreground-secondary'
    >
      {hexText}
    </OverflowFadeText>
  );

  const pillPath =
    boundPath !== null && !field.fromComposite ? boundPath : null;
  const tokenTrigger =
    hasColorTokens && pillPath === null ? (
      <FieldTokenTrigger
        binding={{ ...field, openPicker: openTokens }}
        triggerRef={field.triggerRef}
        fieldLabel={ariaLabel}
        pinned={boundPath !== null}
        placement='value-start'
      />
    ) : null;
  const valueArea = (
    <div className='relative flex min-w-0 flex-1 items-center'>
      {tokenTrigger}
      {paint.type === 'solid' ? (
        <HexInput
          aria-label={`Hex color: ${ariaLabel}`}
          aria-describedby={ariaDescribedBy}
          value={rgbaToHex(baseRgba ?? paint.color)
            .toUpperCase()
            .slice(showHexPrefix ? 0 : 1)}
          onChange={(value) =>
            handlePaintChange(
              {
                type: 'solid',
                color: hexToRgba(value, (baseRgba ?? paint.color).a),
              },
              opacity,
              'rgb',
            )
          }
          className={cn(
            'peer w-full min-w-0 flex-1 border-none bg-transparent text-control tracking-wide text-foreground-secondary focus:outline-none',
            valueAlign === 'left' ? 'text-left' : 'text-right',
            pillPath !== null && 'opacity-0 focus:opacity-100',
          )}
        />
      ) : (
        valueText
      )}
      {paint.type === 'solid' && pillPath !== null ? (
        <span
          className={cn(
            'pointer-events-none absolute inset-0 flex items-center peer-focus:invisible [&>*]:pointer-events-auto',
            valueAlign === 'left' ? 'justify-start' : 'justify-end',
          )}
        >
          <BoundTokenPill
            path={pillPath}
            openLabel={bindingAccessibleName}
            openValue={pillPath}
            openRef={field.triggerRef}
            detachLabel={`Detach token from ${ariaLabel}`}
            onOpen={openTokens}
            onDetach={field.detach}
          />
        </span>
      ) : null}
    </div>
  );

  const swatchAndValue = (
    <div className='flex items-center gap-1.5 flex-1 group group/field min-w-0'>
      <ColorSwatch
        ref={hasColorTokens ? undefined : field.triggerRef}
        paint={paint}
        imagePreviewSrc={previewSrc}
        size={swatchSize}
        appearance={swatchAppearance}
        onClick={() => openColorPicker(boundPath !== null ? 'tokens' : 'paint')}
        ariaLabel={ariaLabel}
        value={paint.type === 'solid' ? rgbaToHex(paint.color) : undefined}
      />
      {valueArea}
    </div>
  );

  // Paint type changes can remount the token-menu subtree. Anchor to the
  // persistent field so live positioning never measures a detached swatch.
  const fieldControl = (
    <div ref={rootRef} className='flex min-w-0 flex-1'>
      {hasWholeColorBinding ? (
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
    </div>
  );

  return (
    <>
      {rowTooltip ? (
        <InputRow className='min-w-0 flex-1 gap-0' tooltip={rowTooltip}>
          {fieldControl}
        </InputRow>
      ) : (
        fieldControl
      )}
      {colorPicker && (
        <EditorColorPickerPopover
          key={colorPicker.key}
          anchorElement={colorPicker.anchor}
          paint={pickerPaint}
          opacity={opacity}
          capabilities={capabilities}
          extraTab={
            tokensTab
              ? {
                  ...tokensTab,
                  active: colorPicker.tab === 'tokens',
                  onActiveChange: (active) =>
                    setColorPicker((current) =>
                      current
                        ? { ...current, tab: active ? 'tokens' : 'paint' }
                        : current,
                    ),
                }
              : undefined
          }
          opacityAccessory={opacityAccessory}
          onSampleSource={
            hasBinding
              ? (source, context) => {
                  if (source.type !== 'color') return false;
                  const addressed = colorPickerBindingTarget(
                    target,
                    context.selectedGradientStopId,
                  );
                  return addressed
                    ? setColorSource(addressed, source.source)
                    : false;
                }
              : undefined
          }
          onCreateSampledSource={
            hasBinding
              ? (color, context) => {
                  const addressed = colorPickerBindingTarget(
                    target,
                    context.selectedGradientStopId,
                  );
                  if (!addressed) return false;
                  createColorToken(color, addressed);
                  return true;
                }
              : undefined
          }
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
