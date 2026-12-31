import { Inbox, PanelLeft, Plus, Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChannelSummary, Thread, ThreadSummary } from '../shared/types';
import { NEEDS_LABEL, STATE_LABEL } from '../shared/types';
import {
  fetchChannels,
  fetchHealth,
  fetchParticipants,
  fetchThread,
  fetchThreads,
  postThread,
  subscribe,
} from './api';
import { Composer } from './Composer';
import { Feed } from './Feed';
import { Requests } from './Requests';
import {
  formatRoute,
  homeChannel,
  matchesTaskTab,
  parseFilter,
  parseRoute,
  type Route,
  type View,
} from './format';
import { Sidebar } from './Sidebar';
import { Tasks } from './Tasks';
import { ThreadPane } from './ThreadPane';

const LAST_CHANNEL = 'rstack-board.last-channel';
const HEADINGS: Record<Exclude<View['kind'], 'channel'>, string> = {
  needs: 'Needs you',
  activity: 'Activity',
  tasks: 'Tasks',
};

export function App() {
  const [hash, setHash] = useState(window.location.hash);
  const [channels, setChannels] = useState<ChannelSummary[] | null>(null);
  const [filter, setFilter] = useState('');
  const [finding, setFinding] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const [draftChannel, setDraftChannel] = useState<string | null>(null);
  const draftPanel = useRef<HTMLDivElement>(null);
  const composeButton = useRef<HTMLButtonElement>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  const [list, setList] = useState<{ viewKey: string; threads: ThreadSummary[] } | null>(null);
  const [openTasks, setOpenTasks] = useState(0);
  const [thread, setThread] = useState<Thread | null>(null);
  const [person, setPerson] = useState('');
  const [participants, setParticipants] = useState<string[]>([]);
  const [live, setLive] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [revision, setRevision] = useState(0);
  const [threadRevision, setThreadRevision] = useState(0);
  const [listError, setListError] = useState('');
  const [threadError, setThreadError] = useState('');
  const returnFocus = useRef<HTMLElement | null>(null);
  const switcher = useRef<HTMLButtonElement>(null);
  const mainHeading = useRef<HTMLHeadingElement>(null);
  const home = ['', '#', '#/'].includes(hash);
  const { view, threadId } = useMemo(() => parseRoute(hash), [hash]);
  const channel = view.kind === 'channel' ? view.channel : null;
  const activityToMe = view.kind === 'activity' && !!view.mine;
  const viewKey = formatRoute({ view, threadId: null });
  const threads = list?.viewKey === viewKey ? list.threads : [];
  const activeThread = useRef(threadId);
  activeThread.current = threadId;

  useEffect(() => {
    const onHash = (event: HashChangeEvent) => {
      const oldView = parseRoute(new URL(event.oldURL).hash).view;
      const newView = parseRoute(window.location.hash).view;
      if (
        formatRoute({ view: oldView, threadId: null }) !==
        formatRoute({ view: newView, threadId: null })
      ) {
        setFilter('');
        setFinding(false);
        setDraftChannel(null);
      }
      setHash(window.location.hash);
      setNavOpen(false);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Refresh the address book after reconnecting, then learn new authors from live posts.
  useEffect(() => {
    let current = true;
    void fetchHealth()
      .then((health) => {
        if (current) setPerson(health.person);
      })
      .catch(() => {
        /* The next reconnect retries the identity lookup. */
      });
    void fetchParticipants()
      .then((handles) => {
        if (current) setParticipants((known) => [...new Set([...known, ...handles])].sort());
      })
      .catch(() => {
        /* An exact handle can still be entered manually. */
      });
    return () => {
      current = false;
    };
  }, [live]);

  useEffect(
    () =>
      subscribe((event) => {
        if (event.type === 'message.posted') {
          setParticipants((known) =>
            known.includes(event.actor) ? known : [...known, event.actor].sort(),
          );
        }
        setRevision((value) => value + 1);
        if (event.threadId === activeThread.current) {
          setThreadRevision((value) => value + 1);
        }
      }, setLive),
    [],
  );

  // Reload snapshots on reconnect. Ignore responses from earlier routes or snapshots.
  useEffect(() => {
    let current = true;
    const scope = { needs: [NEEDS_LABEL], tasks: [STATE_LABEL], activity: [], channel: [] };
    const parsed = parseFilter(filter);
    const allTasks = fetchThreads({ channel: undefined, labels: [STATE_LABEL], text: '' });
    const query =
      home || (activityToMe && !person)
        ? Promise.resolve([])
        : view.kind === 'tasks' && !filter
          ? allTasks
          : fetchThreads({
              channel: channel ?? undefined,
              labels: [...parsed.labels, ...scope[view.kind]],
              text: parsed.text,
              to: activityToMe ? person : parsed.to,
              ...(channel ? { order: 'posted' as const } : {}),
            });
    void Promise.all([fetchChannels(), query, allTasks])
      .then(([nextChannels, nextThreads, tasks]) => {
        if (!current) return;
        setListError('');
        setChannels(nextChannels);
        setList({ viewKey, threads: nextThreads });
        setOpenTasks(tasks.filter((task) => matchesTaskTab(task, 'open')).length);
      })
      .catch((error: Error) => {
        if (current) setListError(error.message);
      });
    return () => {
      current = false;
    };
  }, [activityToMe, channel, filter, home, live, person, revision, view.kind, viewKey]);

  useEffect(() => {
    if (home && channels) {
      const next = homeChannel(channels, window.localStorage.getItem(LAST_CHANNEL));
      const nextHash = formatRoute({ view: { kind: 'channel', channel: next }, threadId: null });
      window.history.replaceState(null, '', nextHash);
      setHash(nextHash);
    } else if (channel && !channel.endsWith('/')) {
      window.localStorage.setItem(LAST_CHANNEL, channel);
    }
  }, [channel, channels, home]);

  // A slower refresh must not restore an answered request after a successful submission.
  const updateThread = useCallback((next: Thread) => {
    if (activeThread.current === next.id) {
      setThread((previous) =>
        previous?.id === next.id && previous.cursor > next.cursor ? previous : next,
      );
    }
  }, []);

  useEffect(() => {
    let current = true;
    setThreadError('');
    if (threadId) {
      void fetchThread(threadId)
        .then((next) => {
          if (!current) return;
          if (next.id !== threadId) {
            // Message links can point to a reply. Keep navigation and live events on its root.
            const rootHash = formatRoute({
              view: parseRoute(window.location.hash).view,
              threadId: next.id,
            });
            window.history.replaceState(null, '', rootHash);
            setHash(rootHash);
          } else {
            updateThread(next);
          }
        })
        .catch((error: Error) => {
          if (current) setThreadError(error.message);
        });
    }
    return () => {
      current = false;
    };
  }, [threadId, live, threadRevision, updateThread]);

  const navigate = (route: Route) => {
    window.location.hash = formatRoute(route);
    setNavOpen(false);
  };
  const closeThread = useCallback(() => {
    window.location.hash = viewKey;
    requestAnimationFrame(() => {
      const target = returnFocus.current;
      (target?.isConnected ? target : mainHeading.current)?.focus({ preventScroll: true });
    });
  }, [viewKey]);
  useEffect(() => {
    if (finding) searchInput.current?.focus();
  }, [finding]);

  const dismissFind = () => {
    setFinding(false);
    setFilter('');
    requestAnimationFrame(() => findButton.current?.focus());
  };
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (
        event.key === '/' &&
        !event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !(
          event.target instanceof HTMLElement &&
          event.target.closest('input,textarea,select,[contenteditable="true"]')
        ) &&
        findButton.current?.getClientRects().length
      ) {
        event.preventDefault();
        setFinding(true);
        return;
      }
      if (event.key !== 'Escape') return;
      if (navOpen) {
        setNavOpen(false);
        switcher.current?.focus();
      } else if (finding && searchInput.current?.getClientRects().length) {
        dismissFind();
      } else if (threadId) {
        closeThread();
      }
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [closeThread, navOpen, threadId, finding]);

  const select = (id: string) => {
    returnFocus.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    navigate({ view, threadId: id });
  };
  const channelInfo = channels?.find((item) => item.channel === channel);
  const oldestNeed = channelInfo?.oldestNeed;
  const title =
    view.kind === 'channel' ? '#' + view.channel.replace(/\/$/, '') : HEADINGS[view.kind];
  const visibleThread = threadId && thread?.id === threadId ? thread : null;

  const parts = channel?.split('/').filter(Boolean) ?? [];
  const group = parts.length > 1 ? parts[0] : undefined;
  const channelName = group ? parts.slice(1).join('/') : parts[0];
  const waiting = home || !list || list.viewKey !== viewKey;
  const showRequests = !home && view.kind === 'needs';
  const writable = !!channel && !channel.endsWith('/');
  const composing = writable && draftChannel === channel;
  const toggleDraft = () => {
    setDraftChannel(composing ? null : channel);
    if (!composing)
      requestAnimationFrame(() => draftPanel.current?.querySelector('textarea')?.focus());
  };
  const recipients = participants.filter((handle) => handle !== person);
  return (
    <div className={`shell${navOpen ? ' nav-open' : ''}`}>
      <button
        type="button"
        ref={switcher}
        className="channel-switch"
        aria-label="Channels"
        aria-expanded={navOpen}
        aria-controls="board-sidebar"
        onClick={() => setNavOpen(!navOpen)}
      >
        <PanelLeft size={18} aria-hidden="true" />
      </button>
      <header className="workspace-bar">
        {navOpen && <span className="nav-caption">Channels</span>}
        <div className="view-title">
          <div className="channel-path">
            {group && (
              <button
                type="button"
                className="parent-channel"
                title={group}
                onClick={() => {
                  setFilter('');
                  setFinding(false);
                  navigate({ view: { kind: 'channel', channel: group + '/' }, threadId: null });
                }}
              >
                {group}
              </button>
            )}
            {channelInfo && (
              <span>
                {channelInfo.threads} {channelInfo.threads === 1 ? 'thread' : 'threads'}
              </span>
            )}
          </div>
          <h1 ref={mainHeading} tabIndex={-1} title={title} aria-label={home ? 'Channels' : title}>
            <span>{home ? 'Channels' : (channelName ?? title)}</span>
          </h1>
        </div>
        <div className="bar-actions">
          {channelInfo && oldestNeed && !finding && (
            <button
              type="button"
              className="channel-jump"
              aria-label={`${channelInfo.needs} to answer`}
              title="Open the oldest unanswered request"
              onClick={() => select(oldestNeed)}
            >
              <Inbox size={15} aria-hidden="true" /> {channelInfo.needs}
              <span> to answer</span>
            </button>
          )}
          {finding ? (
            <div className="find-input">
              <Search size={15} aria-hidden="true" />
              <input
                ref={searchInput}
                value={filter}
                aria-label="Filter threads"
                placeholder={activityToMe ? 'Text or key=value' : 'Text, to:handle, key=value'}
                onChange={(event) => setFilter(event.target.value)}
              />
              <button
                type="button"
                aria-label="Close filter"
                title="Close filter"
                onClick={dismissFind}
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              ref={findButton}
              className="find"
              onClick={() => setFinding(true)}
              aria-label={channel ? 'Find in channel' : 'Find in view'}
            >
              <Search size={15} aria-hidden="true" />
              <span>{channel ? 'Find in channel' : 'Find in view'}</span>
              <kbd aria-hidden="true">/</kbd>
            </button>
          )}
          {writable && !finding && (
            <button
              type="button"
              ref={composeButton}
              className="new-thread"
              onClick={toggleDraft}
              aria-expanded={composing}
              aria-controls="channel-draft"
              aria-label={composing ? 'Hide draft' : 'New thread'}
              title={composing ? 'Hide draft' : 'New thread'}
            >
              {composing ? <X size={16} /> : <Plus size={16} />}
              <span>{composing ? 'Hide draft' : 'New thread'}</span>
            </button>
          )}
          {!live && (
            <span className="connection" role="status">
              Connecting…
            </span>
          )}
        </div>
      </header>
      <Sidebar
        channels={channels ?? []}
        view={view}
        person={person}
        openTasks={openTasks}
        onNavigate={(next) => {
          setFilter('');
          setFinding(false);
          navigate({ view: next, threadId: null });
        }}
      />
      <main className="main">
        {(listError || (threadId && threadError)) && (
          <div className="main-error" role="alert">
            {listError || threadError}{' '}
            <button
              type="button"
              onClick={() => {
                setRevision((n) => n + 1);
                setThreadRevision((n) => n + 1);
              }}
            >
              Retry
            </button>
          </div>
        )}
        {writable && (
          <div id="channel-draft" ref={draftPanel} hidden={!composing} className="channel-draft">
            <Composer
              key={channel}
              placeholder={`Start a thread in #${channel}…`}
              participants={recipients}
              taskToggle
              onSend={async (text, asTask, to) => {
                const source = window.location.hash;
                await postThread(channel, text, asTask ? { [STATE_LABEL]: 'ready' } : {}, to);
                setDraftChannel((current) => (current === channel ? null : current));
                if (window.location.hash === source)
                  requestAnimationFrame(() => composeButton.current?.focus());
              }}
            />
          </div>
        )}
        {view.kind === 'activity' && (
          <nav className="activity-scope" aria-label="Activity filter">
            {[false, true].map((mine) => (
              <button
                key={String(mine)}
                type="button"
                aria-pressed={mine === activityToMe}
                onClick={() => {
                  setFilter('');
                  setFinding(false);
                  navigate({ view: { kind: 'activity', mine }, threadId: null });
                }}
              >
                {mine ? 'To me' : 'All activity'}
              </button>
            ))}
          </nav>
        )}
        {waiting ? (
          <p className="view-empty" role="status">
            Loading conversation…
          </p>
        ) : showRequests ? (
          <Requests threads={threads} selectedId={threadId} filtered={!!filter} onSelect={select} />
        ) : view.kind === 'tasks' ? (
          <Tasks threads={threads} selectedId={threadId} onSelect={select} />
        ) : (
          <Feed
            key={viewKey}
            threads={threads}
            channelOrder={view.kind === 'channel'}
            showChannel={!channel || channel.endsWith('/')}
            selectedId={threadId}
            empty={
              filter
                ? 'No threads match this filter.'
                : activityToMe
                  ? 'No messages addressed to you.'
                  : channel && !channel.endsWith('/')
                    ? 'Start the first thread in this channel.'
                    : 'No threads yet.'
            }
            onSelect={select}
          />
        )}
      </main>
      {visibleThread && (
        <ThreadPane
          key={visibleThread.id}
          thread={visibleThread}
          person={person}
          participants={recipients}
          backLabel={title}
          onChange={updateThread}
          onClose={closeThread}
        />
      )}
    </div>
  );
}
