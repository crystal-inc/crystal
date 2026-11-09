import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { MARKDOWN_REMARK_PLUGINS } from './markdownSyntax';

// Syntax configuration only; message contents and results are never cached.
const parser = unified()
  .use(remarkParse)
  .use(MARKDOWN_REMARK_PLUGINS)
  .use(remarkRehype)
  .freeze();

export function markdownDocument(text: string) {
  return parser.runSync(parser.parse(text));
}
