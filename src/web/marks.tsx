import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleEllipsis,
  CirclePause,
  CircleX,
  GitMerge,
  type LucideIcon,
  X,
} from 'lucide-react';
import { type Labels, NEEDS_LABEL, OWNER_LABEL, STATE_LABEL, type Via } from '../shared/types';

type Tone = 'working' | 'ready' | 'done' | 'blocked' | 'failed' | 'idle';

// Unknown states get the plain circle.
const STATE_MARKS: Record<string, { icon: LucideIcon; tone: Tone }> = {
  draft: { icon: CircleDashed, tone: 'idle' },
  ready: { icon: Circle, tone: 'ready' },
  claimed: { icon: CircleDot, tone: 'working' },
  work: { icon: CircleDot, tone: 'working' },
  working: { icon: CircleDot, tone: 'working' },
  review: { icon: CircleEllipsis, tone: 'working' },
  blocked: { icon: CirclePause, tone: 'blocked' },
  parked: { icon: CirclePause, tone: 'idle' },
  idle: { icon: CirclePause, tone: 'idle' },
  done: { icon: CircleCheck, tone: 'done' },
  merged: { icon: GitMerge, tone: 'done' },
  failed: { icon: CircleX, tone: 'failed' },
};

/** A thread's state as an icon and its name; nothing when the thread has no state. */
export function StateMark({ labels }: { labels: Labels }) {
  const state = labels[STATE_LABEL];
  if (!state) {
    return null;
  }
  const { icon: Icon, tone } = STATE_MARKS[state] ?? { icon: Circle, tone: 'idle' as const };
  return (
    <span className={`state tone-${tone}`}>
      <Icon size={13} />
      {state}
    </span>
  );
}

/** The line under a message that makes it a task: its state, then who holds it. */
export function TaskLine({ labels }: { labels: Labels }) {
  if (!labels[STATE_LABEL]) {
    return null;
  }
  return (
    <div className="task-line">
      <StateMark labels={labels} />
      {labels[OWNER_LABEL] && <span>· {labels[OWNER_LABEL]}</span>}
    </div>
  );
}

// The task line already shows these.
const TASK_LINE_LABELS = new Set([STATE_LABEL, OWNER_LABEL]);

/** Labels as `key=value` pills. `onRemove` shows every label, each with a remove button. */
export function Chips({ labels, onRemove }: { labels: Labels; onRemove?: (key: string) => void }) {
  const entries = Object.entries(labels).filter(([key]) => onRemove || !TASK_LINE_LABELS.has(key));
  if (entries.length === 0) {
    return null;
  }
  return (
    <span className="chips">
      {entries.map(([key, value]) => (
        <span key={key} className={`chip${key === NEEDS_LABEL || key === 'hold' ? ` ${key}` : ''}`}>
          {key}={value}
          {onRemove && (
            <button type="button" title={`remove ${key}`} onClick={() => onRemove(key)}>
              <X size={10} />
            </button>
          )}
        </span>
      ))}
    </span>
  );
}

/** Each CLI handle has a stable, mirrored five-pixel signature. The web author uses initials. */
export function Avatar({
  name,
  via = 'cli',
  small = false,
}: {
  name: string;
  via?: Via;
  small?: boolean;
}) {
  let seed = 5381;
  for (const symbol of name) {
    seed = (Math.imul(seed, 33) ^ symbol.charCodeAt(0)) >>> 0;
  }
  const className = `avatar avatar-${via} ink-${seed % 6}${small ? ' avatar-small' : ''}`;
  if (via === 'web') {
    const names = name.trim().split(/[\s._/-]+/u);
    const initials = names
      .slice(0, 2)
      .map((word) => word.charAt(0))
      .join('')
      .toUpperCase();
    return (
      <span className={className} aria-hidden="true">
        {initials}
      </span>
    );
  }
  const pixels: number[] = [];
  for (let y = 0; y < 5; y++) {
    const row = (seed >>> (y * 3)) & 7;
    for (let x = 0; x < 5; x++) {
      if ((row || 2) & (1 << Math.min(x, 4 - x))) {
        pixels.push(y * 5 + x);
      }
    }
  }
  return (
    <span className={className} aria-hidden="true">
      <span className="weave">
        {pixels.map((cell) => (
          <i key={cell} style={{ gridColumn: (cell % 5) + 1, gridRow: Math.floor(cell / 5) + 1 }} />
        ))}
      </span>
    </span>
  );
}
