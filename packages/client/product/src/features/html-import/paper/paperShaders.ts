/**
 * Paper's shaders as Crystal programs. Each is one of the components of its open source package:
 * the package itself turns a layer's settings into the shader's uniforms, and the converter
 * (`glslToSksl`) carries any of them over, so nothing here knows a shader by name.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as library from '@paper-design/shaders-react';
import {
  PROGRAM_LIMITS,
  validateProgramDefinition,
  type ProgramDefinition,
  type ProgramInputSpec,
} from '@repo/paint';
import { programSourceHash } from '@repo/engine/programs';
import { glslToSksl, SKSL_WORDS } from '../shaders/glslToSksl';
import { ShaderUnsupportedError } from '@repo/paint/glsl-syntax';
import { paperVertexShader } from './paperVertexShader';
import type { PicturePlacement } from './jsxToHtml';
import type { PreparedPicture } from './preparePaperPicture';

type Props = Readonly<Record<string, unknown>>;

/** What a shader component hands the canvas it draws on. */
interface Mount {
  readonly fragmentShader: string;
  readonly uniforms: Props;
  readonly speed?: number;
  readonly frame?: number;
}

/** Names the engine declares in every program. */
const HOST_NAMES =
  `time size pointer prevPointer pointerInside pointerPressed pixelScale content
  state prev bufSize firstFrame`.split(/\s+/);

/** The most colors to offer as settings; the rest keep the color they have. */
const MAX_COLOR_INPUTS = 10;

/**
 * A Paper shader as a program, or null when it is not one Crystal can draw: a fill, or an effect
 * on the layer that holds the picture (`props.image`) when it draws over one. A shader that works
 * another picture out of it needs that one, `prepared`, stretched over the layer.
 */
export function paperShaderProgram(
  name: string,
  title: string,
  props: Props,
  prepared?: PreparedPicture,
): ProgramDefinition | null {
  const image = typeof props.image === 'string' ? props.image : '';
  const mount = mounted(name, props, image);
  // A shader that prepares its picture first hands the canvas another one than it was given.
  if (!mount || (image && !prepared && mount.uniforms.u_image !== image))
    return null;
  // Every setting stays editable where the source has room for that, else only the colors.
  return (
    program(title, mount, { image, prepared, numbers: true }) ??
    program(title, mount, { image, prepared, numbers: false })
  );
}

/** Where a shader has the picture it draws over, as its package works it out; null for none. */
export function paperPicturePlacement(
  name: string,
  props: Props,
): PicturePlacement | null {
  const { image } = props;
  const uniforms =
    typeof image === 'string' ? mounted(name, props, image)?.uniforms : null;
  if (!uniforms) return null;
  const along = (origin: unknown) =>
    `${(isNumber(origin) ? origin : 0.5) * 100}%`;
  return {
    size: uniforms.u_fit === 1 ? 'contain' : 'cover',
    position: `${along(uniforms.u_originX)} ${along(uniforms.u_originY)}`,
  };
}

