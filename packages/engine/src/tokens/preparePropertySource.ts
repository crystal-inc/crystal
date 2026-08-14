import type {
  ClearBindingIntent,
  SetBindingSourceIntent,
  SetPropertyIntent,
  SetPropertyTarget,
} from '../operations/editIntents';
import type { SceneTarget } from '../scene/targets';
import { narrowNumber } from '../variables/narrowing';
import { makeEvalContext } from '../variables/resolution/context';
import { resolveTokenSource } from '../variables/resolution/references';
import { findReferences } from '../variables/source/references';
import { parseSource } from '../variables/source/parseSource';
import type { BindingTarget } from '../variables/binding/targets';
import type { Variable } from '../variables/types';
import { TOKEN_DOMAIN } from './TokenDomain';
import type { TokenValue } from './types';

export type SizingPropertySourceTarget = 'geometry.width' | 'geometry.height';
export type SizingPropertySceneTarget = Extract<
  SceneTarget,
  { readonly kind: 'node' }
>;

export interface PropertySourceTokenSnapshot {
  readonly values: ReadonlyMap<string, TokenValue>;
}

export interface PropertySourceEnvironment {
  readonly baseFontSize: number;
}

export interface PreparePropertySourceInput {
  readonly sceneTarget: SizingPropertySceneTarget;
  readonly propertyTarget: SizingPropertySourceTarget;
  readonly authoredSource: string | null;
  readonly tokenSnapshot: PropertySourceTokenSnapshot;
  readonly environment: PropertySourceEnvironment;
}

type SizingTransformProperty = Extract<
  SetPropertyTarget,
  {
    readonly kind: 'component-field';
    readonly component: 'transform';
    readonly path: readonly ['width'] | readonly ['height'];
  }
>;

type SizingPropertyIntent = SetPropertyIntent<SizingTransformProperty>;

export interface PreparedPropertySource {
  readonly propertyTarget: SizingPropertySourceTarget;
  readonly authoredSource: string | null;
  readonly dependencies: readonly string[];
  readonly resolvedValue: number | null;
  readonly source: { readonly source: string } | null;
  readonly intents: readonly (
    | SizingPropertyIntent
    | SetBindingSourceIntent
    | ClearBindingIntent
  )[];
}

export interface PropertySourceError {
  readonly code:
    | 'incompatible-property'
    | 'invalid-source'
    | 'missing-percentage-basis'
    | 'non-finite-result';
  readonly propertyTarget: SizingPropertySourceTarget;
  readonly message: string;
}

export type PropertySourceResult =
  | { readonly ok: true; readonly value: PreparedPropertySource }
  | { readonly ok: false; readonly error: PropertySourceError };

/**
 * Whether a Width/Height source belongs to the Sizing tracer. Reference-free
 * literals are interpreted by the destination Property; referenced sources
 * enter this path when every present dependency is a Sizing Token. A missing
 * dependency stays on this path so propagation reports the same preparation
 * error as picker and typed input instead of silently changing pipelines.
 */
export function isSizingPropertySource(
  source: string,
  context: ReadonlyMap<string, { readonly type: string }> | undefined,
): boolean {
  const references = findReferences(source);
  return (
    references.length === 0 ||
    references.every((path) => {
      const token = context?.get(path);
      return token === undefined || token.type === 'sizing';
    })
  );
}

const TARGETS = {
  'geometry.width': {
    binding: { kind: 'transform', field: 'width' },
    property: {
      kind: 'component-field',
      component: 'transform',
      path: ['width'],
    },
  },
  'geometry.height': {
    binding: { kind: 'transform', field: 'height' },
    property: {
      kind: 'component-field',
      component: 'transform',
      path: ['height'],
    },
  },
} as const satisfies Record<
  SizingPropertySourceTarget,
  {
    readonly binding: BindingTarget;
    readonly property: SizingPropertyIntent['property'];
  }
>;

/**
 * Prepare one Sizing source for a renderer-ready Width or Height edit without
 * mutating the scene. Picker references, typed sources, and propagation all
 * pass the same authored text through this contract.
 */
