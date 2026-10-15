import type { CaptureWarning } from '@repo/api-contracts'
import type { CaptureHost } from '../capture-host'
import type { CaptureLimits } from '../capture-limits'
import { withinMs } from '../capture-deadline'

/** Visual readiness is bounded independently of analytics/streaming network connections. */
export async function preparePageForCapture(
  host: CaptureHost,
  fullHeight: boolean,
  limits: CaptureLimits,
): Promise<{ height: number; warnings: CaptureWarning[] }> {
  const budgetMs = Math.min(8_000, Math.max(100, limits.maxEvaluateMs - 100))
  const result = await withinMs(
    host.evaluate(
      async ({ fullHeight, maxHeight, budgetMs }) => {
        const started = performance.now(),
          deadline = started + budgetMs
        const original = { x: scrollX, y: scrollY }
        const height = () =>
          Math.max(
            innerHeight,
            document.documentElement.scrollHeight,
            document.body?.scrollHeight ?? 0,
          )
        const remaining = () => Math.max(0, deadline - performance.now())
        const frame = () =>
          new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
        const bounded = async (work: Promise<unknown>): Promise<boolean> => {
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            return await Promise.race([
              work.then(
                () => true,
                () => true,
              ),
              new Promise<boolean>((resolve) => {
                timer = setTimeout(() => resolve(false), remaining())
              }),
            ])
          } finally {
            clearTimeout(timer)
          }
        }
        const imagesReady = () =>
          Promise.all(
            Array.from(document.images ?? [])
              .filter((image) => {
                const r = image.getBoundingClientRect()
                return (
                  r.bottom >= 0 &&
                  r.top <= innerHeight &&
                  r.width > 0 &&
                  r.height > 0
                )
              })
              .map((image) => image.decode().catch(() => {})),
          )
        const stable = async () => {
          let changed = performance.now(),
            previous = ''
          const observer = new MutationObserver(() => {
            changed = performance.now()
          })
          observer.observe(document.documentElement, {
            childList: true,
            subtree: true,
            characterData: true,
          })
          try {
            while (remaining() > 0) {
              const key = `${height()}:${(document.images?.length ?? 0)}:${document.body?.getBoundingClientRect().width}`
              if (key !== previous) {
                previous = key
                changed = performance.now()
              }
              if (
                document.fonts.status === 'loaded' &&
                performance.now() - changed >= 200
              )
                return true
              await new Promise<void>((resolve) =>
                setTimeout(resolve, Math.min(50, remaining())),
              )
            }
            return false
          } finally {
            observer.disconnect()
          }
        }
        let ready = true
        try {
          ready = (await bounded(document.fonts.ready)) && ready
          ready = (await bounded(imagesReady())) && ready
          ready = (await stable()) && ready
          if (fullHeight) {
            // Never resize the viewport: vh units, sticky headers and breakpoints keep their source layout.
            const stride = Math.max(1, Math.floor(innerHeight * 0.8))
            for (
              let y = 0;
              y < Math.min(height(), maxHeight) && remaining() > 0;
              y += stride
            ) {
              scrollTo({ top: y, left: 0, behavior: 'instant' })
              await bounded(frame().then(frame)) // IntersectionObserver sees each viewport before advancing.
              ready = (await bounded(imagesReady())) && ready
            }
          }
          scrollTo({ top: original.y, left: original.x, behavior: 'instant' })
          await bounded(frame().then(frame))
          ready = (await bounded(document.fonts.ready)) && ready
          ready = (await stable()) && ready
          // Finish finite entrance animations. Freeze perpetual motion at its current visible state.
          for (const animation of document.getAnimations()) {
            // Scroll/view timelines must keep responding to the viewport's actual scroll position.
            if (animation.timeline && 'axis' in animation.timeline) continue
            try {
              if (
                Number.isFinite(
                  Number(animation.effect?.getComputedTiming().endTime),
                )
              )
                animation.finish()
              else animation.pause()
            } catch {
              animation.pause()
            }
          }
          const style = document.createElement('style')
          style.textContent =
            '*,*::before,*::after{transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}'
          document.head.append(style)
          return { height: height(), ready: ready && remaining() > 0 }
        } finally {
          scrollTo({ top: original.y, left: original.x, behavior: 'instant' })
        }
      },
      { fullHeight, maxHeight: limits.maxPageHeight, budgetMs },
    ),
    limits.maxEvaluateMs,
    'prepare visual capture',
  )
  const warnings: CaptureWarning[] = result.ready
    ? []
    : [
        {
          code: 'EXTRACTOR_PARTIAL',
          severity: 'warning',
          message:
            'Visual readiness budget elapsed; some fonts, images or dynamic content may still be loading',
        },
      ]
  return { height: result.height, warnings }
}
