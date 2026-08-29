import type { CSSProperties, MouseEvent } from 'react';
import { useDraftEditor } from '@repo/ui-kit/hooks';
import { X } from '@repo/ui-kit/icons';
import { useDraggable } from '@repo/ui-kit/list/drag';
import { cn } from '@repo/ui-kit/utils/cn';
import { PageStripInsertionIndicator } from './PageStripInsertionIndicator';
import { usePageTabWorkSurfaceCandidate } from './PageTabWorkSurfaceBridge';
import {
  PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
  PAGE_TAB_CONNECTED_CENTER_CLASS_NAME,
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
  PAGE_TAB_HEIGHT_CLASS_NAME,
  PAGE_TAB_RADIUS_CLASS_NAME,
} from './styles';

interface PageTabProps {
  id: string;
  name: string;
  active: boolean;
  workSurfaceCandidate: boolean;
  selected: boolean;
  editing: boolean;
  insertBefore: boolean;
  insertAfter: boolean;
  /** Absent when this page cannot be removed — the last one standing. */
  onDelete?: () => void;
  onActivate: (event: MouseEvent<HTMLButtonElement>) => void;
  onContextMenu: () => void;
  onStartRename: () => void;
  onRename: (next: string) => void;
  onEditComplete: () => void;
}

export function PageTab({
  id,
  name,
  active,
  workSurfaceCandidate,
  selected,
  editing,
  insertBefore,
  insertAfter,
  onDelete,
  onActivate,
  onContextMenu,
  onStartRename,
  onRename,
  onEditComplete,
}: PageTabProps) {
  const { ref, isDragging } = useDraggable(id);
  const { candidateRef, connected, canvasColor } =
    usePageTabWorkSurfaceCandidate(workSurfaceCandidate && !isDragging);
  const wrapperStyle = connected
    ? ({ '--page-tab-connected-bg': canvasColor } as CSSProperties)
    : undefined;
  // Not while renaming: the field wants the whole tab, and a delete control
  // beside a half-typed name is an easy mis-click.
  const deletable = onDelete !== undefined && !editing;

  return (
    <span
      ref={candidateRef}
      className={cn(
        'group relative flex h-full w-full min-w-0 items-center',
        connected && 'z-10',
        isDragging && 'opacity-40',
      )}
      style={wrapperStyle}
    >
      {insertBefore ? <PageStripInsertionIndicator side='before' /> : null}
      {connected ? <ConnectedPageTabShoulders /> : null}
      {connected ? <ConnectedPageTabBlurBand /> : null}
      {editing ? (
        <PageTabNameInput
          name={name}
          connected={connected}
          onRename={onRename}
          onFinish={onEditComplete}
        />
      ) : (
        <button
          ref={ref}
          type='button'
          role='tab'
          data-page-tab-id={id}
          data-selected={selected}
          // Whether this tab merges into the work surface below it, or falls
          // back to a free-standing capsule. Published as STATE because it is a
          // decision — the surface has to be there, and adjacent — and the look
          // that follows from it is free to change without anything having to
          // rediscover the decision from a class name.
          data-connected={connected}
          aria-selected={active}
          title={name}
          onClick={onActivate}
          onContextMenu={onContextMenu}
          onDoubleClick={onStartRename}
          className={cn(
            'flex w-full min-w-0 items-center text-label font-medium leading-[1.25] transition-[border-color,color,background-color,box-shadow,opacity]',
            // The label stops short of the delete control rather than sliding
            // under it, so a long name ellipsises where the X begins.
            deletable ? 'pl-4 pr-7' : 'px-4',
            connected
              ? PAGE_TAB_CONNECTED_CENTER_CLASS_NAME
              : active
                ? [
                    'border border-[var(--page-tab-active-edge)]',
                    PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
                    PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
                  ]
                : [
                    'text-foreground-secondary hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground',
                    PAGE_TAB_CONTROL_GEOMETRY_CLASS_NAME,
                  ],
            PAGE_STRIP_FOCUS_RING_CLASS_NAME,
            selected &&
              !active && [
                PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
                'bg-[var(--page-tab-selected-bg)] text-foreground shadow-[inset_0_0_0_1px_var(--page-tab-selected-edge)] hover:bg-[var(--page-tab-selected-bg)]',
              ],
          )}
        >
          <span className='truncate'>{name}</span>
        </button>
      )}
      {deletable ? (
        <button
          type='button'
          aria-label={`Delete ${name}`}
          title={`Delete ${name}`}
          onClick={(event) => {
            event.stopPropagation();
            onDelete();
          }}
          className={cn(
            // Centred on the WRAPPER, which is the one box both tab shapes
            // share a middle with: the connected tab runs 6..43 with 6px of
            // bottom padding and a plain one is 28px centred in the strip, so
            // both put their text on 21.5 — and so does this.
            // Hover only — the active tab does not keep it. `focus-visible`
            // stays because a keyboard user would otherwise tab onto a control
            // that is not on screen.
            'absolute right-1.5 top-1/2 z-30 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-foreground-secondary opacity-0 transition-[opacity,color,background-color] hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100',
            PAGE_STRIP_FOCUS_RING_CLASS_NAME,
          )}
        >
          <X aria-hidden='true' size={12} strokeWidth={2} />
        </button>
      ) : null}
      {insertAfter ? <PageStripInsertionIndicator side='after' /> : null}
    </span>
  );
}

