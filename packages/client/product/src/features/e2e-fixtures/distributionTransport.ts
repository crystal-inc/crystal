/** Observed browser transports in the instrumented build; never stores credentials or bodies. */
interface RequestClass {
  method: string;
  path: string;
  origin: string;
}
let installed = false;
const records: RequestClass[] = [];
let overflow = false;
function record(method: string, value: string) {
  const url = new URL(value, location.href);
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) return;
  if (records.length === 10000) {
    overflow = true;
    return;
  }
  records.push({ method, path: url.pathname, origin: url.origin });
}
export function installDistributionTransportRecorder() {
  if (installed) return;
  installed = true;
  window.addEventListener(
    'crystal:e2e:reset-network-recording',
    resetDistributionTransport,
  );
  const send = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const request = input instanceof Request ? input : null;
    record(
      init?.method ?? request?.method ?? 'GET',
      request?.url ?? String(input),
    );
    return send(input, init);
  };
  const open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = new Proxy(open, {
    apply(target, owner, args) {
      record(String(args[0]), String(args[1]));
      return Reflect.apply(target, owner, args);
    },
  });
  if (navigator.sendBeacon) {
    const beacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, body) => {
      record('BEACON', String(url));
      return beacon(url, body);
    };
  }
  const Socket = window.WebSocket;
  window.WebSocket = new Proxy(Socket, {
    construct(target, args) {
      record('WEBSOCKET', String(args[0]));
      return Reflect.construct(target, args);
    },
  });
}
export function resetDistributionTransport() {
  records.length = 0;
  overflow = false;
}
export function readDistributionTransport() {
  return { overflow, requests: [...records] };
}
