/**
 * Runs one full-screen fragment shader on a canvas: a port target for the
 * Crystal brand file's canvas programs. The program sees the same built-ins
 * Crystal gives it — `size` and `pointer` in CSS pixels, `pixelScale`,
 * `time` in seconds and `pointerInside` — plus whatever the caller sets in
 * `update`. It draws only while on screen, holds still under reduced motion,
 * caps the backing store at `MAX_PIXELS` and draws at the program's own
 * `frameRate`, not the display's.
 */
const MAX_PIXELS = 4_000_000;

/**
 * Frames a second for a program that does not ask for its own. The brand's
 * programs drift slowly (their grain steps at 12 a second), so 30 reads the
 * same as the display's rate; a 120 Hz display would otherwise draw every
 * canvas four times over for nothing.
 */
const DEFAULT_FRAME_RATE = 30;

const VERTEX = `
attribute vec2 position;
void main() { gl_Position = vec4(position, 0.0, 1.0); }
`;

/** Declarations every program gets, in Crystal's names. */
const BUILT_INS = `
precision highp float;
uniform vec2 size;
uniform float pixelScale;
uniform float time;
uniform vec2 pointer;
uniform float pointerInside;
`;

export type ShaderFrame = {
  readonly gl: WebGLRenderingContext;
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  /** Seconds since the canvas started; 0 under reduced motion. */
  readonly time: number;
  /** The pointer in CSS pixels over the canvas, and whether it is inside. */
  readonly pointer: {
    readonly x: number;
    readonly y: number;
    readonly inside: boolean;
  };
  uniform(name: string): WebGLUniformLocation | null;
};

export type ShaderProgram = {
  /** GLSL ES 1.0 after the built-ins; `vec2 p` in CSS pixels comes from `fragPoint()`. */
  readonly source: string;
  /** Sets the program's own uniforms before each frame. */
  readonly update?: (frame: ShaderFrame) => void;
  /** Follow the pointer over the canvas (`pointer`, `pointerInside`). */
  readonly pointer?: boolean;
  /**
   * Frames a second the picture needs: `DEFAULT_FRAME_RATE` unless the
   * program asks for more, as one that answers the pointer does. A resize
   * draws at once, whatever the rate.
   */
  readonly frameRate?: number;
  /**
   * Draw one frame, at time 0, as under reduced motion: again only when the
   * canvas is resized or comes back, never on the display's frames. For a
   * small surface whose motion would not be worth a frame loop.
   */
  readonly still?: boolean;
};

/** `p` in Crystal's coordinates: CSS pixels, origin top-left. */
const FRAG_POINT = `
vec2 fragPoint() {
  return vec2(gl_FragCoord.x, size.y * pixelScale - gl_FragCoord.y) / pixelScale;
}
`;

function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
}

function link(gl: WebGLRenderingContext, fragmentSource: string) {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, fragmentSource);
  const program = vertex && fragment ? gl.createProgram() : null;
  if (program && vertex && fragment) {
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
  }
  // Linked or not, the program no longer needs its shaders' sources.
  if (vertex) gl.deleteShader(vertex);
  if (fragment) gl.deleteShader(fragment);
  if (program && gl.getProgramParameter(program, gl.LINK_STATUS))
    return program;
  if (program) gl.deleteProgram(program);
  return null;
}

/**
 * Starts drawing `program` on `canvas`; returns the teardown, or nothing when
 * WebGL is unavailable (the canvas then stays empty over its CSS stand-in).
 */
