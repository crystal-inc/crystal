import type { BaseNode } from '../nodes/types';
import { blendCss, cornerCss, effectsCss, type Warn } from './emitPaint';
import { cssString, number } from './format';

/**
 * The look of one occurrence as stylesheet rules keyed by its occurrence key.
 *
 * Geometry stays inline on the outer `.crystal-node`; everything a viewer sees
 * on top of that box lives here. The outer element keeps only `mix-blend-mode`
 * (it blends the whole occurrence with its backdrop), the `.crystal-body`
 * carries opacity, radius and effects, and an instance's active variant gets
 * its own `.crystal-variant` rule. Radii read `--crystal-radius`, which the
 * responsive runtime publishes on the outer node as the box reflows; the
 * captured radius is the fallback. A rule with no declarations is omitted.
 */
export function lookRules(
  key: string,
  node: BaseNode,
  wrapper: BaseNode | undefined,
  warn: Warn,
): string {
  const selector = `[data-crystal-key=${cssString(key)}]`;
  const radius = cornerCss(node);
  const radiusDeclaration =
    radius === '0' ? '' : `border-radius:var(--crystal-radius,${radius});`;
  const opacity = (target: BaseNode): string => {
    const value = target.components.appearance.opacity;
    return value === 1 ? '' : `opacity:${number(value)};`;
  };
  const rule = (target: string, declarations: string): string =>
    declarations ? `${target}{${declarations}}` : '';
  const scope = wrapper ?? node;
  const body = `${selector}>.crystal-body`;
  const variant = `${body}>.crystal-variant`;
  const rules = [
    rule(selector, blendCss(scope.components.appearance.blendMode, warn)),
    rule(
      body,
      `${opacity(scope)}${radiusDeclaration}${wrapper ? '' : effectsCss(node, warn)}`,
    ),
  ];
  if (wrapper)
    rules.push(
      rule(
        variant,
        `${opacity(node)}${radiusDeclaration}${blendCss(node.components.appearance.blendMode, warn)}${effectsCss(node, warn)}`,
      ),
    );
  if (node.components.children?.clipContent)
    rules.push(
      `${wrapper ? variant : body}>.crystal-children{overflow:hidden;border-radius:var(--crystal-radius,${radius})}`,
    );
  return rules.join('');
}
