import type { AiNotice } from '@/features/ai-agent/domain/aiNotices';
import type { AgentChatItemView } from './agentChatView';

/** Findings stay actionable even when the complete work log is collapsed. */
export function collectAgentActivityNotices(
  items: readonly AgentChatItemView[],
  historyOpen = false,
): readonly AiNotice[] {
  const notices: AiNotice[] = [];
  const seen = new Set<string>();
  const shownInHistory = new Set<string>();
  const append = (notice: AiNotice, hasHistoryDetail = true) => {
    if (seen.has(notice.id)) return;
    seen.add(notice.id);
    if (hasHistoryDetail) shownInHistory.add(notice.id);
    notices.push(notice);
  };
  const visit = (
    entries: readonly AgentChatItemView[],
    path: readonly string[],
  ) => {
    for (const item of entries) {
      if (item.kind === 'notice' && item.notice.severity !== 'info') {
        append({
          ...item.notice,
          message: path.length
            ? `${path.join(' / ')}: ${item.notice.message}`
            : item.notice.message,
        });
      } else if (item.kind === 'tool') {
        const severity =
          item.detailSeverity ?? (item.status === 'failed' ? 'error' : null);
        if (severity && severity !== 'info')
          append(
            {
              id: `activity-tool:${item.key}`,
              severity,
              message: `${[...path, item.label].join(' / ')}: ${item.detail ?? 'This step failed to complete.'}`,
            },
            item.detail !== null,
          );
        visit(item.subagents, path);
      } else if (item.kind === 'child') {
        const start = notices.length;
        const childPath = [...path, item.label];
        visit(item.items, childPath);
        if (
          item.status === 'failed' &&
          !notices.slice(start).some((notice) => notice.severity === 'error')
        )
          append(
            {
              id: `activity-child:${item.key}`,
              severity: 'error',
              message: `${childPath.join(' / ')} failed to complete its work.`,
            },
            false,
          );
      }
    }
  };
  visit(items, []);
  return historyOpen
    ? notices.filter((notice) => !shownInHistory.has(notice.id))
    : notices;
}
