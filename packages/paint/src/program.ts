import type { Effect } from './types/effect';
import type { Paint } from './types/paint';
import {
  PROGRAM_LIMITS,
  type ProgramDefinition,
  type ProgramEffect,
  type ProgramInputSpec,
  type ProgramInputValue,
  type ProgramPaint,
} from './types/program';

/** An input name: an SkSL uniform identifier. A definition declares it; a usage names it. */
export const PROGRAM_INPUT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const NAME_RE = PROGRAM_INPUT_NAME_PATTERN;
const INPUT_TYPES = ['number', 'color', 'toggle', 'choice', 'point'];
const UNITS = ['px', '%', 'deg', 's', 'ms', ''];
const encoder = new TextEncoder();
/**
 * Closing tags that would end a source's raw body in the `.crystal` `<Programs>` section:
 * `<Source>` and `<Pass>` bodies are read raw up to them, so no source may contain one.
 */
export const RESERVED_SOURCE_TAGS = {
  source: '</Source>',
  pass: '</Pass>',
} as const;

/**
 * The longest compiler message one refused definition carries back to whoever asked for the
 * compile check (an agent's `edit`), on every host. SkSL errors name the line, so 2000 characters
 * keeps several of them.
 */
export const MAX_PROGRAM_COMPILE_MESSAGE_CHARS = 2000;

/** A compiler message bounded for a tool result: trimmed, cut with `…`, or a generic reason when empty. */
export function boundProgramCompileMessage(message: string): string {
  const trimmed = message.trim() || 'render-core refused the definition';
  return trimmed.length > MAX_PROGRAM_COMPILE_MESSAGE_CHARS
    ? `${trimmed.slice(0, MAX_PROGRAM_COMPILE_MESSAGE_CHARS - 1)}…`
    : trimmed;
}

export function isProgramPaint(p: Paint): p is ProgramPaint {
  return p.type === 'program';
}

export function isProgramEffect(e: Effect): e is ProgramEffect {
  return e.type === 'program';
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isNumberTuple(v: unknown, n: number): boolean {
  return Array.isArray(v) && v.length === n && v.every(isFiniteNumber);
}

function validateString(
  errors: string[],
  path: string,
  v: unknown,
  min: number,
  max: number,
): void {
  if (typeof v !== 'string' || v.length < min || v.length > max) {
    errors.push(`${path} must be a string of ${min}..${max} characters`);
  }
}

function validateInput(
  errors: string[],
  i: number,
  raw: unknown,
  seen: Set<string>,
): void {
  const path = `inputs[${i}]`;
  if (!isRecord(raw)) {
    errors.push(`${path} must be an object`);
    return;
  }
  const name = raw.name;
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    errors.push(`${path}.name must match ${NAME_RE}`);
  } else if (seen.has(name)) {
    errors.push(`${path}.name "${name}" is a duplicate input name`);
  } else {
    seen.add(name);
  }
  validateString(errors, `${path}.label`, raw.label, 1, 60);
  if (raw.description !== undefined)
    validateString(errors, `${path}.description`, raw.description, 0, 200);
  if (raw.group !== undefined)
    validateString(errors, `${path}.group`, raw.group, 0, 40);
  const type = raw.type;
  if (typeof type !== 'string' || !INPUT_TYPES.includes(type)) {
    errors.push(`${path}.type must be one of ${INPUT_TYPES.join(', ')}`);
    return;
  }
  if (
    raw.unit !== undefined &&
    (typeof raw.unit !== 'string' || !UNITS.includes(raw.unit))
  ) {
    errors.push(
      `${path}.unit must be one of ${UNITS.map((u) => `"${u}"`).join(', ')}`,
    );
  }
  if (raw.step !== undefined && !isFiniteNumber(raw.step))
    errors.push(`${path}.step must be a finite number`);
  const def = raw.default;
  switch (type) {
    case 'number': {
      if (!isFiniteNumber(raw.min))
        errors.push(`${path}.min is required for a number input`);
      if (!isFiniteNumber(raw.max))
        errors.push(`${path}.max is required for a number input`);
      if (isFiniteNumber(raw.min) && isFiniteNumber(raw.max)) {
        if (raw.min > raw.max) errors.push(`${path}.min must not exceed max`);
        else if (isFiniteNumber(def) && (def < raw.min || def > raw.max)) {
          errors.push(`${path}.default must lie within min..max`);
        }
      }
      if (!isFiniteNumber(def))
        errors.push(`${path}.default must be a finite number`);
      break;
    }
    case 'choice': {
      const opts = raw.options;
      if (
        !Array.isArray(opts) ||
        opts.length < 1 ||
        opts.length > PROGRAM_LIMITS.choiceOptions
      ) {
        errors.push(
          `${path}.options must hold 1..${PROGRAM_LIMITS.choiceOptions} entries`,
        );
      } else {
        const values: number[] = [];
        opts.forEach((o, j) => {
          if (
            !isRecord(o) ||
            typeof o.label !== 'string' ||
            !isFiniteNumber(o.value)
          ) {
            errors.push(
              `${path}.options[${j}] must be { label: string, value: number }`,
            );
          } else values.push(o.value);
        });
        if (
          isFiniteNumber(def) &&
          values.length === opts.length &&
          !values.includes(def)
        ) {
          errors.push(`${path}.default must be one of the option values`);
        }
      }
      if (!isFiniteNumber(def))
        errors.push(`${path}.default must be a finite number`);
      break;
    }
    case 'toggle':
      if (typeof def !== 'boolean')
        errors.push(`${path}.default must be a boolean`);
      break;
    case 'point':
      if (!isNumberTuple(def, 2)) errors.push(`${path}.default must be [x, y]`);
      break;
    case 'color':
      if (!isNumberTuple(def, 4))
        errors.push(`${path}.default must be [r, g, b, a]`);
      break;
  }
}

