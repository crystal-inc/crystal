import type { AgentTimelineItem } from './agentTimeline';

/** Stable identity shared by the chat items and their work-history references. */
export function agentTimelineItemKey(item: AgentTimelineItem): string {
  switch (item.kind) {
    case 'activity':
      return `activity:${item.seq}`;
    case 'user-message':
      return `user:${item.messageId}`;
    case 'text':
      return `text:${item.step}${item.segmentSeq === undefined ? '' : `:${item.segmentSeq}`}`;
    case 'tool':
      return `tool:${item.toolCallId}`;
    case 'child':
      return `child:${item.childSessionId}`;
    case 'ui':
      return `ui:${item.artifact.id}`;
    case 'notice':
      return `notice:${item.seq}`;
  }
}
