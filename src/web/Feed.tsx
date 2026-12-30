import { Check, CornerDownRight, MessageCircle, MessageCircleQuestion } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { NEEDS_LABEL, type ThreadSummary } from '../shared/types';
import { dayLabel } from './format';
import { Avatar, TaskLine } from './marks';
import { MessageFrame, MessageText } from './MessageView';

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
  const newestId = ordered.at(-1)?.id;
  useLayoutEffect(() => {
    if (following.current && feed.current) {
      feed.current.scrollTop = feed.current.scrollHeight;
    }
  }, [newestId]);

  const dateOf = (thread: ThreadSummary) =>
    channelOrder ? thread.message.createdAt : thread.updatedAt;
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
            <MessageCircle size={24} aria-hidden="true" />
            {empty}
          </p>
        )}
        {ordered.map((thread, index) => {
          const day = dayLabel(dateOf(thread));
          const previous = ordered[index - 1];
          const pending = Boolean(thread.labels[NEEDS_LABEL]);
          const answered =
            !pending && (thread.last.answersRequest !== undefined || thread.labels.decision);
          const replies = thread.replyCount;
          return (
            <div key={thread.id}>
              {(!previous || dayLabel(dateOf(previous)) !== day) && (
                <div className="day transcript-date">{day}</div>
              )}
              <article className={`message feed-post${thread.id === selectedId ? ' active' : ''}`}>
                <MessageFrame
                  message={thread.message}
                  time={dateOf(thread)}
                  {...(showChannel ? { where: thread.channel } : {})}
                >
                  <MessageText text={thread.message.text} />
                  <div className="message-foot">
                    <button
                      type="button"
                      className={`thread-link${pending ? ' pending-link' : ''}`}
                      data-thread-id={thread.id}
                      aria-label={`Open thread: ${thread.title}`}
                      title={replies > 0 ? `Last reply by ${thread.last.author}` : undefined}
                      aria-current={thread.id === selectedId ? 'true' : undefined}
                      onClick={() => onSelect(thread.id)}
                    >
                      {pending ? (
                        <MessageCircleQuestion size={14} />
                      ) : replies ? (
                        <Avatar name={thread.last.author} via={thread.last.via} small />
                      ) : (
                        <CornerDownRight size={14} />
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
                        <Check size={13} />
                        Answered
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
