import { effectTargetIndex } from './effectTargetIndex';
import { compositeFieldsForParts } from './compositeFields';
import type * as Y from 'yjs';
import {
  remapTextFillScopeSources,
  textFillScopeSourceClears,
} from './binding/textFillSources';
import { materializePropertyOverrideOnNode } from '../nodes/propertySchema/accessors';
import {
  identifyTextFills,
  readTextRangeFills,
  readTextFillRuns,
} from '../nodes/text/textFills';
import {
  sha256,
  uniformValue,
  withCornerValue,
  withSideValue,
} from '@repo/shared';
import {
  isProgramEffect,
  isRGBA,
  type BuiltinEffect,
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
import { canNodeTypeCarryComponent } from '../nodes/typeConfig/accessors';
import { sceneTargetKey, type SceneTarget } from '../scene/targets';
import {
  bindingTargetKey,
  bindingTargetToPropertyTarget,
  parseBindingTargetKey,
  type BindingTarget,
} from './binding/targets';
import { expectedTypeForTarget } from './binding/scoping';
import { valueSourceReferences } from './binding/valueSourceEntries';
import { narrowBoolean, narrowString } from './narrowing';
import {
  materializeNumericPropertyValue,
  type MaterializedNumericPropertyValue,
  type NumericPropertyValueIssue,
} from './numericPropertyValue';
import { makeEvalContext } from './resolution/context';
import { applyColorModifier } from './resolution/modifier';
import {
  resolvePrimitiveSourceLiteralResult,
  resolveTokenValue,
} from './resolution/references';
import type { ResolutionResult } from './resolution/types';
import { asPureReference, findReferences } from './source/references';
import { parseSource, type ParsedSource } from './source/parseSource';
import type {
  ParsedLiteral,
  TokenSourceGrammar,
} from './source/literalParsers';
import type { ColorModifier, Token, TokenType } from './types';
import { TOKEN_DOMAIN } from './TokenDomain';
import {
  propertyContractForSourceTarget,
  type CompositePropertySourceDefinition,
  type CompositePropertyProjectionTarget,
  type PropertySourceTarget,
} from './propertyContracts';
import type {
  TokenCompositeValueSchema,
  TokenPropertyTarget,
  TokenValue,
} from './registryTypes';

export type PropertySourceSceneTarget = SceneTarget;

export interface PropertySourceTokenSnapshot {
  readonly values: ReadonlyMap<string, TokenValue>;
  /** Effective Token paths that may be used by a direct Property source. */
  readonly enabledPaths: ReadonlySet<string>;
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
  /** An explicit UI edit binds the displayed text scope; propagation omits this. */
  readonly textFillScope?: true;
  /** Stable source text used by ranges on detached instance views. */
  readonly textRangeReference?: Y.XmlFragment;
  /** Property-owned modifier applied after all Token-owned modifiers resolve. */
  readonly modifier?: ColorModifier;
  /** Refresh follows existing legs; explicit apply/reset replaces overrides. */
  readonly preserveOverrides?: boolean;
}

export type MaterializedAtomicPropertyValue = Paint | RGBA | boolean | string;
export type MaterializedCompositePropertyValue = Readonly<
  Record<string, unknown>
>;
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
    | 'missing-reference'
    | 'cycle'
    | 'incompatible-type'
    | 'reference-only'
    | 'invalid-source'
    | 'unsupported-unit'
    | 'missing-basis'
    | 'non-finite'
    | 'out-of-range'
    | 'invalid-option'
    | 'incompatible-target-shape'
    /** The layer holds another value than its binding produces (a diagnostic only). */
    | 'stale-value'
    | 'no-op';
  readonly propertyTarget: TokenPropertyTarget;
  readonly message: string;
}

