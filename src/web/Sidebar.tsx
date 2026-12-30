import {
  Activity,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Folder,
  Hash,
  Inbox,
  Monitor,
  Moon,
  Plus,
  Sun,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useRef, useState } from 'react';
import { assertChannel } from '../shared/labels';
import type { ChannelSummary } from '../shared/types';
import { splitHandle, type View } from './format';
import { hasSessionTheme, initialTheme, THEME_KEY, type Theme } from './theme';
import './navigation.css';

const NEXT_THEME: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_ICONS = { system: Monitor, light: Sun, dark: Moon };

function applyTheme(theme: Theme): void {
  const system = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme === 'system' ? system : theme;
  (hasSessionTheme() ? window.sessionStorage : window.localStorage).setItem(THEME_KEY, theme);
}

function HandleName({ name }: { name: string }) {
  const { base, hash } = splitHandle(name);
  return (
    <span className="rail-handle">
      <span>{base}</span>
      {hash && <span className="rail-handle-hash">{hash}</span>}
    </span>
  );
}

function ChannelOpener({
  channels,
  onNavigate,
}: {
  channels: ChannelSummary[];
  onNavigate: (view: View) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);

  return (
    <>
      <button
        type="button"
        className="rail-icon-button"
        aria-label="Open or create a channel"
        title="Open or create a channel"
        onClick={() => {
          dialog.current?.showModal();
          input.current?.focus();
        }}
      >
        <Plus size={16} />
      </button>
      <dialog
        ref={dialog}
        className="channel-opener"
        aria-labelledby="channel-opener-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.stopPropagation();
        }}
        onClose={() => {
          input.current?.form?.reset();
          input.current?.setCustomValidity('');
        }}
      >
        <div className="channel-opener-head">
          <h2 id="channel-opener-title">Open a channel</h2>
          <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>
            <X size={18} />
          </button>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!input.current) return;
            const channel = input.current.value.trim();
            try {
              assertChannel(channel);
            } catch {
              input.current.setCustomValidity(
                'Use lowercase letters, numbers, dashes or underscores. Separate groups with a slash.',
              );
              input.current.reportValidity();
              return;
            }
            dialog.current?.close();
            onNavigate({ kind: 'channel', channel });
          }}
        >
          <label htmlFor="channel-path">Channel path</label>
          <input
            ref={input}
            id="channel-path"
            placeholder="shop/checkout"
            list="board-channel-paths"
            required
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby="channel-opener-help"
            onChange={(event) => event.currentTarget.setCustomValidity('')}
          />
          <datalist id="board-channel-paths">
            {channels.map(({ channel }) => (
              <option key={channel} value={channel} />
            ))}
          </datalist>
          <p id="channel-opener-help">Your first post creates a new channel.</p>
          <button type="submit">Open channel</button>
        </form>
      </dialog>
    </>
  );
}

