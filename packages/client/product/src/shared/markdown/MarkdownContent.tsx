import { createMarkdownReveal, type MarkdownReveal } from './messageReveal';
import type { ReactNode } from 'react';
import { createContext, memo, use, useMemo, useState } from 'react';
import { cjk } from '@streamdown/cjk';
import { defaultUrlTransform } from 'react-markdown';
import {
  Block,
  Streamdown,
  defaultRemarkPlugins,
  type BlockProps,
  type Components,
} from 'streamdown';
import './MarkdownContent.css';

// Keep the existing native Markdown elements and typography. Streamdown's
// default components add code tools, heading links and their own utility styles.
const COMPONENTS: Components = {
  p: 'p',
  h1: 'h1',
  h2: 'h2',
  h3: 'h3',
  h4: 'h4',
  h5: 'h5',
  h6: 'h6',
  ul: 'ul',
  ol: 'ol',
  li: 'li',
  strong: 'strong',
  blockquote: 'blockquote',
  hr: 'hr',
  pre: 'pre',
  code: 'code',
  table: ({ children }) => (
    <div className='markdown-table'>
      <table>{children}</table>
    </div>
  ),
  thead: 'thead',
  tbody: 'tbody',
  tr: 'tr',
  th: 'th',
  td: 'td',
  a: ({ children, href }) =>
    href ? (
      <a href={href} target='_blank' rel='noopener noreferrer'>
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  // Generated image URLs are text references, not automatically fetched media.
  img: ({ alt }) => <span>{alt}</span>,
};

type MarkdownNode = {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownNode[];
};

function remarkSkipHtml() {
  // Without rehype-raw Streamdown escapes HTML before skipHtml runs. Drop the
  // original Markdown HTML nodes first, matching react-markdown's skipHtml.
  return function removeHtml(node: MarkdownNode) {
    if (!node.children) return;
    node.children = node.children.filter((child) => child.type !== 'html');
    node.children.forEach(removeHtml);
  };
}

// One reveal edge per message, including text split across emphasis or links.
// Earlier words remain settled when a burst arrives or wraps to another line.
function rehypeRevealTail(delay = 0) {
  return function markTail(tree: MarkdownNode) {
    let tail: Record<string, unknown> | undefined;
    function visit(node: MarkdownNode) {
      if (node.tagName === 'span' && node.properties?.['data-sd-animate'])
        tail = node.properties;
      node.children?.forEach(visit);
    }
    visit(tree);
    if (tail) {
      tail['data-ai-chat-tail'] = true;
      if (delay)
        tail.style = `${tail.style ?? ''};--ai-chat-reveal-delay:${delay}ms`;
    }
  };
}

function imageParagraphs(paragraph: MarkdownNode): MarkdownNode[] {
  if (
    paragraph.tagName !== 'p' ||
    !paragraph.children?.some((part) => part.tagName === 'img')
  )
    return [paragraph];
  const parts: MarkdownNode[] = [];
  let run: MarkdownNode[] = [];
  let images = false;
  const flush = () => {
    if (run.length) parts.push({ ...paragraph, children: run });
    run = [];
  };
  for (const child of paragraph.children) {
    if (
      child.tagName === 'br' ||
      (child.type === 'text' && /^\s*$/.test(child.value ?? ''))
    ) {
      run.push(child);
      continue;
    }
    const nextImages = child.tagName === 'img';
    if (run.length && images !== nextImages) flush();
    images = nextImages;
    run.push(child);
  }
  flush();
  return parts;
}

function rehypeImageResults() {
  return function groupImages(node: MarkdownNode) {
    if (!node.children) return;
    node.children.forEach(groupImages);
    const grouped: MarkdownNode[] = [];
    let gallery: MarkdownNode | undefined;
    for (const child of node.children.flatMap(imageParagraphs)) {
      const images =
        child.tagName === 'p' &&
        child.children?.length &&
        child.children.every(
          (part) =>
            part.tagName === 'img' ||
            part.tagName === 'br' ||
            (part.type === 'text' && /^\s*$/.test(part.value ?? '')),
        )
          ? child.children.filter((part) => part.tagName === 'img')
          : undefined;
      if (images?.length) {
        if (!gallery) {
          gallery = {
            type: 'element',
            tagName: 'div',
            properties: { className: ['ai-chat-image-results'] },
            children: [],
          };
          grouped.push(gallery);
        }
        gallery.children!.push(...images);
      } else {
        // Whitespace between Markdown paragraphs does not split an image row.
        if (child.type !== 'text' || !/^\s*$/.test(child.value ?? ''))
          gallery = undefined;
        grouped.push(child);
      }
    }
    node.children = grouped;
  };
}

const REMARK_PLUGINS = [...Object.values(defaultRemarkPlugins), remarkSkipHtml];
const PLUGINS = { cjk };
const REHYPE_PLUGINS: [] = [];
const ARTIFACT_REHYPE_PLUGINS = [rehypeImageResults];
const MessageStreaming = createContext<{
  streaming: boolean;
  reveal: MarkdownReveal;
} | null>(null);

// A message is one Markdown document. Splitting blocks independently can
// change setext headings, list boundaries and reference-definition scope.
function messageDocument(content: string) {
  return [content];
}

function MessageBlock(props: BlockProps) {
  const { streaming, reveal } = use(MessageStreaming)!;
  const [host] = useState(() => ({}));
  const animation = useMemo(
    () => reveal.render(props.content, streaming, host),
    [reveal, props.content, streaming, host],
  );
  const rehypePlugins = useMemo(
    () => [
      ...(props.rehypePlugins ?? []),
      animation.plugin.rehypePlugin,
      () => rehypeRevealTail(animation.delay),
    ],
    [props.rehypePlugins, animation],
  );
  return (
    <Block
      {...props}
      animatePlugin={animation.active ? animation.plugin : null}
      rehypePlugins={animation.active ? rehypePlugins : props.rehypePlugins}
    />
  );
}

/** Shared Markdown rendering for chat prose and read-only file previews. */
export const MarkdownContent = memo(function MarkdownContent({
  content,
  streaming = false,
  reveal: externalReveal,
  renderArtifact,
  className,
}: Readonly<{
  content: string;
  className?: string;
  streaming?: boolean;
  reveal?: MarkdownReveal;
  renderArtifact?: (reference: string, alt: string) => ReactNode;
}>) {
  const [localReveal] = useState(() => createMarkdownReveal(!streaming));
  const reveal = externalReveal ?? localReveal;
  const components = useMemo<Components>(
    () =>
      renderArtifact
        ? {
            ...COMPONENTS,
            img: ({ src, alt }) =>
              src ? renderArtifact(src, alt ?? '') : <span>{alt}</span>,
          }
        : COMPONENTS,
    [renderArtifact],
  );
  const transform = useMemo(
    () => (url: string, key: string) =>
      key === 'src' && renderArtifact ? url : defaultUrlTransform(url),
    [renderArtifact],
  );
  return (
    <MessageStreaming value={{ streaming, reveal }}>
      <Streamdown
        className={`markdown-content space-y-0 ${className ?? ''}`}
        components={components}
        plugins={PLUGINS}
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={
          renderArtifact ? ARTIFACT_REHYPE_PLUGINS : REHYPE_PLUGINS
        }
        urlTransform={transform}
        skipHtml
        controls={false}
        parseIncompleteMarkdown={streaming}
        isAnimating={streaming}
        BlockComponent={MessageBlock}
        parseMarkdownIntoBlocksFn={messageDocument}
      >
        {content}
      </Streamdown>
    </MessageStreaming>
  );
});
