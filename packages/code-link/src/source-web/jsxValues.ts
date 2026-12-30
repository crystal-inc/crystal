// A deliberately small expression language shared by JSX and HTML templates.
// Unknown means the source needs application state. Undefined is a known missing property.
import type * as t from '@babel/types';
import type { StaticValue } from './model';

export const UNKNOWN = Symbol('dynamic expression');
export type ReadValue = StaticValue | undefined | typeof UNKNOWN;
type Lookup = (name: string) => ReadValue;

export function isRecord(
  value: ReadValue,
): value is { readonly [key: string]: StaticValue } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function recordValue(value: ReadValue, key: string): ReadValue {
  if (value === UNKNOWN || value == null) return UNKNOWN;
  if (typeof value === 'string' || Array.isArray(value)) {
    if (key === 'length') return value.length;
    if (/^(?:0|[1-9]\d*)$/.test(key)) return value[Number(key)];
    return undefined;
  }
  if (isRecord(value) && Object.hasOwn(value, key)) return value[key];
  return undefined;
}

export function unwrap(node: t.Node): t.Node {
  switch (node.type) {
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSTypeAssertion':
    case 'TSNonNullExpression':
    case 'TypeCastExpression':
    case 'ParenthesizedExpression':
      return node.expression;
    default:
      return node;
  }
}

function scalar(
  value: ReadValue,
): value is string | boolean | number | null | undefined {
  return value !== UNKNOWN && (value === null || typeof value !== 'object');
}

const MAX_ITEMS = 2048;
const MAX_STRING = 64 * 1024;

export function staticValue(
  node: t.Node | null | undefined,
  lookup: Lookup,
  step?: () => void,
): ReadValue {
  let work = 0;
  function read(current: t.Node | null | undefined, depth: number): ReadValue {
    step?.();
    if (!current || depth > 96 || ++work > 16000) return UNKNOWN;
    const next = (child: t.Node | null | undefined) => read(child, depth + 1);
    const plain = unwrap(current);
    if (plain !== current) return next(plain);
    switch (current.type) {
      case 'StringLiteral':
        return current.value.length <= MAX_STRING ? current.value : UNKNOWN;
      case 'NumericLiteral':
      case 'BooleanLiteral':
        return current.value;
      case 'NullLiteral':
        return null;
      case 'Identifier':
        return current.name === 'undefined' ? undefined : lookup(current.name);
      case 'TemplateLiteral': {
        let result = '';
        for (const [i, quasi] of current.quasis.entries()) {
          result += quasi.value.cooked ?? quasi.value.raw;
          if (result.length > MAX_STRING) return UNKNOWN;
          if (i < current.expressions.length) {
            const v = next(current.expressions[i]);
            if (!scalar(v)) return UNKNOWN;
            result += String(v);
          }
        }
        return result.length <= MAX_STRING ? result : UNKNOWN;
      }
      case 'ArrayExpression': {
        const out: StaticValue[] = [];
        for (const item of current.elements) {
          if (!item) return UNKNOWN;
          if (item.type === 'SpreadElement') {
            const value = next(item.argument);
            if (!Array.isArray(value) || value.length + out.length > MAX_ITEMS)
              return UNKNOWN;
            out.push(...value);
          } else {
            const value = next(item);
            if (value === UNKNOWN || value === undefined) return UNKNOWN;
            out.push(value);
          }
          if (out.length > MAX_ITEMS) return UNKNOWN;
        }
        return out;
      }
      case 'ObjectExpression': {
        const out: Record<string, StaticValue> = Object.create(null);
        let count = 0;
        for (const item of current.properties) {
          if (item.type === 'SpreadElement') {
            const value = next(item.argument);
            if (!isRecord(value)) return UNKNOWN;
            count += Object.keys(value).length;
            if (count > MAX_ITEMS) return UNKNOWN;
            Object.assign(out, value);
          } else if (item.type === 'ObjectProperty') {
            if (++count > MAX_ITEMS) return UNKNOWN;
            const key =
              !item.computed && item.key.type === 'Identifier'
                ? item.key.name
                : next(item.key);
            const value = next(item.value);
            if (
              (typeof key !== 'string' && typeof key !== 'number') ||
              value === UNKNOWN ||
              value === undefined
            )
              return UNKNOWN;
            out[key] = value;
          } else return UNKNOWN;
        }
        return out;
      }
      case 'MemberExpression':
      case 'OptionalMemberExpression': {
        const value = next(current.object);
        if (
          current.type === 'OptionalMemberExpression' &&
          current.optional &&
          value == null
        )
          return undefined;
        const key =
          !current.computed && current.property.type === 'Identifier'
            ? current.property.name
            : next(current.property);
        return typeof key === 'string' || typeof key === 'number'
          ? recordValue(value, String(key))
          : UNKNOWN;
      }
      case 'ConditionalExpression': {
        const condition = next(current.test);
        return condition === UNKNOWN
          ? UNKNOWN
          : next(condition ? current.consequent : current.alternate);
      }
      case 'LogicalExpression': {
        const left = next(current.left);
        if (left === UNKNOWN) return UNKNOWN;
        if (current.operator === '&&') return left && next(current.right);
        if (current.operator === '||') return left || next(current.right);
        return left ?? next(current.right);
      }
      case 'UnaryExpression': {
        const value = next(current.argument);
        if (value === UNKNOWN) return UNKNOWN;
        if (current.operator === '!') return !value;
        if (current.operator === '-' && typeof value === 'number')
          return -value;
        if (current.operator === '+' && typeof value === 'number') return value;
        if (current.operator === 'typeof') return typeof value;
        return UNKNOWN;
      }
      case 'BinaryExpression': {
        const left = next(current.left),
          right = next(current.right);
        if (!scalar(left) || !scalar(right)) return UNKNOWN;
        if (current.operator === '===') return left === right;
        if (current.operator === '!==') return left !== right;
        if (
          current.operator === '+' &&
          (typeof left === 'string' || typeof right === 'string')
        ) {
          const result = String(left) + String(right);
          return result.length <= MAX_STRING ? result : UNKNOWN;
        }
        if (typeof left !== 'number' || typeof right !== 'number')
          return UNKNOWN;
        switch (current.operator) {
          case '+':
            return left + right;
          case '-':
            return left - right;
          case '*':
            return left * right;
          case '/':
            return left / right;
          case '%':
            return left % right;
          case '<':
            return left < right;
          case '<=':
            return left <= right;
          case '>':
            return left > right;
          case '>=':
            return left >= right;
          default:
            return UNKNOWN;
        }
      }
      default:
        return UNKNOWN;
    }
  }
  return read(node, 0);
}
