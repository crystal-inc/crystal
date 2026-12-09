declare module 'svgpath' {
  interface SvgPath {
    transform(str: string): SvgPath;
    abs(): SvgPath;
    rel(): SvgPath;
    unarc(): SvgPath;
    unshort(): SvgPath;
    iterate(
      cb: (
        segment: Array<string | number>,
        idx: number,
        x: number,
        y: number,
      ) => void,
    ): SvgPath;
    toString(): string;
  }
  function svgpath(d: string): SvgPath;
  export default svgpath;
}
