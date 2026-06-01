import { useEffect, useState } from 'react';
import { Sparkle } from 'lucide-react';
import { Glass } from '@repo/ui-kit/containers/Glass';
import { useAiAgent } from '@/features/editor/core/hooks';

// Staggered start offsets for the typing-style dot bounce.
const DOT_DELAYS_MS = [0, 150, 300] as const;
const SLIDE_MS = 300;
// Parked position when hidden — fully off to the right (own width + clearance),
// so showing slides it in from the right and hiding slides it back out.
const HIDDEN_TRANSFORM = 'translateX(calc(100% + 24px))';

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
        <div className="flex h-14 w-[240px] items-center justify-between rounded-[20px] px-6 text-ai">
          <Sparkle size={22} fill="currentColor" stroke="none" aria-hidden />
          <div className="flex items-center gap-2">
            {DOT_DELAYS_MS.map((delay) => (
              <span
                key={delay}
                className="h-2.5 w-2.5 animate-bounce rounded-full bg-current"
                style={{ animationDelay: `${delay}ms` }}
              />
            ))}
          </div>
        </div>
      </Glass>
    </div>
  );
}
