import { TokensView } from '@/features/tokens/panel';
import { useTokensManagerVisibility } from '@/features/tokens/manager/hooks/useTokensManagerVisibility';
import { useWorkSpace } from './WorkSpaceContext';

/**
 * The Tokens work-space region.
 *
 * The BASIC panel is what the left aside shows — it is the surface a designer
 * arrives on, the one the workspace-actions Tokens button opens, and it STAYS
 * there. The ADVANCED manager is that panel expanded: reachable only from the
 * panel's "Open in manager" control, and it opens as a floating modal beside
 * the aside rather than replacing it (spec §10.5).
 *
 * The wiring lives here rather than in `features/tokens/` because closing the
 * aside is a work-space verb, and because the manager is mounted once at the
 * editor root — the panel must not reach up to either. The trigger element it
 * hands over is what the manager measures its anchor from.
 */
export function WorkSpaceTokens() {
  const { showTokens } = useWorkSpace();
  const { toggle } = useTokensManagerVisibility();

  return (
    <div className='flex min-h-0 flex-1 flex-col overflow-y-auto'>
      <TokensView onClose={showTokens} onOpenAdvanced={toggle} />
    </div>
  );
}
