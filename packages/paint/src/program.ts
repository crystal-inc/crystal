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

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
const INPUT_TYPES = ['number', 'color', 'toggle', 'choice', 'point'];
const UNITS = ['px', '%', 'deg', 's', 'ms', ''];
const encoder = new TextEncoder();
/** Closing tags that would end a source's raw body in the `.crystal` `<Programs>` section. */
const RESERVED_SOURCE_TAGS = ['</Source>', '</Pass>'];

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

function validateInput(errors: string[], i: number, raw: unknown, seen: Set<string>): void {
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
  if (raw.description !== undefined) validateString(errors, `${path}.description`, raw.description, 0, 200);
  if (raw.group !== undefined) validateString(errors, `${path}.group`, raw.group, 0, 40);
  const type = raw.type;
  if (typeof type !== 'string' || !INPUT_TYPES.includes(type)) {
    errors.push(`${path}.type must be one of ${INPUT_TYPES.join(', ')}`);
    return;
  }
  if (raw.unit !== undefined && (typeof raw.unit !== 'string' || !UNITS.includes(raw.unit))) {
    errors.push(`${path}.unit must be one of ${UNITS.map((u) => `"${u}"`).join(', ')}`);
  }
  if (raw.step !== undefined && !isFiniteNumber(raw.step)) errors.push(`${path}.step must be a finite number`);
  const def = raw.default;
  switch (type) {
    case 'number': {
      if (!isFiniteNumber(raw.min)) errors.push(`${path}.min is required for a number input`);
      if (!isFiniteNumber(raw.max)) errors.push(`${path}.max is required for a number input`);
      if (isFiniteNumber(raw.min) && isFiniteNumber(raw.max)) {
        if (raw.min > raw.max) errors.push(`${path}.min must not exceed max`);
        else if (isFiniteNumber(def) && (def < raw.min || def > raw.max)) {
          errors.push(`${path}.default must lie within min..max`);
        }
      }
      if (!isFiniteNumber(def)) errors.push(`${path}.default must be a finite number`);
      break;
    }
    case 'choice': {
      const opts = raw.options;
      if (!Array.isArray(opts) || opts.length < 1 || opts.length > PROGRAM_LIMITS.choiceOptions) {
        errors.push(`${path}.options must hold 1..${PROGRAM_LIMITS.choiceOptions} entries`);
      } else {
        const values: number[] = [];
        opts.forEach((o, j) => {
          if (!isRecord(o) || typeof o.label !== 'string' || !isFiniteNumber(o.value)) {
            errors.push(`${path}.options[${j}] must be { label: string, value: number }`);
          } else values.push(o.value);
        });
        if (isFiniteNumber(def) && values.length === opts.length && !values.includes(def)) {
          errors.push(`${path}.default must be one of the option values`);
        }
      }
      if (!isFiniteNumber(def)) errors.push(`${path}.default must be a finite number`);
      break;
    }
    case 'toggle':
      if (typeof def !== 'boolean') errors.push(`${path}.default must be a boolean`);
      break;
    case 'point':
      if (!isNumberTuple(def, 2)) errors.push(`${path}.default must be [x, y]`);
      break;
    case 'color':
      if (!isNumberTuple(def, 4)) errors.push(`${path}.default must be [r, g, b, a]`);
      break;
  }
}

export function validateProgramDefinition(
  value: unknown,
): { ok: true; value: ProgramDefinition } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isRecord(value)) return { ok: false, errors: ['definition must be an object'] };
  if (typeof value.id !== 'string' || value.id.length === 0) errors.push('id must be a non-empty string');
  validateString(errors, 'name', value.name, 1, 60);
  const role = value.role;
  if (role !== 'fill' && role !== 'effect') errors.push('role must be "fill" or "effect"');

  const checkSource = (path: string, src: unknown): void => {
    if (typeof src !== 'string' || src.length === 0) {
      errors.push(`${path} must be a non-empty string`);
    } else if (encoder.encode(src).length > PROGRAM_LIMITS.sourceBytes) {
      errors.push(`${path} exceeds ${PROGRAM_LIMITS.sourceBytes} bytes`);
    } else {
      // A source is carried verbatim in the `.crystal` text, read up to its closing tag.
      for (const tag of RESERVED_SOURCE_TAGS)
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
    if (role === 'effect') errors.push('pass is only allowed on a fill program');
    else if (!isRecord(value.pass)) errors.push('pass must be an object');
    else {
      checkSource('pass.source', value.pass.source);
      const s = value.pass.resolutionScale;
      if (!isFiniteNumber(s) || s <= 0 || s > 1) errors.push('pass.resolutionScale must be in (0, 1]');
    }
  }
  if (value.bleed !== undefined) {
    if (role === 'fill') errors.push('bleed is only allowed on an effect program');
    else if (!isFiniteNumber(value.bleed) || value.bleed < 0 || value.bleed > PROGRAM_LIMITS.bleed) {
      errors.push(`bleed must be a number in 0..${PROGRAM_LIMITS.bleed}`);
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: value as unknown as ProgramDefinition };
}

function clamp(v: number, lo: number | undefined, hi: number | undefined): number {
  let r = v;
  if (lo !== undefined && r < lo) r = lo;
  if (hi !== undefined && r > hi) r = hi;
  return r;
}

function defaultFloats(spec: ProgramInputSpec): number[] {
  const d = spec.default;
  if (typeof d === 'boolean') return [d ? 1 : 0];
  if (typeof d === 'number') return [d];
  return [...d];
}

function floatsFor(spec: ProgramInputSpec, v: ProgramInputValue | undefined): number[] {
  switch (spec.type) {
    case 'number':
      if (isFiniteNumber(v)) return [clamp(v, spec.min, spec.max)];
      break;
    case 'choice':
      if (isFiniteNumber(v)) return [v];
      break;
    case 'toggle':
      if (typeof v === 'boolean') return [v ? 1 : 0];
      break;
    case 'point':
      if (isNumberTuple(v, 2)) return [...(v as readonly number[])];
      break;
    case 'color':
      if (isNumberTuple(v, 4)) return [...(v as readonly number[])];
      break;
  }
  return defaultFloats(spec);
}

/**
 * Flattens knob values to the float array the renderer receives, in
 * `def.inputs` order: number/choice → 1 float (number clamped to min/max),
 * toggle → 1 (0|1), point → 2, color → 4 (straight RGBA). A missing or
 * malformed value uses the spec default; unknown names are ignored.
 */
export function resolveProgramInputs(
  def: ProgramDefinition,
  inputs: Readonly<Record<string, ProgramInputValue>>,
): number[] {
  const out: number[] = [];
  for (const spec of def.inputs) {
    const v = Object.prototype.hasOwnProperty.call(inputs, spec.name) ? inputs[spec.name] : undefined;
    out.push(...floatsFor(spec, v));
  }
  return out;
}
