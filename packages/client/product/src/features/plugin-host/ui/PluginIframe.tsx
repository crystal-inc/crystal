/**
 * `PluginIframe` — the sandboxed element that hosts a running plugin's OWN UI
 * (the "UI" half of the two-context model). It renders whatever `usePluginHost().ui`
 * describes and bridges it to the plugin MAIN via the shared postMessage
 * {@link getPluginBridge bridge}.
 *
 * The iframe is an opaque presentation realm. It receives only installed inline
 * artifact content and `allow-scripts`; it receives no same-origin, navigation,
 * popup, form, modal, or download authority. Live URL sources are rejected by the
 * host before this component can render them.
 *
 * ## Bridge wiring
 *
 * On mount (ref callback) AND on the iframe's `load`, the frame's `contentWindow`
 * is registered with the shared bridge so UI→main messages pass its source-identity
 * filter; on unmount the registration is cleared (a late post from a torn-down UI
 * can then never match). One plugin UI at a time (v1), so a single registration slot.
 */

import { useCallback, useMemo } from 'react';
import { getPluginBridge } from '../core/bridge';
import { usePluginHost } from '../core/hooks/usePluginHost';
import {
  PLUGIN_UI_IFRAME_SANDBOX,
  createPluginUiDocument,
} from './pluginUiDocument';

export function PluginIframe() {
  const { ui } = usePluginHost();
  const source = ui?.source;
  const document = useMemo(
    () =>
      source === undefined || ui === null
        ? ''
        : createPluginUiDocument(source, ui.sessionNonce),
    [source, ui],
  );

  // Ref callback: register the frame window on mount, clear it on unmount (React 19
  // ref-cleanup). `load` re-registers below in case the browser swaps the window on
  // navigation (a sandboxed frame's `contentWindow` can change across a load).
  const registerFrame = useCallback(
    (el: HTMLIFrameElement | null) => {
      if (!el) return;
      getPluginBridge().registerIframe(el.contentWindow, ui?.sessionNonce);
      return () => getPluginBridge().registerIframe(null);
    },
    [ui?.sessionNonce],
  );

  const onLoad = useCallback(
    (event: React.SyntheticEvent<HTMLIFrameElement>) => {
      getPluginBridge().registerIframe(
        event.currentTarget.contentWindow,
        ui?.sessionNonce,
      );
    },
    [ui?.sessionNonce],
  );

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

  return (
    <iframe {...common} sandbox={PLUGIN_UI_IFRAME_SANDBOX} srcDoc={document} />
  );
}
