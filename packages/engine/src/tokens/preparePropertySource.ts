import {
  sha256,
  uniformValue,
  withCornerValue,
  withSideValue,
} from '@repo/shared';
import {
  BLEND_MODES,
  isRGBA,
  type Effect,
  type Paint,
  type RGBA,
} from '@repo/paint';
import type {
  ClearBindingIntent,
  EditIntent,
  SetBindingSourceIntent,
  SetPropertyIntent,
  UpdateCollectionItemIntent,
} from '../operations/editIntents';
import type { BaseNode, ValueSource } from '../nodes/types';
import type { LineHeightValue, LetterSpacingValue } from '../nodes/text/schema';
import type { SceneTarget } from '../scene/targets';
import {
  bindingTargetKey,
  bindingTargetToPropertyTarget,
  type BindingTarget,
} from '../variables/binding/targets';
import { expectedTypeForTarget } from '../variables/binding/scoping';
import { valueSourceReferences } from '../variables/binding/valueSourceEntries';
import {
  narrowBoolean,
  narrowNumber,
  narrowString,
} from '../variables/narrowing';
import { makeEvalContext } from '../variables/resolution/context';
import { applyColorModifier } from '../variables/resolution/modifier';
import { resolvePrimitiveSourceLiteral } from '../variables/resolution/references';
import {
  asPureReference,
  findReferences,
} from '../variables/source/references';
import {
  parseSource,
  type ParsedSource,
} from '../variables/source/parseSource';
import type { ParsedLiteral } from '../variables/source/literalParsers';
import type { ColorModifier, Variable, VariableType } from '../variables/types';
import { TOKEN_DOMAIN } from './TokenDomain';
import {
  propertyContractForSourceTarget,
  type NumericPropertySourceDefinition,
  type PropertySourceTarget,
} from './propertyContracts';
import type { TokenPropertyTarget, TokenValue } from './types';

export type PropertySourceSceneTarget = Extract<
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
  readonly sceneTarget: PropertySourceSceneTarget;
  readonly bindingTarget: PropertySourceTarget;
  readonly authoredSource: string | null;
  readonly tokenSnapshot: PropertySourceTokenSnapshot;
  readonly environment: PropertySourceEnvironment;
  /** Read-only scene state required only for partial corner/offset/side edits. */
  readonly currentNode?: BaseNode;
  /** Property-owned modifier applied after all Token-owned modifiers resolve. */
  readonly modifier?: ColorModifier;
}

export type MaterializedNumericPropertyValue =
  | number
  | LineHeightValue
  | LetterSpacingValue;
export type MaterializedAtomicPropertyValue = Paint | RGBA | boolean | string;
export type MaterializedCompositePropertyValue = Readonly<
  Record<string, unknown>
>;
type NumericLiteral =
  | Extract<ParsedLiteral, { readonly type: 'dimension' }>
  | Extract<ParsedLiteral, { readonly type: 'fontWeight' }>;

export interface PreparedPropertySource {
  readonly propertyTarget: TokenPropertyTarget;
  readonly bindingTarget: PropertySourceTarget;
  readonly authoredSource: string | null;
  readonly dependencies: readonly string[];
  readonly resolvedValue:
    | MaterializedNumericPropertyValue
    | MaterializedAtomicPropertyValue
    | MaterializedCompositePropertyValue
    | readonly MaterializedCompositePropertyValue[]
    | null;
  readonly source: ValueSource | null;
  readonly intents: readonly EditIntent[];
}

export interface PropertySourceError {
  readonly code:
    | 'incompatible-property'
    | 'invalid-source'
    | 'unsupported-unit'
    | 'missing-percentage-basis'
    | 'non-finite-result'
    | 'out-of-range'
    | 'invalid-option'
    | 'incompatible-target-shape'
    | 'no-op';
  readonly propertyTarget: TokenPropertyTarget;
  readonly message: string;
}

export type PropertySourceResult =
  | { readonly ok: true; readonly value: PreparedPropertySource }
  | { readonly ok: false; readonly error: PropertySourceError };

/** True when a binding target has an executable numeric Property policy. */
export function isNumericPropertySourceTarget(target: BindingTarget): boolean {
  return propertyContractForSourceTarget(target).source?.kind === 'numeric';
}

/** True when a binding target is executable by the canonical Property pipeline. */
export function isPropertySourceTarget(target: PropertySourceTarget): boolean {
  return propertyContractForSourceTarget(target).source !== undefined;
}

/**
 * Prepare one atomic Property source without mutating the scene.
 * Picker references, typed sources, apply menus, and propagation all use this
 * exact target-aware policy and receive the same edit plan or structured error.
 */
