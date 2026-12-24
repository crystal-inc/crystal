/** PostHog's own names, so its built-in breakdowns read them. */
export type OperatingSystem =
  'Windows' | 'Linux' | 'Mac OS X' | 'iOS' | 'Android' | 'Chrome OS';

/** The systems without a Crystal build yet: /download is their waitlist. */
export type WaitlistSystem = 'windows' | 'linux';

/** Every system by the name the waitlist saves it under. */
const SAVED_SYSTEMS = {
  Windows: 'windows',
  Linux: 'linux',
  'Mac OS X': 'macos',
  iOS: 'ios',
  Android: 'android',
  'Chrome OS': 'chromeos',
} as const satisfies Record<OperatingSystem, string>;

/** The system someone joins the waitlist from; `other` is one we cannot name. */
export type SignupSystem = (typeof SAVED_SYSTEMS)[OperatingSystem] | 'other';

type Named<T extends string> = readonly (readonly [RegExp, T])[];

/** In order: Android and Chrome OS also name Linux, iOS also names Mac OS X. */
const SYSTEMS: Named<OperatingSystem> = [
  [/\bAndroid\b/, 'Android'],
  [/\b(iPhone|iPad|iPod)\b/, 'iOS'],
  [/\bCrOS\b/, 'Chrome OS'],
  [/\bWindows NT\b/, 'Windows'],
  [/\bMacintosh\b/, 'Mac OS X'],
  [/\bLinux\b/, 'Linux'],
];

/** In order: every Chromium browser also names Chrome, and Chrome Safari. */
const BROWSERS: Named<string> = [
  [/\b(Edg|EdgA|EdgiOS)\//, 'Microsoft Edge'],
  [/\bOPR\//, 'Opera'],
  [/\bSamsungBrowser\//, 'Samsung Internet'],
  [/\b(Firefox|FxiOS)\//, 'Firefox'],
  [/\b(Chrome|CriOS)\//, 'Chrome'],
  [/\bSafari\//, 'Safari'],
];

function firstNamed<T extends string>(names: Named<T>, agent: string) {
  return names.find(([pattern]) => pattern.test(agent))?.[1];
}

export function operatingSystem(
  userAgent: string,
): OperatingSystem | undefined {
  return firstNamed(SYSTEMS, userAgent);
}

function deviceType(system: OperatingSystem, agent: string) {
  if (system === 'iOS') return /\biPad\b/.test(agent) ? 'Tablet' : 'Mobile';
  if (system === 'Android')
    return /\bMobile\b/.test(agent) ? 'Mobile' : 'Tablet';
  return 'Desktop';
}

/**
 * The visitor's system, browser and kind of device as event properties:
 * names alone, never a version or the user agent itself.
 */
export function visitorClient(headers: Headers): Record<string, string> {
  const agent = headers.get('user-agent') ?? '';
  const system = operatingSystem(agent);
  const browser = firstNamed(BROWSERS, agent);
  return {
    ...(system ? { $os: system, $device_type: deviceType(system, agent) } : {}),
    ...(browser ? { $browser: browser } : {}),
  };
}

/** The system the visitor would wait for, when their browser names one. */
export function waitlistSystem(headers: Headers): WaitlistSystem | undefined {
  const system = signupSystem(headers);
  if (system === 'windows' || system === 'linux') return system;
}

export function signupSystem(headers: Headers): SignupSystem {
  const system = operatingSystem(headers.get('user-agent') ?? '');
  return system ? SAVED_SYSTEMS[system] : 'other';
}
