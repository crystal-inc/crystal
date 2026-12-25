import { useRef, useState } from 'react';
import { Share } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { ShareDialog } from '@/features/sharing/ui/ShareDialog';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { TOP_BAR_ICON_BUTTON_CLASS_NAME } from '@/shared/app-shell/titlebarStyles';

export function TopBarShare() {
  const doc = useOptionalWorkspaceDoc();
  const context = useOptionalWorkspaceCatalog();
  const [open, setOpen] = useState(false);
  const shareTrigger = useRef<HTMLElement | null>(null);
  if (!doc || context?.hosted?.version !== 2) return null;
  return (
    <>
      <Tooltip text={open ? '' : 'Share'}>
        <button
          type='button'
          aria-label='Share'
          onClick={(event) => {
            shareTrigger.current = event.currentTarget;
            setOpen(true);
          }}
          className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
        >
          <Share aria-hidden='true' size={16} strokeWidth={1.75} />
        </button>
      </Tooltip>
      {open ? (
        <ShareDialog
          key={`${context.hosted.scope.key}:${doc.id}`}
          resource={{ kind: 'workspace', id: doc.id }}
          onClose={() => setOpen(false)}
          returnFocus={shareTrigger}
        />
      ) : null}
    </>
  );
}
