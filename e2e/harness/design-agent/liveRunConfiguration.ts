export interface LiveRunConfiguration {
  readonly appOrigin: string;
  readonly authOrigin: string;
  readonly login: string;
  readonly password: string;
  readonly simplePrompt: string;
  readonly complexPrompt: string;
}

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key];
  if (value === undefined || value.trim().length === 0) {
    throw new Error(`The live AI gate requires ${key}.`);
  }
  return value;
}

function localOrigin(value: string, key: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${key} must be a local test origin.`);
  }
  if (
    !['http:', 'https:'].includes(parsed.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname) ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.search !== '' ||
    parsed.hash !== '' ||
    parsed.pathname !== '/'
  ) {
    throw new Error(
      `${key} must be a local test origin without credentials, path, query or fragment.`,
    );
  }
  return parsed.origin;
}

function prompt(env: NodeJS.ProcessEnv, key: string, fallback: string): string {
  const value = env[key] ?? fallback;
  if (value.trim().length === 0)
    throw new Error(`${key} prompt cannot be empty.`);
  return value;
}

/** The explicit gate never silently falls back to fixtures or a hosted account. */
export function readLiveRunConfiguration(
  env: NodeJS.ProcessEnv,
): LiveRunConfiguration {
  if (env.CRYSTAL_LIVE_AI !== '1') {
    throw new Error(
      'Set CRYSTAL_LIVE_AI=1 to authorize this real-provider test against isolated local services.',
    );
  }
  return {
    appOrigin: localOrigin(
      required(env, 'CRYSTAL_LIVE_AI_APP_URL'),
      'CRYSTAL_LIVE_AI_APP_URL',
    ),
    authOrigin: localOrigin(
      required(env, 'CRYSTAL_LIVE_AI_AUTH_ORIGIN'),
      'CRYSTAL_LIVE_AI_AUTH_ORIGIN',
    ),
    login: required(env, 'CRYSTAL_LIVE_AI_LOGIN'),
    password: required(env, 'CRYSTAL_LIVE_AI_PASSWORD'),
    simplePrompt: prompt(env, 'CRYSTAL_LIVE_AI_SIMPLE_PROMPT', 'create rect'),
    complexPrompt: prompt(
      env,
      'CRYSTAL_LIVE_AI_COMPLEX_PROMPT',
      'create Netflix-like app',
    ),
  };
}

export function assertVisibleNativeDocument(
  state: Readonly<{ visibilityState: string; hasFocus: boolean }>,
): void {
  if (state.visibilityState !== 'visible' || !state.hasFocus) {
    throw new Error(
      'Unlock the Mac and bring Crystal to the foreground before running the live Metal gate. A hidden document cannot prove actual presentation.',
    );
  }
}

export interface NativePresentationState {
  readonly hostInstance: string;
  readonly sceneGeneration: string;
  readonly presentedSceneGeneration: string | null;
}

export function isCurrentScenePresented(
  state: NativePresentationState,
): boolean {
  return (
    /^[1-9][0-9]*$/.test(state.hostInstance) &&
    /^[1-9][0-9]*$/.test(state.sceneGeneration) &&
    state.presentedSceneGeneration === state.sceneGeneration
  );
}

/** A retained texture and its old receipt cannot prove this reload rendered. */
export function isNewScenePresentedAfterReload(
  before: NativePresentationState,
  after: NativePresentationState,
): boolean {
  return (
    isCurrentScenePresented(before) &&
    isCurrentScenePresented(after) &&
    (after.hostInstance !== before.hostInstance ||
      BigInt(after.sceneGeneration) > BigInt(before.sceneGeneration))
  );
}
