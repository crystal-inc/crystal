'use client';

import { useRef, useState, type CSSProperties, type JSX } from 'react';
import { GrainFog, type GrainFogSettings } from './grain-fog';

/**
 * The brand's fog over cobalt at a button's scale: small clouds, enough of
 * them to read inside 36px, and the grain kept fine. Drawn once, not
 * drifting: a frame loop for one button is not worth its cost.
 */
const BUTTON_FOG: GrainFogSettings = {
  calmPoint: [0.5, 0.5],
  calmRadius: 0,
  calmStrength: 0,
  depth: 55,
  fogAmount: 55,
  fogScale: 48,
  grain: 22,
};

/**
 * How long a blank key works before its button shows: the editor's read
 * scan (AGENT_CANVAS_SCAN_MS.read in @repo/product), which directions.css
 * plays over the key.
 */
const WORKING_MS = 1050;

/** The editor's loader wave (agentWorkIndicatorTiming in @repo/product). */
const LOADER_DELAYS_MS = [90, 180, 270, 0, 90, 180, 90, 180, 270] as const;

/** How much later each key farther from the kept one lets its button go. */
const CLEAR_STAGGER_MS = 28;

/**
 * The keyboard's arrival (directions.css, once it is scrolled to): the keys
 * holding a style come in one by one from the middle of them outwards, the
 * first after ENTER_FIRST_MS and each ENTER_STYLE_STEP_MS after the last;
 * the blank caps come in round them as a ripple, ENTER_BLANK_STEP_MS later
 * for each step of distance from that middle.
 */
const ENTER_FIRST_MS = 120;
const ENTER_STYLE_STEP_MS = 90;
const ENTER_BLANK_STEP_MS = 70;

type Style = { readonly id: string; readonly name: string };

/** One key: its style (none for a blank cap) and its span of the row. */
export type DirectionKey = readonly [string | null, number];

/** A key the reader had the agent fill: its style, and whether it is done. */
type Made = { readonly style: Style; readonly done: boolean };

/**
 * The directions' keyboard, and a small play of choosing a direction. A
 * blank cap, clicked, is worked on as the editor shows the agent working on
 * the canvas (the frame, the loader, the scan), then shows the button in the
 * next style of `generated`; nothing is generated, the styles are drawn in
 * directions.css like the others. Clicking a key with a button checks it,
 * one at a time. Clicking the checked key again keeps it: every other
 * button leaves, the nearest first. Once more, and they come back and the
 * check goes.
 */
