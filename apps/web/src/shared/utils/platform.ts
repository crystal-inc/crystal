/**
 * True when the app runs in macOS window chrome (frameless Electron with
 * `titleBarStyle: 'hiddenInset'`, where the traffic lights occupy the top-left
 * 32px drag strip). Used to render the window-drag region. (Floating-panel
 * traffic-light clearance is deferred for now — the web build floats panels a
 * uniform 8px on every side regardless of platform.)
 *
 * `navigator.platform` is deprecated but matches the existing repo convention;
 * the CSS drag property is a no-op off macOS anyway.
 */
export function isMacWindowChrome(): boolean {
  return navigator.platform.startsWith('Mac');
}
