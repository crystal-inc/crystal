import { useMemo, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { generateId } from '@repo/shared';
import { effectiveSolidOpacity } from '@repo/ui-kit/color';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { equalPaint, rgbaToHex } from '@repo/paint';
import type { SelectionColor } from '@/features/editor/core/operations/selection-colors/collectSelectionColors';
import { storedSelectionColor } from '@/features/editor/core/operations/selection-colors/storedSelectionColor';
import { editOfSelectionColor } from '@/features/editor/core/operations/selection-colors/editOfSelectionColor';
import { useSelectionColors } from '../hooks/useSelectionColors';
import { Properties } from '../index';
import {
  EditorColorPickerPopover,
  FULL_PAINT_PICKER,
} from '@/features/editor/ui/values/color/EditorColorPickerPopover';
import {
  ColorPickerTokenList,
  colorPickerBindingTarget,
} from '@/features/editor/ui/values/color/ColorPickerTokenList';
import { TokenEditorPopover } from '@/features/tokens/panel/editor/TokenEditorPopover';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { selectionColorStopId } from '@/features/editor/core/operations/selection-colors/selectionColorStopId';
import { SelectionColorField } from './SelectionColorField';
import { SelectionColorRows } from './SelectionColorRows';

/** How many colors a selection shows before the reader asks for the rest. */
const FOLDED_COLORS = 6;
/** As many as would stand in the place of the line that hides them. */
const COLORS_PER_ROW = 2;

interface OpenColor {
  readonly entry: SelectionColor;
  readonly anchor: HTMLElement;
  /** The last pick, until the document holds it: then the document's color. */
  readonly paint: SelectionColor['paint'];
  readonly opacity: number;
  /** A drag is running: what it picks is stored when it ends. */
  readonly dragging: boolean;
  readonly tab: 'paint' | 'tokens';
  readonly key: number;
  readonly rowIndex: number;
}

export function SelectionColorsSection() {
  const doc = useWorkspaceDoc();
  const lifetime = useMemo(() => ({ doc, key: generateId() }), [doc]);
  return <SelectionColorsSession key={lifetime.key} />;
}

function SelectionColorsSession() {
  const binding = useSelectionColors();
  return (
    <>
      <SelectionColorsContent key={binding.selectionKey} binding={binding} />
      {binding.tokenEditor.target && (
        <TokenEditorPopover
          key={binding.tokenEditor.target.key}
          target={binding.tokenEditor.target}
          onClose={() => void binding.tokenEditor.close()}
          registerFlush={binding.tokenEditor.registerFlush}
        />
      )}
    </>
  );
}

function SelectionColorsContent({
  binding,
}: {
  binding: ReturnType<typeof useSelectionColors>;
}) {
  const [open, setOpen] = useState<OpenColor | null>(null);
  const [showAll, setShowAll] = useState(false);
  const nextKey = useRef(0);
  const rows = useRef<HTMLDivElement>(null);
  const interactionBase = useRef<{
    paint: SelectionColor['paint'];
    opacity: number;
  } | null>(null);
  useMountEffect(() => () => binding.cancel());
  const close = () => {
    binding.cancel();
    setOpen(null);
  };
  const show = (
    entry: SelectionColor,
    anchor: HTMLElement,
    tab: OpenColor['tab'],
  ) => {
    if (binding.pending) return;
    binding.cancel();
    setOpen({
      entry,
      anchor,
      paint: entry.paint,
      opacity: entry.opacity,
      dragging: false,
      tab,
      key: ++nextKey.current,
      rowIndex: binding.colors.findIndex((color) => color.key === entry.key),
    });
  };
  const pinned = open?.entry;
  const stored = useMemo(
    () => (pinned ? storedSelectionColor(pinned, binding.colors) : undefined),
    [pinned, binding.colors],
  );
  // Undo, redo and an agent change the color under an open picker too. It is
  // taken over, so it stays while the rows of a later change are worked out.
  if (
    open &&
    stored &&
    binding.settled &&
    !open.dragging &&
    !(equalPaint(open.paint, stored.paint) && open.opacity === stored.opacity)
  )
    setOpen({ ...open, paint: stored.paint, opacity: stored.opacity });
  if (!binding.visible && !open) return null;
  const supportsTokens = open !== null && open.entry.occurrences.length > 0;
  const containsText =
    open?.entry.occurrences.some((occurrence) => occurrence.kind === 'text') ??
    false;
  const colors = open
    ? binding
        .colorsForPinned(open.entry)
        .toSpliced(Math.max(0, open.rowIndex), 0, {
          ...open.entry,
          kind: stored?.entry.kind ?? open.entry.kind,
          boundPath: stored?.entry.boundPath ?? null,
          paint: open.paint,
          opacity: open.opacity,
        })
    : binding.colors;
  const foldable = colors.length > FOLDED_COLORS + COLORS_PER_ROW;
  const shownColors =
    foldable && !showAll ? colors.slice(0, FOLDED_COLORS) : colors;
  return (
    <Properties.Section label='Selection colors'>
      <div ref={rows} aria-busy={binding.pending}>
        <SelectionColorRows
          colors={shownColors}
          pinnedIndex={
            open
              ? Math.max(0, Math.min(open.rowIndex, shownColors.length - 1))
              : null
          }
        >
          {(entry, index) => {
            const canEdit = !binding.pending || open?.entry.key === entry.key;
            const label =
              entry.boundPath ??
              (entry.paint.type === 'solid'
                ? rgbaToHex(entry.paint.color).slice(1).toUpperCase()
                : 'Gradient');
            const opacity =
              entry.paint.type === 'solid'
                ? effectiveSolidOpacity(entry.paint.color, entry.opacity)
                : entry.opacity;
            return (
              <SelectionColorField
                key={entry.key}
                index={index}
                paint={entry.paint}
                label={label}
                bound={entry.boundPath !== null}
                opacity={opacity}
                disabled={!canEdit}
                offersTokens={
                  entry.boundPath === null &&
                  entry.paint.type === 'solid' &&
                  entry.occurrences.length > 0
                }
                onOpen={(anchor, tab) =>
                  show(entry, anchor, entry.boundPath ? 'tokens' : tab)
                }
              />
            );
          }}
        </SelectionColorRows>
      </div>
      {foldable && (
        <button
          type='button'
          aria-expanded={showAll}
          className='mt-2 flex h-6 items-center rounded-md text-control text-app-label-muted transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30'
          onClick={() => setShowAll(!showAll)}
        >
          {showAll
            ? 'Show fewer'
            : `Show ${colors.length - FOLDED_COLORS} more`}
        </button>
      )}
      {open && (
        <EditorColorPickerPopover
          key={open.key}
          anchorElement={open.anchor}
          paint={open.paint}
          opacity={open.opacity}
          capabilities={{
            ...FULL_PAINT_PICKER,
            advanced: false,
            paintTypes: containsText
              ? ['solid']
              : FULL_PAINT_PICKER.paintTypes.filter((type) => type !== 'image'),
          }}
          onClose={close}
          outsidePress={(event) => {
            const trigger =
              event.target instanceof Element
                ? event.target.closest('[data-selection-color-picker-trigger]')
                : null;
            return !trigger || !rows.current?.contains(trigger);
          }}
          onChange={(picked, pickedOpacity) => {
            const { paint, opacity } = editOfSelectionColor(
              open.entry,
              picked,
              pickedOpacity,
            );
            if (paint.type === 'image' || paint.type === 'program') return;
            setOpen((current) =>
              current ? { ...current, paint, opacity } : null,
            );
            binding.change(open.entry, paint, opacity);
          }}
          onInteractionStart={() => {
            interactionBase.current = {
              paint: open.paint,
              opacity: open.opacity,
            };
            setOpen((current) =>
              current ? { ...current, dragging: true } : null,
            );
            binding.begin(open.entry);
          }}
          onInteractionEnd={() => {
            interactionBase.current = null;
            setOpen((current) =>
              current ? { ...current, dragging: false } : null,
            );
            binding.end();
          }}
          onInteractionCancel={() => {
            binding.cancel();
            const baseline = interactionBase.current;
            interactionBase.current = null;
            setOpen((current) =>
              current ? { ...current, ...baseline, dragging: false } : null,
            );
          }}
          onSampleSource={(source, context) => {
            if (
              source.type !== 'color' ||
              !supportsTokens ||
              (context.paint.type !== 'solid' &&
                context.selectedGradientStopId === undefined)
            )
              return false;
            binding.bind(open.entry, source.path, {
              source: source.source,
              ...(context.selectedGradientStopId === undefined
                ? {}
                : { stopId: context.selectedGradientStopId }),
            });
            close();
          }}
          onCreateSampledSource={(color, context) => {
            if (
              !supportsTokens ||
              (context.paint.type !== 'solid' &&
                context.selectedGradientStopId === undefined)
            )
              return false;
            binding.createToken(
              open.entry,
              { type: 'solid', color },
              open.anchor,
              context.selectedGradientStopId,
            );
            close();
          }}
          extraTab={
            supportsTokens
              ? {
                  title: 'Tokens',
                  icon: (
                    <SelectPoint3d
                      aria-hidden='true'
                      size={16}
                      strokeWidth={1.5}
                    />
                  ),
                  initiallyActive: open.tab === 'tokens',
                  content: (context) => {
                    const occurrence = open.entry.occurrences[0]!;
                    const addressed = colorPickerBindingTarget(
                      occurrence.paintBinding,
                      context.selectedGradientStopId === undefined
                        ? undefined
                        : selectionColorStopId(
                            open.entry,
                            occurrence,
                            context.selectedGradientStopId,
                          ),
                    );
                    const color = context.color;
                    if (!addressed || !color) return null;
                    const stop =
                      context.selectedGradientStopId === undefined
                        ? undefined
                        : { stopId: context.selectedGradientStopId };
                    return (
                      <ColorPickerTokenList
                        target={addressed}
                        sceneTarget={occurrence.target}
                        onPick={(token) => {
                          binding.bind(open.entry, token.name, stop);
                          close();
                        }}
                        onDetach={() => {
                          binding.bind(open.entry, null, stop);
                          close();
                        }}
                        onCreateFromValue={() => {
                          binding.createToken(
                            open.entry,
                            { type: 'solid', color },
                            open.anchor,
                            context.selectedGradientStopId,
                          );
                          close();
                        }}
                      />
                    );
                  },
                }
              : undefined
          }
        />
      )}
    </Properties.Section>
  );
}
