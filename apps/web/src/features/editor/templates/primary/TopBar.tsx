import { Glass } from '@repo/ui-kit/containers/Glass';
import { useAiAgent } from '@/features/editor/core/hooks';

// Staggered start offsets for the typing-style dot bounce.
const DOT_DELAYS_MS = [0, 150, 300] as const;

/** Outline AI sparkle — same 4-point star as the toolbar's sparkle button. */
function SparkleIcon() {
  return (
    <svg
      width={18}
      height={18}
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinejoin="round"
      fill="none"
      aria-hidden
    >
      <path d="M12 1 C12 9 13.5 10.5 23 12 C13.5 13.5 12 15 12 23 C12 15 10.5 13.5 1 12 C10.5 10.5 12 9 12 1 Z" />
    </svg>
  );
}

/** Generation indicator — a compact glass bar pinned top-right (flush to the
 *  right panel). Only rendered WHILE the agent is generating; the three dots
 *  bounce as a typing indicator. No generation → nothing renders. */
export function PrimaryTopBar() {
  const { status } = useAiAgent();
  if (status !== 'running') return null;

  return (
    <Glass>
      <div className="flex h-10 w-[150px] items-center justify-between rounded-[14px] px-4 text-ai">
        <SparkleIcon />
        <div className="flex items-center gap-1">
          {DOT_DELAYS_MS.map((delay) => (
            <span
              key={delay}
              className="h-1.5 w-1.5 animate-bounce rounded-full bg-current"
              style={{ animationDelay: `${delay}ms` }}
            />
          ))}
        </div>
      </div>
    </Glass>
  );
}
