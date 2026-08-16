import { TokensView } from '@/features/variables/panel';
import { TokensSpace } from '@/features/variables/space';
import { useWorkSpace } from './WorkSpaceContext';

/**
 * The Tokens work-space region.
 *
 * The BASIC panel is what the left aside shows — it is the surface a designer
 * arrives on, and the one the workspace-actions Tokens button opens. The
 * ADVANCED workbench is that panel EXPANDED: reachable only from the panel's
 * "Open in manager" control, so there is one way in and one way deeper.
 *
 * The wiring lives here rather than in `features/tokens/` because both
 * callbacks are work-space verbs — collapse the aside, expand the surface —
 * and the Tokens feature must not reach up into the editor template to learn
 * them.
 */
export function WorkSpaceTokens() {
  const { view, showTokens, showAdvancedTokens } = useWorkSpace();

  if (view.kind === 'tokens' && view.surface === 'advanced') {
    return <TokensSpace />;
  }

  return (
    <div className='flex min-h-0 flex-1 flex-col overflow-y-auto'>
      <TokensView
        onClose={showTokens}
        onOpenAdvanced={showAdvancedTokens}
      />
    </div>
  );
}
