import { describe, expect, it } from 'vitest';
import { visitorClient, waitlistSystem } from '../../src/lib/visitor-client';

const AGENTS = {
  windowsChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  windowsEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  linuxFirefox:
    'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
  waylandFirefox:
    'Mozilla/5.0 (Wayland; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0',
  macSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.0.0 Mobile/15E148 Safari/604.1',
  androidPhone:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  androidTablet:
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/143.0.0.0 Safari/537.36',
  chromebook:
    'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  unknown: 'Something/1.0',
};

const headers = (agent: keyof typeof AGENTS) =>
  new Headers({ 'user-agent': AGENTS[agent] });

describe('visitorClient', () => {
  it.each([
    ['windowsChrome', 'Windows', 'Chrome', 'Desktop'],
    ['windowsEdge', 'Windows', 'Microsoft Edge', 'Desktop'],
    ['linuxFirefox', 'Linux', 'Firefox', 'Desktop'],
    ['waylandFirefox', 'Linux', 'Firefox', 'Desktop'],
    ['macSafari', 'Mac OS X', 'Safari', 'Desktop'],
    ['iphone', 'iOS', 'Safari', 'Mobile'],
    ['ipad', 'iOS', 'Chrome', 'Tablet'],
    ['androidPhone', 'Android', 'Chrome', 'Mobile'],
    ['androidTablet', 'Android', 'Samsung Internet', 'Tablet'],
    ['chromebook', 'Chrome OS', 'Chrome', 'Desktop'],
  ] as const)('reads %s', (agent, os, browser, deviceType) => {
    expect(visitorClient(headers(agent))).toEqual({
      $os: os,
      $browser: browser,
      $device_type: deviceType,
    });
  });

  it('leaves out what it cannot name', () => {
    expect(visitorClient(headers('unknown'))).toEqual({});
    expect(visitorClient(new Headers())).toEqual({});
  });
});

describe('waitlistSystem', () => {
  it.each([
    ['windowsEdge', 'windows'],
    ['linuxFirefox', 'linux'],
    ['macSafari', undefined],
    ['iphone', undefined],
    ['androidPhone', undefined],
    ['androidTablet', undefined],
    ['chromebook', undefined],
    ['unknown', undefined],
  ] as const)('%s waits for %s', (agent, system) => {
    expect(waitlistSystem(headers(agent))).toBe(system);
  });
});
