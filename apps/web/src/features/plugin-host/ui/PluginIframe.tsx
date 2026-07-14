/**
 * `PluginIframe` — the sandboxed element that hosts a running plugin's OWN UI
 * (the "UI" half of the two-context model). It renders whatever `usePluginHost().ui`
 * describes and bridges it to the plugin MAIN via the shared postMessage
 * {@link getPluginBridge bridge}.
 *
 * ## Sandbox model (security)
 *
 * The iframe is `sandbox`ed so the plugin UI can't reach the host page. Two shapes:
 *
 *  - **`kind: 'html'` (figma)** — inline HTML via `srcDoc`, sandboxed
 *    `allow-scripts` ONLY. No `allow-same-origin`, so the frame has an opaque
 *    ("null") origin and cannot touch the host's cookies, storage, or DOM. This is
 *    the strongest tier and the default for the bundled/figma path.
 *  - **`kind: 'url'` (penpot)** — a remote `src` URL, sandboxed
 *    `allow-scripts allow-same-origin`. `allow-same-origin` is relaxed ONLY for the
 *    trusted-v1 URL-plugin path (a penpot plugin loaded from its own origin needs
 *    it to run normally); it is NOT granted to inline-HTML plugins. When the
 *    untrusted-plugin tier lands, URL plugins move behind manifest `networkAccess`
 *    gating and this relaxation is revisited.
 *
 * Neither shape ever gets `allow-top-navigation`, `allow-popups`, `allow-forms`, or
 * `allow-modals` — a plugin UI has no business navigating the host, spawning popups,
 * or submitting forms. Messaging (the only capability a plugin UI needs) rides
 * `postMessage`, which sandboxing never blocks.
 *
 * ## Bridge wiring
 *
 * On mount (ref callback) AND on the iframe's `load`, the frame's `contentWindow`
 * is registered with the shared bridge so UI→main messages pass its source-identity
 * filter; on unmount the registration is cleared (a late post from a torn-down UI
 * can then never match). One plugin UI at a time (v1), so a single registration slot.
 */

import { useCallback } from 'react';
import { getPluginBridge } from '../core/bridge';
import { usePluginHost } from '../core/hooks/usePluginHost';

export function PluginIframe() {
  const { ui } = usePluginHost();

  // Ref callback: register the frame window on mount, clear it on unmount (React 19
  // ref-cleanup). `load` re-registers below in case the browser swaps the window on
  // navigation (a sandboxed frame's `contentWindow` can change across a load).
  const registerFrame = useCallback((el: HTMLIFrameElement | null) => {
    if (!el) return;
    getPluginBridge().registerIframe(el.contentWindow);
    return () => getPluginBridge().registerIframe(null);
  }, []);

  const onLoad = useCallback((event: React.SyntheticEvent<HTMLIFrameElement>) => {
    getPluginBridge().registerIframe(event.currentTarget.contentWindow);
  }, []);

  if (!ui) return null;

  const common = {
    ref: registerFrame,
    onLoad,
    title: ui.title ?? 'Plugin UI',
    width: ui.width,
    height: ui.height,
    style: {
      width: ui.width,
      height: ui.height,
      border: 'none',
      display: ui.visible ? 'block' : 'none',
    } as const,
  };

  // `allow-same-origin` is granted ONLY to the trusted-v1 URL (penpot) path; inline
  // HTML (figma) stays at the strongest `allow-scripts`-only tier.
  return ui.kind === 'html' ? (
    <iframe {...common} sandbox="allow-scripts" srcDoc={ui.source} />
  ) : (
    <iframe {...common} sandbox="allow-scripts allow-same-origin" src={ui.source} />
  );
}
