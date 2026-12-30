import { ArrowUpRight } from 'lucide-react';
import type { ThreadSummary } from '../shared/types';
import { oneLine } from './format';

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
          {rows.map((thread) => {
            const question = thread.request?.question ?? thread.message;
            const prompt =
              question.text.replace(`**${question.author}**\n\n`, '').split('\n')[0] ||
              thread.title;
            return (
              <button
                type="button"
                className={`request-row${thread.id === selectedId ? ' active' : ''}`}
                key={thread.id}
                onClick={() => onSelect(thread.id)}
              >
                <span>
                  <span className="request-context">
                    #{thread.channel} · {question.author}
                  </span>
                  <strong>{oneLine(prompt)}</strong>
                </span>
                <span className="request-action">
                  Open thread <ArrowUpRight size={14} />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
