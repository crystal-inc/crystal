import { rgbaToHex, rgbaToHex8, hexToRgba, type RGBA } from '@repo/paint';
import { VariableStore } from './VariableStore';
import type {
  TypedValue,
  VariableType,
  AtomicVariableType,
  CompositeVariableType,
  Variable,
  VariableSet,
  SerializedVariableStore,
  TypographyValue,
  BoxShadowValue,
  BorderValue,
  GradientValue,
  CompositionValue,
} from './types';

// --- Field-type maps for composite parsing ---

const TYPOGRAPHY_FIELDS: Record<string, AtomicVariableType> = {
  fontFamily: 'fontFamily',
  fontSize: 'dimension',
  fontWeight: 'fontWeight',
  lineHeight: 'dimension',
  letterSpacing: 'dimension',
  paragraphSpacing: 'dimension',
  textCase: 'textCase',
  textDecoration: 'textDecoration',
};

const BOX_SHADOW_FIELDS: Record<string, AtomicVariableType> = {
  x: 'dimension',
  y: 'dimension',
  blur: 'dimension',
  spread: 'dimension',
  color: 'color',
};

const BORDER_FIELDS: Record<string, AtomicVariableType> = {
  color: 'color',
  width: 'dimension',
};

const COLOR_COMPOSITION_KEYS = new Set(['fill', 'borderColor']);

// --- Regex patterns ---

const PURE_REF_REGEX = /^\{([^}]+)\}$/;
const HAS_REF_REGEX = /\{[^}]+\}/;
const HAS_ARITHMETIC_REGEX = /[+\-*/]/;

// --- serializeTypedValue ---

export function serializeTypedValue(tv: TypedValue<VariableType>, type: VariableType): unknown {
  switch (tv.kind) {
    case 'raw':
      if (type === 'color') {
        const rgba = tv.value as RGBA;
        return rgba.a < 1 ? rgbaToHex8(rgba) : rgbaToHex(rgba);
      }
      return tv.value;
    case 'reference':
      return `{${tv.path}}`;
    case 'expression':
      return tv.expr;
  }
}

// --- parseTypedValue ---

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

    // Expression: contains {ref} AND arithmetic operators outside braces
    if (HAS_REF_REGEX.test(value)) {
      // Strip out all {ref} groups, then check for arithmetic in what remains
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
  const result: Record<string, TypedValue<VariableType>> = {};
  for (const [key, fieldType] of Object.entries(TYPOGRAPHY_FIELDS)) {
    if (key in obj) {
      result[key] = parseTypedValue(obj[key], fieldType);
    }
  }
  return result as unknown as TypographyValue;
}

function parseSingleBoxShadow(obj: Record<string, unknown>): BoxShadowValue {
  const result: Record<string, TypedValue<VariableType> | string> = {};
  for (const [key, fieldType] of Object.entries(BOX_SHADOW_FIELDS)) {
    if (key in obj) {
      result[key] = parseTypedValue(obj[key], fieldType);
    }
  }
  // 'type' is a plain string, not a TypedValue
  if ('type' in obj) {
    result.type = obj.type as string;
  }
  return result as unknown as BoxShadowValue;
}

function parseBoxShadowValue(value: unknown): BoxShadowValue | BoxShadowValue[] {
  if (Array.isArray(value)) {
    return value.map((item) => parseSingleBoxShadow(item as Record<string, unknown>));
  }
  return parseSingleBoxShadow(value as Record<string, unknown>);
}

function parseBorderValue(obj: Record<string, unknown>): BorderValue {
  const result: Record<string, TypedValue<VariableType> | string> = {};
  for (const [key, fieldType] of Object.entries(BORDER_FIELDS)) {
    if (key in obj) {
      result[key] = parseTypedValue(obj[key], fieldType);
    }
  }
  if ('style' in obj) {
    result.style = obj.style as string;
  }
  return result as unknown as BorderValue;
}

