import { isRGBA, rgbaToHex, rgbaToHex8, hexToRgba } from '@repo/paint';
import { VariableStore } from './VariableStore';
import {
  isCompositeType,
  type TypedValue,
  type VariableType,
  type CompositeVariableType,
  type Variable,
  type VariableSet,
  type SerializedVariableStore,
  type TypographyValue,
  type BoxShadowValue,
  type BorderValue,
  type GradientValue,
  type CompositionValue,
} from './types';

// --- Runtime type helpers ---

/** Narrow unknown to Record<string, unknown> with runtime check. */
function asRecord(v: unknown): Record<string, unknown> {
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Record<string, unknown>;
  return {};
}

const COLOR_COMPOSITION_KEYS = new Set(['fill', 'borderColor']);

/** Types where `{ref} + expr` is parsed as a math expression. String-like types skip this. */
const NUMERIC_EXPRESSION_TYPES = new Set<string>([
  'number', 'dimension', 'opacity', 'duration', 'fontWeight', 'cubicBezier',
]);

// --- Regex patterns ---

const PURE_REF_REGEX = /^\{([^}]+)\}$/;
const HAS_REF_REGEX = /\{[^}]+\}/;
const HAS_ARITHMETIC_REGEX = /[+\-*/]/;

// --- serializeTypedValue ---

export function serializeTypedValue(tv: TypedValue<VariableType>, type: VariableType): unknown {
  switch (tv.kind) {
    case 'raw':
      if (type === 'color' && isRGBA(tv.value)) {
        return tv.value.a < 1 ? rgbaToHex8(tv.value) : rgbaToHex(tv.value);
      }
      return tv.value;
    case 'reference':
      return `{${tv.path}}`;
    case 'expression':
      return tv.expr;
  }
}

// --- parseTypedValue ---

// TypedValue<T> construction boundary — TS can't infer generic conditional types,
// so `as TypedValue<T>` casts at return points are justified here.
export function parseTypedValue<T extends VariableType>(
  value: unknown,
  type: T,
): TypedValue<T> {
  if (typeof value === 'string') {
    // Pure reference: exactly {path} with no extra content
    const refMatch = value.match(PURE_REF_REGEX);
    if (refMatch) {
      return { kind: 'reference', path: refMatch[1], expectedType: type } as TypedValue<T>;
    }

    // Expression: contains {ref} AND arithmetic operators outside braces.
    // Only for numeric types — string types with {ref} in URLs (e.g., {host}/path) must not be parsed as expressions.
    if (NUMERIC_EXPRESSION_TYPES.has(type) && HAS_REF_REGEX.test(value)) {
      const withoutRefs = value.replace(/\{[^}]+\}/g, '');
      if (HAS_ARITHMETIC_REGEX.test(withoutRefs)) {
        return { kind: 'expression', expr: value, expectedType: type } as TypedValue<T>;
      }
    }

    // Color type → parse hex
    if (type === 'color') {
      return { kind: 'raw', value: hexToRgba(value) } as TypedValue<T>;
    }

    // Plain string
    return { kind: 'raw', value } as TypedValue<T>;
  }

  // Pass through non-string values as raw
  return { kind: 'raw', value } as TypedValue<T>;
}

// --- Composite parsing helpers ---

function parseTypographyValue(obj: Record<string, unknown>): TypographyValue {
  const result: TypographyValue = {
    fontFamily: parseTypedValue(obj.fontFamily, 'fontFamily'),
    fontSize: parseTypedValue(obj.fontSize, 'dimension'),
    fontWeight: parseTypedValue(obj.fontWeight, 'fontWeight'),
    lineHeight: parseTypedValue(obj.lineHeight, 'dimension'),
    letterSpacing: parseTypedValue(obj.letterSpacing, 'dimension'),
  };
  if (obj.paragraphSpacing !== undefined) result.paragraphSpacing = parseTypedValue(obj.paragraphSpacing, 'dimension');
  if (obj.textCase !== undefined) result.textCase = parseTypedValue(obj.textCase, 'textCase');
  if (obj.textDecoration !== undefined) result.textDecoration = parseTypedValue(obj.textDecoration, 'textDecoration');
  return result;
}

function parseSingleBoxShadow(obj: Record<string, unknown>): BoxShadowValue {
  const shadowType = typeof obj.type === 'string' && (obj.type === 'dropShadow' || obj.type === 'innerShadow')
    ? obj.type
    : 'dropShadow';
  return {
    x: parseTypedValue(obj.x, 'dimension'),
    y: parseTypedValue(obj.y, 'dimension'),
    blur: parseTypedValue(obj.blur, 'dimension'),
    spread: parseTypedValue(obj.spread, 'dimension'),
    color: parseTypedValue(obj.color, 'color'),
    type: shadowType,
  };
}

function parseBoxShadowValue(value: unknown): BoxShadowValue | BoxShadowValue[] {
  if (Array.isArray(value)) {
    return value.map((item) => parseSingleBoxShadow(asRecord(item)));
  }
  return parseSingleBoxShadow(asRecord(value));
}

