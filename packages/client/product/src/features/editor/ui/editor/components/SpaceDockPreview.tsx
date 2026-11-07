import { createPortal } from 'react-dom';
import type { RefObject } from 'react';
import { File, Globe, PanelLeft, PanelRight, X } from '@repo/ui-kit/icons';
import type {
  SpaceDockCard,
  SpaceDockTab,
} from '@/features/editor/core/editor-space/panelSpaceDock';

export const spaceTabLabelClassName =
  'flex h-full min-w-0 items-center gap-1.5 rounded-[7px] px-2 text-label font-medium';
export const spaceTabCloseClassName =
  'mr-0.5 flex size-5 shrink-0 items-center justify-center rounded-[4px] text-app-label-muted';
export const spaceTabShellClassName = (active: boolean) =>
  `flex h-7 max-w-48 shrink-0 items-center rounded-[7px] pr-0.5 ${active ? 'bg-app-surface text-foreground shadow-xs' : 'text-app-label-muted hover:bg-app-control-hover'}`;

export function SpaceTabLabel({
  browser,
  title,
}: {
  browser?: boolean;
  title: string;
}) {
  const Icon = browser ? Globe : File;
  return (
    <>
      <Icon size={14} className='shrink-0' aria-hidden='true' />
      <span className='truncate'>{title}</span>
    </>
  );
}

export function SpaceDockPreview({
  cards,
  tab,
  scale,
  tabRef,
}: {
  cards: readonly SpaceDockCard[];
  tab: SpaceDockTab | null;
  scale: number;
  tabRef: RefObject<HTMLDivElement | null>;
}) {
  if (!cards.length && !tab) return null;
  const spaceTab = tab?.spaceTab;
  const box = tab?.slot ?? tab?.rect;
  return createPortal(
    <div
      aria-hidden='true'
      className='pointer-events-none fixed inset-0 z-[60]'
    >
      {cards.map(({ target, position, rect, hit }) => {
        const id = target.kind === 'split' ? target.placement : target.paneId;
        const below = position === 'below';
        const Icon = position === 'left' ? PanelLeft : PanelRight;
        const label =
          target.kind === 'split'
            ? {
                left: 'Split left',
                right: 'Split right',
                below: 'Split below',
              }[target.placement]
            : {
                left: 'Left panel',
                right: 'Right panel',
                below: 'Lower panel',
              }[position];
        return (
          <div
            key={id}
            data-space-dock-target={id}
            data-space-dock-hit={hit || undefined}
            data-browser-animated-overlay=''
            className={`space-dock-card-enter absolute grid place-content-center justify-items-center gap-2 rounded-[14px] border border-black/10 bg-white text-label shadow-lg transition-[scale,border-color,background-color] duration-150 ease-[cubic-bezier(.22,.9,.25,1.12)] motion-reduce:transition-none ${hit ? 'text-black' : 'text-black/70'}`}
            style={{
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              scale,
            }}
          >
            <Icon size={24} style={below ? { rotate: '90deg' } : undefined} />
            {label}
          </div>
        );
      })}
      {tab && box ? (
        <div
          ref={
            tab.from
              ? (node) => {
                  tabRef.current = node;
                  if (!node || !tab.from) return;
                  node.animate?.(
                    [
                      {
                        translate: `${tab.from.x - box.x}px ${tab.from.y - box.y}px`,
                      },
                      { translate: '0px 0px' },
                    ],
                    { duration: 160, easing: 'cubic-bezier(.2,.8,.25,1)' },
                  );
                }
              : tabRef
          }
          data-browser-overlay=''
          data-space-tab-snap={tab.slot ? '' : undefined}
          data-space-tab-lifted=''
          className={`absolute ${spaceTab ? `${spaceTabShellClassName(spaceTab.active)} ${spaceTab.active ? '' : 'bg-app-control-hover'}` : `flex items-center gap-1.5 overflow-hidden bg-app-surface text-label text-foreground ${tab.slot ? 'rounded-[7px] px-2 font-medium shadow-xs' : 'rounded-[9px] border border-border px-3 shadow-lg'}`}`}
          style={{
            left: box.x,
            top: box.y,
            width: box.width,
            height: box.height,
          }}
        >
          {spaceTab ? (
            <>
              <span className={spaceTabLabelClassName}>
                <SpaceTabLabel browser={tab.browser} title={tab.title} />
              </span>
              {spaceTab.closable ? (
                <span className={spaceTabCloseClassName}>
                  <X size={13} aria-hidden='true' />
                </span>
              ) : null}
            </>
          ) : (
            <SpaceTabLabel browser={tab.browser} title={tab.title} />
          )}
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