export function validateProgramDefinition(
  value: unknown,
): { ok: true; value: ProgramDefinition } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isRecord(value))
    return { ok: false, errors: ['definition must be an object'] };
  if (!isProgramId(value.id))
    errors.push(
      `id must be a string of 1..${PROGRAM_LIMITS.idLength} characters`,
    );
  validateString(errors, 'name', value.name, 1, 60);
  const role = value.role;
  if (role !== 'fill' && role !== 'effect')
    errors.push('role must be "fill" or "effect"');

  const checkSource = (path: string, src: unknown): void => {
    if (typeof src !== 'string' || src.length === 0) {
      errors.push(`${path} must be a non-empty string`);
    } else if (encoder.encode(src).length > PROGRAM_LIMITS.sourceBytes) {
      errors.push(`${path} exceeds ${PROGRAM_LIMITS.sourceBytes} bytes`);
    } else {
      // A source is carried verbatim in the `.crystal` text, read up to its closing tag.
      for (const tag of Object.values(RESERVED_SOURCE_TAGS))
        if (src.includes(tag)) errors.push(`${path} must not contain "${tag}"`);
    }
  };
  checkSource('source', value.source);

  if (!Array.isArray(value.inputs)) {
    errors.push('inputs must be an array');
  } else {
    if (value.inputs.length > PROGRAM_LIMITS.inputs) {
      errors.push(`inputs must hold at most ${PROGRAM_LIMITS.inputs} entries`);
    }
    const seen = new Set<string>();
    value.inputs.forEach((raw, i) => validateInput(errors, i, raw, seen));
  }

  if (value.pass !== undefined) {
    if (role === 'effect')
      errors.push('pass is only allowed on a fill program');
    else if (!isRecord(value.pass)) errors.push('pass must be an object');
    else {
      checkSource('pass.source', value.pass.source);
      const s = value.pass.resolutionScale;
      if (!isFiniteNumber(s) || s <= 0 || s > 1)
        errors.push('pass.resolutionScale must be in (0, 1]');
    }
  }
  if (value.bleed !== undefined) {
    if (role === 'fill')
      errors.push('bleed is only allowed on an effect program');
    else if (
      !isFiniteNumber(value.bleed) ||
      value.bleed < 0 ||
      value.bleed > PROGRAM_LIMITS.bleed
    ) {
      errors.push(`bleed must be a number in 0..${PROGRAM_LIMITS.bleed}`);
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: value as unknown as ProgramDefinition };
}

function isProgramId(v: unknown): v is string {
  return (
    typeof v === 'string' && v.length > 0 && v.length <= PROGRAM_LIMITS.idLength
  );
}

const USAGE_KEYS = {
  paint: ['type', 'programId', 'inputs'],
  effect: ['type', 'programId', 'inputs', 'visible', 'referenceId'],
} as const;

/**
 * Checks one program USAGE — a program paint (`kind: 'paint'`) or a program effect
 * (`kind: 'effect'`) — as every boundary that admits one must: exactly its own keys, a
 * `programId` bounded like a definition id, at most `PROGRAM_LIMITS.inputs` inputs whose names
 * a definition could declare (`PROGRAM_INPUT_NAME_PATTERN`) and whose values are a finite
 * number, a boolean or 2..4 finite numbers. Which names a program actually has belongs to its
 * definition; an unknown name is ignored at resolution, so it is not checked here.
 *
 * Errors are paths relative to the usage (`inputs.x …`), for the caller to prefix.
 */
