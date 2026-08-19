import type { PendingPermission } from '@repo/ai/features/llm/acp';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  respondToAcpPermission,
  useAcpCurrentPermission,
} from './acpPermission';

/** One choice the agent offered for a permission request. */
type PermissionOption = PendingPermission['request']['options'][number];

/**
 * ACP permission prompt. When the agent CLI requests permission to run a tool
 * (e.g. an edit), the ACP transport routes the request into the permission queue
 * (`@repo/ai`); this modal renders the head request and lets the user pick an
 * option. Unanswered requests auto-reject after the queue's timeout.
 *
 * Rendered inside the chat panel — only ever has a current permission where the
 * shell can run an ACP agent (the native build).
 */
export function AcpPermissionModal() {
  const pending = useAcpCurrentPermission();
  if (!pending) return null;

  const { request } = pending;
  const title = request.toolCall?.title ?? 'Agent action';

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/30" />
      <Glass>
        <div className="relative flex w-full max-w-[300px] flex-col gap-3 rounded-2xl p-4">
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium text-foreground">
              Allow this action?
            </span>
            <span className="text-xs text-foreground-secondary">{title}</span>
          </div>
          <div className="flex flex-col gap-1.5">
            {request.options.map((opt: PermissionOption) => {
              const isReject = opt.kind.startsWith('reject');
              return (
                <button
                  key={opt.optionId}
                  type="button"
                  onClick={() => respondToAcpPermission(opt.optionId)}
                  className={cn(
                    'rounded-lg px-3 py-2 text-sm transition-colors',
                    isReject
                      ? 'bg-surface-hover text-foreground-secondary hover:text-foreground'
                      : 'bg-ai/15 text-foreground hover:bg-ai/25',
                  )}
                >
                  {opt.name}
                </button>
              );
            })}
          </div>
        </div>
      </Glass>
    </div>
  );
}