export function preparePropertySource(
  input: PreparePropertySourceInput,
): PropertySourceResult {
  const contract = propertyContractForSourceTarget(input.bindingTarget);
  const domainContract = TOKEN_DOMAIN.forProperty(contract.property);
  const policy = contract.source;
  if (!policy || !domainContract) {
    return failure(
      contract.property,
      'incompatible-property',
      `Property '${contract.property}' has no executable source contract`,
    );
  }

  if (input.authoredSource === null) {
    if (policy.kind === 'composite') {
      return prepareCompositeClear(input, contract.property);
    }
    return {
      ok: true,
      value: {
        propertyTarget: contract.property,
        bindingTarget: input.bindingTarget,
        authoredSource: null,
        dependencies: [],
        resolvedValue: null,
        source: null,
        intents: [clearBindingIntent(input)],
      },
    };
  }

  const authoredSource = input.authoredSource;
  const sourceDependencies = findReferences(authoredSource);
  const dependencies = valueSourceReferences(sourceMetadata(input));
  if (
    !referencesAreCompatible(input, domainContract.types, sourceDependencies)
  ) {
    return failure(
      contract.property,
      'invalid-source',
      `Cannot prepare '${authoredSource}' for '${contract.property}'`,
    );
  }

  if (policy.kind === 'composite') {
    return prepareComposite(input, contract.property, dependencies);
  }

  const resolutionType = sourceResolutionType(input, sourceDependencies);
  const parsed = parseSource(authoredSource, resolutionType);
  if (parsed.kind === 'invalid') {
    return failure(
      contract.property,
      'invalid-source',
      `Cannot parse '${authoredSource}' for '${contract.property}'`,
    );
  }

  const context = variableContext(input.tokenSnapshot.values);
  const resolved = resolvePrimitiveSourceLiteral(
    authoredSource,
    resolutionType,
    context,
    input.environment.baseFontSize,
  );
  if (resolved === null) {
    return failure(
      contract.property,
      'invalid-source',
      `Cannot resolve '${authoredSource}' for '${contract.property}'`,
    );
  }

  if (policy.kind === 'atomic') {
    return prepareAtomic(
      input,
      contract.property,
      contract.resolvedKind,
      policy.options,
      dependencies,
      resolved,
    );
  }
  if (!isNumericLiteral(resolved)) {
    return failure(
      contract.property,
      'invalid-source',
      `Cannot resolve '${authoredSource}' for '${contract.property}'`,
    );
  }

  const unit = literalUnit(resolved);
  if (!policy.units.includes(unit)) {
    return failure(
      contract.property,
      'unsupported-unit',
      `Unit '${unit}' is not supported for '${contract.property}'`,
    );
  }
  if (unit === '%' && policy.percentageBasis === 'none') {
    return failure(
      contract.property,
      'missing-percentage-basis',
      `Raw percentages have no basis for '${contract.property}'`,
    );
  }

  const materialized = materialize(resolved, policy, input.environment);
  const comparable =
    typeof materialized === 'number'
      ? materialized
      : 'value' in materialized
        ? materialized.value
        : undefined;
  if (comparable === undefined || !Number.isFinite(comparable)) {
    return failure(
      contract.property,
      'non-finite-result',
      `Source '${authoredSource}' produced a non-finite value`,
    );
  }
  if (
    (policy.range?.min !== undefined && comparable < policy.range.min) ||
    (policy.range?.max !== undefined && comparable > policy.range.max)
  ) {
    return failure(
      contract.property,
      'out-of-range',
      `Source '${authoredSource}' is outside the range for '${contract.property}'`,
    );
  }

  const source = isTrivialLiteral(parsed) ? null : sourceMetadata(input);
  const bindingIntent: SetBindingSourceIntent | ClearBindingIntent = source
    ? {
        kind: 'set-binding-source',
        target: input.sceneTarget,
        binding: atomicBindingTarget(input),
        source,
      }
    : clearBindingIntent(input);

  return {
    ok: true,
    value: {
      propertyTarget: contract.property,
      bindingTarget: input.bindingTarget,
      authoredSource,
      dependencies,
      resolvedValue: materialized,
      source,
      intents: [materializedIntent(input, materialized), bindingIntent],
    },
  };
}

