import { useEffect, useState } from 'react';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { useAiAgent } from '@/features/editor/core/hooks';

// Staggered start offsets for the typing-style dot bounce.
const DOT_DELAYS_MS = [0, 150, 300] as const;
const SLIDE_MS = 300;
// Parked position when hidden — fully off to the right (own width + clearance),
// so showing slides it in from the right and hiding slides it back out.
const HIDDEN_TRANSFORM = 'translateX(calc(100% + 24px))';

/** Filled AI sparkle — the 4-point star, solid pink. */
function SparkleIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 1 C12 9 13.5 10.5 23 12 C13.5 13.5 12 15 12 23 C12 15 10.5 13.5 1 12 C10.5 10.5 12 9 12 1 Z" />
    </svg>
  );
}

/** Generation indicator — a glass bar pinned top-right (flush to the right
 *  panel) that slides in from the right while the agent is generating (or a
 *  sample is replaying) and slides back out when done. The three dots bounce as
 *  a typing indicator. No generation → nothing renders. */
export function PrimaryTopBar() {
  const { generating } = useAiAgent();
  const [mounted, setMounted] = useState(generating);
  const [shown, setShown] = useState(generating);

  useEffect(() => {
    if (generating) {
      setMounted(true);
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
        <div className="flex h-11 w-[210px] items-center justify-between rounded-[16px] px-5 text-ai">
          <SparkleIcon />
          <div className="flex items-center gap-1.5">
            {DOT_DELAYS_MS.map((delay) => (
              <span
                key={delay}
                className="h-2 w-2 animate-bounce rounded-full bg-current"
                style={{ animationDelay: `${delay}ms` }}
              />
            ))}
          </div>
        </div>
      </Glass>
    </div>
  );
}
