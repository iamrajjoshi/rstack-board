import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CheckCheck,
  Copy,
  MessageCircleQuestion,
  Reply,
  Ellipsis,
} from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { type Labels, NEEDS_LABEL, type Thread, type ThreadRequest } from '../shared/types';
import { answerRequest, changeLabels, postReply } from './api';
import { Composer } from './Composer';
import { messageBody, rstackCodeThread, subjectLine } from './format';
import { Chips, TaskLine } from './marks';
import { MessageFrame, MessageText } from './MessageView';
import './thread.css';

const DEFAULT_CHOICES = new Map<string, string[]>([
  ['approval', ['Approved']],
  ['confirmation', ['Confirmed']],
  ['action', ['Completed']],
]);

/** Lift a standalone, plain-text opening line into the subject without flattening Markdown. */
function openingBody(text: string, subject: string): string {
  const [line = '', ...rest] = text.split('\n');
  const heading = /^#{1,6} +(.+?)\s*$/.exec(line);
  const bold = /^\*\*(.+)\*\*\s*$/.exec(line);
  const candidate = heading?.[1] ?? bold?.[1] ?? line.trimEnd();
  const isStandalone = heading || !rest.length || !rest[0]?.trim();
  if (
    isStandalone &&
    candidate === subject &&
    !/^(?:\s|[-+>]\s|[0-9]+[.)]\s)/.test(candidate) &&
    !/[<>[\]*_`~&]|https?:\/\//.test(candidate)
  ) {
    return rest.join('\n').replace(/^(?:[^\S\n]*\n)+/, '');
  }
  return text;
}

function RequestAnswer({
  request,
  onAnswer,
}: {
  request: ThreadRequest;
  onAnswer: (text: string) => Promise<void>;
}) {
  const choices = request.choices.length
    ? request.choices
    : (DEFAULT_CHOICES.get(request.kind) ?? []);
  const group = useId();
  const [selected, setSelected] = useState<number | 'custom' | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const written = choices.length === 0 || selected === 'custom';
  const answer = written ? draft.trim() : typeof selected === 'number' && choices[selected];

  const submit = async () => {
    if (!answer || sending) {
      return;
    }
    setSending(true);
    setError('');
    try {
      await onAnswer(answer);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      className="request-answer"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={sending}>
        <legend>
          <MessageCircleQuestion aria-hidden="true" size={14} /> Your answer
        </legend>
        {choices.map((choice, index) => (
          <label className="answer-option" key={choice}>
            <input
              type="radio"
              name={group}
              checked={selected === index}
              onChange={() => setSelected(index)}
            />
            {choice}
          </label>
        ))}
        {choices.length > 0 && (
          <label className="answer-option">
            <input
              type="radio"
              name={group}
              checked={selected === 'custom'}
              onChange={() => setSelected('custom')}
            />
            Write an answer
          </label>
        )}
        {written && (
          <textarea
            aria-label="Your answer"
            placeholder="Your answer…"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
        )}
        <button className="answer-submit" type="submit" disabled={!answer || sending}>
          Submit answer <Check size={14} aria-hidden="true" />
        </button>
      </fieldset>
      {error && (
        <p role="alert" className="thread-error">
          {error}
        </p>
      )}
    </form>
  );
}

export function ThreadPane({
  thread,
  person,
  participants,
  backLabel,
  onChange,
  onClose,
}: {
  thread: Thread;
  person: string;
  participants: string[];
  backLabel: string;
  onChange: (thread: Thread) => void;
  onClose: () => void;
}) {
  const [showTools, setShowTools] = useState(false);
  const toolsId = useId();
  const toolsButton = useRef<HTMLButtonElement>(null);
  const [newLabel, setNewLabel] = useState('');
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const [questionOffscreen, setQuestionOffscreen] = useState(false);
  const discussion = useRef<HTMLDivElement>(null);
  const question = useRef<HTMLElement>(null);
  const atEnd = useRef(false);
  const replyCount = thread.replies.length;
  const addressRef = useRef<{ address: (handle: string) => void }>(null);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [thread.id]);

  // A worker may ask several check-ins into a session. Land on the actual question.
  useEffect(() => {
    const source = question.current;
    if (!source || !thread.request) return undefined;
    source.scrollIntoView({ block: 'start' });
    const visibility = new IntersectionObserver(
      ([entry]) => {
        if (entry) setQuestionOffscreen(!entry.isIntersecting);
      },
      { root: discussion.current },
    );
    visibility.observe(source);
    return () => visibility.disconnect();
  }, [thread.request?.id]);

  // Follow incoming replies only when the reader is already at the end.
  useEffect(() => {
    const feed = discussion.current;
    if (feed && atEnd.current) {
      feed.scrollTop = feed.scrollHeight;
    }
  }, [replyCount]);

  const label = async (set: Labels, unset: string[] = []) => {
    try {
      const editsRequest = NEEDS_LABEL in set || unset.includes(NEEDS_LABEL);
      onChange(
        await changeLabels(thread.id, set, unset, editsRequest ? thread.request?.id : undefined),
      );
      setError('');
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      return false;
    }
  };
  const addLabel = async () => {
    const index = newLabel.indexOf('=');
    if (index <= 0) {
      setError('Use key=value to add a label.');
      return;
    }
    if (await label({ [newLabel.slice(0, index).trim()]: newLabel.slice(index + 1).trim() })) {
      setNewLabel('');
    }
  };

  const origin = rstackCodeThread(thread.labels);
  const subject = subjectLine(thread.message) || thread.title;
  const promotedSubject = subject.length <= 180;
  const opening = promotedSubject
    ? openingBody(messageBody(thread.message), subject)
    : messageBody(thread.message);
  const held = thread.labels.hold !== undefined;
  const request = thread.request;
  const answerForm = request && (
    <RequestAnswer
      key={request.id}
      request={request}
      onAnswer={async (answer) => {
        const updated = await answerRequest(thread.id, request.id, answer);
        atEnd.current = true;
        onChange(updated);
      }}
    />
  );

  return (
    <aside
      className="pane"
      aria-label="Thread"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && showTools) {
          event.preventDefault();
          setShowTools(false);
          toolsButton.current?.focus();
        }
      }}
    >
      <header className="thread-header">
        <button
          type="button"
          className="thread-icon thread-back"
          onClick={onClose}
          aria-label={`Back to ${backLabel}`}
          title={`Back to ${backLabel} (Esc)`}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>{backLabel}</span>
        </button>
        <div className="thread-utilities">
          {request && questionOffscreen && (
            <button
              type="button"
              className="thread-session"
              onClick={() => {
                question.current?.scrollIntoView({ block: 'start' });
                question.current?.focus({ preventScroll: true });
              }}
            >
              Go to request
            </button>
          )}
          {origin?.link && (
            <a
              className="thread-session"
              href={origin.link}
              title="Open source session in rstack code"
            >
              Session <ArrowUpRight size={13} />
            </a>
          )}
          {origin && !origin.link && (
            <button
              type="button"
              className="thread-icon"
              title={`Copy session ID ${origin.id}`}
              aria-label="Copy session ID"
              onClick={() => void navigator.clipboard?.writeText(origin.id)}
            >
              <Copy size={15} />
            </button>
          )}
          <button
            type="button"
            className="thread-icon"
            ref={toolsButton}
            aria-label="Thread controls"
            title="Thread controls"
            aria-expanded={showTools}
            aria-controls={toolsId}
            onClick={() => setShowTools(!showTools)}
          >
            <Ellipsis size={20} />
          </button>
        </div>
      </header>
      {showTools && (
        <section id={toolsId} aria-label="Thread controls" className="thread-tools">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void addLabel();
            }}
          >
            <label>
              Labels
              <input
                value={newLabel}
                placeholder="key=value"
                aria-label="Add a label"
                onChange={(event) => setNewLabel(event.target.value)}
              />
            </label>
            <button type="submit" disabled={!newLabel.trim()}>
              Add
            </button>
          </form>
          <Chips labels={thread.labels} onRemove={(key) => void label({}, [key])} />
          <div className="thread-tool-actions">
            <button
              type="button"
              onClick={() => void (held ? label({}, ['hold']) : label({ hold: person }))}
            >
              {held ? 'Release hold' : 'Hold thread'}
            </button>
            {request && (
              <button type="button" onClick={() => void label({}, [NEEDS_LABEL])}>
                Resolve without answer
              </button>
            )}
          </div>
          {error && (
            <p className="thread-error" role="alert">
              {error}
            </p>
          )}
        </section>
      )}
      <div
        className="thread-discussion"
        ref={discussion}
        onScroll={(event) => {
          const feed = event.currentTarget;
          atEnd.current = feed.scrollHeight - feed.clientHeight - feed.scrollTop < 32;
        }}
      >
        {[thread.message, ...thread.replies].map((message, index) => (
          <div key={message.id} className="discussion-entry">
            {index === 1 && (
              <div className="thread-replies">
                {replyCount} {replyCount === 1 ? 'reply' : 'replies'}
              </div>
            )}
            <article
              className={`message thread-message${index === 0 ? ' thread-opening' : ''}`}
              ref={request?.question.id === message.id ? question : undefined}
              tabIndex={-1}
            >
              {index === 0 && (
                <h2 ref={heading} className="thread-subject" tabIndex={-1}>
                  {promotedSubject ? subject : subject.slice(0, 177).trimEnd() + '…'}
                </h2>
              )}
              <MessageFrame
                message={message}
                {...(index === 0 && backLabel !== '#' + thread.channel
                  ? { where: thread.channel }
                  : {})}
                action={
                  message.author !== person && (
                    <button
                      type="button"
                      className="peer-reply"
                      aria-label={`Reply to ${message.author}`}
                      title={`Reply to ${message.author}`}
                      onClick={() => addressRef.current?.address(message.author)}
                    >
                      <Reply aria-hidden="true" size={14} />
                    </button>
                  )
                }
              >
                {index === 0 ? (
                  opening && <MessageText text={opening} />
                ) : (
                  <MessageText text={messageBody(message)} />
                )}
                {message.answersRequest !== undefined && (
                  <span className="thread-answer-mark">
                    <CheckCheck size={13} /> Answer submitted
                  </span>
                )}
                {index === 0 && <TaskLine labels={thread.labels} />}
                {request?.question.id === message.id && answerForm}
              </MessageFrame>
            </article>
          </div>
        ))}
      </div>
      <Composer
        placeholder="Reply in thread…"
        sendLabel="Send reply"
        participants={participants}
        addressRef={addressRef}
        {...(request ? { hint: 'Replies keep this request open.' } : {})}
        onSend={async (text, _asTask, to) => {
          const updated = await postReply(thread.id, text, to);
          atEnd.current = true;
          onChange(updated);
        }}
      />
    </aside>
  );
}