export type PropertySourceResult =
  | { readonly ok: true; readonly value: PreparedPropertySource }
  | { readonly ok: false; readonly error: PropertySourceError };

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
  const modifierResult = validatePropertyAlphaModifier(input);
  if (!modifierResult.ok) return modifierResult;
  const target = input.bindingTarget;
  const node = input.currentNode;
  if (
    input.textFillScope !== true ||
    target.kind !== 'fill' ||
    node?.components.text === undefined
  )
    return preparePropertySourceValue(input);
  const contract = propertyContractForSourceTarget(target);
  const reference = input.textRangeReference ?? node.components.text.doc;
  if (input.authoredSource === null) {
    const prepared = preparePropertySourceValue(input);
    if (!prepared.ok) return prepared;
    return {
      ok: true,
      value: {
        ...prepared.value,
        intents: textFillScopeSourceClears(node, target, reference).map(
          (binding): ClearBindingIntent => ({
            kind: 'clear-binding',
            target: input.sceneTarget,
            binding,
          }),
        ),
      },
    };
  }
  const current = readTextRangeFills(
    node.components.text.doc,
    node.components.fills?.fills ?? [],
    target.range,
    reference,
  );
  if (current === undefined)
    return failure(
      contract.property,
      'incompatible-target-shape',
      'Text scope has mixed Fill lists',
    );
  const keyedIndex = current.findIndex(
    (fill) => fill.referenceId === target.fillKey,
  );
  const index = keyedIndex >= 0 ? keyedIndex : (target.itemIndex ?? -1);
  if (current[index] === undefined)
    return failure(
      contract.property,
      'incompatible-target-shape',
      `Color target '${target.fillKey}' does not exist`,
    );
  const fills = identifyTextFills(current);
  const normalizedTarget = {
    ...target,
    fillKey: fills[index]!.referenceId!,
    itemIndex: index,
  };
  const property = {
    kind: 'text-field',
    field: 'fills',
    ...(target.range === undefined ? {} : { range: target.range }),
  } as const;
  const projected = materializePropertyOverrideOnNode(
    node,
    property,
    { kind: 'value', value: fills },
    reference,
  );
  const prepared = preparePropertySourceValue({
    ...input,
    bindingTarget: normalizedTarget,
    currentNode: projected,
  });
  if (!prepared.ok) return prepared;
  return {
    ok: true,
    value: {
      ...prepared.value,
      intents: [
        {
          kind: 'set-property',
          target: input.sceneTarget,
          property,
          value: fills,
        },
        ...prepared.value.intents,
        ...remapTextFillScopeSources(
          node,
          fills,
          normalizedTarget,
          reference,
        ).map(
          ({ binding, source }): SetBindingSourceIntent => ({
            kind: 'set-binding-source',
            target: input.sceneTarget,
            binding,
            source,
          }),
        ),
      ],
    },
  };
}

function preparePropertySourceValue(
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
  const dependencies = valueSourceReferences(sourceMetadata(input));
  if (policy.kind === 'numeric') {
    const result = prepareNumericPropertyValue({
      propertyTarget: contract.property,
      authoredSource,
      grammar: expectedTypeForTarget(atomicBindingTarget(input)),
      tokenSnapshot: input.tokenSnapshot,
      environment: input.environment,
    });
    if (!result.ok) return result;
    const { resolvedValue: materialized, parsed } = result.value;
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
        intents: [...materializedIntents(input, materialized), bindingIntent],
      },
    };
  }
  const admitted = validatePropertySourceReferences(
    authoredSource,
    contract.property,
    input.tokenSnapshot,
  );
  if (!admitted.ok) return admitted;
  const { sourceDependencies } = admitted;

  if (policy.kind === 'composite') {
    const context = tokenContext(input.tokenSnapshot.values);
    for (const path of sourceDependencies) {
      const value = input.tokenSnapshot.values.get(path);
      if (value) {
        const preparedToken = TOKEN_DOMAIN.prepare(
          { type: value.type, value } as never,
          {
            values: input.tokenSnapshot.values,
          },
        );
        if (preparedToken.ok) continue;
        const resolution = resolveTokenValue(value, value.type, context);
        if (resolution.kind !== 'Resolved') {
          return resolutionFailure(
            contract.property,
            authoredSource,
            resolution,
          );
        }
        return failure(
          contract.property,
          'invalid-source',
          `Cannot prepare '${authoredSource}' for '${contract.property}'`,
        );
      }
    }
    return prepareComposite(input, contract.property, dependencies, policy);
  }

  const resolutionType = sourceResolutionType(
    authoredSource,
    sourceDependencies,
    input.tokenSnapshot,
    expectedTypeForTarget(atomicBindingTarget(input)),
  );
  const parsed = parseSource(authoredSource, resolutionType);
  if (parsed.kind === 'invalid') {
    return failure(
      contract.property,
      'invalid-source',
      `Cannot parse '${authoredSource}' for '${contract.property}'`,
    );
  }
  const resolution = resolvePrimitiveSourceLiteralResult(
    authoredSource,
    resolutionType,
    tokenContext(input.tokenSnapshot.values),
    input.environment.baseFontSize,
  );
  if (resolution.kind !== 'Resolved')
    return resolutionFailure(contract.property, authoredSource, resolution);
  return prepareAtomic(
    input,
    contract.property,
    contract.resolvedKind,
    policy.options,
    dependencies,
    resolution.value,
  );
}

