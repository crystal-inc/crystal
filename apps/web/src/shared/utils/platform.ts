/**
 * True only in the macOS Electron DESKTOP app — where the window is frameless
 * (`titleBarStyle: 'hiddenInset'` in apps/desktop) and needs a `-webkit-app-region:
 * drag` strip to be movable. Requires BOTH macOS AND the Electron shell.
 *
 * A plain macOS BROWSER must be false: the strip is NOT inert there — its div
 * (default `pointer-events: auto`, and `app-region: drag` swallows every pointer
 * event in its rect) would sit over the top 32px of the full-bleed canvas and
 * make container labels near the top edge un-hoverable / un-clickable.
 *
 * The window-drag strip is DESKTOP chrome and ideally shouldn't live in apps/web
 * at all. Because the desktop renderer IS apps/web (`electron.vite.config`
 * `renderer.root: ../web`), the desktop can OWN it by injecting the drag-region
 * DOM from its PRELOAD (`apps/desktop/src/preload` → `document.body`) — then
 * apps/web carries none of this and this predicate disappears. This runtime gate
 * is the interim until that move.
 *
 * `navigator.platform` is deprecated but matches the repo convention. The UA
 * `Electron` check is safe today (apps/desktop sets no custom UA); `window.electron`
 * from the preload is a sturdier signal if this stays runtime.
 */
export function isMacDesktopApp(): boolean {
  return navigator.platform.startsWith('Mac') && navigator.userAgent.includes('Electron');
}
