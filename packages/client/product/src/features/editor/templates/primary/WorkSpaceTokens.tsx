import { TokensView } from '@/features/tokens/panel';
import { useMainTokensEligibility } from '../../core/hooks/useMainTokensEligibility';
import { MainTokensUnavailable } from './MainTokensUnavailable';

/**
 * The Tokens work-space region.
 *
 * The panel is what the left aside shows, and it is the ONE Tokens surface —
 * the one a designer arrives on, the one the workspace-actions Tokens button
 * opens, and the only one there is. There is no advanced surface to expand
 * into, so this region contributes bounds and nothing else: the shell titlebar
 * above names the surface and closes it.
 *
 * It deliberately does NOT scroll. The panel is split into a Token Themes +
 * Sets region and a Tokens region that scroll independently, so a scroll here
 * would be a third one wrapping both — the split would slide off the top as
 * soon as either side overflowed.
 */
export function WorkSpaceTokens({
  keepContentForExit = false,
}: { keepContentForExit?: boolean } = {}) {
  const { eligible } = useMainTokensEligibility();
  return (
    <div className='flex min-h-0 flex-1 flex-col overflow-hidden'>
      {eligible || keepContentForExit ? (
        <TokensView />
      ) : (
        <MainTokensUnavailable />
      )}
    </div>
  );
}
