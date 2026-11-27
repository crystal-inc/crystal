import { useSyncExternalStore, type ReactNode } from 'react';
import { getClientHost } from '@/platform';
import { resolveWorkSurfaceColor } from '@/shared/work-surface';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import { File, Globe } from '@repo/ui-kit/icons';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import { effectivePageCanvasBackground } from '@/features/editor/core/pages/pageCanvasBackground';
import { usePages } from '@/features/editor/core/hooks';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  mainViewResource,
  type EditorTab,
} from '@/features/editor/core/editor-tabs/editorTabs';
import { getPrimaryContent } from '@repo/engine/scene';
import { TOOLBAR_EDGE_GAP } from '@/features/editor/ui/toolbar/metrics';
import { usePagePreviews } from '@/features/editor/core/page-previews/usePagePreviews';

/**
 * A card's look: a canvas pane in miniature — the pane's radius and its
 * shadow. A page's card is painted in that page's own canvas colour; the
 * others in the plain surface.
 */
const CARD_SURFACE_CLASS =
  'relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-[12px] text-app-label-faint [box-shadow:var(--app-split-pane-shadow)] group-focus-visible:ring-2 group-focus-visible:ring-[var(--selection)]';

interface SpaceCard {
  readonly key: string;
  readonly title: string;
  readonly detail?: string;
  /** What the card shows above its name; only the surface when absent. */
  readonly preview?: ReactNode;
  /** The preview's background; the plain surface when absent. */
  readonly surface?: string;
  readonly choose: () => void;
}

/**
 * The empty half of a split: what can go beside the view on screen. Every
 * other page and
 * open browser as a card — a large preview of what it holds and its name —
 * two to a row, each group ending in a card that starts a new one, scrolling
 * when the list is long.
 */
export function SpacePicker() {
  const doc = useWorkspaceDoc();
  const { pages } = usePages();
  const { tabs, activeTabId } = useEditorTabs();
  const actions = useEditorTabActions();
  const active = tabs.find((tab) => tab.id === activeTabId);
  const main = active ? mainViewResource(active) : null;
  const browserAvailable = !!getClientHost().browser;
  // A page's card is painted the colour its canvas is drawn with.
  const { theme } = useTheme();
  const { background: readerDefault } = useCanvasPreferences();
  const pageColor = (pageId: string) =>
    resolveWorkSurfaceColor(
      effectivePageCanvasBackground(doc.getPage(pageId), readerDefault).color,
      theme,
    );
  useSyncExternalStore(
    (listener) => doc.subscribePages(listener),
    () => doc.getUserPages(),
  );
  const previews = usePagePreviews();

  const pageCards: SpaceCard[] = pages
    .filter(
      (page) =>
        !(
          main?.kind === 'canvas' &&
          main.workspaceId === doc.id &&
          main.pageId === page.id
        ),
    )
    .map((page) => {
      const preview = previews.get(page.id);
      const graph = doc.getPage(page.id)?.sceneGraph;
      return {
        key: page.id,
        title: page.name,
        surface: pageColor(page.id),
        // The stored picture, else "Empty page" for a page with nothing on
        // it; a page whose picture is not stored yet shows its name alone.
        preview: preview?.current ? (
          <img
            alt=''
            src={preview.url}
            className='absolute inset-0 size-full object-cover'
          />
        ) : graph && !getPrimaryContent(graph) ? (
          <span className='text-label'>Empty page</span>
        ) : undefined,
        choose: () => actions.placeBeside(pageTab(doc.id, page.id, page.name)),
      };
    });
  const browserCards: SpaceCard[] = tabs
    .filter(
      (tab) =>
        tab.resource.kind === 'browser' &&
        !(
          main?.kind === 'browser' &&
          main.contentViewId === tab.resource.contentViewId
        ),
    )
    .map((tab) => ({
      key: tab.id,
      title: tab.title,
      preview: <Globe size={24} strokeWidth={1.5} aria-hidden='true' />,
      choose: () => actions.placeBeside(tab),
    }));

  return (
    <section
      aria-label='Choose a view'
      // Reaches 12px past the pane on every side and pads it back, so the
      // cards still line up with the pane while their shadows have room.
      className='absolute -inset-3 overflow-y-auto p-3'
    >
      <div
        className='flex w-full flex-col gap-6'
        style={{
          paddingBottom: `calc(${TOOLBAR_EDGE_GAP}px + var(--safe-bottom, 0px) + 24px)`,
        }}
      >
        <CardGroup
          label='Pages'
          cards={[
            ...pageCards,
            newCard(
              'new-page',
              'New page',
              File,
              () => void actions.createPage('side'),
            ),
          ]}
        />
        <CardGroup
          label='Browsers'
          cards={
            browserAvailable
              ? [
                  ...browserCards,
                  newCard('new-browser', 'New browser', Globe, () =>
                    actions.openBrowser('side'),
                  ),
                ]
              : browserCards
          }
        />
      </div>
    </section>
  );
}

/** One kind of view, its cards two to a row — each a preview large enough
 *  to recognise — and nothing when there is none. */
function CardGroup({
  label,
  cards,
}: {
  /** Names the group for assistive technology; nothing shows it. */
  label: string;
  cards: readonly SpaceCard[];
}) {
  if (cards.length === 0) return null;
  return (
    <section aria-label={label}>
      <ul className='grid grid-cols-2 gap-x-3 gap-y-4'>
        {cards.map((card) => (
          <li key={card.key}>
            <button
              type='button'
              onClick={card.choose}
              // A block, not a flex row: a stretched flex item takes its
              // height from the row, which WebKit sizes from the preview's
              // content instead of the card's aspect ratio.
              className='group block w-full cursor-pointer text-left outline-none'
            >
              <span
                className={CARD_SURFACE_CLASS}
                style={{
                  backgroundColor: card.surface ?? 'var(--app-surface-bg)',
                }}
              >
                {card.preview}
                {/* The name rides on the preview in a grey pill, inset 6px and rounded
                    concentric with the card (12 − 6). */}
                <span className='absolute bottom-1.5 left-1.5 flex h-6 max-w-[calc(100%-12px)] items-center rounded-[6px] bg-app-control-hover px-2 text-label font-medium text-app-label-muted transition-colors group-hover:text-foreground'>
                  <span className='truncate'>{card.title}</span>
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The card that starts something new: last in its group, its kind's icon
 *  where a preview would be. */
function newCard(
  key: string,
  title: string,
  Icon: typeof File,
  choose: () => void,
): SpaceCard {
  return {
    key,
    title,
    preview: <Icon size={20} strokeWidth={1.5} aria-hidden='true' />,
    choose,
  };
}

function pageTab(
  workspaceId: string,
  pageId: string,
  title: string,
): EditorTab {
  return { id: '', resource: { kind: 'canvas', workspaceId, pageId }, title };
}
