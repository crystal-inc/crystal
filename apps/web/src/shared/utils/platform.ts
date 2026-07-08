/**
 * True when the app runs in macOS window chrome (frameless Electron with
 * `titleBarStyle: 'hiddenInset'`, where the traffic lights occupy the top-left
 * 32px drag strip). Used to render the window-drag region. (Floating-panel
 * traffic-light clearance is deferred for now — the web build floats panels a
 * uniform 8px on every side regardless of platform.)
 *
 * `navigator.platform` is deprecated but matches the existing repo convention;
 * the CSS drag property is a no-op off macOS anyway.
 *
 * MUST also require the Electron shell: a plain macOS BROWSER has no frameless
 * window to drag, and the region isn't inert there — the div (default
 * `pointer-events: auto`) sits over the top 32px of the full-bleed canvas and
 * swallows pointer events, so container labels near the top edge become
 * un-hoverable / un-clickable. Gating on the Electron UA keeps the strip to the
 * desktop build, where it belongs.
 *
 * TODO(desktop-chrome): the cleaner long-term shape is a BUILD-TIME desktop flag
 * (an electron-vite `define`, false in apps/web's own vite build) so this
 * desktop-only chrome is tree-shaken out of the web bundle entirely, instead of
 * a runtime UA sniff. It can't move to apps/desktop as its own component — the
 * desktop renderer IS apps/web (`electron.vite.config` `renderer.root: ../web`),
 * so there's no separate desktop DOM to host it; the desktop-ness is a build/
 * runtime condition, not a component location. (`window.electron` from the
 * preload is a sturdier runtime signal than the UA if we keep it runtime.)
 */
export function isMacWindowChrome(): boolean {
  return navigator.platform.startsWith('Mac') && navigator.userAgent.includes('Electron');
}