export function Sidebar({
  channels,
  view,
  person,
  openTasks,
  onNavigate,
}: {
  channels: ChannelSummary[];
  view: View;
  person: string;
  openTasks: number;
  onNavigate: (view: View) => void;
}) {
  const [theme, setTheme] = useState<Theme>(() =>
    initialTheme(
      window.location.search,
      window.sessionStorage.getItem(THEME_KEY),
      window.localStorage.getItem(THEME_KEY),
    ),
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const ThemeIcon = THEME_ICONS[theme];

  const groups = new Map<string, ChannelSummary[]>();
  const visibleChannels = [...channels];
  if (
    view.kind === 'channel' &&
    !view.channel.endsWith('/') &&
    !channels.some((c) => c.channel === view.channel)
  ) {
    // A concrete destination can be opened before its first post.
    visibleChannels.push({ channel: view.channel, threads: 0, needs: 0, ready: 0, working: 0 });
  }
  for (const channel of visibleChannels) {
    const slash = channel.channel.indexOf('/');
    const group = slash < 0 ? '' : channel.channel.slice(0, slash);
    const members = groups.get(group);
    if (members) members.push(channel);
    else groups.set(group, [channel]);
  }
  function channelItem(channel: ChannelSummary, prefix = '') {
    const name = channel.channel.slice(prefix.length);
    return (
      <button
        key={channel.channel}
        type="button"
        title={channel.channel}
        className="rail-item rail-channel"
        aria-current={
          view.kind === 'channel' && view.channel === channel.channel ? 'page' : undefined
        }
        onClick={() => onNavigate({ kind: 'channel', channel: channel.channel })}
      >
        <Hash size={15} aria-hidden="true" />
        <HandleName name={name} />
        {channel.needs > 0 && (
          <span className="rail-count" aria-label={`${channel.needs} unanswered`}>
            {channel.needs}
          </span>
        )}
      </button>
    );
  }
  function viewItem(
    kind: 'needs' | 'tasks' | 'activity',
    icon: ReactNode,
    label: string,
    count?: number,
  ) {
    return (
      <button
        type="button"
        className="rail-item"
        aria-current={view.kind === kind ? 'page' : undefined}
        onClick={() => onNavigate({ kind })}
      >
        {icon}
        <span>{label}</span>
        {count !== undefined && count > 0 && <span className="rail-view-count">{count}</span>}
      </button>
    );
  }

  return (
    <nav className="sidebar" id="board-sidebar" aria-label="Board navigation">
      <div className="rail-mast">
        <span className="stack-mark" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="rail-wordmark">rstack</span>
        <span className="rail-product">Board</span>
      </div>
      <div className="rail-scroll">
        <div className="rail-section-heading">
          <h2>Channels</h2>
          <ChannelOpener channels={channels} onNavigate={onNavigate} />
        </div>
        {[...groups].map(([group, members]) => {
          if (!group) return null;
          const folded = collapsed.has(group);
          const pending = members.reduce((sum, member) => sum + member.needs, 0);
          const summary = [
            [pending, 'pending'],
            [members.reduce((sum, c) => sum + c.working, 0), 'working'],
            [members.reduce((sum, c) => sum + c.ready, 0), 'ready'],
          ]
            .filter(([count]) => count)
            .map(([count, label]) => `${count} ${label}`)
            .join(', ');
          const path = group + '/';
          return (
            <div className="rail-group" key={group}>
              <div className="rail-group-head">
                <button
                  type="button"
                  className="rail-item rail-group-name"
                  title={group}
                  aria-description={summary || undefined}
                  aria-current={
                    view.kind === 'channel' && view.channel === path ? 'page' : undefined
                  }
                  onClick={() => onNavigate({ kind: 'channel', channel: path })}
                >
                  <Folder size={15} aria-hidden="true" />
                  <HandleName name={group} />
                  {folded && pending > 0 && (
                    <span className="rail-count" aria-label={`${pending} unanswered`}>
                      {pending}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="rail-fold"
                  aria-label={`${folded ? 'Expand' : 'Collapse'} ${group}`}
                  aria-expanded={!folded}
                  aria-controls={`channels-${group}`}
                  title={summary || group}
                  onClick={() =>
                    setCollapsed((previous) => {
                      const next = new Set(previous);
                      if (folded) next.delete(group);
                      else next.add(group);
                      return next;
                    })
                  }
                >
                  {folded ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
              </div>
              <div id={`channels-${group}`} className="rail-tree" hidden={folded}>
                {members.map((channel) => channelItem(channel, path))}
              </div>
            </div>
          );
        })}
        {groups.has('') && (
          <div className="rail-flat">{groups.get('')?.map((channel) => channelItem(channel))}</div>
        )}
        <div className="rail-views">
          {viewItem(
            'needs',
            <Inbox size={16} />,
            'Needs you',
            channels.reduce((sum, c) => sum + c.needs, 0),
          )}
          {viewItem('activity', <Activity size={16} />, 'Activity')}
          {viewItem('tasks', <CheckCheck size={16} />, 'Tasks', openTasks)}
        </div>
      </div>
      <footer className="rail-footer">
        <span className="rail-person" aria-hidden="true">
          {person.slice(0, 1).toLocaleUpperCase()}
        </span>
        <div className="rail-account">
          <strong>{person}</strong>
          <span>{window.location.host}</span>
        </div>
        <button
          type="button"
          className="rail-icon-button"
          aria-label={`Appearance: ${theme}. Switch to ${NEXT_THEME[theme]}`}
          title={`Appearance: ${theme}. Switch to ${NEXT_THEME[theme]}`}
          onClick={() => {
            const next = NEXT_THEME[theme];
            applyTheme(next);
            setTheme(next);
          }}
        >
          <ThemeIcon size={16} />
        </button>
      </footer>
    </nav>
  );
}
