import type { CaptureWarning } from '@repo/api-contracts';
import { CaptureTimeoutError, type CaptureHost } from '../capture-host';
import type { CaptureLimits } from '../capture-limits';
import { withinMs } from '../capture-deadline';

/** The share of `maxEvaluateMs` the in-page readiness wait may spend. */
const READINESS_SHARE = 0.75;
/** The longest the in-page readiness wait runs, whatever the step allows. */
const MAX_READINESS_MS = 8_000;

/**
 * Visual readiness is bounded independently of analytics/streaming network connections.
 *
 * The in-page wait gets at most `READINESS_SHARE` of `maxEvaluateMs`, so the round trip around
 * it (evaluation, serialization, a loaded machine) always has a quarter of the step's
 * deadline to spare. Readiness improves fidelity but is not the capture: when the step still
 * outlives its deadline, the page is captured as it stands with a warning naming the step.
 */
export async function preparePageForCapture(
  host: CaptureHost,
  fullHeight: boolean,
  limits: CaptureLimits,
): Promise<{ height: number; warnings: CaptureWarning[] }> {
  const budgetMs = Math.min(
    MAX_READINESS_MS,
    Math.max(1, Math.floor(limits.maxEvaluateMs * READINESS_SHARE)),
  );
  let result: { height: number; ready: boolean };
  try {
    result = await prepare(host, fullHeight, limits, budgetMs);
  } catch (error) {
    if (!(error instanceof CaptureTimeoutError)) throw error;
    return {
      height: await pageHeight(host, limits),
      warnings: [
        {
          code: 'EXTRACTOR_PARTIAL',
          severity: 'warning',
          message:
            'The "prepare visual capture" step exceeded its deadline; the page was captured as it stood, so some fonts, images or lazy content may be missing',
        },
      ],
    };
  }
  const warnings: CaptureWarning[] = result.ready
    ? []
    : [
        {
          code: 'EXTRACTOR_PARTIAL',
          severity: 'warning',
          message:
            'Visual readiness budget elapsed; some fonts, images or dynamic content may still be loading',
        },
      ];
  return { height: result.height, warnings };
}

/** The document's height without waiting on anything; 0 when even that cannot be read in time. */
async function pageHeight(
  host: CaptureHost,
  limits: CaptureLimits,
): Promise<number> {
  try {
    return await withinMs(
      host.evaluate(
        () =>
          Math.max(
            innerHeight,
            document.documentElement.scrollHeight,
            document.body?.scrollHeight ?? 0,
          ),
        undefined,
      ),
      limits.maxEvaluateMs,
      'read page height',
    );
  } catch (error) {
    if (error instanceof CaptureTimeoutError) return 0;
    throw error;
  }
}

function prepare(
  host: CaptureHost,
  fullHeight: boolean,
  limits: CaptureLimits,
  budgetMs: number,
): Promise<{ height: number; ready: boolean }> {
  return withinMs(
    host.evaluate(
      async ({ fullHeight, maxHeight, budgetMs }) => {
        const started = performance.now(),
          deadline = started + budgetMs;
        const original = { x: scrollX, y: scrollY };
        const height = () =>
          Math.max(
            innerHeight,
            document.documentElement.scrollHeight,
            document.body?.scrollHeight ?? 0,
          );
        const remaining = () => Math.max(0, deadline - performance.now());
        const frame = () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
        const bounded = async (work: Promise<unknown>): Promise<boolean> => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            return await Promise.race([
              work.then(
                () => true,
                () => true,
              ),
              new Promise<boolean>((resolve) => {
                timer = setTimeout(() => resolve(false), remaining());
              }),
            ]);
          } finally {
            clearTimeout(timer);
          }
        };
        const imagesReady = () =>
          Promise.all(
            Array.from(document.images ?? [])
              .filter((image) => {
                const r = image.getBoundingClientRect();
                return (
                  r.bottom >= 0 &&
                  r.top <= innerHeight &&
                  r.right > 0 &&
                  r.left < innerWidth &&
                  r.width > 0 &&
                  r.height > 0
                );
              })
              .map((image) => image.decode().catch(() => {})),
          );
        const stable = async () => {
          let changed = performance.now(),
            previous = '';
          const observer = new MutationObserver(() => {
            changed = performance.now();
          });
          observer.observe(document.documentElement, {
            childList: true,
            subtree: true,
            characterData: true,
          });
          try {
            while (remaining() > 0) {
              const key = `${height()}:${document.images?.length ?? 0}:${document.body?.getBoundingClientRect().width}`;
              if (key !== previous) {
                previous = key;
                changed = performance.now();
              }
              if (
                document.fonts.status === 'loaded' &&
                performance.now() - changed >= 200
              )
                return true;
              await new Promise<void>((resolve) =>
                setTimeout(resolve, Math.min(50, remaining())),
              );
            }
            return false;
          } finally {
            observer.disconnect();
          }
        };
        let ready = true;
        try {
          ready = (await bounded(document.fonts.ready)) && ready;
          ready = (await bounded(imagesReady())) && ready;
          ready = (await stable()) && ready;
          if (fullHeight) {
            // Never resize the viewport: vh units, sticky headers and breakpoints keep their source layout.
            const stride = Math.max(1, Math.floor(innerHeight * 0.8));
            for (
              let y = 0;
              y < Math.min(height(), maxHeight) && remaining() > 0;
              y += stride
            ) {
              scrollTo({ top: y, left: 0, behavior: 'instant' });
              await bounded(frame().then(frame)); // IntersectionObserver sees each viewport before advancing.
              ready = (await bounded(imagesReady())) && ready;
            }
          }
          scrollTo({ top: original.y, left: original.x, behavior: 'instant' });
          await bounded(frame().then(frame));
          ready = (await bounded(document.fonts.ready)) && ready;
          ready = (await stable()) && ready;
          // Finish finite entrance animations. Freeze perpetual motion at its current visible state.
          for (const animation of document.getAnimations()) {
            // Scroll/view timelines must keep responding to the viewport's actual scroll position.
            if (animation.timeline && 'axis' in animation.timeline) continue;
            try {
              if (
                Number.isFinite(
                  Number(animation.effect?.getComputedTiming().endTime),
                )
              )
                animation.finish();
              else animation.pause();
            } catch {
              animation.pause();
            }
          }
          const style = document.createElement('style');
          style.textContent =
            '*,*::before,*::after{transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}';
          (document.head ?? document.documentElement).append(style);
          return { height: height(), ready: ready && remaining() > 0 };
        } finally {
          scrollTo({ top: original.y, left: original.x, behavior: 'instant' });
        }
      },
      { fullHeight, maxHeight: limits.maxPageHeight, budgetMs },
    ),
    limits.maxEvaluateMs,
    'prepare visual capture',
  );
}