function prepareAtomic(
  input: PreparePropertySourceInput,
  propertyTarget: TokenPropertyTarget,
  resolvedKind:
    | 'color'
    | 'number'
    | 'boolean'
    | 'string'
    | 'typography'
    | 'boxShadow'
    | 'border',
  options: readonly string[] | undefined,
  dependencies: readonly string[],
  initialLiteral: ParsedLiteral,
): PropertySourceResult {
  let literal = initialLiteral;
  const context = variableContext(input.tokenSnapshot.values);
  if (input.modifier !== undefined) {
    if (resolvedKind !== 'color' || literal.type !== 'color') {
      return failure(
        propertyTarget,
        'invalid-source',
        'Only Color Properties accept modifiers',
      );
    }
    const modified = applyColorModifier(
      literal.rgba,
      input.modifier,
      makeEvalContext(
        context,
        new Set(),
        undefined,
        input.environment.baseFontSize,
      ),
    );
    if (modified === undefined) {
      return failure(
        propertyTarget,
        'invalid-source',
        'Cannot resolve the Property Color modifier',
      );
    }
    literal = { type: 'color', rgba: modified };
  }

  let materialized: MaterializedAtomicPropertyValue;
  if (resolvedKind === 'color' && literal.type === 'color') {
    const shapeError = validateColorTargetShape(input);
    if (shapeError) {
      return failure(propertyTarget, 'incompatible-target-shape', shapeError);
    }
    materialized =
      input.bindingTarget.kind === 'effect'
        ? literal.rgba
        : { type: 'solid', color: literal.rgba };
  } else if (resolvedKind === 'boolean' && literal.type === 'boolean') {
    materialized = narrowBoolean(literal);
  } else if (resolvedKind === 'string' && literal.type === 'string') {
    materialized = narrowString(literal);
    if (options !== undefined && !options.includes(materialized)) {
      return failure(
        propertyTarget,
        'invalid-option',
        `Value '${materialized}' is not supported for '${propertyTarget}'`,
      );
    }
  } else {
    return failure(
      propertyTarget,
      'invalid-source',
      `Resolved source does not match '${propertyTarget}'`,
    );
  }

  const source = sourceMetadata(input);
  return {
    ok: true,
    value: {
      propertyTarget,
      bindingTarget: input.bindingTarget,
      authoredSource: input.authoredSource,
      dependencies,
      resolvedValue: materialized,
      source,
      intents: [
        materializedIntent(input, materialized),
        {
          kind: 'set-binding-source',
          target: input.sceneTarget,
          binding: atomicBindingTarget(input),
          source,
        },
      ],
    },
  };
}

function sourceMetadata(input: PreparePropertySourceInput): ValueSource {
  return {
    source: input.authoredSource!,
    ...(input.modifier === undefined ? {} : { modifier: input.modifier }),
  };
}

function prepareComposite(
  input: PreparePropertySourceInput,
  propertyTarget: TokenPropertyTarget,
  dependencies: readonly string[],
): PropertySourceResult {
  if (input.bindingTarget.kind !== 'composite') {
    return failure(
      propertyTarget,
      'incompatible-property',
      `Composite Property '${propertyTarget}' requires a composite source target`,
    );
  }
  const expectedType =
    propertyTarget === 'text.typography'
      ? 'typography'
      : propertyTarget === 'effect.boxShadow'
        ? 'boxShadow'
        : 'border';
  const value = referencedCompositeValue(input, expectedType);
  if (!value || !('parts' in value) || value.parts === undefined) {
    return failure(
      propertyTarget,
      'invalid-source',
      `Cannot resolve '${input.authoredSource}' for '${propertyTarget}'`,
    );
  }
  if (expectedType === 'border') {
    return prepareBorder(input, propertyTarget, dependencies, value.parts);
  }
  if (expectedType === 'boxShadow') {
    return prepareBoxShadow(input, propertyTarget, dependencies, value.parts);
  }
  if (input.modifier !== undefined) {
    return failure(
      propertyTarget,
      'invalid-source',
      'Typography has no Color part for a Property modifier',
    );
  }
  if (!input.currentNode?.components.text) {
    return failure(
      propertyTarget,
      'incompatible-target-shape',
      'Typography requires a text target',
    );
  }

  const parts = value.parts as Readonly<Record<string, string | undefined>>;
  const definition = TOKEN_DOMAIN.types.find(
    ({ type }) => type === expectedType,
  );
  if (!definition || definition.value.kind !== 'composite') {
    return failure(
      propertyTarget,
      'invalid-source',
      'Missing Typography schema',
    );
  }
  const resolvedValue: Record<string, unknown> = {};
  const intents: EditIntent[] = [];
  for (const field of definition.value.fields) {
    const authoredPart = parts[field.key];
    if (authoredPart === undefined) {
      if (field.required) {
        return failure(
          propertyTarget,
          'invalid-source',
          `Typography is missing required part '${field.key}'`,
        );
      }
      continue;
    }
    const bindingTarget = typographyBindingTarget(field.key);
    if (!bindingTarget) {
      return failure(
        propertyTarget,
        'incompatible-property',
        `Typography part '${field.key}' has no Property target`,
      );
    }
    const preparedPart = preparePropertySource({
      ...input,
      bindingTarget,
      authoredSource: authoredPart,
      modifier: undefined,
    });
    if (!preparedPart.ok) {
      return failure(
        propertyTarget,
        preparedPart.error.code,
        `Typography part '${field.key}': ${preparedPart.error.message}`,
      );
    }
    resolvedValue[field.key] = preparedPart.value.resolvedValue;
    intents.push(
      ...preparedPart.value.intents.filter(
        (intent) =>
          intent.kind !== 'set-binding-source' &&
          intent.kind !== 'clear-binding',
      ),
      {
        kind: 'set-binding-source',
        target: input.sceneTarget,
        binding: bindingTarget,
        source: { source: input.authoredSource!, subField: field.key },
      },
    );
  }
  for (const field of definition.value.fields) {
    if (parts[field.key] !== undefined) continue;
    const bindingTarget = typographyBindingTarget(field.key);
    if (bindingTarget && hasCompositeSource(input.currentNode, bindingTarget)) {
      intents.push(clearBindingFor(input, bindingTarget));
    }
  }
  return {
    ok: true,
    value: {
      propertyTarget,
      bindingTarget: input.bindingTarget,
      authoredSource: input.authoredSource,
      dependencies,
      resolvedValue,
      source: sourceMetadata(input),
      intents,
    },
  };
}

