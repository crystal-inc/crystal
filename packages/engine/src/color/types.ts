/** Normalized 0-1 floats */
export interface RGBA {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface HSVA {
  h: number; // 0-360
  s: number; // 0-1
  v: number; // 0-1
  a: number; // 0-1
}

export interface HSLA {
  h: number; // 0-360
  s: number; // 0-1
  l: number; // 0-1
  a: number; // 0-1
}

export interface ColorStop {
  position: number; // 0-1
  color: RGBA;
}

export interface SolidPaint {
  type: 'solid';
  color: RGBA;
}

export interface LinearGradientPaint {
  type: 'linear-gradient';
  stops: ColorStop[];
  angle: number; // degrees 0-360
}

export interface RadialGradientPaint {
  type: 'radial-gradient';
  stops: ColorStop[];
  center: { x: number; y: number }; // 0-1 normalized to node bounds
  radius: { x: number; y: number };
}

export interface AngularGradientPaint {
  type: 'angular-gradient';
  stops: ColorStop[];
  center: { x: number; y: number };
  angle: number;
}

export interface DiamondGradientPaint {
  type: 'diamond-gradient';
  stops: ColorStop[];
  center: { x: number; y: number };
  radius: { x: number; y: number };
}

export type GradientPaint =
  | LinearGradientPaint
  | RadialGradientPaint
  | AngularGradientPaint
  | DiamondGradientPaint;

export type Paint = SolidPaint | GradientPaint;

export interface ColorStyle {
  id: string;
  name: string;
  paint: Paint;
}

export const BLACK: Readonly<RGBA> = Object.freeze({ r: 0, g: 0, b: 0, a: 1 });
export const WHITE: Readonly<RGBA> = Object.freeze({ r: 1, g: 1, b: 1, a: 1 });
