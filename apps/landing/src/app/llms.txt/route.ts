import { llmsText } from '../../lib/llms-txt';

/** The site for language models, in Markdown (llmstxt.org). */
export function GET(): Response {
  return new Response(llmsText(), {
    headers: { 'content-type': 'text/markdown; charset=utf-8' },
  });
}
