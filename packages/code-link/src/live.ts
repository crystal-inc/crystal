// Live: the running app shows the design while it is being edited.
//
// The instrumented copy of a project already reads every value on the
// channel from an override table. The live copy also carries a prelude in its
// document that reads that table from the page address (`#crystal-live=…`),
// so the visible browser tab can be steered without any script injection:
// a changed style value applies at once, a changed value in code reloads the
// page with it. Saving is unchanged — Apply to code writes the constants.

import type { Contract } from './contract';
import type { DesignState } from './design';
import type { Instrumented } from './channel';
import { formatHex, formatNumber } from './literals';

export const LIVE_PARAM = 'crystal-live';

/**
 * The prelude of a live copy: runs before the app's own scripts, takes the
 * override table from the address, and keeps following it — CSS values in
 * place, JS values by reloading. Without a `#crystal-live=` it does nothing.
 */
export function livePrelude(): string {
  return `(() => {
  const read = () => {
    const m = new RegExp('(?:^|[#&])${LIVE_PARAM}=([^&]*)').exec(location.hash);
    if (!m) return null;
    try { return JSON.parse(decodeURIComponent(m[1])); } catch { return null; }
  };
  const style = document.createElement('style');
  const apply = (t) => {
    style.textContent = t && t.css ? ':root { ' + Object.entries(t.css).map(([k, v]) => '--crystal-' + k + ': ' + v + ';').join(' ') + ' }' : '';
    if (!style.isConnected) (document.head || document.documentElement).appendChild(style);
  };
  // without a table in the address the page keeps whatever its host set
  // (the probe's page script runs before this prelude)
  const first = read();
  if (first) {
    globalThis.__crystalLit = first.js || {};
    apply(first);
  }
  addEventListener('hashchange', () => {
    const next = read();
    const js = JSON.stringify((next && next.js) || {});
    if (js !== JSON.stringify(globalThis.__crystalLit)) location.reload();
    else apply(next);
  });
})();`;
}

/** An instrumented document with the live prelude in its head (or before anything else). */
export function withLivePrelude(html: string): string {
  const tag = `<script data-crystal-live>${livePrelude()}</script>`;
  const head = /<head[^>]*>/i.exec(html);
  return head
    ? html.slice(0, head.index + head[0].length) +
        tag +
        html.slice(head.index + head[0].length)
    : tag + html;
}

/** The address fragment that hands a live copy these overrides. */
export function liveHash(
  meta: Instrumented['meta'],
  values: ReadonlyMap<string, string>,
): string {
  const js: Record<string, string | number> = {};
  const css: Record<string, string> = {};
  for (const [id, raw] of values) {
    const m = meta.get(id);
    if (!m) continue;
    if (m.region === 'css') css[id] = raw + m.unit;
    else js[id] = m.kind === 'number' ? Number(raw) : raw;
  }
  return `#${LIVE_PARAM}=${encodeURIComponent(JSON.stringify({ js, css }))}`;
}

/**
 * The override table that makes the running copy show the design as it is
 * now: every bound attribute and token whose design value moved from the
 * agreed one, spelled as its literal. Attributes no literal decides cannot be
 * shown live; they wait for the code.
 */
export function liveOverrides(
  contract: Contract,
  design: DesignState,
  inst: Instrumented,
): Map<string, string> {
  const out = new Map<string, string>();
  const put = (literalId: string, raw: string) => {
    const id = inst.channel.get(literalId);
    if (id) out.set(id, raw);
  };
  for (const t of contract.tokens) {
    const now = design.tokens.get(t.path);
    if (now === undefined || now.toLowerCase() === t.value.toLowerCase())
      continue;
    put(
      t.literal.id,
      t.type === 'color'
        ? formatHex(parseInt(now.slice(1, 7), 16), t.literal.raw)
        : formatNumber(parseFloat(now)),
    );
  }
  for (const b of contract.bindings) {
    if (b.token) continue;
    const base = contract.assertions[b.node]?.[b.attr];
    const now = design.values.get(b.node)?.[b.attr];
    if (
      now === undefined ||
      base === undefined ||
      String(now).toLowerCase() === String(base).toLowerCase()
    )
      continue;
    if (b.relation.kind === 'equals') {
      if (b.literal.kind === 'color' && typeof now === 'string')
        put(
          b.literal.id,
          formatHex(parseInt(now.slice(1, 7), 16), b.literal.raw),
        );
      else if (b.literal.kind === 'number')
        put(b.literal.id, formatNumber(Number(now)));
      else put(b.literal.id, String(now));
    } else {
      put(
        b.literal.id,
        formatNumber(
          (Number(now) - b.relation.offset) / b.relation.coefficient,
        ),
      );
    }
  }
  return out;
}