function parseGradientValue(obj: Record<string, unknown>): GradientValue {
  const result: Record<string, unknown> = {};
  result.type = obj.type;
  if (Array.isArray(obj.stops)) {
    result.stops = obj.stops.map((stop: { color: unknown; position: number }) => ({
      color: parseTypedValue(stop.color, 'color'),
      position: stop.position,
    }));
  }
  if ('angle' in obj) result.angle = obj.angle;
  if ('center' in obj) result.center = obj.center;
  if ('radiusX' in obj) result.radiusX = obj.radiusX;
  if ('radiusY' in obj) result.radiusY = obj.radiusY;
  return result as unknown as GradientValue;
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

function parseCompositeValue(
  value: unknown,
  type: CompositeVariableType,
): TypedValue<VariableType> {
  const obj = value as Record<string, unknown>;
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
  for (const [key, fieldType] of Object.entries(TYPOGRAPHY_FIELDS)) {
    const field = (val as unknown as Record<string, TypedValue<VariableType> | undefined>)[key];
    if (field !== undefined) {
      result[key] = serializeTypedValue(field, fieldType);
    }
  }
  return result;
}

function serializeSingleBoxShadow(val: BoxShadowValue): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, fieldType] of Object.entries(BOX_SHADOW_FIELDS)) {
    const field = (val as unknown as Record<string, TypedValue<VariableType>>)[key];
    if (field !== undefined) {
      result[key] = serializeTypedValue(field, fieldType);
    }
  }
  result.type = val.type;
  return result;
}

function serializeBorderValue(val: BorderValue): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, fieldType] of Object.entries(BORDER_FIELDS)) {
    const field = (val as unknown as Record<string, TypedValue<VariableType>>)[key];
    if (field !== undefined) {
      result[key] = serializeTypedValue(field, fieldType);
    }
  }
  result.style = val.style;
  return result;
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

const COMPOSITE_TYPES = new Set<string>(['typography', 'boxShadow', 'border', 'gradient', 'composition']);

function isCompositeType(type: string): type is CompositeVariableType {
  return COMPOSITE_TYPES.has(type);
}

function isDTCGToken(obj: Record<string, unknown>): boolean {
  return '$value' in obj && '$type' in obj;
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

        if (isDTCGToken(child)) {
          // This is a variable token
          const type = child.$type as string;
          const rawValue = child.$value;
          const variable: Variable = {
            name: key,
            type: type as VariableType,
            value: isCompositeType(type)
              ? parseCompositeValue(rawValue, type)
              : parseTypedValue(rawValue, type as VariableType),
          };

          if (child.$description) {
            variable.description = child.$description as string;
          }

          const extensions = child.$extensions as Record<string, unknown> | undefined;
          if (extensions?.scopes) {
            variable.scopes = extensions.scopes as string[];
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

    // Build the token object
    const token: Record<string, unknown> = {
      $value: isCompositeType(variable.type)
        ? serializeCompositeValue(variable.value, variable.type as CompositeVariableType)
        : serializeTypedValue(variable.value, variable.type),
      $type: variable.type,
    };

    if (variable.description) {
      token.$description = variable.description;
    }

    if (variable.scopes && variable.scopes.length > 0) {
      token.$extensions = { scopes: variable.scopes };
    }

    const lastPart = parts[parts.length - 1]!;
    current[lastPart] = token;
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

  const themes: SerializedVariableStore['themes'] = {};
  for (const [id, theme] of store.getVariableThemes()) {
    themes[id] = structuredClone(theme);
  }

  const themeGroups: SerializedVariableStore['themeGroups'] = {};
  for (const [id, group] of store.getVariableThemeGroups()) {
    themeGroups[id] = structuredClone(group);
  }

  const activeThemes: Record<string, string> = {};
  for (const [groupId, themeId] of store.getActiveVariableThemes()) {
    activeThemes[groupId] = themeId;
  }

  return { sets, themes, themeGroups, activeThemes };
}

export function deserializeVariableStore(data: SerializedVariableStore): VariableStore {
  const store = new VariableStore();

  for (const [id, setData] of Object.entries(data.sets)) {
    const variables = flattenDTCG(setData.variables);
    const set: VariableSet = { id, name: setData.name, variables };
    store.addSet(set);
  }

  for (const [, group] of Object.entries(data.themeGroups)) {
    store.addVariableThemeGroup(structuredClone(group));
  }

  for (const [, theme] of Object.entries(data.themes)) {
    store.addVariableTheme(structuredClone(theme));
  }

  for (const [groupId, themeId] of Object.entries(data.activeThemes)) {
    store.setActiveVariableTheme(groupId, themeId);
  }

  return store;
}
