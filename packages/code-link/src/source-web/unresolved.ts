import type { SourceRef, WebNode, WebReadContext } from './model';

/** Preserve authored children when the implementation of their wrapper isn't among the source files. */
export function unresolvedNode(
  issue: WebReadContext['issue'],
  source: SourceRef,
  message: string,
  children: WebNode[] = [],
): WebNode[] {
  issue(source, message);
  return children.length
    ? [{ tag: 'div', children, unresolved: message, source }]
    : [{ tag: 'span', text: message, unresolved: message, source }];
}