function prepareBorder(
  input: PreparePropertySourceInput,
  propertyTarget: TokenPropertyTarget,
  dependencies: readonly string[],
  rawParts: unknown,
): PropertySourceResult {
  const parts = rawParts as Readonly<Record<string, string | undefined>>;
  const stroke = input.currentNode?.components.strokes?.strokes[0];
  if (!stroke) {
    return failure(
      propertyTarget,
      'incompatible-target-shape',
      'Border requires an existing stroke target',
    );
  }
  const strokeKey =
    stroke.referenceId ??
    stableCompositeItemId(
      input,
      'border-stroke',
      new Set(
        input.currentNode?.components.strokes?.strokes.flatMap((item) =>
          item.referenceId ? [item.referenceId] : [],
        ) ?? [],
      ),
    );
  const colorTarget = {
    kind: 'stroke',
    strokeKey,
    field: 'paint',
    itemIndex: 0,
  } as const;
  const widthTarget = {
    kind: 'stroke',
    strokeKey,
    field: 'width',
    itemIndex: 0,
  } as const;
  const styleTarget = {
    kind: 'stroke',
    strokeKey,
    field: 'style',
    itemIndex: 0,
  } as const;
  if (!parts.color || !parts.width || !parts.style) {
    return failure(propertyTarget, 'invalid-source', 'Border is incomplete');
  }
  const color = preparePropertySource({
    ...input,
    bindingTarget: colorTarget,
    authoredSource: parts.color,
    modifier: input.modifier,
  });
  if (!color.ok) return compositePartFailure(propertyTarget, 'color', color);
  const width = preparePropertySource({
    ...input,
    bindingTarget: widthTarget,
    authoredSource: parts.width,
    modifier: undefined,
  });
  if (!width.ok) return compositePartFailure(propertyTarget, 'width', width);
  const style = resolveStringPart(input, parts.style, [
    'solid',
    'dashed',
    'dotted',
  ]);
  if (style === null) {
    return failure(propertyTarget, 'invalid-option', 'Border style is invalid');
  }

  const intents: EditIntent[] = [
    ...materializedOnly(color.value.intents),
    ...materializedOnly(width.value.intents),
    updateCollection(
      input,
      strokeKey,
      0,
      'strokes',
      strokeStyleChanges(
        style,
        input,
        styleTarget,
        width.value.resolvedValue as number,
      ),
    ),
    compositeSourceIntent(input, colorTarget, 'color'),
    compositeSourceIntent(input, widthTarget, 'width'),
    compositeSourceIntent(input, styleTarget, 'style'),
  ];
  return compositeSuccess(
    input,
    propertyTarget,
    dependencies,
    {
      color: color.value.resolvedValue,
      width: width.value.resolvedValue,
      style,
    },
    intents,
  );
}

