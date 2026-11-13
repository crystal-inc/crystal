import { createPortal } from 'react-dom';
import type { RefObject } from 'react';
import { PanelLeft, PanelRight, X } from '@repo/ui-kit/icons';
import type {
  CodeDockTarget,
  ClientRect,
  SpaceDockCard,
  SpaceDockTab,
} from '@/features/editor/core/editor-space/panelSpaceDock';

import {
  SpaceTabLabel as PaneTabLabel,
  spaceTabCloseClassName as paneTabCloseClassName,
  spaceTabLabelClassName as paneTabLabelClassName,
  spaceTabShellClassName as paneTabShellClassName,
} from './spaceTabStyles';

export function SpaceDockPreview({
  cards,
  tab,
  scale,
  tabRef,
  pipHit,
}: {
  cards: readonly SpaceDockCard<SpaceDockCard['target'] | CodeDockTarget>[];
  pipHit?: ClientRect | null;
  tab: SpaceDockTab | null;
  scale: number;
  tabRef: RefObject<HTMLDivElement | null>;
}) {
  if (!cards.length && !tab && !pipHit) return null;
  const spaceTab = tab?.spaceTab;
  const box = tab?.slot ?? tab?.rect;
  return createPortal(
    <div
      aria-hidden='true'
      className='pointer-events-none fixed inset-0 z-[60]'
    >
      {cards.map(({ target, position, rect, hit }) => {
        const id =
          target.kind === 'split'
            ? target.placement
            : target.kind === 'pip'
              ? 'pip'
              : target.paneId;
        const below = position === 'below';
        const Icon = position === 'left' ? PanelLeft : PanelRight;
        const label =
          target.kind === 'pip'
            ? 'Open in PiP'
            : target.kind === 'split'
              ? {
                  left: 'Split left',
                  right: 'Split right',
                  below: 'Split below',
                }[target.placement]
              : {
                  left: 'Left panel',
                  right: 'Right panel',
                  below: 'Lower panel',
                  center: 'Open in PiP',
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
            {target.kind === 'pip' ? (
              <span className='relative block h-[17px] w-[24px] rounded-[3px] border-[1.5px] border-current'>
                <span className='absolute right-[2px] bottom-[2px] h-[6px] w-[9px] rounded-[1px] border-[1.5px] border-current' />
              </span>
            ) : (
              <Icon size={24} style={below ? { rotate: '90deg' } : undefined} />
            )}
            {label}
          </div>
        );
      })}
      {pipHit ? (
        <div
          data-code-pip-drop-hit=''
          className='absolute rounded-[12px] ring-2 ring-[var(--selection)]'
          style={{
            left: pipHit.x,
            top: pipHit.y,
            width: pipHit.width,
            height: pipHit.height,
          }}
        />
      ) : null}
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
          className={`absolute ${spaceTab ? `${paneTabShellClassName(spaceTab.active)} ${spaceTab.active ? '' : 'bg-app-control-hover'}` : `flex items-center gap-1.5 overflow-hidden bg-app-surface text-label text-foreground ${tab.slot ? 'rounded-[7px] px-2 font-medium shadow-xs' : 'rounded-[9px] border border-border px-3 shadow-lg'}`}`}
          style={{
            left: box.x,
            top: box.y,
            width: box.width,
            height: box.height,
          }}
        >
          {spaceTab ? (
            <>
              <span className={paneTabLabelClassName}>
                <PaneTabLabel browser={tab.browser} title={tab.title} />
              </span>
              {spaceTab.closable ? (
                <span className={paneTabCloseClassName}>
                  <X
                    aria-hidden='true'
                    size={8}
                    viewBox='6 6 12 12'
                    strokeWidth={1.5}
                  />
                </span>
              ) : null}
            </>
          ) : (
            <PaneTabLabel browser={tab.browser} title={tab.title} />
          )}
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
