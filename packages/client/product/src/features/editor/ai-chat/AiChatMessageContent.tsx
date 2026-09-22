import Markdown, { type Components } from 'react-markdown';
import './AiChatMessageContent.css';

const COMPONENTS: Components = {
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

/** Readable assistant prose; user messages keep their original formatting. */
export function AiChatMessageContent({
  content,
}: Readonly<{ content: string }>) {
  return (
    <div className='ai-chat-message-content'>
      <Markdown components={COMPONENTS} skipHtml>
        {content}
      </Markdown>
    </div>
  );
}
