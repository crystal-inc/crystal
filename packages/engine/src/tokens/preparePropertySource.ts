import { uniformValue, withCornerValue, withSideValue } from '@repo/shared';
import type { Paint, RGBA } from '@repo/paint';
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
  bindingTargetToPropertyTarget,
  type BindingTarget,
} from '../variables/binding/targets';
import { expectedTypeForTarget } from '../variables/binding/scoping';
import { narrowBoolean, narrowNumber, narrowString } from '../variables/narrowing';
import { makeEvalContext } from '../variables/resolution/context';
import { applyColorModifier } from '../variables/resolution/modifier';
import {
  resolveFromContext,
  resolvedValueToParsedLiteral,
  resolveTokenSource,
} from '../variables/resolution/references';
import { asPureReference, findReferences } from '../variables/source/references';
import {
  parseSource,
  type ParsedSource,
} from '../variables/source/parseSource';
import type { ParsedLiteral } from '../variables/source/literalParsers';
import type { ColorModifier, Variable, VariableType } from '../variables/types';
import { TOKEN_DOMAIN } from './TokenDomain';
import {
  propertyContractForBindingTarget,
  type NumericPropertySourceDefinition,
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
  readonly bindingTarget: BindingTarget;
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
type NumericLiteral =
  | Extract<ParsedLiteral, { readonly type: 'dimension' }>
  | Extract<ParsedLiteral, { readonly type: 'fontWeight' }>;

export interface PreparedPropertySource {
  readonly propertyTarget: TokenPropertyTarget;
  readonly bindingTarget: BindingTarget;
  readonly authoredSource: string | null;
  readonly dependencies: readonly string[];
  readonly resolvedValue:
    | MaterializedNumericPropertyValue
    | MaterializedAtomicPropertyValue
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
  return propertyContractForBindingTarget(target).source?.kind === 'numeric';
}

/** True when a binding target is executable by the canonical Property pipeline. */
export function isPropertySourceTarget(target: BindingTarget): boolean {
  return propertyContractForBindingTarget(target).source !== undefined;
}

/**
 * Prepare one atomic Property source without mutating the scene.
 * Picker references, typed sources, apply menus, and propagation all use this
 * exact target-aware policy and receive the same edit plan or structured error.
 */
export function preparePropertySource(
  input: PreparePropertySourceInput,
): PropertySourceResult {
  const contract = propertyContractForBindingTarget(input.bindingTarget);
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
  const dependencies = modifierDependencies(authoredSource, input.modifier);
  if (!referencesAreCompatible(input, domainContract.types, sourceDependencies)) {
    return failure(
      contract.property,
      'invalid-source',
      `Cannot prepare '${authoredSource}' for '${contract.property}'`,
    );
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
  const resolved = resolvePropertyLiteral(
    authoredSource,
    resolutionType,
    context,
    input.environment,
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
        binding: input.bindingTarget,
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
      return failure(
        propertyTarget,
        'incompatible-target-shape',
        shapeError,
      );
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
          binding: input.bindingTarget,
          source,
        },
      ],
    },
  };
}

function resolvePropertyLiteral(
  source: string,
  type: VariableType,
  context: ReadonlyMap<string, Variable>,
  environment: PropertySourceEnvironment,
): ParsedLiteral | null {
  const pureReference = asPureReference(source);
  if (pureReference !== null && isAtomicResolutionType(type)) {
    const resolved = resolveFromContext(pureReference, context);
    return resolved.kind === 'Resolved'
      ? resolvedValueToParsedLiteral(resolved.value)
      : null;
  }
  const result = resolveTokenSource(
    source,
    type,
    makeEvalContext(context, new Set(), undefined, environment.baseFontSize),
  );
  return result.kind === 'Resolved' ? result.value : null;
}

function isAtomicResolutionType(type: VariableType): boolean {
  return (
    type === 'color' ||
    type === 'boolean' ||
    type === 'string' ||
    type === 'fontFamily' ||
    type === 'textCase' ||
    type === 'textDecoration'
  );
}

function sourceMetadata(input: PreparePropertySourceInput): ValueSource {
  return {
    source: input.authoredSource!,
    ...(input.modifier === undefined ? {} : { modifier: input.modifier }),
  };
}

function modifierDependencies(
  source: string,
  modifier: ColorModifier | undefined,
): readonly string[] {
  const dependencies = new Set(findReferences(source));
  if (modifier !== undefined) {
    for (const path of findReferences(modifier.value)) dependencies.add(path);
    if (modifier.type === 'mix') {
      for (const path of findReferences(modifier.color)) dependencies.add(path);
    }
  }
  return [...dependencies];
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
      expectedTypeForTarget(input.bindingTarget) as VariableType,
    );
    if (parsed.kind === 'reference') {
      const value = input.tokenSnapshot.values.get(dependencies[0]!);
      if (value) return value.type;
    }
  }
  return expectedTypeForTarget(input.bindingTarget) as VariableType;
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
    binding: input.bindingTarget,
  };
}

function materializedIntent(
  input: PreparePropertySourceInput,
  value: MaterializedNumericPropertyValue | MaterializedAtomicPropertyValue,
): EditIntent {
  const target = input.bindingTarget;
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

function setPropertyIntent(
  input: PreparePropertySourceInput,
  value: unknown,
): SetPropertyIntent {
  return {
    kind: 'set-property',
    target: input.sceneTarget,
    property: bindingTargetToPropertyTarget(input.bindingTarget),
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
