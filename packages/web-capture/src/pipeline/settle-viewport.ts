import type { CaptureHost } from '../capture-host';

/** Await paint/resources at the real viewport without freezing its scroll-driven timelines. */
export function settleCaptureViewport(
  host: CaptureHost,
  scroll?: { left: number; top: number },
) {
  return host.evaluate(
    async ({ scroll }) => {
      if (scroll) scrollTo({ ...scroll, behavior: 'instant' });
      const frame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      await frame();
      await frame();
      await document.fonts.ready;
      await Promise.all(
        Array.from(document.images ?? [])
          .filter((image) => {
            const rect = image.getBoundingClientRect();
            return (
              rect.bottom > 0 &&
              rect.top < innerHeight &&
              rect.right > 0 &&
              rect.left < innerWidth &&
              rect.width > 0 &&
              rect.height > 0
            );
          })
          .map((image) => image.decode().catch(() => {})),
      );
      for (const animation of document.getAnimations()) {
        if (animation.timeline && 'axis' in animation.timeline) continue;
        try {
          // Scrolling can mount a new scene with an entrance animation. Capture
          // its settled design, not the first transparent/intermediate frame.
          if (
            Number.isFinite(
              Number(animation.effect?.getComputedTiming().endTime),
            )
          )
            animation.finish();
          else animation.pause();
        } catch {
          /* Script-owned animations may refuse to pause. */
        }
      }
      for (const video of Array.from(document.querySelectorAll('video')))
        video.pause();
      await frame();
      return {
        x: scrollX,
        y: scrollY,
        height: Math.max(
          innerHeight,
          document.documentElement.scrollHeight,
          document.body?.scrollHeight ?? 0,
        ),
      };
    },
    { scroll: scroll ?? null },
  );
}
