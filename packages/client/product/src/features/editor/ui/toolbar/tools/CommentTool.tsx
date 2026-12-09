import { Comment } from '@repo/ui-kit/icons';
import { useActiveTool } from '@/features/editor/core/hooks';
import { SHORTCUT_KEYS } from '@/features/editor/core/constants';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { Toolbar } from '../index';

export const COMMENTS_UNAVAILABLE_TITLE =
  "Comments aren't available for this file yet.";

export function CommentTool() {
  const { activeTool, setTool } = useActiveTool();
  // The compact document store does not carry comments yet.
  const unavailable = useOptionalWorkspaceDoc()?.backend === 'compact';
  return (
    <Toolbar.Button
      active={activeTool === 'comment'}
      disabled={unavailable}
      onClick={() => setTool('comment')}
      label={unavailable ? COMMENTS_UNAVAILABLE_TITLE : 'Comment'}
      shortcut={unavailable ? undefined : SHORTCUT_KEYS['comment']}
    >
      <Comment size={16} />
    </Toolbar.Button>
  );
}