function validatePropertySourceReferences(
  authoredSource: string,
  propertyTarget: TokenPropertyTarget,
  tokenSnapshot: PropertySourceTokenSnapshot,
):
  | { readonly ok: true; readonly sourceDependencies: readonly string[] }
  | Extract<PropertySourceResult, { readonly ok: false }> {
  const sourceDependencies = findReferences(authoredSource);
  const compatibleTypes = TOKEN_DOMAIN.forProperty(propertyTarget)?.types ?? [];
  const missingDependency = sourceDependencies.find(
    (path) => !tokenSnapshot.values.has(path),
  );
  if (missingDependency !== undefined) {
    return failure(
      propertyTarget,
      'missing-reference',
      `Token '${missingDependency}' does not exist`,
    );
  }
  const referenceOnlyDependency = sourceDependencies.find(
    (path) =>
      tokenSnapshot.values.has(path) && !tokenSnapshot.enabledPaths.has(path),
  );
  if (referenceOnlyDependency !== undefined) {
    return failure(
      propertyTarget,
      'reference-only',
      `Token '${referenceOnlyDependency}' belongs to a reference-only Set`,
    );
  }
  const incompatibleDependency = sourceDependencies.find((path) => {
    const value = tokenSnapshot.values.get(path);
    return value !== undefined && !compatibleTypes.includes(value.type);
  });
  if (incompatibleDependency !== undefined) {
    const type = tokenSnapshot.values.get(incompatibleDependency)!.type;
    return failure(
      propertyTarget,
      'incompatible-type',
      `Token '${incompatibleDependency}' of type '${type}' is incompatible with '${propertyTarget}'`,
    );
  }

  return { ok: true, sourceDependencies };
}

function validatePropertyAlphaModifier(
  input: PreparePropertySourceInput,
):
  | { readonly ok: true }
  | Extract<PropertySourceResult, { readonly ok: false }> {
  if (input.authoredSource === null || input.modifier?.type !== 'alpha')
    return { ok: true };
  const result = prepareNumericPropertyValue({
    propertyTarget: 'appearance.opacity',
    authoredSource: input.modifier.value,
    grammar: 'opacity',
    tokenSnapshot: input.tokenSnapshot,
    environment: input.environment,
  });
  return result.ok
    ? { ok: true }
    : failure(
        propertyContractForSourceTarget(input.bindingTarget).property,
        result.error.code,
        result.error.message,
      );
}

export interface PrepareNumericPropertyValueInput {
  readonly propertyTarget: TokenPropertyTarget;
  readonly authoredSource: string;
  readonly grammar: TokenSourceGrammar;
  readonly tokenSnapshot: PropertySourceTokenSnapshot;
  readonly environment: PropertySourceEnvironment;
}

/** Prepare a numeric Property's value before scene edit planning or field commits. */
export function prepareNumericPropertyValue(
  input: PrepareNumericPropertyValueInput,
):
  | {
      readonly ok: true;
      readonly value: {
        readonly resolvedValue: MaterializedNumericPropertyValue;
        readonly parsed: ParsedSource;
      };
    }
  | Extract<PropertySourceResult, { readonly ok: false }> {
  const policy = TOKEN_DOMAIN.forProperty(input.propertyTarget)?.source;
  if (policy?.kind !== 'numeric')
    return failure(
      input.propertyTarget,
      'incompatible-property',
      'Property has no numeric source contract',
    );
  const admitted = validatePropertySourceReferences(
    input.authoredSource,
    input.propertyTarget,
    input.tokenSnapshot,
  );
  if (!admitted.ok) return admitted;
  const { sourceDependencies } = admitted;
  const resolutionType = sourceResolutionType(
    input.authoredSource,
    sourceDependencies,
    input.tokenSnapshot,
    input.grammar,
  );
  const parsed = parseSource(input.authoredSource, resolutionType);
  if (parsed.kind === 'invalid')
    return failure(
      input.propertyTarget,
      'invalid-source',
      `Cannot parse '${input.authoredSource}' for '${input.propertyTarget}'`,
    );
  const resolution = resolvePrimitiveSourceLiteralResult(
    input.authoredSource,
    resolutionType,
    tokenContext(input.tokenSnapshot.values),
    input.environment.baseFontSize,
  );
  if (resolution.kind !== 'Resolved')
    return resolutionFailure(
      input.propertyTarget,
      input.authoredSource,
      resolution,
    );
  const materialized = materializeNumericPropertyValue(
    resolution.value,
    policy,
    input.environment.baseFontSize,
  );
  if (!materialized.ok)
    return numericPropertyFailure(input, materialized.error);
  return { ok: true, value: { resolvedValue: materialized.value, parsed } };
}