export function preparePropertySource(
  input: PreparePropertySourceInput,
): PropertySourceResult {
  const target = TARGETS[input.propertyTarget];
  const contract = TOKEN_DOMAIN.forProperty(input.propertyTarget);
  if (!contract?.types.includes('sizing')) {
    return failure(
      input.propertyTarget,
      'incompatible-property',
      `Sizing Tokens do not apply to '${input.propertyTarget}'`,
    );
  }

  if (input.authoredSource === null) {
    return {
      ok: true,
      value: {
        propertyTarget: input.propertyTarget,
        authoredSource: null,
        dependencies: [],
        resolvedValue: null,
        source: null,
        intents: [
          {
            kind: 'clear-binding',
            target: input.sceneTarget,
            binding: target.binding,
          },
        ],
      },
    };
  }

  const authoredSource = input.authoredSource;
  const preparedToken = TOKEN_DOMAIN.prepare(
    {
      type: 'sizing',
      value: { type: 'sizing', source: authoredSource },
    },
    { values: input.tokenSnapshot.values },
  );
  if (!preparedToken.ok) {
    return failure(
      input.propertyTarget,
      'invalid-source',
      `Cannot prepare '${authoredSource}' for '${input.propertyTarget}'`,
    );
  }

  const context = variableContext(input.tokenSnapshot.values);
  const resolved = resolveTokenSource(
    authoredSource,
    'sizing',
    makeEvalContext(context, new Set()),
  );
  if (resolved.kind !== 'Resolved') {
    return failure(
      input.propertyTarget,
      'invalid-source',
      `Cannot resolve '${authoredSource}' for '${input.propertyTarget}'`,
    );
  }
  if (resolved.value.type === 'dimension' && resolved.value.unit === '%') {
    return failure(
      input.propertyTarget,
      'missing-percentage-basis',
      `Raw percentages have no geometry basis for '${input.propertyTarget}'`,
    );
  }

  let resolvedValue: number;
  try {
    resolvedValue = narrowNumber(
      resolved.value,
      input.environment.baseFontSize,
    );
  } catch {
    return failure(
      input.propertyTarget,
      'invalid-source',
      `Cannot materialize '${authoredSource}' for '${input.propertyTarget}'`,
    );
  }
  if (!Number.isFinite(resolvedValue)) {
    return failure(
      input.propertyTarget,
      'non-finite-result',
      `Source '${authoredSource}' produced a non-finite geometry value`,
    );
  }

  const parsed = parseSource(authoredSource, 'sizing');
  const source =
    parsed.kind === 'literal' &&
    parsed.value.type === 'dimension' &&
    parsed.value.unit === null
      ? null
      : { source: authoredSource };
  const bindingIntent: SetBindingSourceIntent | ClearBindingIntent =
    source === null
      ? {
          kind: 'clear-binding',
          target: input.sceneTarget,
          binding: target.binding,
        }
      : {
          kind: 'set-binding-source',
          target: input.sceneTarget,
          binding: target.binding,
          source,
        };

  return {
    ok: true,
    value: {
      propertyTarget: input.propertyTarget,
      authoredSource,
      dependencies: findReferences(authoredSource),
      resolvedValue,
      source,
      intents: [sizingPropertyIntent(input, resolvedValue), bindingIntent],
    },
  };
}

function sizingPropertyIntent(
  input: PreparePropertySourceInput,
  value: number,
): SizingPropertyIntent {
  if (input.propertyTarget === 'geometry.width') {
    return {
      kind: 'set-property',
      target: input.sceneTarget,
      property: TARGETS['geometry.width'].property,
      value,
    };
  }
  return {
    kind: 'set-property',
    target: input.sceneTarget,
    property: TARGETS['geometry.height'].property,
    value,
  };
}

function variableContext(
  values: ReadonlyMap<string, TokenValue>,
): ReadonlyMap<string, Variable> {
  return new Map(
    [...values].map(([path, value]) => [
      path,
      { name: path, path, type: value.type, value },
    ]),
  );
}

function failure(
  propertyTarget: SizingPropertySourceTarget,
  code: PropertySourceError['code'],
  message: string,
): PropertySourceResult {
  return {
    ok: false,
    error: { code, propertyTarget, message },
  };
}
