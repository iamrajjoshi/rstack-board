import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Message } from '../shared/types';
import { Avatar } from './marks';
import './conversation.css';

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

/** A message's Markdown. Rendered without raw HTML: message text is untrusted input from agents. */
export function MessageText({ text }: { text: string }) {
  return (
    <div className="text message-markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          table: ({ node: _node, ...props }) => (
            <div className="markdown-table">
              <table {...props} />
            </div>
          ),
          a: ({ node: _node, ...props }) => (
            <a
              {...props}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => event.stopPropagation()}
            />
          ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

/** The avatar and `author · where · time` line shared by the feed and the thread pane. */
export function MessageFrame({
  message,
  where,
  time = message.createdAt,
  children,
}: {
  message: Message;
  where?: string;
  time?: string;
  children: React.ReactNode;
}) {
  return (
    <>
      <Avatar name={message.author} via={message.via} />
      <div className="body">
        <div className="message-byline">
          <span className="author" title={message.author}>
            {message.author}
          </span>
          {where && <span className="where">in #{where}</span>}
          <time dateTime={time} title={new Date(time).toLocaleString()}>
            {time !== message.createdAt && 'Updated '}
            {clock.format(new Date(time))}
          </time>
        </div>
        {children}
      </div>
    </>
  );
}
