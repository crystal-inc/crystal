/**
 * True when the app runs in macOS window chrome (frameless Electron with
 * `titleBarStyle: 'hiddenInset'`, where the traffic lights occupy the top-left
 * 32px drag strip). Used to (a) render the window-drag region and (b) inset the
 * floating panels far enough from the top to clear the traffic lights.
 *
 * `navigator.platform` is deprecated but matches the existing repo convention;
 * the CSS drag property is a no-op off macOS anyway.
 */
export function isMacWindowChrome(): boolean {
  return navigator.platform.startsWith('Mac');
}
