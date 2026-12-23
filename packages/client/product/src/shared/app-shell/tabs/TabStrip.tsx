import {
  useRef,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import { useMountEffect } from '@repo/shared/react';
import type { IconComponent } from '@repo/ui-kit/icons';
import { DragProvider } from '@repo/ui-kit/list/drag';
import { REPLAY_PRIVATE } from '@/features/observability/replayMasking';
import { APP_SHELL_FOREGROUND_Z_INDEX } from '../metrics';
import { SCROLL_FADE_MASK } from '@/shared/scroll/connectScrollFade';
import { AddTabButton } from './AddTabButton';
import './pageTabs.css';
import { connectEditorTabStrip } from './tabStripLayout';

/** A titlebar strip of `PageTab`s between what they are and its plus: a file's chats, its pages, or files. */
export function TabStrip({
  label,
  icon: Icon,
  add,
  drag,
  stripRef,
  children,
}: {
  label: string;
  /** What its tabs are, before the first of them: a mark, fainter than what can be pressed. */
  icon?: IconComponent;
  /** Present where the strip can be added to. */
  add?: ComponentProps<typeof AddTabButton>;
  /** Present where the tabs can be reordered. */
  drag?: Pick<ComponentProps<typeof DragProvider>, 'onDragStart' | 'onDragEnd'>;
  stripRef?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const ownRef = useRef<HTMLDivElement>(null);
  const ref = stripRef ?? ownRef;
  useMountEffect(() => {
    if (ref.current) return connectEditorTabStrip(ref.current);
  });
  return (
    <div
      ref={ref}
      role='tablist'
      aria-label={label}
      {...REPLAY_PRIVATE}
      className='editor-tab-strip pointer-events-auto relative h-full w-full min-w-0'
      style={{ zIndex: APP_SHELL_FOREGROUND_Z_INDEX + 1 }}
    >
      <DragProvider {...drag}>
        <div className='editor-tab-lane'>
          {Icon ? (
            <Icon
              aria-hidden='true'
              size={14}
              strokeWidth={1.5}
              className='mr-2 ml-1.5 shrink-0 text-app-label-faint'
            />
          ) : null}
          <div
            className='editor-tab-viewport'
            style={{
              maskImage: SCROLL_FADE_MASK.x,
              WebkitMaskImage: SCROLL_FADE_MASK.x,
            }}
          >
            <div className='editor-tab-row'>{children}</div>
          </div>
          {add ? <AddTabButton {...add} /> : null}
        </div>
      </DragProvider>
    </div>
  );
}
