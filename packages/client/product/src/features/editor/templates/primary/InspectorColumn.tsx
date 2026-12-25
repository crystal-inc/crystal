import { useCallback, useState, type ReactNode } from 'react';
import { ChevronDown } from '@repo/ui-kit/icons';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  EDITOR_STORAGE_KEYS,
  editorPanelPersistence,
} from '@/features/editor/core/storage/editorStorage';
import {
  PROPERTIES_PANEL_DEFAULT_HEIGHT,
  PROPERTIES_PANEL_MIN_HEIGHT,
  RIGHT_PANEL_MODULE_RADIUS,
} from '@/shared/app-shell/metrics';
import { Panel, usePanelController } from '@/shared/panel';
import { usePanelElementHeight } from '@/shared/panel/hooks/usePanelElementHeight';
import {
  connectScrollFade,
  SCROLL_FADE_MASK,
} from '@/shared/scroll/connectScrollFade';

/**
 * The inspector's card: as tall as what it shows, up to the height the reader
 * gave it and the room there is, and scrolling past that. What runs past its
 * end fades inside it, over an arrow that opens the card up to all of it, and
 * back. The canvas around the card stays clickable.
 */
export function InspectorColumn({ children }: { children: ReactNode }) {
  const limit = usePanelController({
    side: 'top',
    defaultSize: PROPERTIES_PANEL_DEFAULT_HEIGHT,
    minSize: PROPERTIES_PANEL_MIN_HEIGHT,
    maxSize: Number.POSITIVE_INFINITY,
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.inspectorHeight,
    }),
  });
  const [room, roomRef] = usePanelElementHeight();
  const [height, columnRef] = usePanelElementHeight();
  const [contentHeight, contentRef] = usePanelElementHeight();
  // Where the arrow brings the card back to.
  const [restHeight, setRestHeight] = useState(() =>
    Math.min(limit.state.size, PROPERTIES_PANEL_DEFAULT_HEIGHT),
  );
  // A drag is followed as it goes; only the arrow's own step is animated.
  const [stepping, setStepping] = useState(false);
  const connectScroller = useCallback((scroller: HTMLDivElement | null) => {
    const content = scroller?.firstElementChild;
    if (!scroller || !(content instanceof HTMLElement)) return;
    return connectScrollFade(scroller, content, 'y');
  }, []);

  const maxSize = room ?? limit.state.size;
  const shown = Math.min(limit.state.size, maxSize);
  const needed = contentHeight ?? 0;
  const more = needed > shown && shown < maxSize;
  const less = !more && needed > restHeight && shown > restHeight;

  return (
    <div ref={roomRef} className='flex h-full min-h-0 flex-col'>
      <div
        ref={columnRef}
        data-inspector-column
        className={cn(
          'relative flex min-h-0 flex-col',
          stepping &&
            'transition-[max-height] duration-200 ease-[var(--motion-ease-out)] motion-reduce:transition-none',
        )}
        style={{ maxHeight: shown }}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget) setStepping(false);
        }}
      >
        <FloatingContainer
          tone='panel'
          radius={RIGHT_PANEL_MODULE_RADIUS}
          className='pointer-events-auto flex min-h-0 flex-col has-[[data-properties-panel]:empty]:hidden'
        >
          <Panel.Body
            ref={connectScroller}
            data-properties-scroll=''
            style={{
              maskImage: SCROLL_FADE_MASK.y,
              WebkitMaskImage: SCROLL_FADE_MASK.y,
            }}
          >
            <div ref={contentRef}>{children}</div>
          </Panel.Body>
          {more || less ? (
            <button
              type='button'
              aria-label={
                more ? 'Show all properties' : 'Show fewer properties'
              }
              // Above the height handle, which keeps the edge below it.
              className='relative z-[51] mb-1 flex h-6 shrink-0 items-center justify-center text-app-label-muted transition-colors hover:text-foreground focus-visible:rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground/30'
              onClick={() => {
                setStepping(true);
                if (more) setRestHeight(shown);
                limit.actions.resize(more ? maxSize : restHeight);
              }}
            >
              <ChevronDown
                aria-hidden='true'
                size={16}
                className={cn(less && 'rotate-180')}
              />
            </button>
          ) : null}
        </FloatingContainer>
        <Panel.ResizeHandle />
        {/* A drag starts from the height on screen: a short selection leaves
            the card under its limit. */}
        <Panel.Provider
          state={{ ...limit.state, size: height ?? limit.state.size }}
          actions={{
            ...limit.actions,
            resize: (size) => {
              const next = Math.min(size, maxSize);
              setStepping(false);
              setRestHeight(Math.min(next, PROPERTIES_PANEL_DEFAULT_HEIGHT));
              limit.actions.resize(next);
            },
          }}
          meta={{ minSize: limit.meta.minSize, maxSize }}
        >
          <Panel.ResizeHandle label='Resize inspector height' />
        </Panel.Provider>
      </div>
    </div>
  );
}
