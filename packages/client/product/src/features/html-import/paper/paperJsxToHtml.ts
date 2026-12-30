/**
 * Paper's copied React code as HTML. The code is parsed and worked out by an interpreter, never
 * run (`evaluateJsx`): the module's own components are drawn with the props each instance gives
 * them; whatever cannot be known from the code alone is dropped and reported.
 */
import type { HtmlDesign } from '../core/htmlDesignFormat';
import { evaluateModule } from './evaluateJsx';
import { jsxToHtml, type DrawShader } from './jsxToHtml';
import { parseReactCode } from './parseReactCode';

export function paperJsxToHtml(
  code: string,
  drawShader?: DrawShader,
): HtmlDesign {
  const program = parseReactCode(code);
  return jsxToHtml((budget) => evaluateModule(program, budget), {
    drawShader,
  });
}