function parseBorderValue(obj: Record<string, unknown>): BorderValue {
  const style = typeof obj.style === 'string' && (obj.style === 'solid' || obj.style === 'dashed' || obj.style === 'dotted')
    ? obj.style
    : 'solid';
  return {
    color: parseTypedValue(obj.color, 'color'),
    width: parseTypedValue(obj.width, 'dimension'),
    style,
  };
}

function parseGradientValue(obj: Record<string, unknown>): GradientValue {
  const validTypes = ['linear', 'radial', 'angular', 'diamond'];
  const gradType = typeof obj.type === 'string' && validTypes.includes(obj.type)
    ? obj.type as GradientValue['type']
    : 'linear';
  const stops = Array.isArray(obj.stops)
    ? obj.stops.map((stop: { color: unknown; position: number }) => ({
        color: parseTypedValue(stop.color, 'color'),
        position: stop.position,
      }))
    : [];

  const result: GradientValue = { type: gradType, stops };
  if (typeof obj.angle === 'number') result.angle = obj.angle;
  if (typeof obj.center === 'object' && obj.center !== null) result.center = obj.center as { x: number; y: number };
  if (typeof obj.radiusX === 'number') result.radiusX = obj.radiusX;
  if (typeof obj.radiusY === 'number') result.radiusY = obj.radiusY;
  return result;
}

function inferCompositionFieldType(key: string): VariableType {
  if (COLOR_COMPOSITION_KEYS.has(key)) return 'color';
  if (key === 'opacity') return 'opacity';
  return 'dimension';
}

function parseCompositionValue(obj: Record<string, unknown>): CompositionValue {
  const result: Record<string, TypedValue<VariableType>> = {};
  for (const [key, val] of Object.entries(obj)) {
    result[key] = parseTypedValue(val, inferCompositionFieldType(key));
  }
  return result;
}

// TypedValue construction boundary — `as TypedValue<VariableType>` is needed because
// composite raw values (TypographyValue, etc.) aren't in ResolvedValueFor<T>.
function parseCompositeValue(
  value: unknown,
  type: CompositeVariableType,
): TypedValue<VariableType> {
  const obj = asRecord(value);
  switch (type) {
    case 'typography':
      return { kind: 'raw', value: parseTypographyValue(obj) } as TypedValue<VariableType>;
    case 'boxShadow':
      return { kind: 'raw', value: parseBoxShadowValue(value) } as TypedValue<VariableType>;
    case 'border':
      return { kind: 'raw', value: parseBorderValue(obj) } as TypedValue<VariableType>;
    case 'gradient':
      return { kind: 'raw', value: parseGradientValue(obj) } as TypedValue<VariableType>;
    case 'composition':
      return { kind: 'raw', value: parseCompositionValue(obj) } as TypedValue<VariableType>;
  }
}

// --- Composite serialization helpers ---

// Composite serialization switch — `tv.value` is typed as ResolvedValueFor<VariableType>
// but holds authoring composite types. The switch on `type` ensures correct narrowing.
function serializeCompositeValue(tv: TypedValue<VariableType>, type: CompositeVariableType): unknown {
  // References and expressions serialize the same way
  if (tv.kind === 'reference') return `{${tv.path}}`;
  if (tv.kind === 'expression') return tv.expr;

  switch (type) {
    case 'typography':
      return serializeTypographyValue(tv.value as TypographyValue);
    case 'boxShadow': {
      const val = tv.value as BoxShadowValue | BoxShadowValue[];
      if (Array.isArray(val)) return val.map(serializeSingleBoxShadow);
      return serializeSingleBoxShadow(val);
    }
    case 'border':
      return serializeBorderValue(tv.value as BorderValue);
    case 'gradient':
      return serializeGradientValue(tv.value as GradientValue);
    case 'composition':
      return serializeCompositionValueObj(tv.value as CompositionValue);
  }
}

function serializeTypographyValue(val: TypographyValue): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  result.fontFamily = serializeTypedValue(val.fontFamily, 'fontFamily');
  result.fontSize = serializeTypedValue(val.fontSize, 'dimension');
  result.fontWeight = serializeTypedValue(val.fontWeight, 'fontWeight');
  result.lineHeight = serializeTypedValue(val.lineHeight, 'dimension');
  result.letterSpacing = serializeTypedValue(val.letterSpacing, 'dimension');
  if (val.paragraphSpacing !== undefined) result.paragraphSpacing = serializeTypedValue(val.paragraphSpacing, 'dimension');
  if (val.textCase !== undefined) result.textCase = serializeTypedValue(val.textCase, 'textCase');
  if (val.textDecoration !== undefined) result.textDecoration = serializeTypedValue(val.textDecoration, 'textDecoration');
  return result;
}

function serializeSingleBoxShadow(val: BoxShadowValue): Record<string, unknown> {
  return {
    x: serializeTypedValue(val.x, 'dimension'),
    y: serializeTypedValue(val.y, 'dimension'),
    blur: serializeTypedValue(val.blur, 'dimension'),
    spread: serializeTypedValue(val.spread, 'dimension'),
    color: serializeTypedValue(val.color, 'color'),
    type: val.type,
  };
}

