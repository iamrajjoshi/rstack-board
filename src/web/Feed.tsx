import { Check, MessageCircle, MessageCircleQuestion } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { NEEDS_LABEL, type ThreadSummary } from '../shared/types';
import { dayLabel, formatRoute, messageBody, oneLine, subjectLine } from './format';
import { TaskLine } from './marks';
import { MessageFrame, MessageText } from './MessageView';

const postedTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function ChannelTopic({
  thread,
  showChannel,
  selected,
  onSelect,
}: {
  thread: ThreadSummary;
  showChannel: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const root = thread.message;
  const title = subjectLine(root) || thread.title;
  const pending = Boolean(thread.labels[NEEDS_LABEL]);
  const question = thread.request?.question;
  const preview =
    thread.addressedMessage ?? (question && question.id !== root.id ? question : thread.last);
  const isReply = preview.id !== root.id;
  const excerpt = isReply
    ? subjectLine(preview)
    : oneLine(messageBody(root).trimStart().split('\n').slice(1).join(' '));
  const replyCount = thread.replyCount;
  return (
    <article className={`feed-post topic-row${selected ? ' selected' : ''}`}>
      <div className="topic-copy">
        <h2>
          <button
            type="button"
            className="thread-link topic-link"
            data-thread-id={thread.id}
            aria-label={`Open thread: ${title}`}
            aria-current={selected || undefined}
            aria-describedby={`context-${thread.id}`}
            title={title}
            onClick={() => onSelect(thread.id)}
          >
            {title}
          </button>
        </h2>
        {excerpt && (
          <p className="topic-excerpt">
            {isReply && (
              <>
                <strong>{preview.author}</strong>
                {preview.to && <> to {preview.to}</>}
                {': '}
              </>
            )}
            <span>{excerpt}</span>
          </p>
        )}
        <p className="topic-byline" id={`context-${thread.id}`}>
          <span>
            {root.author}
            {root.to && (
              <>
                {' '}
                <span className="topic-to">to</span> {root.to}
              </>
            )}
          </span>
          {pending && <span className="topic-request">Needs your answer</span>}
          {showChannel && <span>in #{thread.channel}</span>}
          {thread.labels.state && !pending && (
            <span className="topic-state">{thread.labels.state}</span>
          )}
          {thread.labels.owner &&
            thread.labels.owner !== root.author &&
            thread.labels.owner !== root.to && <span>Owner {thread.labels.owner}</span>}
          <time
            className="topic-time"
            dateTime={root.createdAt}
            title={new Date(root.createdAt).toLocaleString()}
          >
            {postedTime.format(new Date(root.createdAt))}
          </time>
          {replyCount > 0 && (
            <span className="topic-activity">
              {replyCount} {replyCount === 1 ? 'reply' : 'replies'}
            </span>
          )}
        </p>
      </div>
    </article>
  );
}

export function Feed({
  threads,
  showChannel,
  channelOrder,
  selectedId,
  empty,
  onSelect,
}: {
  threads: ThreadSummary[];
  showChannel: boolean;
  channelOrder: boolean;
  selectedId: string | null;
  empty: string;
  onSelect: (id: string) => void;
}) {
  const ordered = threads.toReversed();
  const feed = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const newest = ordered.at(-1);
  useLayoutEffect(() => {
    if (following.current && feed.current) {
      feed.current.scrollTop = feed.current.scrollHeight;
    }
  }, [newest?.id, newest?.last.id, newest?.addressedMessage?.id]);

  const dateOf = (thread: ThreadSummary) =>
    channelOrder
      ? thread.message.createdAt
      : (thread.addressedMessage?.createdAt ?? thread.updatedAt);
  return (
    <div
      ref={feed}
      className={`feed channel-feed${channelOrder ? ' channel-index' : ''}`}
      onScroll={(event) => {
        const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
        following.current = scrollHeight - scrollTop - clientHeight < 32;
      }}
    >
      <div className="transcript">
        {ordered.length === 0 && (
          <p className="empty conversation-empty">
            <MessageCircle size={22} strokeWidth={1.5} aria-hidden="true" />
            {empty}
          </p>
        )}
        {ordered.map((thread, index) => {
          const day = dayLabel(dateOf(thread));
          const previous = ordered[index - 1];
          const pending = Boolean(thread.labels[NEEDS_LABEL]);
          const answered = !pending && thread.last.answersRequest !== undefined;
          const replies = thread.replyCount;
          const message = thread.addressedMessage ?? thread.last;
          const question = thread.request?.question;
          const preview = question?.id !== message.id ? question : undefined;
          const title = subjectLine(thread.message) || thread.title;
          return (
            <div key={thread.id}>
              {(!previous || dayLabel(dateOf(previous)) !== day) && (
                <div className="transcript-date">
                  {channelOrder || thread.addressedMessage
                    ? day.charAt(0).toUpperCase() + day.slice(1)
                    : `Updated ${day}`}
                </div>
              )}
              {channelOrder ? (
                <ChannelTopic
                  thread={thread}
                  showChannel={showChannel}
                  selected={thread.id === selectedId}
                  onSelect={onSelect}
                />
              ) : (
                <article
                  className={`message feed-post${thread.id === selectedId ? ' active' : ''}`}
                >
                  <MessageFrame
                    message={message}
                    {...(showChannel ? { where: thread.channel } : {})}
                  >
                    {message.id !== thread.id && (
                      <a
                        className="reply-subject"
                        href={formatRoute({
                          view: { kind: 'channel', channel: thread.channel },
                          threadId: thread.id,
                        })}
                        aria-label={`Open original thread: ${title}`}
                      >
                        Re: {title}
                      </a>
                    )}
                    <MessageText text={messageBody(message)} />
                    {preview && (
                      <div className="reply-preview request-preview" title={subjectLine(preview)}>
                        <MessageCircleQuestion size={13} aria-label="Pending request" />
                        <span className="preview-copy">
                          <strong>{preview.author}</strong>
                          {preview.to && <span className="preview-to"> to {preview.to}</span>}
                          <span className="preview-excerpt">{subjectLine(preview)}</span>
                        </span>
                      </div>
                    )}
                    <div className="message-foot">
                      <button
                        type="button"
                        className={`thread-link${pending ? ' pending-link' : ''}`}
                        data-thread-id={thread.id}
                        aria-label={`Open thread: ${title}`}
                        aria-current={thread.id === selectedId ? 'true' : undefined}
                        onClick={() => onSelect(thread.id)}
                      >
                        {pending ? (
                          <MessageCircleQuestion size={14} />
                        ) : (
                          <MessageCircle size={13} />
                        )}
                        {pending
                          ? 'Answer request'
                          : replies
                            ? `${replies} ${replies === 1 ? 'reply' : 'replies'}`
                            : 'Reply'}
                      </button>
                      {pending && replies > 0 && (
                        <span className="reply-count">
                          {replies} {replies === 1 ? 'reply' : 'replies'}
                        </span>
                      )}
                      {answered && (
                        <span className="answer-receipt">
                          <Check size={13} /> Answered
                        </span>
                      )}
                      <TaskLine labels={thread.labels} />
                    </div>
                  </MessageFrame>
                </article>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
