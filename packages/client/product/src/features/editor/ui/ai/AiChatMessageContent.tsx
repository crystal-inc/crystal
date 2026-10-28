import { createContext, memo, use, useMemo, useState } from 'react';
import { defaultUrlTransform } from 'react-markdown';
import {
  Block,
  Streamdown,
  createAnimatePlugin,
  type AnimateOptions,
  type BlockProps,
  type Components,
} from 'streamdown';
import './AiChatMessageContent.css';

const REVEAL: AnimateOptions = {
  animation: 'ai-chat-reveal',
  duration: 280,
  easing: 'ease-out',
  sep: 'word',
  stagger: 0,
};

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
function rehypeRevealTail() {
  return function markTail(tree: MarkdownNode) {
    let tail: Record<string, unknown> | undefined;
    function visit(node: MarkdownNode) {
      if (node.tagName === 'span' && node.properties?.['data-sd-animate'])
        tail = node.properties;
      node.children?.forEach(visit);
    }
    visit(tree);
    if (tail) tail['data-ai-chat-tail'] = true;
  };
}

const REMARK_PLUGINS = [remarkSkipHtml];
const REHYPE_PLUGINS: [] = [];
const MessageStreaming = createContext(false);

// A message is one CommonMark document. Streamdown's GFM block splitter can
// change setext headings, list boundaries and reference-definition scope.
function messageDocument(content: string) {
  return [content];
}

function MessageBlock(props: BlockProps) {
  const streaming = use(MessageStreaming);
  const [animatePlugin] = useState(() => {
    const plugin = createAnimatePlugin(REVEAL);
    // Suppress the snapshot's first pass. Block.commit then records the
    // actual rendered character count for subsequent additions.
    plugin.setPrevContentLength(Number.MAX_SAFE_INTEGER);
    return plugin;
  });
  const rehypePlugins = useMemo(
    () => [
      ...(props.rehypePlugins ?? []),
      animatePlugin.rehypePlugin,
      rehypeRevealTail,
    ],
    [props.rehypePlugins, animatePlugin],
  );
  return (
    <Block
      {...props}
      animatePlugin={streaming ? animatePlugin : null}
      rehypePlugins={streaming ? rehypePlugins : props.rehypePlugins}
    />
  );
}

/** Readable assistant prose; user messages keep their original formatting. */
export const AiChatMessageContent = memo(function AiChatMessageContent({
  content,
  streaming = false,
}: Readonly<{ content: string; streaming?: boolean }>) {
  return (
    <MessageStreaming value={streaming}>
      <Streamdown
        className='ai-chat-message-content space-y-0'
        components={COMPONENTS}
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        urlTransform={defaultUrlTransform}
        skipHtml
        controls={false}
        parseIncompleteMarkdown={false}
        isAnimating={streaming}
        BlockComponent={MessageBlock}
        parseMarkdownIntoBlocksFn={messageDocument}
      >
        {content}
      </Streamdown>
    </MessageStreaming>
  );
});
