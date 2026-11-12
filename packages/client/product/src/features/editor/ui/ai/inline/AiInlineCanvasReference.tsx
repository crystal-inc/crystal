import { Tooltip } from '@repo/ui-kit/overlays';
import { useCallback, useSyncExternalStore } from 'react';
import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  readCanvasReferenceLabel,
  subscribeCanvasReferenceLabel,
} from '@/features/agent/application/canvasReferenceLabel';
import { OverflowFadeText } from '@/shared/styles/OverflowFadeText';
import { Frame, Layers } from '@repo/ui-kit/icons';
import type { CanvasReference } from '@repo/api-contracts';
import { ChatInlineNode } from './ChatInlineNode';

export function AiInlineCanvasReference({
  reference,
}: {
  reference: CanvasReference;
}) {
  const doc = useOptionalWorkspaceDoc();
  const documentKey = useAgentDocumentKey(doc?.id);
  const single = reference.nodeIds.length === 1;
  const nodeId = single ? reference.nodeIds[0] : undefined;
  const subscribe = useCallback(
    (notify: () => void) =>
      doc &&
      (!reference.source || reference.source.documentId === doc.id) &&
      nodeId
        ? subscribeCanvasReferenceLabel(doc, nodeId, notify)
        : () => {},
    [doc, nodeId, reference.source],
  );
  const read = () => readCanvasReferenceLabel(doc, reference);
  const label = useSyncExternalStore(subscribe, read, read);
  const Icon = single ? Frame : Layers;
  return (
    <ChatInlineNode
      clipboard={{
        type: 'canvasReference',
        attrs: { documentKey, reference: { ...reference, label } },
        text: `[${label}]`,
      }}
    >
      <Tooltip text={label}>
        <span className='chat-inline-canvas-reference mx-0.5'>
          <Icon aria-hidden='true' size={13} />
          <OverflowFadeText>{label}</OverflowFadeText>
        </span>
      </Tooltip>
    </ChatInlineNode>
  );
}