function serializeBorderValue(val: BorderValue): Record<string, unknown> {
  return {
    color: serializeTypedValue(val.color, 'color'),
    width: serializeTypedValue(val.width, 'dimension'),
    style: val.style,
  };
}

function serializeGradientValue(val: GradientValue): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  result.type = val.type;
  result.stops = val.stops.map((stop) => ({
    color: serializeTypedValue(stop.color, 'color'),
    position: stop.position,
  }));
  if (val.angle !== undefined) result.angle = val.angle;
  if (val.center !== undefined) result.center = val.center;
  if (val.radiusX !== undefined) result.radiusX = val.radiusX;
  if (val.radiusY !== undefined) result.radiusY = val.radiusY;
  return result;
}

function serializeCompositionValueObj(val: CompositionValue): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(val)) {
    result[key] = serializeTypedValue(field, inferCompositionFieldType(key));
  }
  return result;
}

// --- DTCG type mapping ---

interface DTCGEntry {
  $type: string;
  $value: unknown;
  $description?: string;
  $extensions?: { scopes?: string[] };
}

function isDTCGEntry(obj: Record<string, unknown>): obj is Record<string, unknown> & DTCGEntry {
  return '$value' in obj && '$type' in obj && typeof obj.$type === 'string';
}

// --- flattenDTCG ---

export function flattenDTCG(json: object): Record<string, Variable> {
  const result: Record<string, Variable> = {};

  function walk(obj: Record<string, unknown>, prefix: string): void {
    for (const [key, val] of Object.entries(obj)) {
      // Skip DTCG meta keys
      if (key.startsWith('$')) continue;

      if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
        const child = val as Record<string, unknown>;
        const path = prefix ? `${prefix}.${key}` : key;

        if (isDTCGEntry(child)) {
          // child is now narrowed to DTCGEntry — direct property access
          const type = child.$type as VariableType;
          const variable: Variable = {
            name: key,
            type,
            value: isCompositeType(type)
              ? parseCompositeValue(child.$value, type)
              : parseTypedValue(child.$value, type),
          };

          if (typeof child.$description === 'string') {
            variable.description = child.$description;
          }

          if (child.$extensions && Array.isArray(child.$extensions.scopes)) {
            variable.scopes = child.$extensions.scopes;
          }

          result[path] = variable;
        } else {
          // This is a group — recurse
          walk(child, path);
        }
      }
    }
  }

  walk(json as Record<string, unknown>, '');
  return result;
}

// --- unflattenToJSON ---

export function unflattenToJSON(variables: Record<string, Variable>): object {
  const root: Record<string, unknown> = {};

  for (const [path, variable] of Object.entries(variables)) {
    const parts = path.split('.');
    let current = root;

    // Create nested group objects for all parts except the last
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]!;
      if (!(part in current) || typeof current[part] !== 'object') {
        current[part] = {};
      }
      current = current[part] as Record<string, unknown>;
    }

    // Build the DTCG entry — isCompositeType narrows variable.type to CompositeVariableType
    const entry: Record<string, unknown> = {
      $value: isCompositeType(variable.type)
        ? serializeCompositeValue(variable.value, variable.type)
        : serializeTypedValue(variable.value, variable.type),
      $type: variable.type,
    };

    if (variable.description) {
      entry.$description = variable.description;
    }

    if (variable.scopes && variable.scopes.length > 0) {
      entry.$extensions = { scopes: variable.scopes };
    }

    const lastPart = parts[parts.length - 1]!;
    current[lastPart] = entry;
  }

  return root;
}

// --- VariableStore serialization ---

export function serializeVariableStore(store: VariableStore): SerializedVariableStore {
  const sets: SerializedVariableStore['sets'] = {};
  for (const [id, set] of store.getSets()) {
    sets[id] = {
      name: set.name,
      variables: unflattenToJSON(set.variables),
    };
  }

  const modes: SerializedVariableStore['modes'] = {};
  for (const [id, mode] of store.getVariableModes()) {
    modes[id] = structuredClone(mode);
  }

  const collections: SerializedVariableStore['collections'] = {};
  for (const [id, collection] of store.getVariableCollections()) {
    collections[id] = structuredClone(collection);
  }

  const activeModes: Record<string, string> = {};
  for (const [collectionId, modeId] of store.getActiveVariableModes()) {
    activeModes[collectionId] = modeId;
  }

  return { sets, modes, collections, activeModes };
}

export function deserializeVariableStore(data: SerializedVariableStore): VariableStore {
  const store = new VariableStore();

  for (const [id, setData] of Object.entries(data.sets)) {
    const variables = flattenDTCG(setData.variables);
    const set: VariableSet = { id, name: setData.name, variables };
    store.addSet(set);
  }

  for (const [, collection] of Object.entries(data.collections)) {
    store.addVariableCollection(structuredClone(collection));
  }

  for (const [, mode] of Object.entries(data.modes)) {
    store.addVariableMode(structuredClone(mode));
  }

  for (const [collectionId, modeId] of Object.entries(data.activeModes)) {
    store.setActiveVariableMode(collectionId, modeId);
  }

  return store;
}
