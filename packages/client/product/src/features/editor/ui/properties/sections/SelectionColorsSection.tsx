import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { useMemo, useRef, useState } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { generateId } from '@repo/shared';
import {
  ColorSwatch,
  effectiveSolidOpacity,
  normalizeSolidOpacity,
} from '@repo/ui-kit/color';
import { SelectPoint3d } from '@repo/ui-kit/icons';
import { InputRow } from '@repo/ui-kit/inputs/InputRow';
import { rgbaToHex } from '@repo/paint';
import {
  selectionColorOccurrenceMatches,
  type SelectionColor,
} from '@/features/editor/core/operations/selection-colors/collectSelectionColors';
import { useSelectionColors } from '../hooks/useSelectionColors';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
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
import { SelectionColorRows } from './SelectionColorRows';

interface OpenColor {
  readonly entry: SelectionColor;
  readonly anchor: HTMLElement;
  readonly paint: SelectionColor['paint'];
  readonly opacity: number;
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
      tab,
      key: ++nextKey.current,
      rowIndex: binding.colors.findIndex((color) => color.key === entry.key),
    });
  };
  if (!binding.visible && !open) return null;
  const supportsTokens = open !== null && open.entry.occurrences.length > 0;
  const containsText =
    open?.entry.occurrences.some((occurrence) => occurrence.kind === 'text') ??
    false;
  const isEdited = (occurrence: SelectionColor['occurrences'][number]) =>
    open?.entry.occurrences.some((original) =>
      selectionColorOccurrenceMatches(original, occurrence),
    ) ?? false;
  const liveEntry = open
    ? binding.colors.find((entry) => entry.occurrences.some(isEdited))
    : undefined;
  const colors = open
    ? binding
        .colorsForPinned(open.entry)
        .toSpliced(Math.max(0, open.rowIndex), 0, {
          ...open.entry,
          kind: liveEntry?.kind ?? open.entry.kind,
          boundPath: liveEntry?.boundPath ?? null,
          paint: open.paint,
          opacity: open.opacity,
        })
    : binding.colors;
  return (
    <Properties.Section label='Selection colors'>
      <div ref={rows} aria-busy={binding.pending}>
        <SelectionColorRows
          colors={colors}
          pinnedIndex={
            open
              ? Math.max(0, Math.min(open.rowIndex, colors.length - 1))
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
              entry.paint.type === 'solid' && entry.boundPath === null
                ? effectiveSolidOpacity(entry.paint.color, entry.opacity)
                : entry.opacity;
            const changeOpacity = (value: number) => {
              if (!canEdit) return;
              if (entry.paint.type !== 'solid' || entry.boundPath !== null)
                binding.change(entry, entry.paint, value / 100);
              else {
                const normalized = normalizeSolidOpacity(
                  entry.paint.color,
                  value / 100,
                );
                binding.change(
                  entry,
                  { ...entry.paint, color: normalized.color },
                  normalized.opacity,
                );
              }
            };
            return (
              <Properties.Field key={entry.key}>
                <div
                  role='group'
                  aria-label={`Selection color ${index + 1}`}
                  aria-disabled={!canEdit || undefined}
                  className='grid min-w-0 grid-cols-[minmax(0,1fr)_64px]'
                >
                  <InputRow className='min-w-0 mr-2'>
                    <span
                      className='inline-flex'
                      data-selection-color-picker-trigger
                    >
                      <ColorSwatch
                        paint={entry.paint}
                        size={18}
                        appearance='flat'
                        ariaLabel={`Edit selection color ${label}`}
                        onClick={(event) => {
                          if (event.currentTarget instanceof HTMLElement)
                            show(
                              entry,
                              event.currentTarget,
                              entry.boundPath ? 'tokens' : 'paint',
                            );
                        }}
                      />
                    </span>
                    <OverflowFadeText
                      title={entry.boundPath ?? label}
                      className='flex-1 text-control text-foreground-secondary'
                    >
                      {label}
                    </OverflowFadeText>
                    {entry.paint.type === 'solid' &&
                      entry.occurrences.length > 0 && (
                        <button
                          type='button'
                          className='flex size-5 shrink-0 items-center justify-center text-foreground-muted hover:text-foreground'
                          aria-label={`Apply token to selection color ${label}`}
                          data-selection-color-picker-trigger
                          onClick={(event) =>
                            show(entry, event.currentTarget, 'tokens')
                          }
                        >
                          <SelectPoint3d size={13} />
                        </button>
                      )}
                  </InputRow>
                  <div className='min-w-0 border-l border-[var(--panel-separator)] pl-2'>
                    <PropertyInput
                      value={Math.round(opacity * 100)}
                      ariaLabel={`Selection color ${label} opacity`}
                      labelTooltip='Opacity'
                      suffix='%'
                      min={0}
                      max={100}
                      onChange={changeOpacity}
                      editBinding={{
                        begin: () => {
                          if (canEdit) binding.begin(entry);
                        },
                        write: changeOpacity,
                        end: binding.end,
                        cancel: binding.cancel,
                      }}
                    />
                  </div>
                </div>
              </Properties.Field>
            );
          }}
        </SelectionColorRows>
      </div>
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
          onChange={(paint, opacity) => {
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
            binding.begin(open.entry);
          }}
          onInteractionEnd={() => {
            interactionBase.current = null;
            binding.end();
          }}
          onInteractionCancel={() => {
            binding.cancel();
            const baseline = interactionBase.current;
            interactionBase.current = null;
            if (baseline)
              setOpen((current) =>
                current ? { ...current, ...baseline } : null,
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
