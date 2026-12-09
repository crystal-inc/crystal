import { isValidHex } from './paint';

export type VariableSetRef = string & {
  readonly __variableSetRef: unique symbol;
};
export type VariableRef = string & { readonly __variableRef: unique symbol };

export type NeutralVariableValue =
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'color'; readonly value: string };

export class InvalidVariableDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidVariableDefinitionError';
  }
}

const assertRef = (value: string, kind: string): void => {
  if (value.length === 0)
    throw new InvalidVariableDefinitionError(`${kind} must not be empty`);
};

export function variableSetRef(value: string): VariableSetRef {
  assertRef(value, 'variable set ref');
  return value as VariableSetRef;
}

export function variableRef(value: string): VariableRef {
  assertRef(value, 'variable ref');
  return value as VariableRef;
}

export function numberVariable(value: number): NeutralVariableValue {
  if (!Number.isFinite(value))
    throw new InvalidVariableDefinitionError('number variable must be finite');
  return { type: 'number', value };
}

export function colorVariable(value: string): NeutralVariableValue {
  if (!isValidHex(value))
    throw new InvalidVariableDefinitionError(
      'color variable must be a CSS hex color',
    );
  return { type: 'color', value };
}

export function assertValidVariableValue(
  value: unknown,
): asserts value is NeutralVariableValue {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new InvalidVariableDefinitionError(
      'variable value must be an object',
    );
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 2 ||
    !('type' in record) ||
    !('value' in record)
  ) {
    throw new InvalidVariableDefinitionError(
      'variable value must contain exactly type and value',
    );
  }
  if (record.type === 'number') {
    if (typeof record.value !== 'number' || !Number.isFinite(record.value)) {
      throw new InvalidVariableDefinitionError(
        'number variable must be finite',
      );
    }
    return;
  }
  if (record.type === 'color') {
    if (typeof record.value !== 'string' || !isValidHex(record.value)) {
      throw new InvalidVariableDefinitionError(
        'color variable must be a CSS hex color',
      );
    }
    return;
  }
  throw new InvalidVariableDefinitionError('unknown variable type');
}
