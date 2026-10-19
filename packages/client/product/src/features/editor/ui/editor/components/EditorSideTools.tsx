import { getClientHost } from '@/platform';
import { useOpenBrowserBeside } from './useOpenBrowserBeside';
import { Frame, Globe } from '@repo/ui-kit/icons';
import { menuItemClassName } from '@repo/ui-kit/overlays/menuItemClassName';
import { usePages } from '@/features/editor/core/hooks';
import { useOpenPageBeside } from './useOpenCanvasBeside';

/** The empty side space chooses content without mounting a canvas or browser. */
export function EditorSideTools() {
  const { activePageId } = usePages();
  const openPageBeside = useOpenPageBeside();
  const openBrowser = useOpenBrowserBeside();
  const browserAvailable = !!getClientHost().browser;

  return (
    <section
      aria-label='Side tools'
      className='absolute inset-0 overflow-auto bg-app-shell p-5'
    >
      <div className='mx-auto flex w-full max-w-sm flex-col gap-2'>
        <h2 className='px-3 py-2 text-section-label font-medium text-foreground-secondary'>
          Tools
        </h2>
        <button
          type='button'
          disabled={!activePageId}
          onClick={() => {
            if (activePageId) openPageBeside(activePageId);
          }}
          className={menuItemClassName(
            activePageId ? 'interactive' : 'disabled',
            'bg-app-control',
            { density: 'comfortable', selectionSurface: 'toolbar' },
          )}
        >
          <Frame aria-hidden='true' />
          <span>Canvas</span>
        </button>
        <button
          type='button'
          disabled={!browserAvailable}
          onClick={() => openBrowser()}
          className={menuItemClassName(
            browserAvailable ? 'interactive' : 'disabled',
            'bg-app-control',
            {
              density: 'comfortable',
              selectionSurface: 'toolbar',
            },
          )}
        >
          <Globe aria-hidden='true' />
          <span>Browser</span>
          {browserAvailable ? null : (
            <span className='ml-auto text-section-label'>Desktop only</span>
          )}
        </button>
      </div>
    </section>
  );
}