function prepareBoxShadow(
  input: PreparePropertySourceInput,
  propertyTarget: TokenPropertyTarget,
  dependencies: readonly string[],
  rawParts: unknown,
): PropertySourceResult {
  const authored = (
    Array.isArray(rawParts) ? rawParts : [rawParts]
  ) as readonly Record<string, string | undefined>[];
  const currentEffects = input.currentNode?.components.effects?.effects;
  const currentShadows = currentEffects?.filter(
    (effect) => effect.type === 'dropShadow' || effect.type === 'innerShadow',
  );
  const evaluationShadow = currentShadows?.[0];
  if (!currentEffects || !evaluationShadow || authored.length === 0) {
    return failure(
      propertyTarget,
      'incompatible-target-shape',
      'Box Shadow requires an existing shadow target',
    );
  }
  const occupiedEffectIds = new Set(
    currentEffects.flatMap((effect) =>
      effect.referenceId ? [effect.referenceId] : [],
    ),
  );
  const allocatedEffectIds = new Set<string>();
  const effectKeys = authored.map((_, index) => {
    const existing = currentShadows[index]?.referenceId;
    if (existing) return existing;
    const key = stableCompositeItemId(
      input,
      `box-shadow-${index}`,
      new Set([...occupiedEffectIds, ...allocatedEffectIds]),
    );
    allocatedEffectIds.add(key);
    return key;
  });
  const evaluationKey = effectKeys[0]!;
  const resolved: Record<string, unknown>[] = [];
  const nextShadows: Effect[] = [];
  const sourceIntents: EditIntent[] = [];
  for (const [index, part] of authored.entries()) {
    const type = resolveStringPart(input, part.type, [
      'dropShadow',
      'innerShadow',
    ]);
    if (type === null) {
      return failure(
        propertyTarget,
        'invalid-option',
        `Shadow ${index} type is invalid`,
      );
    }
    const values: Record<string, unknown> = { type };
    for (const [field, targetField] of [
      ['color', 'color'],
      ['x', 'offsetX'],
      ['y', 'offsetY'],
      ['blur', 'radius'],
      ['spread', 'spread'],
    ] as const) {
      const authoredPart = part[field];
      if (authoredPart === undefined) {
        return failure(
          propertyTarget,
          'invalid-source',
          `Shadow ${index} is missing required part '${field}'`,
        );
      }
      const prepared = preparePropertySource({
        ...input,
        bindingTarget: {
          kind: 'effect',
          effectKey: evaluationKey,
          field: targetField,
          itemIndex: currentEffects.indexOf(evaluationShadow),
        },
        authoredSource: authoredPart,
        modifier: field === 'color' ? input.modifier : undefined,
      });
      if (!prepared.ok) {
        return compositePartFailure(
          propertyTarget,
          `${index}.${field}`,
          prepared,
        );
      }
      values[field] = prepared.value.resolvedValue;
    }
    const blendMode =
      part.blendMode === undefined
        ? undefined
        : resolveStringPart(input, part.blendMode, BLEND_MODES);
    if (part.blendMode !== undefined && blendMode === null) {
      return failure(
        propertyTarget,
        'invalid-option',
        `Shadow ${index} blend mode is invalid`,
      );
    }
    const materializedBlendMode = blendMode ?? undefined;
    if (materializedBlendMode !== undefined) {
      values.blendMode = materializedBlendMode;
    }
    resolved.push(values);

    const previous = currentShadows[index];
    const effectKey = effectKeys[index]!;
    const effect: Effect = {
      referenceId: effectKey,
      type: type as Effect['type'],
      color: colorFromMaterialized(values.color),
      offset: { x: values.x as number, y: values.y as number },
      radius: values.blur as number,
      spread: values.spread as number,
      visible: previous?.visible ?? true,
      ...(materializedBlendMode === undefined
        ? {}
        : { blendMode: materializedBlendMode as Effect['blendMode'] }),
    };
    nextShadows.push(effect);
    for (const [field, targetField] of [
      ['type', 'type'],
      ['color', 'color'],
      ['x', 'offsetX'],
      ['y', 'offsetY'],
      ['blur', 'radius'],
      ['spread', 'spread'],
      ...(materializedBlendMode === undefined
        ? []
        : ([['blendMode', 'blendMode']] as const)),
    ] as const) {
      sourceIntents.push(
        compositeSourceIntent(
          input,
          { kind: 'effect', effectKey, field: targetField },
          `${index}.${field}`,
        ),
      );
    }
  }

  const nextEffects: Effect[] = [];
  let inserted = false;
  for (const effect of currentEffects) {
    if (effect.type === 'dropShadow' || effect.type === 'innerShadow') {
      if (!inserted) nextEffects.push(...nextShadows);
      inserted = true;
    } else {
      nextEffects.push(effect);
    }
  }
  const staleSourceIntents = staleShadowSourceIntents(
    input,
    currentShadows,
    sourceIntents,
  );
  const intents: EditIntent[] = [
    ...staleSourceIntents,
    {
      kind: 'replace-collection',
      target: input.sceneTarget,
      collection: 'effects',
      items: nextEffects,
    },
    ...sourceIntents,
  ];
  return compositeSuccess(
    input,
    propertyTarget,
    dependencies,
    Array.isArray(rawParts) ? resolved : resolved[0]!,
    intents,
  );
}

function materializedOnly(intents: readonly EditIntent[]): EditIntent[] {
  return intents.filter(
    (intent) =>
      intent.kind !== 'set-binding-source' && intent.kind !== 'clear-binding',
  );
}

function compositeSourceIntent(
  input: PreparePropertySourceInput,
  binding: BindingTarget,
  subField: string,
): SetBindingSourceIntent {
  return {
    kind: 'set-binding-source',
    target: input.sceneTarget,
    binding,
    source: {
      source: input.authoredSource!,
      subField,
      ...(input.modifier === undefined ? {} : { modifier: input.modifier }),
    },
  };
}

function compositeSuccess(
  input: PreparePropertySourceInput,
  propertyTarget: TokenPropertyTarget,
  dependencies: readonly string[],
  resolvedValue:
    | MaterializedCompositePropertyValue
    | readonly MaterializedCompositePropertyValue[],
  intents: readonly EditIntent[],
): PropertySourceResult {
  return {
    ok: true,
    value: {
      propertyTarget,
      bindingTarget: input.bindingTarget,
      authoredSource: input.authoredSource,
      dependencies,
      resolvedValue,
      source: sourceMetadata(input),
      intents,
    },
  };
}