function numericPropertyFailure(
  input: PrepareNumericPropertyValueInput,
  error: NumericPropertyValueIssue,
): Extract<PropertySourceResult, { readonly ok: false }> {
  const property = input.propertyTarget;
  switch (error.code) {
    case 'invalid-source':
      return failure(
        property,
        error.code,
        `Cannot resolve '${input.authoredSource}' for '${property}'`,
      );
    case 'unsupported-unit':
      return failure(
        property,
        error.code,
        `Unit '${error.unit}' is not supported for '${property}'`,
      );
    case 'missing-basis':
      return failure(
        property,
        error.code,
        `Raw percentages have no basis for '${property}'`,
      );
    case 'non-finite':
      return failure(
        property,
        error.code,
        `Source '${input.authoredSource}' produced a non-finite value`,
      );
    case 'out-of-range':
      return failure(
        property,
        error.code,
        `Source '${input.authoredSource}' is outside the range for '${property}'`,
      );
  }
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
    | 'effect'
    | 'stroke',
  options: readonly string[] | undefined,
  dependencies: readonly string[],
  initialLiteral: ParsedLiteral,
): PropertySourceResult {
  let literal = initialLiteral;
  const context = tokenContext(input.tokenSnapshot.values);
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
      input.bindingTarget.kind === 'effect' ||
      ((input.bindingTarget.kind === 'fill' ||
        input.bindingTarget.kind === 'stroke') &&
        input.bindingTarget.stopId !== undefined)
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
  policy: CompositePropertySourceDefinition,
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
      : propertyTarget === 'effect.all'
        ? 'effect'
        : 'stroke';
  const value = referencedCompositeValue(input, expectedType);
  if (!value || !('parts' in value) || value.parts === undefined) {
    return failure(
      propertyTarget,
      'invalid-source',
      `Cannot resolve '${input.authoredSource}' for '${propertyTarget}'`,
    );
  }
  if (expectedType === 'stroke') {
    return prepareBorder(
      input,
      propertyTarget,
      dependencies,
      value.parts,
      policy,
    );
  }
  if (expectedType === 'effect') {
    return prepareEffect(
      input,
      propertyTarget,
      dependencies,
      value.parts,
      policy,
    );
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
  const definition = compositeSchemaForType(expectedType);
  if (!definition) {
    return failure(
      propertyTarget,
      'invalid-source',
      'Missing Typography schema',
    );
  }
  const resolvedValue: Record<string, unknown> = {};
  const intents: EditIntent[] = [];
  for (const field of definition.fields) {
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
    const projection = policy.fields.find(
      (candidate) => candidate.key === field.key,
    );
    const bindingTarget = projection
      ? compositeFieldBindingTarget(projection.property, {})
      : null;
    if (!bindingTarget) {
      return failure(
        propertyTarget,
        'incompatible-property',
        `Typography part '${field.key}' has no Property target`,
      );
    }
    // A refresh follows only the legs still bound to this composite; a leg the
    // layer bound to something else (or detached) is its override and stays.
    if (
      input.preserveOverrides &&
      !isCompositeLeg(input, bindingTarget, field.key)
    ) {
      continue;
    }
    const preparedPart = preparePropertySourceValue({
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
  for (const field of definition.fields) {
    if (parts[field.key] !== undefined) continue;
    const projection = policy.fields.find(
      (candidate) => candidate.key === field.key,
    );
    const bindingTarget = projection
      ? compositeFieldBindingTarget(projection.property, {})
      : null;
    if (
      bindingTarget &&
      (input.preserveOverrides
        ? isCompositeLeg(input, bindingTarget, field.key)
        : hasCompositeSource(input.currentNode, bindingTarget))
    ) {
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
  policy: CompositePropertySourceDefinition,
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
  const definition = compositeSchemaForType('stroke');
  if (!definition) {
    return failure(propertyTarget, 'invalid-source', 'Missing Border schema');
  }
  const prepared = new Map<string, PreparedPropertySource>();
  // Legs a refresh leaves alone: the layer bound them to something else.
  const overridden = new Set<string>();
  for (const field of definition.fields) {
    const authoredPart = parts[field.key];
    if (authoredPart === undefined) {
      if (field.required) {
        return failure(
          propertyTarget,
          'invalid-source',
          `Border is missing required part '${field.key}'`,
        );
      }
      continue;
    }
    const projection = policy.fields.find(
      (candidate) => candidate.key === field.key,
    );
    const bindingTarget = projection
      ? compositeFieldBindingTarget(projection.property, {
          collectionKey: strokeKey,
          itemIndex: 0,
        })
      : null;
    if (!bindingTarget) {
      return failure(
        propertyTarget,
        'incompatible-property',
        `Border part '${field.key}' has no Property target`,
      );
    }
    if (
      input.preserveOverrides &&
      !isCompositeLeg(input, bindingTarget, field.key)
    ) {
      overridden.add(field.key);
      continue;
    }
    const result = preparePropertySourceValue({
      ...input,
      bindingTarget,
      authoredSource: authoredPart,
      modifier:
        propertyContractForSourceTarget(bindingTarget).resolvedKind === 'color'
          ? input.modifier
          : undefined,
    });
    if (!result.ok) {
      return compositePartFailure(propertyTarget, field.key, result);
    }
    prepared.set(field.key, result.value);
  }
  const width = prepared.get('width')?.resolvedValue;
  const style = prepared.get('style')?.resolvedValue;
  if (
    (typeof width !== 'number' && !overridden.has('width')) ||
    (typeof style !== 'string' && !overridden.has('style'))
  ) {
    return failure(propertyTarget, 'invalid-source', 'Border is incomplete');
  }
  const styleProjection = policy.fields.find(({ key }) => key === 'style');
  const styleTarget = styleProjection
    ? compositeFieldBindingTarget(styleProjection.property, {
        collectionKey: strokeKey,
        itemIndex: 0,
      })
    : null;
  if (!styleTarget || styleTarget.kind !== 'stroke') {
    return failure(
      propertyTarget,
      'incompatible-property',
      'Border style has no stroke Property target',
    );
  }

  const intents: EditIntent[] = [
    ...[...prepared]
      .filter(([key]) => key !== 'style')
      .flatMap(([, value]) => materializedOnly(value.intents)),
    ...(typeof style === 'string'
      ? [
          updateCollection(
            input,
            strokeKey,
            0,
            'strokes',
            strokeStyleChanges(
              style,
              input,
              styleTarget,
              typeof width === 'number' ? width : undefined,
            ),
          ),
        ]
      : []),
    ...[...prepared].map(([key, value]) =>
      compositeSourceIntent(input, value.bindingTarget as BindingTarget, key),
    ),
  ];
  return compositeSuccess(
    input,
    propertyTarget,
    dependencies,
    Object.fromEntries(
      [...prepared].map(([key, value]) => [key, value.resolvedValue]),
    ),
    intents,
  );
}

function prepareEffect(
  input: PreparePropertySourceInput,
  propertyTarget: TokenPropertyTarget,
  dependencies: readonly string[],
  rawParts: unknown,
  policy: CompositePropertySourceDefinition,
): PropertySourceResult {
  if (!rawParts || typeof rawParts !== 'object' || Array.isArray(rawParts)) {
    return failure(
      propertyTarget,
      'invalid-source',
      'Effect requires a single value',
    );
  }
  const part = rawParts as Record<string, string | undefined>;
  const type = part.type;
  if (
    type !== 'dropShadow' &&
    type !== 'innerShadow' &&
    type !== 'blur' &&
    type !== 'backgroundBlur'
  ) {
    return failure(propertyTarget, 'invalid-option', 'Invalid effect type');
  }
  const target = input.bindingTarget;
  if (target.kind !== 'composite' || target.property !== 'effect.all') {
    return failure(
      propertyTarget,
      'incompatible-property',
      'Effect requires an effect target',
    );
  }
  const currentEffects = input.currentNode?.components.effects?.effects ?? [];
  const addressedIndex = effectTargetIndex(currentEffects, target, type);
  const createsEffect =
    addressedIndex < 0 &&
    target.effectKey === undefined &&
    target.itemIndex === undefined;
  const index = createsEffect ? currentEffects.length : addressedIndex;
  const existingEffect = currentEffects[index];
  if (existingEffect && isProgramEffect(existingEffect)) {
    return failure(
      propertyTarget,
      'incompatible-target-shape',
      'Program effects have no built-in properties',
    );
  }
  const previous: BuiltinEffect | undefined =
    existingEffect ??
    (createsEffect ? { type, radius: 0, visible: true } : undefined);
  if (
    !input.currentNode ||
    !canNodeTypeCarryComponent(input.currentNode.type, 'effects') ||
    !previous
  ) {
    return failure(
      propertyTarget,
      'incompatible-target-shape',
      'Effect requires an existing target',
    );
  }
  const effectKey =
    previous.referenceId ??
    target.effectKey ??
    stableCompositeItemId(
      input,
      `effect-${index}`,
      new Set(
        currentEffects.flatMap((effect) =>
          effect.referenceId ? [effect.referenceId] : [],
        ),
      ),
    );
  const evaluationNode: BaseNode = {
    ...input.currentNode,
    components: {
      ...input.currentNode.components,
      effects: {
        effects: createsEffect
          ? [...currentEffects, previous]
          : currentEffects.map((effect, i) =>
              i === index && !isProgramEffect(effect)
                ? { ...effect, type }
                : effect,
            ),
      },
    },
  };
  const prepared = new Map<string, PreparedPropertySource>();
  const sourceIntents: EditIntent[] = [];
  const previousFields = new Set(
    compositeFieldsForParts('effect', { type: previous.type }).map(
      (field) => field.key,
    ),
  );
  const overridden = new Set<string>();
  for (const field of compositeFieldsForParts('effect', part)) {
    // Opacity is the color's alpha override, not a separate rendered effect leg.
    if (field.key === 'opacity') continue;
    const authoredPart = part[field.key];
    if (authoredPart === undefined) {
      if (field.required)
        return failure(
          propertyTarget,
          'invalid-source',
          `Missing Effect part '${field.key}'`,
        );
      continue;
    }
    const projection = policy.fields.find(
      (candidate) => candidate.key === field.key,
    );
    const bindingTarget = projection
      ? compositeFieldBindingTarget(projection.property, {
          collectionKey: effectKey,
          itemIndex: index,
        })
      : null;
    if (!bindingTarget)
      return failure(
        propertyTarget,
        'incompatible-property',
        `Effect part '${field.key}' has no Property target`,
      );
    const existingSource =
      input.currentNode.components.valueSources?.sources[
        bindingTargetKey(bindingTarget)
      ];
    if (
      input.preserveOverrides &&
      previousFields.has(field.key) &&
      (existingSource?.source !== input.authoredSource ||
        existingSource.subField !== field.key)
    ) {
      overridden.add(field.key);
      continue;
    }
    const propertyModifier =
      field.key === 'color'
        ? (input.modifier ??
          (input.preserveOverrides ? existingSource?.modifier : undefined))
        : undefined;
    const modifierResult = validatePropertyAlphaModifier({
      ...input,
      modifier: propertyModifier,
    });
    if (!modifierResult.ok) return modifierResult;
    const result = preparePropertySourceValue({
      ...input,
      currentNode: evaluationNode,
      bindingTarget,
      authoredSource: authoredPart,
      modifier:
        field.key === 'color'
          ? (propertyModifier ??
            (part.opacity === undefined
              ? undefined
              : {
                  type: 'alpha',
                  value: part.opacity,
                  space: 'srgb',
                }))
          : undefined,
    });
    if (!result.ok)
      return compositePartFailure(propertyTarget, field.key, result);
    prepared.set(field.key, result.value);
    sourceIntents.push(
      compositeSourceIntent(
        { ...input, modifier: propertyModifier },
        bindingTarget,
        field.key,
      ),
    );
  }
  const values = Object.fromEntries(
    [...prepared].map(([key, value]) => [key, value.resolvedValue]),
  );
  const materialized = (key: string, fallback: unknown) =>
    overridden.has(key) ? fallback : values[key];
  const next: BuiltinEffect = {
    referenceId: effectKey,
    type,
    radius: materialized('radius', previous.radius) as number,
    visible: previous.visible,
    ...(type === 'dropShadow' || type === 'innerShadow'
      ? {
          color: overridden.has('color')
            ? previous.color
            : colorFromMaterialized(values.color),
          offset: {
            x: materialized('x', previous.offset?.x ?? 0) as number,
            y: materialized('y', previous.offset?.y ?? 0) as number,
          },
          spread: materialized('spread', previous.spread ?? 0) as number,
        }
      : {}),
  };
  const scopedInput = { ...input, bindingTarget: { ...target, effectKey } };
  const staleSourceIntents = staleEffectSourceIntents(
    scopedInput,
    sourceIntents,
    overridden,
    policy,
  );
  return compositeSuccess(input, propertyTarget, dependencies, values, [
    ...staleSourceIntents,
    {
      kind: 'replace-collection',
      target: input.sceneTarget,
      collection: 'effects',
      items: createsEffect
        ? [...currentEffects, next]
        : currentEffects.map((effect, i) => (i === index ? next : effect)),
    },
    ...sourceIntents,
  ]);
}

function materializedOnly(intents: readonly EditIntent[]): EditIntent[] {
  return intents.filter(
    (intent) =>
      intent.kind !== 'set-binding-source' && intent.kind !== 'clear-binding',
  );
}

function compositeSchemaForType(
  type: 'typography' | 'effect' | 'stroke',
): TokenCompositeValueSchema | null {
  const definition = TOKEN_DOMAIN.types.find(
    (candidate) => candidate.type === type,
  );
  return definition?.value.kind === 'composite' ? definition.value : null;
}

function compositeFieldBindingTarget(
  property: CompositePropertyProjectionTarget,
  identity: {
    readonly collectionKey?: string;
    readonly itemIndex?: number;
  },
): BindingTarget | null {
  const [, field] = property.split('.');
  if (!field) return null;
  if (property.startsWith('text.')) {
    return {
      kind: 'text',
      field: field as Extract<BindingTarget, { kind: 'text' }>['field'],
    };
  }
  if (!identity.collectionKey) return null;
  if (property.startsWith('stroke.')) {
    return {
      kind: 'stroke',
      strokeKey: identity.collectionKey,
      field: field as Extract<BindingTarget, { kind: 'stroke' }>['field'],
      ...(identity.itemIndex === undefined
        ? {}
        : { itemIndex: identity.itemIndex }),
    };
  }
  return {
    kind: 'effect',
    effectKey: identity.collectionKey,
    field: field as Extract<BindingTarget, { kind: 'effect' }>['field'],
    ...(identity.itemIndex === undefined
      ? {}
      : { itemIndex: identity.itemIndex }),
  };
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
  throw new Error('Prepared effect color is not solid');
}

function stableCompositeItemId(
  input: PreparePropertySourceInput,
  role: string,
  occupied: ReadonlySet<string>,
): string {
  const digest = sha256(
    `${sceneTargetKey(input.sceneTarget)}\0${input.authoredSource ?? ''}\0${role}`,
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
  const intents = compositeSourceBindingsForNode(
    input.currentNode,
    propertyTarget,
    input.bindingTarget,
  ).map((binding) => clearBindingFor(input, binding));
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

function staleEffectSourceIntents(
  input: PreparePropertySourceInput,
  sourceIntents: readonly EditIntent[],
  overridden: ReadonlySet<string>,
  policy: CompositePropertySourceDefinition,
): ClearBindingIntent[] {
  const nextKeys = new Set(
    sourceIntents.flatMap((intent) =>
      intent.kind === 'set-binding-source'
        ? [bindingTargetKey(intent.binding)]
        : [],
    ),
  );
  const target = input.bindingTarget;
  if (target.kind === 'composite' && target.property === 'effect.all') {
    for (const field of overridden) {
      const projection = policy.fields.find(
        (candidate) => candidate.key === field,
      );
      const binding =
        projection &&
        compositeFieldBindingTarget(projection.property, {
          collectionKey: target.effectKey,
        });
      if (binding) nextKeys.add(bindingTargetKey(binding));
    }
  }
  return compositeSourceBindingsForNode(
    input.currentNode,
    'effect.all',
    input.bindingTarget,
    true,
  ).flatMap((binding) => {
    const key = bindingTargetKey(binding);
    return !nextKeys.has(key) ? [clearBindingFor(input, binding)] : [];
  });
}

function compositeSourceBindingsForNode(
  node: BaseNode | undefined,
  propertyTarget: TokenPropertyTarget,
  sourceTarget?: PropertySourceTarget,
  includeAtomic = false,
): BindingTarget[] {
  const expectedKind =
    propertyTarget === 'text.typography'
      ? 'text'
      : propertyTarget === 'border.all'
        ? 'stroke'
        : propertyTarget === 'effect.all'
          ? 'effect'
          : null;
  if (!expectedKind) return [];
  return Object.entries(node?.components.valueSources?.sources ?? {}).flatMap(
    ([key, source]) => {
      if (!includeAtomic && source.subField === undefined) return [];
      try {
        const binding = parseBindingTargetKey(key);
        if (binding.kind !== expectedKind) return [];
        if (
          binding.kind === 'effect' &&
          sourceTarget?.kind === 'composite' &&
          sourceTarget.property === 'effect.all'
        ) {
          const effect =
            sourceTarget.effectKey ??
            node?.components.effects?.effects[sourceTarget.itemIndex ?? 0]
              ?.referenceId;
          if (effect !== binding.effectKey) return [];
        }
        return [binding];
      } catch {
        return [];
      }
    },
  );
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

/** Whether `binding` is still this composite's own `field` leg. */
function isCompositeLeg(
  input: PreparePropertySourceInput,
  binding: BindingTarget,
  field: string,
): boolean {
  const existing =
    input.currentNode?.components.valueSources?.sources[
      bindingTargetKey(binding)
    ];
  return (
    existing?.source === input.authoredSource && existing.subField === field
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
  expectedType: 'typography' | 'effect' | 'stroke',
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
        ? target.range !== undefined &&
          input.currentNode?.components.text !== undefined
          ? readTextFillRuns(
              input.currentNode.components.text.doc,
              input.currentNode.components.fills?.fills ?? [],
              target.range,
              input.textRangeReference,
            ).flatMap((run) => [...run.fills])
          : input.currentNode?.components.fills?.fills
        : input.currentNode?.components.strokes?.strokes;
    const key = target.kind === 'fill' ? target.fillKey : target.strokeKey;
    const item =
      items?.find(({ referenceId }) => referenceId === key) ??
      items?.[target.itemIndex ?? -1];
    if (!item) return `Color target '${key}' does not exist`;
    if (target.stopId !== undefined) {
      return item.paint.type !== 'solid' &&
        item.paint.type !== 'image' &&
        item.paint.type !== 'program' &&
        item.paint.stops.some((stop) => stop.id === target.stopId)
        ? null
        : `Gradient stop '${target.stopId}' does not exist`;
    }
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

function sourceResolutionType(
  authoredSource: string,
  dependencies: readonly string[],
  tokenSnapshot: PropertySourceTokenSnapshot,
  grammar: TokenSourceGrammar,
): TokenType {
  if (
    dependencies.length === 1 &&
    parseSource(authoredSource, grammar).kind === 'reference'
  ) {
    const value = tokenSnapshot.values.get(dependencies[0]!);
    if (value) return value.type;
  }
  return grammar as TokenType;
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
  if (
    (target.kind === 'fill' || target.kind === 'stroke') &&
    target.stopId !== undefined
  ) {
    return setPropertyIntent(input, value);
  }
  if (target.kind === 'fill') {
    if (target.range !== undefined) return setPropertyIntent(input, value);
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
      const offset = (effect && !isProgramEffect(effect)
        ? effect.offset
        : undefined) ?? { x: 0, y: 0 };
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

/** Materialize semantic binding targets into the one current scene contract. */
function materializedIntents(
  input: PreparePropertySourceInput,
  value: MaterializedNumericPropertyValue | MaterializedAtomicPropertyValue,
): EditIntent[] {
  return [materializedIntent(input, value)];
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

/**
 * The resolver's view of one Token value snapshot, derived once per snapshot.
 *
 * Owner: the `values` map itself (weak key, released with it). Validity: a
 * snapshot's `values` is a `ReadonlyMap` by contract and is shared by every
 * consumer resolved against the same Token state, so the derived context cannot
 * go stale. Building it per call was O(Tokens) for every prepared Property: a
 * document-wide diagnostics reconcile or propagation paid consumers × Tokens.
 */
const tokenContexts = new WeakMap<
  ReadonlyMap<string, TokenValue>,
  ReadonlyMap<string, Token>
>();

function tokenContext(
  values: ReadonlyMap<string, TokenValue>,
): ReadonlyMap<string, Token> {
  const cached = tokenContexts.get(values);
  if (cached) return cached;
  const context: ReadonlyMap<string, Token> = new Map(
    [...values].map(([path, value]) => [
      path,
      { name: path, path, type: value.type, value },
    ]),
  );
  tokenContexts.set(values, context);
  return context;
}

function failure(
  propertyTarget: TokenPropertyTarget,
  code: PropertySourceError['code'],
  message: string,
): Extract<PropertySourceResult, { readonly ok: false }> {
  return { ok: false, error: { code, propertyTarget, message } };
}

function resolutionFailure(
  propertyTarget: TokenPropertyTarget,
  authoredSource: string,
  result: Exclude<
    ResolutionResult<ParsedLiteral>,
    { readonly kind: 'Resolved' }
  >,
): Extract<PropertySourceResult, { readonly ok: false }> {
  if (result.kind === 'Missing' || result.kind === 'Conflict') {
    return failure(
      propertyTarget,
      'missing-reference',
      `Cannot resolve Token '${result.path}' for '${propertyTarget}'`,
    );
  }
  if (result.kind === 'Cycle') {
    return failure(
      propertyTarget,
      'cycle',
      `Token cycle '${result.cycle.join(' -> ')}' prevents '${propertyTarget}'`,
    );
  }
  const code = /finite/i.test(result.reason)
    ? 'non-finite'
    : /expected|type/i.test(result.reason)
      ? 'incompatible-type'
      : 'invalid-source';
  return failure(
    propertyTarget,
    code,
    `Cannot resolve '${authoredSource}' for '${propertyTarget}': ${result.reason}`,
  );
}
