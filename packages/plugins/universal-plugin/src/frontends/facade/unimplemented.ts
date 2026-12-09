import { Unimplemented } from '../../errors';
import type { HostId } from '../../host';

/**
 * Wrap a host facade object so that reaching for a property it does NOT carry is
 * a loud `Unimplemented` throw rather than a silent `undefined`. This is the
 * never-silent contract every host facade builds on: a capability the host can't
 * do fails at the exact access site with `${label}.${prop}` + the host id.
 *
 * Symbol props and the `then` string are always passed straight through, so the
 * wrapped object stays awaitable-safe (`Promise.resolve` inspects `then`) and
 * inspectable (`Symbol.toPrimitive`, `Symbol.iterator`, …). Only UNKNOWN string
 * props throw.
 */
export function makeStrictProxy<T extends object>(
  target: T,
  host: HostId,
  label: string,
): T {
  return new Proxy(target, {
    get(t, prop, receiver) {
      if (typeof prop === 'symbol' || prop === 'then' || Reflect.has(t, prop)) {
        return Reflect.get(t, prop, receiver);
      }
      throw new Unimplemented(`${label}.${String(prop)}`, host);
    },
    set(t, prop, value) {
      if (Reflect.has(t, prop)) {
        return Reflect.set(t, prop, value);
      }
      throw new Unimplemented(`${label}.${String(prop)}`, host);
    },
  });
}