function compositePartFailure(
  propertyTarget: TokenPropertyTarget,
  field: string,
  result: Extract<PropertySourceResult, { readonly ok: false }>,
): PropertySourceResult {
  return failure(
    propertyTarget,
    result.error.code,
    `Composite part '${field}': ${result.error.message}`,
  );
}

function resolveStringPart(
  input: PreparePropertySourceInput,
  source: string | undefined,
  options: readonly string[],
): string | null {
  if (source === undefined) return null;
  const literal = resolvePrimitiveSourceLiteral(
    source,
    'string',
    variableContext(input.tokenSnapshot.values),
    input.environment.baseFontSize,
  );
  if (literal?.type !== 'string' || !options.includes(literal.value))
    return null;
  return literal.value;
}

function colorFromMaterialized(value: unknown): RGBA {
  if (isRGBA(value)) return value;
  if (
    value &&
    typeof value === 'object' &&
    'type' in value &&
    value.type === 'solid' &&
    'color' in value
  ) {
    return value.color as RGBA;
  }
  throw new Error('Prepared shadow color is not solid');
}

function stableCompositeItemId(
  input: PreparePropertySourceInput,
  role: string,
  occupied: ReadonlySet<string>,
): string {
  const digest = sha256(
    `${input.sceneTarget.nodeId}\0${input.authoredSource ?? ''}\0${role}`,
  ).slice(0, 16);
  const base = `token-${digest}`;
  let candidate = base;
  let suffix = 1;
  while (occupied.has(candidate)) candidate = `${base}-${suffix++}`;
  return candidate;
}

function prepareCompositeClear(
  input: PreparePropertySourceInput,
  propertyTarget: TokenPropertyTarget,
): PropertySourceResult {
  const bindings = compositeBindingsForNode(input.currentNode, propertyTarget);
  const intents = bindings
    .filter((binding) => hasCompositeSource(input.currentNode, binding))
    .map((binding) => clearBindingFor(input, binding));
  if (intents.length === 0) {
    return failure(
      propertyTarget,
      'no-op',
      `Composite Property '${propertyTarget}' has no binding to clear`,
    );
  }
  return {
    ok: true,
    value: {
      propertyTarget,
      bindingTarget: input.bindingTarget,
      authoredSource: null,
      dependencies: [],
      resolvedValue: null,
      source: null,
      intents,
    },
  };
}

function staleShadowSourceIntents(
  input: PreparePropertySourceInput,
  currentShadows: readonly Effect[],
  sourceIntents: readonly EditIntent[],
): ClearBindingIntent[] {
  const nextKeys = new Set(
    sourceIntents.flatMap((intent) =>
      intent.kind === 'set-binding-source'
        ? [bindingTargetKey(intent.binding)]
        : [],
    ),
  );
  return shadowBindings(currentShadows).flatMap((binding) => {
    const key = bindingTargetKey(binding);
    return !nextKeys.has(key) && hasCompositeSource(input.currentNode, binding)
      ? [clearBindingFor(input, binding)]
      : [];
  });
}

function compositeBindingsForNode(
  node: BaseNode | undefined,
  propertyTarget: TokenPropertyTarget,
): BindingTarget[] {
  if (propertyTarget === 'text.typography') {
    const definition = TOKEN_DOMAIN.types.find(
      ({ type }) => type === 'typography',
    );
    return definition?.value.kind === 'composite'
      ? definition.value.fields.flatMap((field) => {
          const target = typographyBindingTarget(field.key);
          return target ? [target] : [];
        })
      : [];
  }
  if (propertyTarget === 'border.all') {
    const stroke = node?.components.strokes?.strokes[0];
    if (!stroke) return [];
    const strokeKey = stroke.referenceId;
    if (!strokeKey) return [];
    return (['paint', 'width', 'style'] as const).map((field) => ({
      kind: 'stroke',
      strokeKey,
      field,
    }));
  }
  const shadows = node?.components.effects?.effects.filter(
    (effect) => effect.type === 'dropShadow' || effect.type === 'innerShadow',
  );
  return shadowBindings(shadows ?? []);
}

function shadowBindings(shadows: readonly Effect[]): BindingTarget[] {
  return shadows.flatMap((effect) => {
    const effectKey = effect.referenceId;
    if (!effectKey) return [];
    return (
      [
        'type',
        'color',
        'offsetX',
        'offsetY',
        'radius',
        'spread',
        'blendMode',
      ] as const
    ).map((field) => ({ kind: 'effect' as const, effectKey, field }));
  });
}

function hasCompositeSource(
  node: BaseNode | undefined,
  binding: BindingTarget,
): boolean {
  return (
    node?.components.valueSources?.sources[bindingTargetKey(binding)]
      ?.subField !== undefined
  );
}

