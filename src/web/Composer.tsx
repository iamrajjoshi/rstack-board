import { ArrowUp, ListTodo } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import './composer.css';

/** Enter sends a message. Shift+Enter adds a line, including when composing a task. */
export function Composer({
  placeholder,
  taskToggle = false,
  sendLabel = 'Post message',
  hint,
  onSend,
}: {
  placeholder: string;
  taskToggle?: boolean;
  sendLabel?: string;
  hint?: string;
  onSend: (text: string, asTask: boolean) => Promise<void>;
}) {
  const [draft, setDraft] = useState('');
  const [asTask, setAsTask] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const hintId = useId();
  const inputLabel = asTask ? 'Describe a task…' : placeholder;

  const send = async () => {
    if (sending || !draft.trim()) return;
    setSending(true);
    setError('');
    try {
      await onSend(draft, asTask);
      setDraft('');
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
        {taskToggle && (
          <button
            type="button"
            className="compose-mode"
            aria-pressed={asTask}
            aria-label="Post as task"
            title="Post as a task an agent can claim"
            disabled={sending}
            onClick={() => {
              setAsTask(!asTask);
              field.current?.focus();
            }}
          >
            <ListTodo size={16} />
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
          <ArrowUp size={17} strokeWidth={2.2} />
        </button>
      </div>
      {hint && (
        <p id={hintId} className="compose-hint">
          {hint}
        </p>
      )}
    </form>
  );
}
