import type { ThreadSummary } from '../shared/types';
import { subjectLine, timeAgo } from './format';
import './tasks.css';

/** Requests from every channel, ordered by the request's position in the board event log. */
export function Requests({
  threads,
  selectedId,
  filtered,
  onSelect,
}: {
  threads: ThreadSummary[];
  selectedId: string | null;
  filtered: boolean;
  onSelect: (id: string) => void;
}) {
  const rows = threads.toSorted((a, b) => (a.request?.id ?? 0) - (b.request?.id ?? 0));
  return (
    <div className="requests">
      {rows.length === 0 ? (
        <p className="view-empty">
          {filtered ? 'No requests match this filter.' : 'No requests waiting for you.'}
        </p>
      ) : (
        <div className="request-list">
          <div className="request-columns" aria-hidden="true">
            <span>Question</span>
            <span>Asked by</span>
            <span>Waiting</span>
          </div>
          {rows.map((thread) => {
            const question = thread.request?.question ?? thread.message;
            return (
              <button
                type="button"
                className="request-row"
                aria-current={thread.id === selectedId ? 'true' : undefined}
                key={thread.id}
                onClick={() => onSelect(thread.id)}
              >
                <span className="request-subject">
                  <strong>{subjectLine(question) || thread.title}</strong>
                  <span className="request-context">#{thread.channel}</span>
                </span>
                <span className="request-author">
                  <span className="row-prefix">Asked by </span>
                  {question.author}
                </span>
                <time
                  dateTime={question.createdAt}
                  title={new Date(question.createdAt).toLocaleString()}
                >
                  {timeAgo(question.createdAt)}
                </time>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