export function DirectionKeys({
  rows,
  label,
  button,
  styles,
  generated,
}: {
  rows: readonly (readonly DirectionKey[])[];
  label: string;
  button: string;
  styles: readonly Style[];
  generated: readonly Style[];
}): JSX.Element {
  const names = new Map(styles.map((style) => [style.id, style.name]));
  const [made, setMade] = useState<ReadonlyMap<string, Made>>(new Map());
  const [checked, setChecked] = useState<string | null>(null);
  const [cleared, setCleared] = useState<ReadonlySet<string>>(new Set());
  const next = useRef(0);

  // Every key's place, for the order in which the others leave.
  const keys = rows.flatMap((row, rowIndex) => {
    let column = 0;
    return row.map(([variant, span], keyIndex) => {
      const centre = column + span / 2;
      column += span;
      return { id: `${rowIndex}-${keyIndex}`, variant, span, rowIndex, centre };
    });
  });
  const place = new Map(keys.map((key) => [key.id, key]));
  const arrival = arrivalDelays(keys);

  /** The style a key shows now, if any. */
  function shown(id: string): Style | undefined {
    if (cleared.has(id)) return undefined;
    const result = made.get(id);
    if (result) return result.done ? result.style : undefined;
    const variant = place.get(id)?.variant;
    return variant
      ? { id: variant, name: names.get(variant) ?? variant }
      : undefined;
  }

  function generate(id: string): void {
    const style = generated[next.current % generated.length];
    if (!style) return;
    next.current += 1;
    setCleared((current) => without(current, id));
    setMade((current) => new Map(current).set(id, { style, done: false }));
    // A keyboard the page has let go of by then takes this as a no-op.
    setTimeout(() => {
      setMade((current) =>
        current.get(id)?.style === style
          ? new Map(current).set(id, { style, done: true })
          : current,
      );
    }, WORKING_MS);
  }

  function press(id: string): void {
    if (made.get(id)?.done === false) return;
    if (!shown(id)) {
      generate(id);
      return;
    }
    if (checked !== id) {
      setChecked(id);
      return;
    }
    if (cleared.size > 0) {
      // The others back, and the choice let go with them.
      setCleared(new Set());
      setChecked(null);
      return;
    }
    setCleared(
      new Set(
        keys
          .filter((key) => key.id !== id && shown(key.id))
          .map((key) => key.id),
      ),
    );
  }

  const kept = checked ? place.get(checked) : undefined;

  return (
    <div aria-label={label} className='direction-keys' role='img'>
      {keys.map(({ id, variant, span, rowIndex, centre }) => {
        const result = made.get(id);
        const style = shown(id);
        const working = result?.done === false;
        // Nearest the kept key first, out to the far ends of the keyboard.
        const delay = kept
          ? Math.round(
              Math.hypot((centre - kept.centre) / 5, rowIndex - kept.rowIndex) *
                CLEAR_STAGGER_MS,
            )
          : 0;
        // What a key leaves showing as it goes: its last style, fading.
        const leaving = cleared.has(id)
          ? (result?.style ??
            (variant
              ? { id: variant, name: names.get(variant) ?? variant }
              : undefined))
          : undefined;

        return (
          <span
            className='direction-key'
            data-blank={variant ? undefined : ''}
            data-checked={checked === id && style ? '' : undefined}
            data-cleared={cleared.has(id) ? '' : undefined}
            data-state={
              working ? 'working' : result && style ? 'made' : undefined
            }
            data-variant={variant ?? undefined}
            key={id}
            onClick={() => press(id)}
            style={
              {
                '--span': span,
                '--leave-delay': `${delay}ms`,
                '--enter-delay': `${arrival.get(id) ?? 0}ms`,
              } as CSSProperties
            }
          >
            {working ? <WorkingAgent /> : null}
            {style || leaving ? (
              <>
                <span className='direction-legend'>
                  {(style ?? leaving)?.name}
                </span>
                <StyledButton
                  label={button}
                  variant={(style ?? leaving)?.id ?? ''}
                />
              </>
            ) : null}
            {checked === id && style ? <Check /> : null}
          </span>
        );
      })}
    </div>
  );
}

/** Each key's arrival delay, in ms (ENTER_* above). */
function arrivalDelays(
  keys: readonly {
    id: string;
    variant: string | null;
    rowIndex: number;
    centre: number;
  }[],
): ReadonlyMap<string, number> {
  const styled = keys.filter((key) => key.variant);
  const middle = {
    centre: average(styled.map((key) => key.centre)),
    row: average(styled.map((key) => key.rowIndex)),
  };
  // A row apart counts as far as five columns, as the keys leave.
  const distance = (key: (typeof keys)[number]) =>
    Math.hypot((key.centre - middle.centre) / 5, key.rowIndex - middle.row);
  const delays = new Map<string, number>();
  [...styled]
    .sort((a, b) => distance(a) - distance(b))
    .forEach((key, order) =>
      delays.set(key.id, ENTER_FIRST_MS + order * ENTER_STYLE_STEP_MS),
    );
  for (const key of keys)
    if (!key.variant)
      delays.set(key.id, Math.round(distance(key) * ENTER_BLANK_STEP_MS));
  return delays;
}

function average(values: readonly number[]): number {
  return values.length === 0
    ? 0
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function without(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!set.has(id)) return set;
  const copy = new Set(set);
  copy.delete(id);
  return copy;
}

/** The editor's agent at work on a layer: its frame, loader and scan. */
function WorkingAgent(): JSX.Element {
  return (
    <>
      <span className='direction-agent-frame' />
      <span className='direction-agent-scan' />
      <span className='direction-agent-loader'>
        {LOADER_DELAYS_MS.map((delay, index) => (
          <i key={index} style={{ animationDelay: `${delay}ms` }} />
        ))}
      </span>
    </>
  );
}

function Check(): JSX.Element {
  return (
    <span className='direction-check'>
      <svg fill='none' viewBox='0 0 12 12'>
        <path
          d='M2.5 6.2 4.9 8.5 9.5 3.5'
          stroke='currentColor'
          strokeLinecap='round'
          strokeLinejoin='round'
          strokeWidth='1.6'
        />
      </svg>
    </span>
  );
}

function StyledButton({
  label,
  variant,
}: {
  label: string;
  variant: string;
}): JSX.Element {
  return (
    <span className='direction-button' data-variant={variant}>
      {variant === 'shader' ? (
        <GrainFog
          className='direction-button-fog'
          settings={BUTTON_FOG}
          still
        />
      ) : null}
      {label}
    </span>
  );
}