/** Only the part of the renderer that physically enters the last 10px of the
 * connected tab is sampled. The titlebar remains opaque everywhere outside
 * the tab silhouette, so this rectangle can include both shoulders without
 * turning any neighbouring canvas or chrome into glass. */
function ConnectedPageTabBlurBand() {
  return (
    <span
      aria-hidden='true'
      data-native-toolbar-glass='tabBlur'
      className='page-tab-connected-blur-band pointer-events-none absolute right-[-10px] bottom-px left-[-10px] z-10 h-[10px]'
    />
  );
}

/** The concave fillets either side of a connected tab, where the tab flares out
 *  into the bar. Each is a quarter-disc of canvas colour, tangent to the
 *  horizontal at its own bottom edge — so that edge has to sit on the WORK
 *  SURFACE'S TOP, not on the tab's. The tab overhangs it by the one pixel it
 *  laps onto the canvas (`pb-px`), which is why these sit at `bottom-px`: at
 *  `bottom-0` the arc reaches tangency a pixel below the bar and is cut off
 *  mid-curve at x = sqrt(r² - (r-1)²) ≈ 4.4px, leaving a visible hard corner
 *  against the contour, whose own shoulder IS tangent at the surface top. */
function ConnectedPageTabShoulders() {
  return (
    <>
      <span
        aria-hidden='true'
        data-page-tab-shoulder='left'
        className='page-tab-shoulder-surface pointer-events-none absolute bottom-px left-[-10px] z-20 h-[10px] w-[11px]'
        style={{
          backgroundImage:
            'radial-gradient(circle at top left, transparent 0 10px, var(--page-tab-connected-bg) 10px)',
        }}
      />
      <span
        aria-hidden='true'
        data-page-tab-shoulder='right'
        className='page-tab-shoulder-surface pointer-events-none absolute right-[-10px] bottom-px z-20 h-[10px] w-[11px]'
        style={{
          backgroundImage:
            'radial-gradient(circle at top right, transparent 0 10px, var(--page-tab-connected-bg) 10px)',
        }}
      />
    </>
  );
}

function PageTabNameInput({
  name,
  connected,
  onRename,
  onFinish,
}: {
  name: string;
  connected: boolean;
  onRename: (next: string) => void;
  onFinish: () => void;
}) {
  const { bindings } = useDraftEditor<string>({
    external: name,
    onCommit: (next) => onRename(next.trim()),
  });

  return (
    <div
      className={cn(
        'w-full min-w-0 overflow-hidden',
        connected
          ? PAGE_TAB_CONNECTED_CENTER_CLASS_NAME
          : PAGE_TAB_HEIGHT_CLASS_NAME,
        !connected && PAGE_TAB_RADIUS_CLASS_NAME,
        !connected && PAGE_TAB_CAPSULE_SURFACE_CLASS_NAME,
      )}
    >
      <input
        autoFocus
        type='text'
        name='page-name'
        aria-label='Page name'
        autoComplete='off'
        spellCheck={false}
        {...bindings}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={() => {
          bindings.onBlur();
          onFinish();
        }}
        /* No focus ring. Every other page-strip control gets one because a
           keyboard user has no other sign it is the one that will act; a text
           field being edited has the caret and its own selection saying so,
           and a ring around the tab it lives in reads as a second border. */
        className={cn(
          'h-full w-full min-w-0 appearance-none border-0 bg-transparent px-4 text-label font-medium leading-[1.25] outline-none',
          connected
            ? 'rounded-t-[10px] rounded-b-none'
            : PAGE_TAB_RADIUS_CLASS_NAME,
        )}
      />
    </div>
  );
}