function clearBindingFor(
  input: PreparePropertySourceInput,
  binding: BindingTarget,
): ClearBindingIntent {
  return { kind: 'clear-binding', target: input.sceneTarget, binding };
}

function referencedCompositeValue(
  input: PreparePropertySourceInput,
  expectedType: 'typography' | 'boxShadow' | 'border',
): TokenValue | null {
  const first = asPureReference(input.authoredSource ?? '');
  if (first === null) return null;
  const visited = new Set<string>();
  let value = input.tokenSnapshot.values.get(first);
  while (value?.type === expectedType && 'source' in value) {
    if (typeof value.source !== 'string') return null;
    const next = asPureReference(value.source);
    if (next === null || visited.has(next)) return null;
    visited.add(next);
    value = input.tokenSnapshot.values.get(next);
  }
  return value?.type === expectedType ? value : null;
}

function typographyBindingTarget(key: string): BindingTarget | null {
  switch (key) {
    case 'fontFamily':
    case 'fontSize':
    case 'fontWeight':
    case 'lineHeight':
    case 'letterSpacing':
    case 'paragraphSpacing':
    case 'paragraphIndent':
    case 'textCase':
    case 'textDecoration':
      return { kind: 'text', field: key };
    default:
      return null;
  }
}

function validateColorTargetShape(
  input: PreparePropertySourceInput,
): string | null {
  const target = input.bindingTarget;
  if (target.kind === 'borderSide') {
    return 'Per-side border color has no materialized target';
  }
  if (target.kind === 'fill' || target.kind === 'stroke') {
    const items =
      target.kind === 'fill'
        ? input.currentNode?.components.fills?.fills
        : input.currentNode?.components.strokes?.strokes;
    const key = target.kind === 'fill' ? target.fillKey : target.strokeKey;
    const item =
      items?.find(({ referenceId }) => referenceId === key) ??
      items?.[target.itemIndex ?? -1];
    if (!item) return `Color target '${key}' does not exist`;
    if (item.paint.type !== 'solid') {
      return `Color cannot replace '${item.paint.type}' paint`;
    }
  }
  if (target.kind === 'effect') {
    const effects = input.currentNode?.components.effects?.effects;
    const effect =
      effects?.find(({ referenceId }) => referenceId === target.effectKey) ??
      effects?.[target.itemIndex ?? -1];
    if (!effect) return `Effect target '${target.effectKey}' does not exist`;
    if (effect.type !== 'dropShadow' && effect.type !== 'innerShadow') {
      return `Effect '${effect.type}' has no Color target`;
    }
  }
  return null;
}

function referencesAreCompatible(
  input: PreparePropertySourceInput,
  compatibleTypes: readonly string[],
  dependencies: readonly string[],
): boolean {
  for (const path of dependencies) {
    const value = input.tokenSnapshot.values.get(path);
    if (!value || !compatibleTypes.includes(value.type)) return false;
    if (
      !TOKEN_DOMAIN.prepare({ type: value.type, value } as never, {
        values: input.tokenSnapshot.values,
      }).ok
    ) {
      return false;
    }
  }
  return true;
}

function sourceResolutionType(
  input: PreparePropertySourceInput,
  dependencies: readonly string[],
): VariableType {
  if (dependencies.length === 1) {
    const parsed = parseSource(
      input.authoredSource ?? '',
      expectedTypeForTarget(atomicBindingTarget(input)) as VariableType,
    );
    if (parsed.kind === 'reference') {
      const value = input.tokenSnapshot.values.get(dependencies[0]!);
      if (value) return value.type;
    }
  }
  return expectedTypeForTarget(atomicBindingTarget(input)) as VariableType;
}

function isNumericLiteral(literal: ParsedLiteral): literal is NumericLiteral {
  return literal.type === 'dimension' || literal.type === 'fontWeight';
}

function literalUnit(
  literal: NumericLiteral,
): NumericPropertySourceDefinition['units'][number] {
  if (literal.type === 'fontWeight') return 'unitless';
  return literal.unit ?? 'unitless';
}

function materialize(
  literal: NumericLiteral,
  policy: NumericPropertySourceDefinition,
  environment: PropertySourceEnvironment,
): MaterializedNumericPropertyValue {
  if (
    literal.type === 'dimension' &&
    literal.unit === '%' &&
    policy.percentageBasis === 'text'
  ) {
    return { unit: 'percent', value: literal.value };
  }
  const value = narrowNumber(literal, environment.baseFontSize);
  if (policy.materialization === 'line-height') return { unit: 'px', value };
  if (policy.materialization === 'letter-spacing') return { unit: 'px', value };
  return value;
}

function isTrivialLiteral(parsed: ParsedSource): boolean {
  return (
    parsed.kind === 'literal' &&
    ((parsed.value.type === 'dimension' && parsed.value.unit === null) ||
      parsed.value.type === 'fontWeight')
  );
}

