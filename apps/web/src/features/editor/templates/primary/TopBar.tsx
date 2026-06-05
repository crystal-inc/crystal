import { useEffect, useState } from 'react';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { useAiAgent } from '@/features/editor/core/hooks';

// Staggered start offsets for the typing-style dot bounce.
const DOT_DELAYS_MS = [0, 150, 300] as const;
const SLIDE_MS = 300;
// Parked position when hidden — fully off to the right (own width + clearance),
// so showing slides it in from the right and hiding slides it back out.
const HIDDEN_TRANSFORM = 'translateX(calc(100% + 24px))';

/** Plump filled 4-point sparkle — concave quarter-arc sides (NOT the thin
 *  needle-spikes of lucide's Sparkle). Solid pink, no stroke. */
function SparkleIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 0 C12 6.627 6.627 12 0 12 C6.627 12 12 17.373 12 24 C12 17.373 17.373 12 24 12 C17.373 12 12 6.627 12 0 Z" />
    </svg>
  );
}

/** Generation indicator — a glass bar pinned top-right (flush to the right
 *  panel) that slides in from the right while the agent is generating (or a
 *  sample is replaying) and slides back out when done. The three dots bounce as
 *  a typing indicator. No generation → nothing renders. */
export function PrimaryTopBar() {
  const { generating, currentStatus } = useAiAgent();
  const [mounted, setMounted] = useState(generating);
  const [shown, setShown] = useState(generating);
  // Retain the last non-null status so the bar keeps its label while sliding out
  // (currentStatus resets to null on done before the exit transition finishes).
  const [lastStatus, setLastStatus] = useState<string | null>(null);

  useEffect(() => {
    if (currentStatus) setLastStatus(currentStatus);
  }, [currentStatus]);

  useEffect(() => {
    if (generating) {
      setMounted(true);
      setLastStatus(null);
      // Mount parked off-right, then flip to shown on the next frame so the
      // transform transition actually runs (slide-in).
      const id = requestAnimationFrame(() => setShown(true));
      return () => cancelAnimationFrame(id);
    }
    // Slide out, then unmount once the transition has finished.
    setShown(false);
    const t = setTimeout(() => setMounted(false), SLIDE_MS);
    return () => clearTimeout(t);
  }, [generating]);

  if (!mounted) return null;

  // Live narration of what the agent is doing; falls back to "Starting…" before
  // the first labelled tool call, and retains the last label while sliding out.
  const statusText = currentStatus ?? lastStatus ?? 'Starting…';

  return (
    <div
      className="transition-[transform,opacity] ease-out"
      style={{
        transform: shown ? 'translateX(0)' : HIDDEN_TRANSFORM,
        opacity: shown ? 1 : 0,
        transitionDuration: `${SLIDE_MS}ms`,
      }}
    >
      <Glass>
        <div className="flex h-[50px] w-[260px] items-center gap-3 rounded-[18px] px-5 text-ai">
          <SparkleIcon />
          <span className="flex-1 truncate text-sm font-medium" aria-live="polite">
            {statusText}
          </span>
          <div className="flex items-center gap-1.5">
            {DOT_DELAYS_MS.map((delay) => (
              <span
                key={delay}
                className="h-1 w-1 animate-bounce rounded-full bg-current"
                style={{ animationDelay: `${delay}ms` }}
              />
            ))}
          </div>
        </div>
      </Glass>
    </div>
  );
}
