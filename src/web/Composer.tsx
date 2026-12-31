import { AtSign, Check, ChevronDown, ListTodo, SendHorizontal, UsersRound } from 'lucide-react';
import { type Ref, useId, useImperativeHandle, useRef, useState } from 'react';
import './composer.css';

function focusInput(input: HTMLInputElement | null) {
  input?.focus();
}

/** Address a public post to one handle, including a session that hasn't posted yet. */
function Audience({
  value,
  participants,
  onChange,
}: {
  value: string;
  participants: string[];
  onChange: (handle: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const handle = query.trim();
  const matches = participants.filter((name) => name.toLowerCase().includes(handle.toLowerCase()));
  if (handle && matches.includes(handle)) {
    matches.splice(matches.indexOf(handle), 1);
    matches.unshift(handle);
  }
  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <div
      className="audience"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(e) => {
        if (open && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        ref={trigger}
        className="audience-trigger"
        type="button"
        aria-expanded={open}
        aria-label={
          value ? `Addressed to ${value}. Change recipient` : 'Address message to a participant'
        }
        title={
          value ? `Addressed to ${value}, visible in channel` : 'Choose who this message is for'
        }
        onClick={() => {
          setQuery('');
          setOpen(!open);
        }}
      >
        {value ? <AtSign size={14} /> : <UsersRound size={15} />}
        <span>{value || 'Everyone'}</span>
        <ChevronDown size={12} />
      </button>
      {open && (
        <div className="audience-picker">
          <label htmlFor={id}>Address message to</label>
          <input
            ref={focusInput}
            id={id}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="Find or enter a handle"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                choose(handle ? (matches[0] ?? handle) : '');
              }
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.currentTarget.parentElement?.querySelector('button')?.focus();
              }
            }}
          />
          <div className="audience-options">
            {!handle && (
              <button type="button" onClick={() => choose('')}>
                <UsersRound size={14} />
                <span>Everyone in channel</span>
                {!value && <Check size={14} />}
              </button>
            )}
            {matches.map((name) => (
              <button type="button" key={name} onClick={() => choose(name)}>
                <AtSign size={14} />
                <span>{name}</span>
                {value === name && <Check size={14} />}
              </button>
            ))}
            {handle && !participants.includes(handle) && (
              <button type="button" onClick={() => choose(handle)}>
                <AtSign size={14} />
                <span>Use {handle}</span>
              </button>
            )}
          </div>
          <p>Everyone in the channel can read this message.</p>
        </div>
      )}
    </div>
  );
}

export function Composer({
  addressRef,
  placeholder,
  participants,
  taskToggle = false,
  sendLabel = 'Post message',
  hint,
  onSend,
}: {
  addressRef?: Ref<{ address: (handle: string) => void }>;
  placeholder: string;
  participants: string[];
  taskToggle?: boolean;
  sendLabel?: string;
  hint?: string;
  onSend: (text: string, asTask: boolean, to?: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState('');
  const [to, setTo] = useState('');
  const [asTask, setAsTask] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(
    addressRef,
    () => ({
      address(handle) {
        setTo(handle);
        field.current?.focus();
      },
    }),
    [],
  );
  const hintId = useId();
  const inputLabel = asTask ? 'Describe a task…' : placeholder;
  const send = async () => {
    if (sending || !draft.trim()) return;
    setSending(true);
    setError('');
    try {
      await onSend(draft, asTask, to || undefined);
      setDraft('');
      setTo('');
      field.current?.focus({ preventScroll: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSending(false);
    }
  };

  return (
    <form
      className="composer"
      aria-label={sendLabel}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {error && (
        <p className="composer-error" role="alert">
          {error}
        </p>
      )}
      <div className="compose-field">
        <textarea
          ref={field}
          rows={1}
          aria-label={inputLabel}
          aria-describedby={hint ? hintId : undefined}
          value={draft}
          readOnly={sending}
          placeholder={inputLabel}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229
            ) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <fieldset className="compose-tools" disabled={sending}>
          <Audience value={to} participants={participants} onChange={setTo} />
          {taskToggle && (
            <button
              type="button"
              className="compose-mode"
              aria-pressed={asTask}
              aria-label="Post as task"
              title="Post as a task an agent can claim"
              onClick={() => {
                setAsTask(!asTask);
                field.current?.focus();
              }}
            >
              <ListTodo size={15} />
              <span>Task</span>
            </button>
          )}
          <button
            type="submit"
            className="send"
            aria-label={asTask ? 'Post task' : sendLabel}
            title={asTask ? 'Post task (Enter)' : `${sendLabel} (Enter)`}
            disabled={!draft.trim() || sending}
          >
            <SendHorizontal aria-hidden="true" size={16} strokeWidth={1.8} />
          </button>
        </fieldset>
      </div>
      {hint && (
        <p id={hintId} className="compose-hint">
          {hint}
        </p>
      )}
    </form>
  );
}
