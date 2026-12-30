import type * as t from '@babel/types';
import { isRecord, unwrap, type ReadValue } from './jsxValues';
import { objectMember } from './tanStackDeclaration';

/** Inspect only the head's returned styles. Loaders, scripts and other head callbacks never run. */
export function collectTanStackHeadStyles(
  options: t.ObjectExpression,
  value: (node: t.Node) => ReadValue,
  add: (css: string) => void,
) {
  const head = objectMember(options, 'head');
  if (
    !head ||
    !(
      head.type === 'ArrowFunctionExpression' ||
      head.type === 'FunctionExpression' ||
      head.type === 'ObjectMethod'
    )
  )
    return;
  let result: t.Node = head.body;
  if (result.type === 'BlockStatement') {
    const [statement] = result.body;
    if (
      result.body.length !== 1 ||
      statement?.type !== 'ReturnStatement' ||
      !statement.argument
    )
      return;
    result = statement.argument;
  }
  const object = unwrap(result);
  if (object.type !== 'ObjectExpression') return;
  const styles = objectMember(object, 'styles');
  if (!styles) return;
  const entries = value(styles);
  if (!Array.isArray(entries)) return;
  for (const style of entries) {
    if (!isRecord(style) || typeof style.children !== 'string') continue;
    add(
      typeof style.media === 'string'
        ? `@media ${style.media}{${style.children}}`
        : style.children,
    );
  }
}
