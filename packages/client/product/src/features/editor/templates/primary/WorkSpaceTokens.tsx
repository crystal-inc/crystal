import { TokensView } from '@/features/tokens/panel';

/**
 * The Tokens work-space region.
 *
 * The panel is what the left aside shows, and it is the ONE Tokens surface —
 * the one a designer arrives on, the one the workspace-actions Tokens button
 * opens, and the only one there is. There is no advanced surface to expand
 * into, so this region contributes scrolling and nothing else: the shell
 * titlebar above names the surface and closes it.
 */
export function WorkSpaceTokens() {
  return (
    <div className='flex min-h-0 flex-1 flex-col overflow-y-auto'>
      <TokensView />
    </div>
  );
}
