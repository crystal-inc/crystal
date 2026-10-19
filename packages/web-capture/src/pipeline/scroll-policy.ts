import type { CaptureHost } from '../capture-host'

/** Snap is a navigation policy, not layout. Temporarily allow every requested 100vh camera position. */
export function installCaptureScrollPolicy(host: CaptureHost, stateKey: string) {
  return host.evaluate(
    ({ stateKey }) => {
      const sheet = new CSSStyleSheet()
      sheet.replaceSync(
        '*{scroll-snap-type:none!important;scroll-behavior:auto!important}',
      )
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
      ;(globalThis as unknown as Record<string, unknown>)[stateKey] = {
        sheet,
        roots: new Set<Document | ShadowRoot>([document]),
      }
    },
    { stateKey },
  )
}

export function restoreCaptureScrollPolicy(host: CaptureHost, stateKey: string) {
  return host.evaluate(
    ({ stateKey }) => {
      const state = globalThis as unknown as Record<string, unknown>
      const policy = state[stateKey] as
        | { sheet: CSSStyleSheet; roots: Set<Document | ShadowRoot> }
        | undefined
      for (const root of policy?.roots ?? [])
        root.adoptedStyleSheets = root.adoptedStyleSheets.filter(
          (sheet) => sheet !== policy!.sheet,
        )
      delete state[stateKey]
    },
    { stateKey },
  )
}
