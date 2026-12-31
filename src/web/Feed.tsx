import { Check, CornerDownRight, MessageCircle, MessageCircleQuestion } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { NEEDS_LABEL, type Message, type ThreadSummary } from '../shared/types';
import { dayLabel, formatRoute, messageBody, subjectLine } from './format';
import { TaskLine } from './marks';
import { MessageFrame, MessageText } from './MessageView';

function replyPreview(thread: ThreadSummary, message: Message, channelOrder: boolean) {
  if (channelOrder && thread.addressedMessage && thread.addressedMessage.id !== thread.id) {
    return thread.addressedMessage;
  }
  const question = thread.request?.question;
  if (question && question.id !== message.id) return question;
  return channelOrder && thread.replyCount > 0 ? thread.last : undefined;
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
      className="feed channel-feed"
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
          const message = channelOrder ? thread.message : (thread.addressedMessage ?? thread.last);
          const preview = replyPreview(thread, message, channelOrder);
          const previewIsQuestion = preview && preview.id === thread.request?.question.id;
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
              <article className={`message feed-post${thread.id === selectedId ? ' active' : ''}`}>
                <MessageFrame message={message} {...(showChannel ? { where: thread.channel } : {})}>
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
                    <div
                      className={`reply-preview${previewIsQuestion ? ' request-preview' : ''}`}
                      title={subjectLine(preview)}
                    >
                      {previewIsQuestion ? (
                        <MessageCircleQuestion size={13} aria-label="Pending request" />
                      ) : (
                        <CornerDownRight
                          size={13}
                          aria-label={
                            preview.id === thread.addressedMessage?.id
                              ? 'Addressed reply'
                              : 'Latest reply'
                          }
                        />
                      )}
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
                      {pending ? <MessageCircleQuestion size={14} /> : <MessageCircle size={13} />}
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
            </div>
          );
        })}
      </div>
    </div>
  );
}
