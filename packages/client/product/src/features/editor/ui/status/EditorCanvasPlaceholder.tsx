import {
  useCallback,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import {
  getOpeningProgress,
  openingBarPosition,
  subscribeOpeningProgress,
  type OpeningProgress,
} from '@/features/editor/core/opening/openingProgress';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';
import { LOADING_PULSE_CLASS_NAME, useLoadingPulsePhase } from './LoadingBar';
import { LoadingTrack } from '@/shared/components/LoadingTrack';
import { useOpeningNote } from '@/features/editor/core/hooks/useOpeningNote';

/**
 * Where the loading bar centres: the canvas OPENING when the placeholder is
 * drawn on the editor's window-pinned canvas surface (which publishes the
 * opening as `--canvas-opening-*`), else the placeholder's own box — which on
 * the loading surface IS the pane. Either way the bar sits on the pane's
 * centre, so it does not move when the editor takes over.
 */
const OPENING_BOX_STYLE: CSSProperties = {
  left: 'var(--canvas-opening-x, 0px)',
  top: 'var(--canvas-opening-y, 0px)',
  width: 'var(--canvas-opening-width, 100%)',
  height: 'var(--canvas-opening-height, 100%)',
};

/**
 * What the canvas shows before it has painted the document: a quiet field in
 * the canvas's place, pulsing gently, with a loading bar at its centre.
 *
 * ONE component on both sides of the editor mounting. The loading surface draws
 * it in its canvas pane while the file opens; the mounted editor keeps it over
 * its canvas until the renderer reports the first painted frame, so the canvas
 * region never changes appearance between the two — it goes from this
 * placeholder straight to the document.
 *
 * `lifted` fades it out (150 ms, none under reduced motion) and it then leaves
 * the tree. Purely presentational: whoever renders it decides when it lifts.
 */
export function EditorCanvasPlaceholder({
  lifted = false,
  workspaceId,
  canvasColor,
  className,
  style,
  children,
}: {
  readonly lifted?: boolean;
  /**
   * The colour the canvas will paint when the document shows: the page's own, when the caller
   * knows it, else the theme's default canvas — so the field never changes colour as it lifts.
   */
  readonly canvasColor?: string;
  /** The file being opened: the loading bar shows how far its opening has come. */
  readonly workspaceId?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  /** Drawn over the pulse: a picture of the file, when one is known. */
  readonly children?: ReactNode;
}) {
  const [gone, setGone] = useState(false);
  const phase = useLoadingPulsePhase();
  const note = useOpeningNote(workspaceId);
  const { theme } = useTheme();
  if (gone) return null;
  const background =
    canvasColor ?? resolveWorkSurfaceColor(DEFAULT_WORK_SURFACE_COLOR, theme);
  return (
    <div
      role={lifted ? undefined : 'status'}
      aria-label={lifted ? undefined : 'Loading canvas'}
      aria-busy={lifted ? undefined : true}
      aria-hidden={lifted || undefined}
      className={cn(
        'pointer-events-none absolute inset-0 overflow-hidden transition-opacity duration-150 ease-out motion-reduce:transition-none',
        lifted && 'opacity-0',
        className,
      )}
      style={{ ...phase, background, ...style }}
      onTransitionEnd={(event) => {
        if (lifted && event.target === event.currentTarget) setGone(true);
      }}
    >
      <div
        aria-hidden='true'
        className={cn(
          'absolute inset-0 bg-foreground/[0.025]',
          LOADING_PULSE_CLASS_NAME,
        )}
      />
      {children}
      {/* The bar always reads over the file's picture: `isolate` keeps whatever
          stacking the picture brings inside it, and the bar's own layer sits above. */}
      <div
        aria-hidden='true'
        className='absolute z-10 flex items-center justify-center'
        style={OPENING_BOX_STYLE}
      >
        <div className='relative'>
          <CanvasLoadingBar workspaceId={workspaceId} />
          {/* What the wait is for, when it is more than opening (an import):
              under the bar, so the bar stays where opening the file puts it. */}
          {note ? (
            <p className='absolute left-1/2 top-full mt-3 -translate-x-1/2 whitespace-nowrap text-[13px] leading-5 text-foreground-muted'>
              {note}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** How long the bar takes to fill once the file is open. */
const FILL_MS = 150;

/**
 * The loading bar: an ink fill across a faint track, standing on how far
 * opening the file has come (`openingProgress`) and full only once the canvas
 * has painted it. Between milestones it advances at the pace the same stretch
 * took last time, as a compositor animation, so it keeps moving while the
 * document's decode holds the thread. A soft band sweeps the unfilled track
 * meanwhile, so a bar standing between milestones never reads as frozen.
 * Decorative — the placeholder announces the loading state. Under reduced
 * motion it moves only at milestones and the sweep is off.
 */
function CanvasLoadingBar({ workspaceId }: { readonly workspaceId?: string }) {
  const drive = useCallback(
    (fill: HTMLSpanElement | null) => {
      if (!fill || workspaceId === undefined) return;
      const still =
        globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ??
        false;
      let current: OpeningProgress | null = null;
      let animation: Animation | null = null;
      const show = (from: number, to: number, ms: number) => {
        animation?.cancel();
        animation = null;
        if (still || ms <= 0 || typeof fill.animate !== 'function') {
          fill.style.transform = `scaleX(${still ? from : to})`;
          return;
        }
        fill.style.transform = `scaleX(${to})`;
        animation = fill.animate(
          [{ transform: `scaleX(${from})` }, { transform: `scaleX(${to})` }],
          { duration: ms, easing: 'linear' },
        );
      };
      const follow = (progress: OpeningProgress | null) => {
        if (progress === null) return;
        const at = performance.now();
        const shown = current ? openingBarPosition(current, at) : 0;
        current = progress;
        if (progress.done) {
          show(shown, 1, FILL_MS);
          return;
        }
        const from = Math.max(shown, openingBarPosition(progress, at));
        const target = openingBarPosition(progress, Number.POSITIVE_INFINITY);
        const remaining = progress.expectedMs - (at - progress.reachedAt);
        show(from, target, Math.max(remaining, 0));
      };
      follow(getOpeningProgress(workspaceId));
      const unsubscribe = subscribeOpeningProgress(workspaceId, follow);
      return () => {
        unsubscribe();
        animation?.cancel();
      };
    },
    [workspaceId],
  );
  return (
    <LoadingTrack>
      <span
        ref={drive}
        className='relative block h-full w-full origin-left rounded-full bg-foreground'
        style={{ transform: 'scaleX(0)' }}
      />
    </LoadingTrack>
  );
}
