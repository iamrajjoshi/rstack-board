import { ChevronDown, ListChecks } from 'lucide-react';
import { useState } from 'react';
import { OWNER_LABEL, STATE_LABEL, type ThreadSummary } from '../shared/types';
import { matchesTaskTab, subjectLine, taskTabs, timeAgo } from './format';
import { StateMark } from './marks';
import './tasks.css';

export function Tasks({
  threads,
  selectedId,
  onSelect,
}: {
  threads: ThreadSummary[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const [scope, setScope] = useState<'open' | 'all'>('open');
  const [stateFilter, setStateFilter] = useState('');
  const open = threads.filter((thread) => matchesTaskTab(thread, 'open'));
  const scoped = scope === 'open' ? open : threads;
  const states = taskTabs(scoped).slice(1, -1);
  const state = states.includes(stateFilter) ? stateFilter : '';
  const rows = scoped
    .filter((thread) => !state || thread.labels[STATE_LABEL] === state)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <section className="task-index" aria-label="Task index">
      <div className="task-toolbar">
        <div className="task-scopes" role="group" aria-label="Task scope">
          {(['open', 'all'] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={scope === s}
              onClick={() => {
                setScope(s);
                setStateFilter('');
              }}
            >
              {s === 'open' ? 'Open' : 'All'}{' '}
              <span>{s === 'open' ? open.length : threads.length}</span>
            </button>
          ))}
        </div>
        <label className="task-filter">
          <select
            aria-label="Filter tasks by state"
            value={state}
            onChange={(event) => setStateFilter(event.target.value)}
          >
            <option value="">All states</option>
            {states.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <ChevronDown size={13} aria-hidden="true" />
        </label>
      </div>
      {rows.length ? (
        <div className="task-table">
          <div className="task-column-labels" aria-hidden="true">
            <span>Task</span>
            <span>Owner</span>
            <span>State</span>
            <span>Updated</span>
          </div>
          {rows.map((thread) => (
            <button
              type="button"
              key={thread.id}
              className="task-row"
              aria-current={thread.id === selectedId ? 'true' : undefined}
              onClick={() => onSelect(thread.id)}
            >
              <span className="task-subject">
                <strong>{subjectLine(thread.message) || thread.title}</strong>
                <span className="task-context">
                  <span>#{thread.channel}</span>

                  {thread.labels.pr && <span>PR #{thread.labels.pr}</span>}
                </span>
              </span>
              <span className="task-owner" title={thread.labels[OWNER_LABEL] ?? 'Unassigned'}>
                {thread.labels[OWNER_LABEL] || <span aria-label="Unassigned">—</span>}
              </span>
              <span className="task-status">
                <StateMark labels={thread.labels} />
              </span>
              <time dateTime={thread.updatedAt} title={new Date(thread.updatedAt).toLocaleString()}>
                {timeAgo(thread.updatedAt)}
              </time>
            </button>
          ))}
        </div>
      ) : (
        <div className="tasks-empty">
          <ListChecks size={24} strokeWidth={1.4} aria-hidden="true" />
          <p>
            {state
              ? 'No tasks in this state.'
              : scope === 'open'
                ? 'No open tasks.'
                : 'No tasks yet.'}
          </p>
        </div>
      )}
    </section>
  );
}