export function connectShaderCanvas(
  canvas: HTMLCanvasElement,
  program: ShaderProgram,
): (() => void) | undefined {
  if (typeof window.ResizeObserver === 'undefined') return;
  const gl = canvas.getContext('webgl', {
    antialias: false,
    premultipliedAlpha: false,
  });
  const linked = gl && link(gl, BUILT_INS + FRAG_POINT + program.source);
  if (!gl) return;
  if (!linked) {
    // Release the context the failed program took: the CSS stand-in shows.
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return;
  }

  gl.useProgram(linked);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  const position = gl.getAttribLocation(linked, 'position');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

  const locations = new Map<string, WebGLUniformLocation | null>();
  const uniform = (name: string) => {
    if (!locations.has(name))
      locations.set(name, gl.getUniformLocation(linked, name));
    return locations.get(name) ?? null;
  };

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  // A still program draws as under reduced motion, whatever the reader's
  // setting: one frame at time 0.
  const stillFrame = () => program.still === true || motion.matches;
  const start = performance.now();
  let request = 0;
  let visible = true;
  // Frames come from the display; the program's rate decides which draw.
  // Half a display frame of slack keeps a 30 on 120 Hz at every fourth.
  const interval = 1000 / (program.frameRate ?? DEFAULT_FRAME_RATE);
  let drawnAt = -Infinity;
  let stale = true;
  let width = 1;
  let height = 1;
  let scale = 1;
  const pointer = { x: -1e4, y: -1e4, inside: 0 };

  const resize = () => {
    const box = canvas.getBoundingClientRect();
    width = Math.max(1, box.width);
    height = Math.max(1, box.height);
    scale = Math.min(
      window.devicePixelRatio || 1,
      Math.sqrt(MAX_PIXELS / (width * height)),
    );
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    gl.viewport(0, 0, canvas.width, canvas.height);
    stale = true;
  };

  const draw = (now: number) => {
    request = 0;
    if (!stale && now - drawnAt < interval - 4) {
      if (visible && !stillFrame() && !document.hidden) schedule();
      return;
    }
    stale = false;
    drawnAt = now;
    const time = stillFrame() ? 0 : (now - start) / 1000;
    const inside = stillFrame() ? 0 : pointer.inside;
    gl.uniform2f(uniform('size'), width, height);
    gl.uniform1f(uniform('pixelScale'), scale);
    gl.uniform1f(uniform('time'), time);
    gl.uniform2f(uniform('pointer'), pointer.x, pointer.y);
    gl.uniform1f(uniform('pointerInside'), inside);
    program.update?.({
      gl,
      canvas,
      width,
      height,
      time,
      pointer: { x: pointer.x, y: pointer.y, inside: inside === 1 },
      uniform,
    });
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (visible && !stillFrame() && !document.hidden) schedule();
  };

  const schedule = () => {
    if (!request) request = window.requestAnimationFrame(draw);
  };

  // The canvas sits under content, so the pointer is read off the window.
  const onPointer = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    pointer.x = event.clientX - box.left;
    pointer.y = event.clientY - box.top;
    pointer.inside =
      pointer.x >= 0 &&
      pointer.y >= 0 &&
      pointer.x <= box.width &&
      pointer.y <= box.height
        ? 1
        : 0;
  };
  const onLeave = () => {
    pointer.inside = 0;
  };

  // Back in view, back from a hidden tab, or motion switched: draw at once.
  const wake = () => {
    stale = true;
    schedule();
  };
  const sizeObserver = new ResizeObserver(() => {
    resize();
    schedule();
  });
  sizeObserver.observe(canvas);
  const viewObserver = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
    if (visible) wake();
  });
  viewObserver.observe(canvas);
  document.addEventListener('visibilitychange', wake);
  motion.addEventListener('change', wake);
  if (program.pointer) {
    window.addEventListener('pointermove', onPointer, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
  }
  resize();
  schedule();

  return () => {
    window.cancelAnimationFrame(request);
    sizeObserver.disconnect();
    viewObserver.disconnect();
    document.removeEventListener('visibilitychange', wake);
    motion.removeEventListener('change', wake);
    window.removeEventListener('pointermove', onPointer);
    document.documentElement.removeEventListener('pointerleave', onLeave);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  };
}

/** Hash and value noise every brand program shares. */
export const BRAND_NOISE = `
float hash(vec2 q) {
  vec3 p3 = fract(vec3(q.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float noise(vec2 q) {
  vec2 i = floor(q);
  vec2 f = fract(q);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x);
  float b = mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x);
  return mix(a, b, u.y);
}
`;