function mounted(name: string, props: Props, image: string): Mount | null {
  const component = Object.hasOwn(library, name)
    ? (library as Props)[name]
    : undefined;
  const draw = (component as { type?: unknown } | undefined)?.type;
  if (typeof draw !== 'function') return null;
  // An empty setting is Paper's way to say its default.
  const given = Object.fromEntries(
    Object.entries(props).filter(
      ([key, value]) =>
        value !== null &&
        value !== undefined &&
        !/^(?:style|children|image|ref|key|on[A-Z].*)$/.test(key),
    ),
  );
  let element: unknown;
  try {
    // Drawn as React draws it, for the hooks some of them use; nothing reaches a page.
    renderToStaticMarkup(
      createElement(() => {
        element = (draw as (props: Props) => unknown)({ ...given, image });
        return null;
      }),
    );
  } catch {
    return null;
  }
  const mount = (element as { props?: Partial<Mount> } | undefined)?.props;
  return mount?.uniforms && typeof mount.fragmentShader === 'string'
    ? (mount as Mount)
    : null;
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isColor = (value: unknown): value is [number, number, number, number] =>
  Array.isArray(value) && value.length === 4 && value.every(isNumber);

function glsl(value: number): string {
  const text = String(value);
  return /[.e]/.test(text) ? text : `${text}.`;
}
const vector = (value: readonly number[]) =>
  `vec${value.length}(${value.map(glsl).join(',')})`;

/** `u_colorBack` as a setting's name: `Color Back`. */
function label(uniform: string): string {
  const words = uniform
    .replace(/^u_/, '')
    // One of `u_colors` is a color.
    .replace(/s(?=\d+$)/, '')
    .replace(/([a-z])([A-Z\d])/g, '$1 $2');
  return words[0]!.toUpperCase() + words.slice(1);
}

/** A setting's own name, clear of what the engine and the language declare. */
function inputName(uniform: string): string {
  const name = uniform.replace(/^u_/, '');
  return HOST_NAMES.includes(name) || SKSL_WORDS.has(name)
    ? `${name}Value`
    : name;
}

/** Placement on the layer, which the layer itself has in Crystal. */
const PLACEMENT = /^u_(?:fit|origin[XY]|world(?:Width|Height))$/;

function program(
  title: string,
  { fragmentShader, uniforms, speed = 0, frame = 0 }: Mount,
  {
    image,
    prepared,
    numbers,
  }: { image: string; prepared?: PreparedPicture; numbers: boolean },
): ProgramDefinition | null {
  const inputs: ProgramInputSpec[] = [];
  const values: Record<string, string | string[]> = {
    u_resolution: 'size*pixelScale',
    u_pixelRatio: 'pixelScale',
    // The layer already holds the picture placed in its box; a prepared one is stretched over
    // it and placed by the shader.
    u_imageAspectRatio: prepared
      ? glsl(prepared.width / prepared.height)
      : image
        ? '(size.x/size.y)'
        : '1.',
  };
  const colorInput = (name: string, value: readonly number[]): string => {
    if (
      inputs.length >= MAX_COLOR_INPUTS ||
      !fragmentShader.includes(name.replace(/\d+$/, ''))
    )
      return vector(value);
    const [r = 0, g = 0, b = 0, a = 1] = value;
    const own = inputName(name);
    inputs.push({
      name: own,
      label: label(name),
      type: 'color',
      default: [r, g, b, a],
    });
    return own;
  };
  const numberInput = (
    name: string,
    value: number,
    range: Pick<ProgramInputSpec, 'min' | 'max' | 'unit'>,
  ): string => {
    if (!numbers || inputs.length >= PROGRAM_LIMITS.inputs) return glsl(value);
    const own = inputName(name);
    inputs.push({
      name: own,
      label: label(name),
      type: 'number',
      default: value,
      ...range,
      step: stepIn(range),
    });
    return own;
  };
  const entries = Object.entries(uniforms);
  for (const [name, value] of entries) {
    if (isColor(value)) values[name] = colorInput(name, value);
    else if (Array.isArray(value) && value.every(isColor))
      values[name] = value.map((color, i) =>
        colorInput(`${name}${i + 1}`, color),
      );
    else if (Array.isArray(value) && value.every(isNumber))
      values[name] = vector(value);
    else if (typeof value === 'boolean') values[name] = String(value);
  }
  const rate = isNumber(speed) ? speed : 0;
  const start = glsl((isNumber(frame) ? frame : 0) / 1000);
  // A still shader keeps its speed, at zero: the canvas draws it once, and it can be started.
  const { min, max } = rangeOf(rate);
  const speedInput = numberInput('speed', rate, {
    min,
    max: Math.max(2, max!),
  });
  // A compiler moves no factor past `min`: at speed 0 whatever follows starts from the same 0,
  // which is how `stillInputs` knows that these shaders hold still.
  values.u_time =
    rate === 0 && speedInput === glsl(0)
      ? start
      : `min(1e6,time*${speedInput})+${start}`;
  for (const [name, value] of entries)
    if (isNumber(value))
      values[name] =
        PLACEMENT.test(name) ||
        /Count$/.test(name) ||
        // A choice among kinds is a number only for the shader.
        /^u_(?:shape|type|grid|pattern|distortionShape)$/i.test(name)
          ? glsl(value)
          : numberInput(name, value, rangeOf(value, name));
  let source: string;
  try {
    source = glslToSksl({
      vertex: paperVertexShader,
      fragment: fragmentShader,
      uniforms: values,
      hostNames: [...HOST_NAMES, ...inputs.map(({ name }) => name)],
      noiseSamplers: ['u_noiseTexture'],
      ...(image ? { pictureSampler: 'u_image' } : {}),
      ...(prepared
        ? { pictureSize: [prepared.width, prepared.height] as const }
        : {}),
    });
  } catch (error) {
    if (error instanceof ShaderUnsupportedError) return null;
    throw error;
  }
  const read = inputs.filter(({ name }) =>
    new RegExp(`\\b${name}\\b`).test(source),
  );
  const definition: Omit<ProgramDefinition, 'id'> = {
    name: title.slice(0, 60) || 'Shader',
    role: image ? 'effect' : 'fill',
    source:
      read
        .map(
          ({ name, type }) =>
            `uniform ${type === 'color' ? 'float4' : 'float'} ${name};`,
        )
        .join('') + source,
    inputs: read,
  };
  const checked = validateProgramDefinition({
    ...definition,
    id: `shader-${programSourceHash(definition)}`,
  });
  return checked.ok ? checked.value : null;
}

/** About a hundredth of the range, so a setting is as fine as it is in Paper; at most a whole. */
function stepIn({ min = 0, max = 1 }: Pick<ProgramInputSpec, 'min' | 'max'>) {
  return Math.min(1, 10 ** Math.floor(Math.log10((max - min) / 100)));
}

/** Paper's code gives no limits, so a setting reaches as far again as it is set now. */
function rangeOf(
  value: number,
  name = '',
): Pick<ProgramInputSpec, 'min' | 'max' | 'unit'> {
  if (/rotation|angle/i.test(name))
    return {
      min: Math.min(-360, value),
      max: Math.max(360, value),
      unit: 'deg',
    };
  const reach = Math.abs(value) <= 1 ? 1 : Math.ceil(Math.abs(value) * 2);
  return {
    min: value < 0 || /offset/i.test(name) ? -reach : 0,
    max: reach,
  };
}
