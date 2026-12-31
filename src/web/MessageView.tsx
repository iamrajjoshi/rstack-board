import { ArrowRight } from 'lucide-react';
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

/** Sender, explicit addressee and timestamp stay attached to their own message. */
export function MessageFrame({
  message,
  where,
  action,
  children,
}: {
  message: Message;
  where?: string;
  action?: React.ReactNode;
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
          {message.to && (
            <span className="message-recipient">
              <ArrowRight aria-hidden="true" size={13} />
              <span className="recipient-preposition">to </span>
              <span>{message.to}</span>
            </span>
          )}
          {where && <span className="where">in #{where}</span>}
          <time dateTime={message.createdAt} title={new Date(message.createdAt).toLocaleString()}>
            {clock.format(new Date(message.createdAt))}
          </time>
          {action}
        </div>
        {children}
      </div>
    </>
  );
}