export function validateProgramUsage(
  value: unknown,
  kind: 'paint',
): { ok: true; value: ProgramPaint } | { ok: false; errors: string[] };
export function validateProgramUsage(
  value: unknown,
  kind: 'effect',
): { ok: true; value: ProgramEffect } | { ok: false; errors: string[] };
export function validateProgramUsage(
  value: unknown,
  kind: 'paint' | 'effect',
):
  | { ok: true; value: ProgramPaint | ProgramEffect }
  | { ok: false; errors: string[] } {
  if (!isRecord(value)) return { ok: false, errors: ['must be an object'] };
  const errors: string[] = [];
  const allowed: readonly string[] = USAGE_KEYS[kind];
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key) && value[key] !== undefined)
      errors.push(`${key} is not a program ${kind} field`);
  }
  if (value.type !== 'program') errors.push('type must be "program"');
  if (!isProgramId(value.programId))
    errors.push(
      `programId must be a string of 1..${PROGRAM_LIMITS.idLength} characters`,
    );
  const inputs = value.inputs;
  if (!isRecord(inputs)) {
    errors.push('inputs must be an object');
  } else {
    const names = Object.keys(inputs);
    if (names.length > PROGRAM_LIMITS.inputs)
      errors.push(`inputs must hold at most ${PROGRAM_LIMITS.inputs} entries`);
    for (const name of names) {
      if (!PROGRAM_INPUT_NAME_PATTERN.test(name)) {
        errors.push(`inputs."${name}" is not a valid input name`);
        continue;
      }
      const v = inputs[name];
      const ok =
        isFiniteNumber(v) ||
        typeof v === 'boolean' ||
        (Array.isArray(v) &&
          v.length >= 2 &&
          v.length <= 4 &&
          v.every(isFiniteNumber));
      if (!ok)
        errors.push(
          `inputs.${name} must be a number, a boolean or 2..4 numbers`,
        );
    }
  }
  if (kind === 'effect') {
    if (typeof value.visible !== 'boolean')
      errors.push('visible must be a boolean');
    if (
      value.referenceId !== undefined &&
      typeof value.referenceId !== 'string'
    )
      errors.push('referenceId must be a string');
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: value as unknown as ProgramPaint | ProgramEffect };
}

function clamp(
  v: number,
  lo: number | undefined,
  hi: number | undefined,
): number {
  let r = v;
  if (lo !== undefined && r < lo) r = lo;
  if (hi !== undefined && r > hi) r = hi;
  return r;
}

/** Thrown by `writeProgramInput` when a value does not have the shape its spec's type takes. */
export class ProgramInputError extends Error {
  readonly inputName: string;
  constructor(inputName: string, message: string) {
    super(`program input "${inputName}": ${message}`);
    this.name = 'ProgramInputError';
    this.inputName = inputName;
  }
}

function isShapeOf(spec: ProgramInputSpec, v: unknown): v is ProgramInputValue {
  switch (spec.type) {
    case 'number':
    case 'choice':
      return isFiniteNumber(v);
    case 'toggle':
      return typeof v === 'boolean';
    case 'point':
      return isNumberTuple(v, 2);
    case 'color':
      return isNumberTuple(v, 4);
  }
}

function defaultValue(spec: ProgramInputSpec): ProgramInputValue {
  const d = spec.default;
  return typeof d === 'object' ? [...d] : d;
}

/** The one clamp/default rule, for a value already known to have the spec's shape. */
function normalize(
  spec: ProgramInputSpec,
  v: ProgramInputValue,
): ProgramInputValue {
  switch (spec.type) {
    case 'number':
      return clamp(v as number, spec.min, spec.max);
    case 'choice':
      return spec.options?.some((o) => o.value === v) ? v : defaultValue(spec);
    case 'point':
      return (v as readonly number[]).map((axis) => clamp(axis, 0, 1));
    case 'toggle':
    case 'color':
      return Array.isArray(v) ? [...v] : v;
  }
}

/**
 * One input's effective value: `raw` clamped to the spec (number to min/max, point to 0..1 per
 * axis, choice to its options), or the spec default when `raw` is missing or malformed. Color
 * stays straight RGBA as given.
 */
export function readProgramInput(
  spec: ProgramInputSpec,
  raw: unknown,
): ProgramInputValue {
  return isShapeOf(spec, raw) ? normalize(spec, raw) : defaultValue(spec);
}

/** The value to store for an edit: clamped like `readProgramInput`, but a wrong shape throws. */
export function writeProgramInput(
  spec: ProgramInputSpec,
  value: ProgramInputValue,
): ProgramInputValue {
  if (!isShapeOf(spec, value))
    throw new ProgramInputError(spec.name, `expected a ${spec.type} value`);
  return normalize(spec, value);
}

/** `inputs` with one input replaced by its written value; every other key, unknown names included, is kept. */
export function withProgramInput(
  inputs: Readonly<Record<string, ProgramInputValue>>,
  spec: ProgramInputSpec,
  value: ProgramInputValue,
): Readonly<Record<string, ProgramInputValue>> {
  return { ...inputs, [spec.name]: writeProgramInput(spec, value) };
}

function toFloats(v: ProgramInputValue): number[] {
  if (typeof v === 'boolean') return [v ? 1 : 0];
  if (typeof v === 'number') return [v];
  return [...v];
}

/**
 * Flattens knob values to the float array the renderer receives, in
 * `def.inputs` order: number/choice → 1 float, toggle → 1 (0|1), point → 2,
 * color → 4 (straight RGBA). Each value goes through `readProgramInput`;
 * unknown names are ignored.
 */
export function resolveProgramInputs(
  def: ProgramDefinition,
  inputs: Readonly<Record<string, ProgramInputValue>>,
): number[] {
  const out: number[] = [];
  for (const spec of def.inputs) {
    const v = Object.prototype.hasOwnProperty.call(inputs, spec.name)
      ? inputs[spec.name]
      : undefined;
    out.push(...toFloats(readProgramInput(spec, v)));
  }
  return out;
}