function clearBindingIntent(
  input: PreparePropertySourceInput,
): ClearBindingIntent {
  return {
    kind: 'clear-binding',
    target: input.sceneTarget,
    binding: atomicBindingTarget(input),
  };
}

function atomicBindingTarget(input: PreparePropertySourceInput): BindingTarget {
  if (input.bindingTarget.kind === 'composite') {
    throw new Error('Composite target reached an atomic Property planner');
  }
  return input.bindingTarget;
}

function materializedIntent(
  input: PreparePropertySourceInput,
  value: MaterializedNumericPropertyValue | MaterializedAtomicPropertyValue,
): EditIntent {
  const target = input.bindingTarget;
  if (target.kind === 'composite') {
    throw new Error(
      'Composite sources materialize through their prepared legs',
    );
  }
  if (target.kind === 'fill') {
    return updateCollection(input, target.fillKey, target.itemIndex, 'fills', {
      [target.field]: value,
    });
  }
  if (target.kind === 'stroke') {
    return updateCollection(
      input,
      target.strokeKey,
      target.itemIndex,
      'strokes',
      target.field === 'paint'
        ? { paint: value as Paint }
        : target.field === 'width'
          ? { weight: uniformValue(value as number) }
          : target.field === 'style'
            ? strokeStyleChanges(value as string, input, target)
            : { opacity: value as number },
    );
  }
  if (target.kind === 'effect') {
    const field = target.field;
    if (field === 'offsetX' || field === 'offsetY') {
      const effect =
        input.currentNode?.components.effects?.effects.find(
          ({ referenceId }) => referenceId === target.effectKey,
        ) ??
        input.currentNode?.components.effects?.effects[target.itemIndex ?? -1];
      const offset = effect?.offset ?? { x: 0, y: 0 };
      return updateCollection(
        input,
        target.effectKey,
        target.itemIndex,
        'effects',
        {
          offset: {
            ...offset,
            [field === 'offsetX' ? 'x' : 'y']: value as number,
          },
        },
      );
    }
    return updateCollection(
      input,
      target.effectKey,
      target.itemIndex,
      'effects',
      {
        [field]: value,
      } as never,
    );
  }
  if (target.kind === 'cornerRadius') {
    const current =
      input.currentNode?.components.cornerRadius?.cornerRadius ??
      uniformValue(0);
    return setPropertyIntent(
      input,
      target.field === 'all'
        ? uniformValue(value as number)
        : withCornerValue(current, target.field, value as number),
    );
  }
  if (target.kind === 'borderSide') {
    const strokes = input.currentNode?.components.strokes?.strokes ?? [];
    const first = strokes[0];
    if (!first) return setPropertyIntent(input, value);
    return {
      kind: 'replace-collection',
      target: input.sceneTarget,
      collection: 'strokes',
      items: [
        {
          ...first,
          weight:
            target.aspect === 'width'
              ? withSideValue(first.weight, target.side, value as number)
              : first.weight,
        },
        ...strokes.slice(1),
      ],
    };
  }
  return setPropertyIntent(input, value);
}

function strokeStyleChanges(
  style: string,
  input: PreparePropertySourceInput,
  target: Extract<BindingTarget, { readonly kind: 'stroke' }>,
  resolvedWidth?: number,
): UpdateCollectionItemIntent['changes'] {
  const stroke =
    input.currentNode?.components.strokes?.strokes.find(
      ({ referenceId }) => referenceId === target.strokeKey,
    ) ?? input.currentNode?.components.strokes?.strokes[target.itemIndex ?? -1];
  const width =
    resolvedWidth ??
    (stroke?.weight.kind === 'uniform' ? stroke.weight.value : 1);
  if (style === 'solid') {
    return { dashPattern: [], dashCap: 'butt', dashOffset: 0 };
  }
  if (style === 'dotted') {
    return {
      dashPattern: [0, Math.max(2, Math.round(width * 2))],
      dashCap: 'round',
    };
  }
  return { dashPattern: [8, 4], dashCap: 'butt' };
}

function setPropertyIntent(
  input: PreparePropertySourceInput,
  value: unknown,
): SetPropertyIntent {
  return {
    kind: 'set-property',
    target: input.sceneTarget,
    property: bindingTargetToPropertyTarget(atomicBindingTarget(input)),
    value,
  } as SetPropertyIntent;
}

function updateCollection(
  input: PreparePropertySourceInput,
  itemId: string,
  itemIndex: number | undefined,
  collection: 'fills' | 'strokes' | 'effects',
  changes: UpdateCollectionItemIntent['changes'],
): UpdateCollectionItemIntent {
  return {
    kind: 'update-collection-item',
    target: input.sceneTarget,
    collection,
    itemId,
    ...(itemIndex === undefined ? {} : { itemIndex }),
    changes,
  } as UpdateCollectionItemIntent;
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
  propertyTarget: TokenPropertyTarget,
  code: PropertySourceError['code'],
  message: string,
): PropertySourceResult {
  return { ok: false, error: { code, propertyTarget, message } };
}
