import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite';
import { ulid } from 'ulid';
import { BoardError } from './errors';
import { parseJson } from './json';
import {
  assertChannel,
  assertLabelKey,
  type LabelFilter,
  matchesLabelFilters,
  parseLabelFilter,
} from './labels';
import { redactSecrets } from './redact';
import {
  type BoardEvent,
  type ChannelSummary,
  type Labels,
  type Message,
  NEEDS_LABEL,
  OWNER_LABEL,
  STATE_LABEL,
  type Thread,
  type ThreadSummary,
  type ThreadRequest,
  type Via,
} from './types';

/** Version of the table layout below; bumped whenever it changes. Reported by `status --json`. */
export const SCHEMA_VERSION = 4;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  thread_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  via TEXT NOT NULL DEFAULT 'cli',
  answers_request INTEGER,
  recipient TEXT
);
CREATE INDEX IF NOT EXISTS messages_thread ON messages(thread_id, seq);
CREATE TABLE IF NOT EXISTS labels (
  thread_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (thread_id, key)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS events (
  cursor INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  message_id TEXT,
  data TEXT,
  via TEXT NOT NULL DEFAULT 'cli'
);
CREATE INDEX IF NOT EXISTS events_thread ON events(thread_id, cursor);
`;

/** Columns added since schema 1, made on databases that predate them. */
const ADDED_COLUMNS = [
  // Schema 2. Earlier writes cannot be told apart, so they count as CLI writes.
  { table: 'messages', column: 'via', definition: "TEXT NOT NULL DEFAULT 'cli'" },
  { table: 'events', column: 'via', definition: "TEXT NOT NULL DEFAULT 'cli'" },
  { table: 'messages', column: 'answers_request', definition: 'INTEGER' },
  { table: 'messages', column: 'recipient', definition: 'TEXT' },
];

const MAX_TEXT_LENGTH = 10_000;
const MAX_LABEL_VALUE_LENGTH = 200;

type Row = Record<string, SQLOutputValue>;

// A legacy root can have an initial needs label without a labels.changed event. For
// subsequent asks the setting event is the request identity, even on the same thread.
const REQUEST_EVENT = `SELECT e.cursor FROM events e WHERE e.thread_id = m.id AND
  (e.message_id = m.id OR json_extract(e.data, '$.set.needs') IS NOT NULL)
  ORDER BY e.cursor DESC LIMIT 1`;

interface QuestionSource {
  questionId: string;
  choices: string[];
}

export interface ThreadFilter {
  /** An exact channel, or a prefix ending in `/` for a subtree. */
  channel?: string | undefined;
  /** Filters such as `state=ready`, `needs` or `state=ready|review`. */
  labels?: string[] | undefined;
  text?: string | undefined;
  /** Only threads with a message by this author. */
  by?: string | undefined;
  /** Only threads with a message addressed to this exact handle. */
  to?: string | undefined;
  /** Only threads with a message written this way (by `by`, when both are given). */
  via?: Via | undefined;
  limit?: number | undefined;
}

export interface EventFilter extends Omit<ThreadFilter, 'limit'> {
  threadId?: string | undefined;
}

export interface LabelChange {
  id: string;
  requestId?: number | undefined;
  actor: string;
  via?: Via | undefined;
  set?: Labels | undefined;
  unset?: string[] | undefined;
  /** Apply only when these labels currently have these values. */
  ifEquals?: Labels | undefined;
  /** Apply only when these keys are currently unset. */
  ifUnset?: string[] | undefined;
}

export class Store {
  private readonly db: DatabaseSync;

  constructor(file: string) {
    if (file !== ':memory:') {
      mkdirSync(path.dirname(file), { recursive: true });
    }
    // getBuiltinModule rather than an import: bundlers and Vite mangle the `node:sqlite` specifier.
    const { DatabaseSync } = suppressExperimentalWarning(() =>
      process.getBuiltinModule('node:sqlite'),
    );
    this.db = new DatabaseSync(file, { timeout: 10_000 });
    this.enableWal();
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.transaction(() => {
      this.db.exec(SCHEMA);
      this.addMissingColumns();
      this.db.exec(
        'CREATE INDEX IF NOT EXISTS messages_recipient ON messages(recipient, thread_id, seq) WHERE recipient IS NOT NULL',
      );
      this.db.exec(
        'CREATE UNIQUE INDEX IF NOT EXISTS messages_answer ON messages(answers_request) WHERE answers_request IS NOT NULL',
      );
    });
  }

  /** Brings a database made by an older version up to this layout; older CLIs can still use it. */
  private addMissingColumns(): void {
    for (const { table, column, definition } of ADDED_COLUMNS) {
      const columns = this.db.prepare(`PRAGMA table_info(${table})`).all();
      if (!columns.some((row) => row.name === column)) {
        this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
      }
    }
  }

  /**
   * Switching a new database to WAL upgrades a read lock to a write lock, and SQLite reports a
   * busy database at once, without waiting out the timeout, when another process is opening it
   * too. WAL mode is kept in the file, so only the first openers race: retry until one has won.
   */
  private enableWal(): void {
    const deadline = Date.now() + 10_000;
    for (;;) {
      try {
        this.db.exec('PRAGMA journal_mode = WAL;');
        return;
      } catch (error) {
        if (!isBusy(error) || Date.now() >= deadline) {
          throw error;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
  }

  close(): void {
    this.db.close();
  }

  /** Starts a thread. A repeated `idempotencyKey` returns the first message instead of posting again. */
  post(input: {
    channel: string;
    text: string;
    author: string;
    to?: string | undefined;
    labels?: Labels | undefined;
    choices?: string[] | undefined;
    idempotencyKey?: string | undefined;
    via?: Via | undefined;
  }): { message: Message; created: boolean } {
    assertChannel(input.channel);
    const choices = normalizeChoices(input.choices);
    const labels = normalizeLabels(input.labels ?? {});
    if (choices.length > 0) {
      labels.needs ??= 'decision';
    }
    return this.transaction(() => {
      const result = this.insertMessage({
        ...input,
        threadId: undefined,
        choices: labels.needs ? choices : undefined,
      });
      if (result.created) {
        // Initial labels belong to the post: no separate event, so `wait <id>` on a new thread
        // is not woken by its own labels.
        for (const [key, value] of Object.entries(labels)) {
          this.db
            .prepare('INSERT INTO labels (thread_id, key, value) VALUES (?, ?, ?)')
            .run(result.message.id, key, value);
        }
      }
      return result;
    });
  }

  /** Replies to the thread that message `id` belongs to. */
  reply(input: {
    id: string;
    text: string;
    author: string;
    to?: string | undefined;
    idempotencyKey?: string | undefined;
    via?: Via | undefined;
  }): {
    message: Message;
    created: boolean;
  } {
    return this.transaction(() => {
      const root = this.getRoot(input.id);
      return this.insertMessage({ ...input, channel: root.channel, threadId: root.threadId });
    });
  }

  /** Commit one answer and clear the corresponding request in the same write transaction. */
  answer(id: string, requestId: number, text: string, author: string, via: Via): Thread {
    if (!Number.isSafeInteger(requestId) || requestId < 1 || typeof text !== 'string') {
      throw new BoardError('invalid_answer', 'Pass a request ID and answer text.');
    }
    return this.transaction(() => {
      const root = this.getRoot(id);
      const previous = this.db
        .prepare('SELECT * FROM messages WHERE answers_request = ?')
        .get(requestId);
      const value = redactSecrets(text).trim();
      if (
        previous?.thread_id === root.id &&
        previous.author === author &&
        previous.text === value
      ) {
        return this.getThread(root.id);
      }
      const request = this.pendingRequest(root.id, this.getLabels(root.id));
      if (request?.id !== requestId) {
        throw new BoardError(
          'request_closed',
          'This request has already been answered, resolved or replaced.',
        );
      }
      this.insertMessage({
        channel: root.channel,
        threadId: root.id,
        text: value,
        author,
        via,
        answersRequest: requestId,
      });
      const approve = request.kind === 'approval' && value.toLowerCase() === 'approved';
      this.applyLabels(
        root.id,
        root.channel,
        author,
        approve ? { decision: 'approved' } : {},
        approve ? [NEEDS_LABEL, 'hold'] : [NEEDS_LABEL],
        via,
      );
      return this.getThread(root.id);
    });
  }

  /** A recorded answer can be collected even after a later request opens on this thread. */
  readAnswer(requestId: number, threadId?: string): Message | null {
    const row = this.db
      .prepare(`SELECT reply.*, ask.thread_id AS asked_thread,
      EXISTS (SELECT 1 FROM messages m JOIN labels l ON l.thread_id = m.id AND l.key = 'needs'
              WHERE m.id = ask.thread_id AND (${REQUEST_EVENT}) = ask.cursor) AS pending
      FROM events ask LEFT JOIN messages reply ON reply.answers_request = ask.cursor WHERE ask.cursor = ?`)
      .get(requestId);
    if (!row || (threadId && row.asked_thread !== threadId)) {
      throw new BoardError('not_found', 'No such request on this thread.');
    }
    if (row.id !== null) return toMessage(row);
    if (!row.pending) {
      throw new BoardError(
        'request_closed',
        'This request was resolved or replaced without an answer.',
      );
    }
    return null;
  }

  /** Sets and removes labels on a thread, atomically with its preconditions. */
  label(change: LabelChange): Labels {
    const set = normalizeLabels(change.set ?? {});
    return this.transaction(() => {
      const root = this.getRoot(change.id);
      const current = this.getLabels(root.threadId);
      if (
        change.requestId !== undefined &&
        this.pendingRequest(root.id, current)?.id !== change.requestId
      ) {
        throw new BoardError(
          'request_closed',
          'This request has already been answered, resolved or replaced.',
        );
      }
      for (const [key, value] of Object.entries(change.ifEquals ?? {})) {
        if (current[key] !== value) {
          throw new BoardError('precondition_failed', `Label ${key} is not ${value}.`);
        }
      }
      for (const key of change.ifUnset ?? []) {
        if (current[key] !== undefined) {
          throw new BoardError('precondition_failed', `Label ${key} is already set.`);
        }
      }
      return this.applyLabels(
        root.threadId,
        root.channel,
        change.actor,
        set,
        change.unset ?? [],
        change.via,
        set.needs && set.needs !== current.needs
          ? { questionId: change.id, choices: [] }
          : undefined,
      );
    });
  }

  /**
   * Claims a ready thread for `actor`: the named one, or the oldest ready one in `channel`.
   * The check and the write share one write transaction, so two agents never claim the same thread.
   */
  claim(input: {
    id?: string | undefined;
    channel?: string | undefined;
    labels?: string[] | undefined;
    actor: string;
  }): Thread {
    return this.transaction(() => {
      let threadId: string;
      if (input.id) {
        threadId = this.getRoot(input.id).threadId;
        const state = this.getLabels(threadId)[STATE_LABEL];
        if (state !== 'ready') {
          throw new BoardError(
            state === 'claimed' ? 'task_claimed' : 'not_ready',
            `Thread ${threadId} is ${state ?? 'not a task'}, not ready.`,
          );
        }
      } else {
        // Posting order, not id order: ids made in the same millisecond do not sort by age.
        const [oldest] = this.listThreads(
          {
            channel: input.channel,
            labels: [...(input.labels ?? []), `${STATE_LABEL}=ready`],
            limit: 1,
          },
          'm.seq',
        );
        if (!oldest) {
          throw new BoardError('nothing_ready', 'No ready thread matches.');
        }
        threadId = oldest.id;
      }
      const channel = this.getRoot(threadId).channel;
      const claim = { [STATE_LABEL]: 'claimed', [OWNER_LABEL]: input.actor };
      this.applyLabels(threadId, channel, input.actor, claim, []);
      return this.getThread(threadId);
    });
  }

  /** Ends a claim held by `actor`: posts `text` if given, then sets the thread's state. */
  settle(input: {
    id: string;
    actor: string;
    state: 'done' | 'failed' | 'ready';
    text?: string | undefined;
  }): Thread {
    return this.transaction(() => {
      const root = this.getRoot(input.id);
      const labels = this.getLabels(root.threadId);
      if (labels[STATE_LABEL] !== 'claimed' || labels[OWNER_LABEL] !== input.actor) {
        throw new BoardError(
          'claim_not_held',
          `Thread ${root.threadId} is not claimed by ${input.actor}.`,
        );
      }
      if (input.text) {
        this.insertMessage({
          channel: root.channel,
          threadId: root.threadId,
          text: input.text,
          author: input.actor,
        });
      }
      const released = input.state === 'ready';
      this.applyLabels(
        root.threadId,
        root.channel,
        input.actor,
        { [STATE_LABEL]: input.state },
        released ? [OWNER_LABEL] : [],
      );
      return this.getThread(root.threadId);
    });
  }

  /**
   * Posts a session's status to its own thread: the first call starts the thread, later calls
   * reply to it, and each call updates its labels. `key` identifies the session.
   * A check-in cannot clear an explicit request. Legacy asks retain their original sticky-label rules.
   */
  checkin(input: {
    key: string;
    channel: string;
    author: string;
    person: string;
    text: string;
    labels?: Labels | undefined;
    unset?: string[] | undefined;
    choices?: string[] | undefined;
  }): Thread {
    return this.transaction(() => {
      const { message, created } = this.post({
        channel: input.channel,
        author: input.author,
        text: `**${input.author}**\n\n${input.text}`,
        idempotencyKey: `checkin:${input.key}`,
      });
      const source = created
        ? message
        : this.reply({ id: message.id, text: input.text, author: input.author }).message;
      const set = normalizeLabels(input.labels ?? {});
      const choices = normalizeChoices(input.choices);
      if (choices.length > 0) set.needs ??= 'decision';
      const unset = (input.unset ?? []).filter(
        (key) => key !== NEEDS_LABEL || this.answered(message.id, input.person),
      );
      this.applyLabels(
        message.id,
        message.channel,
        input.author,
        set,
        unset,
        'cli',
        set.needs ? { questionId: source.id, choices } : undefined,
      );
      return this.getThread(message.id);
    });
  }

  /** Threads matching the filter, most recently active first unless `orderBy` says otherwise. */
  listThreads(filter: ThreadFilter = {}, orderBy?: string): ThreadSummary[] {
    const where = ['m.id = m.thread_id'];
    const params: SQLInputValue[] = [];
    if (filter.channel) {
      if (filter.channel.endsWith('/')) {
        where.push("m.channel LIKE ? ESCAPE '\\'");
        params.push(`${escapeLike(filter.channel)}%`);
      } else {
        where.push('m.channel = ?');
        params.push(filter.channel);
      }
    }
    for (const { key, values } of (filter.labels ?? []).map(parseLabelFilter)) {
      const valueClause =
        values.length > 0 ? `AND l.value IN (${values.map(() => '?').join(', ')})` : '';
      where.push(
        `EXISTS (SELECT 1 FROM labels l WHERE l.thread_id = m.id AND l.key = ? ${valueClause})`,
      );
      params.push(key, ...values);
    }
    if (filter.text) {
      where.push(
        "EXISTS (SELECT 1 FROM messages t WHERE t.thread_id = m.id AND t.text LIKE ? ESCAPE '\\')",
      );
      params.push(`%${escapeLike(filter.text)}%`);
    }
    // For directed views, retain the matching message even when later replies go to someone else.
    let addressedJoin = '';
    let addressedColumn = '';
    const matchParams: SQLInputValue[] = [];
    if (filter.to !== undefined) {
      const match = ['recipient = ?'];
      matchParams.push(filter.to);
      if (filter.by) {
        match.push('author = ?');
        matchParams.push(filter.by);
      }
      if (filter.via) {
        match.push('via = ?');
        matchParams.push(filter.via);
      }
      addressedJoin = `JOIN (SELECT thread_id, MAX(seq) AS matched_seq FROM messages
        WHERE ${match.join(' AND ')} GROUP BY thread_id) addressed ON addressed.thread_id = m.id`;
      addressedColumn = ', addressed.matched_seq';
    } else if (filter.by || filter.via) {
      const author = filter.by ? 'AND a.author = ?' : '';
      const via = filter.via ? 'AND a.via = ?' : '';
      where.push(`EXISTS (SELECT 1 FROM messages a WHERE a.thread_id = m.id ${author} ${via})`);
      if (filter.by) params.push(filter.by);
      if (filter.via) params.push(filter.via);
    }
    const order = orderBy ?? (addressedJoin ? 'matched_seq DESC' : 'last_cursor DESC');
    return this.transaction(() => {
      const rows = this.db
        .prepare(
          `SELECT m.*, (SELECT MAX(cursor) FROM events e WHERE e.thread_id = m.id) AS last_cursor
           ${addressedColumn} FROM messages m ${addressedJoin} WHERE ${where.join(' AND ')}
           ORDER BY ${order} LIMIT ?`,
        )
        .all(...matchParams, ...params, filter.limit ?? 50);
      return rows.map((row) => {
        const thread = this.summarize(toMessage(row));
        if (row.matched_seq !== undefined) {
          thread.addressedMessage = toMessage(
            this.row('SELECT * FROM messages WHERE seq = ?', int(row, 'matched_seq')),
          );
        }
        return thread;
      });
    }, 'read');
  }

  /** A consumer can continue after this cursor without skipping a concurrent post. */
  readThreads(
    filter: ThreadFilter,
    orderBy?: string,
  ): { threads: ThreadSummary[]; cursor: number } {
    return this.transaction(
      () => ({
        threads: this.listThreads(filter, orderBy),
        cursor: this.lastCursor(),
      }),
      'read',
    );
  }

  /** Handles which have actually written a message, including browser authors. */
  participants(): string[] {
    return this.db
      .prepare('SELECT DISTINCT author FROM messages ORDER BY author')
      .all()
      .map((row) => str(row, 'author'));
  }

  /** The whole thread that message `id` belongs to. */
  getThread(id: string): Thread {
    // Read the request, its replies, and their cursor from the same SQLite snapshot.
    return this.transaction(() => {
      const root = this.getRoot(id);
      const replies = this.db
        .prepare('SELECT * FROM messages WHERE thread_id = ? AND id != thread_id ORDER BY seq')
        .all(root.threadId)
        .map(toMessage);
      const newest = this.row(
        'SELECT MAX(cursor) AS cursor FROM events WHERE thread_id = ?',
        root.threadId,
      );
      const summary = this.summarize(root);
      return {
        ...summary,
        replies,
        request: summary.request ?? null,
        cursor: int(newest, 'cursor'),
      };
    }, 'read');
  }

  channels(): ChannelSummary[] {
    return this.db
      .prepare(
        `SELECT outer_root.channel AS channel, COUNT(*) AS threads, COUNT(l.thread_id) AS needs,
                COUNT(CASE WHEN s.value = 'ready' THEN 1 END) AS ready,
                COUNT(CASE WHEN s.value IN ('work', 'working', 'claimed') THEN 1 END) AS working,
                (SELECT m.id FROM messages m JOIN labels n ON n.thread_id = m.id AND n.key = 'needs'
                 WHERE m.channel = outer_root.channel ORDER BY (${REQUEST_EVENT}) LIMIT 1) AS oldest_need
         FROM messages outer_root
         LEFT JOIN labels l ON l.thread_id = outer_root.id AND l.key = ?
         LEFT JOIN labels s ON s.thread_id = outer_root.id AND s.key = ?
         WHERE outer_root.id = outer_root.thread_id GROUP BY outer_root.channel ORDER BY outer_root.channel`,
      )
      .all(NEEDS_LABEL, STATE_LABEL)
      .map((row) => ({
        channel: str(row, 'channel'),
        threads: int(row, 'threads'),
        needs: int(row, 'needs'),
        oldestNeed: typeof row.oldest_need === 'string' ? row.oldest_need : undefined,
        ready: int(row, 'ready'),
        working: int(row, 'working'),
      }));
  }

  /** The cursor of the newest event; events after it are new. */
  lastCursor(): number {
    const { cursor } = this.row('SELECT MAX(cursor) AS cursor FROM events');
    return typeof cursor === 'number' ? cursor : 0;
  }

  /** The cursor of the event that posted message `id`. */
  cursorOf(id: string): number {
    const row = this.db.prepare('SELECT cursor FROM events WHERE message_id = ?').get(id);
    if (!row) {
      throw new BoardError('not_found', `No message ${id}.`);
    }
    return int(row, 'cursor');
  }

  /** Events after `cursor` that match the filter, oldest first. */
  eventsAfter(cursor: number, filter: EventFilter = {}): BoardEvent[] {
    return this.scanEvents(cursor, filter).events;
  }

  /**
   * The next batch of events after `cursor` that match the filter, oldest first, and the cursor to
   * read the following batch after: the last event looked at, matched or not. Writes commit in
   * cursor order, so reading batch after batch this way sees every event exactly once.
   */
  scanEvents(cursor: number, filter: EventFilter = {}): { events: BoardEvent[]; cursor: number } {
    const labelFilters = (filter.labels ?? []).map(parseLabelFilter);
    const rows = this.db
      .prepare('SELECT * FROM events WHERE cursor > ? ORDER BY cursor LIMIT 500')
      .all(cursor);
    const events = rows
      .map((row) => this.toEvent(row))
      .filter((event) =>
        matchesEvent(event, filter, labelFilters, () => this.getLabels(event.threadId)),
      );
    const last = rows.at(-1);
    return { events, cursor: last ? int(last, 'cursor') : cursor };
  }

  private toEvent(row: Row): BoardEvent {
    const base = {
      cursor: int(row, 'cursor'),
      threadId: str(row, 'thread_id'),
      channel: str(row, 'channel'),
      actor: str(row, 'actor'),
      at: str(row, 'at'),
      via: toVia(row),
    };
    if (row.type === 'message.posted') {
      const message = this.row('SELECT * FROM messages WHERE id = ?', str(row, 'message_id'));
      return { ...base, type: 'message.posted', message: toMessage(message) };
    }
    const data = parseJson<{ set: Labels; unset: string[] }>(str(row, 'data'));
    return {
      ...base,
      type: 'labels.changed',
      set: data.set,
      unset: data.unset,
      labels: this.getLabels(base.threadId),
    };
  }

  private summarize(message: Message): ThreadSummary {
    const last = this.row(
      'SELECT * FROM messages WHERE thread_id = ? ORDER BY seq DESC LIMIT 1',
      message.id,
    );
    const stats = this.row(
      `SELECT (SELECT COUNT(*) FROM messages WHERE thread_id = ?) - 1 AS replies,
              (SELECT MAX(at) FROM events WHERE thread_id = ?) AS updated_at`,
      message.id,
      message.id,
    );
    const labels = this.getLabels(message.id);
    const request = this.pendingRequest(message.id, labels);
    return {
      id: message.id,
      channel: message.channel,
      title: titleOf(message.text),
      labels,
      ...(request ? { request } : {}),
      message,
      last: toMessage(last),
      replyCount: int(stats, 'replies'),
      updatedAt: str(stats, 'updated_at'),
    };
  }

  /** The root message of the thread that message `id` belongs to. */
  private getRoot(id: string): Message {
    const row = this.db
      .prepare('SELECT r.* FROM messages m JOIN messages r ON r.id = m.thread_id WHERE m.id = ?')
      .get(id);
    if (!row) {
      throw new BoardError('not_found', `No message ${id}.`);
    }
    return toMessage(row);
  }

  /** Runs a query that always yields exactly one row. */
  private row(sql: string, ...params: SQLInputValue[]): Row {
    const row = this.db.prepare(sql).get(...params);
    if (!row) {
      throw new Error(`Query returned no row: ${sql}`);
    }
    return row;
  }

  private getLabels(threadId: string): Labels {
    const rows = this.db
      .prepare('SELECT key, value FROM labels WHERE thread_id = ? ORDER BY key')
      .all(threadId);
    return Object.fromEntries(rows.map((row) => [str(row, 'key'), str(row, 'value')]));
  }

  private pendingRequest(threadId: string, labels: Labels): ThreadRequest | null {
    if (!labels.needs) return null;
    const event = this.row(
      `SELECT cursor, data FROM events WHERE cursor =
      (SELECT (${REQUEST_EVENT}) FROM messages m WHERE m.id = ?)`,
      threadId,
    );
    const source = parseJson<{ question?: QuestionSource }>(str(event, 'data')).question;
    const question = source
      ? this.row('SELECT * FROM messages WHERE id = ?', source.questionId)
      : this.row(
          `SELECT m.* FROM events e JOIN messages m ON m.id = e.message_id
                 WHERE e.thread_id = ? AND e.cursor <= ? ORDER BY e.cursor DESC LIMIT 1`,
          threadId,
          int(event, 'cursor'),
        );
    return {
      id: int(event, 'cursor'),
      kind: labels.needs,
      question: toMessage(question),
      choices: source?.choices ?? [],
    };
  }

  /** Only a legacy question without an explicit source can be cleared by an ordinary human reply. */
  private answered(threadId: string, person: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1 FROM messages m JOIN events ask ON ask.cursor = (${REQUEST_EVENT})
         JOIN events human ON human.thread_id = m.id AND human.cursor > ask.cursor
         WHERE m.id = ? AND human.actor = ? AND json_extract(ask.data, '$.question') IS NULL`,
      )
      .get(threadId, person);
    return row !== undefined;
  }

  private insertMessage(input: {
    channel: string;
    threadId: string | undefined;
    text: string;
    author: string;
    to?: string | undefined;
    idempotencyKey?: string | undefined;
    via?: Via | undefined;
    answersRequest?: number;
    choices?: string[] | undefined;
  }): { message: Message; created: boolean } {
    if (input.idempotencyKey) {
      const existing = this.db
        .prepare('SELECT * FROM messages WHERE idempotency_key = ?')
        .get(input.idempotencyKey);
      if (existing) {
        return { message: toMessage(existing), created: false };
      }
    }
    const text = redactSecrets(input.text).trim();
    if (!text) {
      throw new BoardError('empty_message', 'Message text is empty.');
    }
    if (text.length > MAX_TEXT_LENGTH) {
      throw new BoardError('message_too_long', `Message exceeds ${MAX_TEXT_LENGTH} characters.`);
    }
    if (!input.author.trim()) {
      throw new BoardError('invalid_author', 'Author handle is empty.');
    }
    if (
      input.to !== undefined &&
      (typeof input.to !== 'string' || !input.to.trim() || /[\r\n]/.test(input.to))
    ) {
      throw new BoardError(
        'invalid_recipient',
        'The recipient must be a nonempty, single-line handle.',
      );
    }
    const id = `msg_${ulid().toLowerCase()}`;
    const message: Message = {
      id,
      threadId: input.threadId ?? id,
      channel: input.channel,
      author: input.author,
      ...(input.to !== undefined ? { to: input.to } : {}),
      text,
      createdAt: new Date().toISOString(),
      via: input.via ?? 'cli',
      ...(input.answersRequest ? { answersRequest: input.answersRequest } : {}),
    };
    this.db
      .prepare(
        `INSERT INTO messages (id, thread_id, channel, author, text, created_at, idempotency_key, via, answers_request, recipient)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        message.id,
        message.threadId,
        message.channel,
        message.author,
        message.text,
        message.createdAt,
        input.idempotencyKey ?? null,
        message.via,
        input.answersRequest ?? null,
        message.to ?? null,
      );
    this.insertEvent('message.posted', message.threadId, message.channel, message.author, {
      messageId: message.id,
      ...(input.choices ? { question: { questionId: message.id, choices: input.choices } } : {}),
      via: message.via,
    });
    return { message, created: true };
  }

  /** Writes label changes and one event for those that changed anything. */
  private applyLabels(
    threadId: string,
    channel: string,
    actor: string,
    set: Labels,
    unset: string[],
    via: Via = 'cli',
    question?: QuestionSource,
  ): Labels {
    const current = this.getLabels(threadId);
    const changedSet: Labels = {};
    for (const [key, value] of Object.entries(set)) {
      if (current[key] !== value) {
        this.db
          .prepare('INSERT OR REPLACE INTO labels (thread_id, key, value) VALUES (?, ?, ?)')
          .run(threadId, key, value);
        changedSet[key] = value;
      }
    }
    // Repeating the same kind of ask still opens a distinct request.
    if (question && set.needs) changedSet.needs = set.needs;
    const changedUnset = unset.filter((key) => current[key] !== undefined && !(key in set));
    for (const key of changedUnset) {
      this.db.prepare('DELETE FROM labels WHERE thread_id = ? AND key = ?').run(threadId, key);
    }
    if (Object.keys(changedSet).length > 0 || changedUnset.length > 0) {
      this.insertEvent('labels.changed', threadId, channel, actor, {
        set: changedSet,
        unset: changedUnset,
        question,
        via,
      });
    }
    return this.getLabels(threadId);
  }

  private insertEvent(
    type: BoardEvent['type'],
    threadId: string,
    channel: string,
    actor: string,
    data: {
      messageId?: string | undefined;
      question?: QuestionSource | undefined;
      set?: Labels | undefined;
      unset?: string[] | undefined;
      via: Via;
    },
  ): void {
    const { via, ...rest } = data;
    this.db
      .prepare(
        `INSERT INTO events (type, thread_id, channel, actor, at, message_id, data, via)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        type,
        threadId,
        channel,
        actor,
        new Date().toISOString(),
        data.messageId ?? null,
        JSON.stringify(rest),
        via,
      );
  }

  /** Nested calls join the outer transaction. Reads take a snapshot without reserving the writer. */
  private transaction<T>(fn: () => T, mode: 'read' | 'write' = 'write'): T {
    if (this.db.isTransaction) {
      return fn();
    }
    this.db.exec(mode === 'read' ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

function matchesEvent(
  event: BoardEvent,
  filter: EventFilter,
  labelFilters: LabelFilter[],
  getLabels: () => Labels,
): boolean {
  if (filter.threadId && event.threadId !== filter.threadId) {
    return false;
  }
  if (filter.channel) {
    const matches = filter.channel.endsWith('/')
      ? event.channel.startsWith(filter.channel)
      : event.channel === filter.channel;
    if (!matches) {
      return false;
    }
  }
  if (filter.by && event.actor !== filter.by) {
    return false;
  }
  if (
    filter.to !== undefined &&
    (event.type !== 'message.posted' || event.message.to !== filter.to)
  ) {
    return false;
  }
  if (filter.via && event.via !== filter.via) {
    return false;
  }
  if (filter.text) {
    const text = event.type === 'message.posted' ? event.message.text : '';
    if (!text.toLowerCase().includes(filter.text.toLowerCase())) {
      return false;
    }
  }
  return labelFilters.length === 0 || matchesLabelFilters(getLabels(), labelFilters);
}

function normalizeChoices(choices: string[] = []): string[] {
  return [
    ...new Set(
      choices.map((choice) => {
        const text = redactSecrets(choice).trim();
        if (!text || text.includes('\n') || text.length > MAX_LABEL_VALUE_LENGTH) {
          throw new BoardError(
            'invalid_choice',
            'Each choice needs one line of up to 200 characters.',
          );
        }
        return text;
      }),
    ),
  ];
}

function normalizeLabels(labels: Labels): Labels {
  const result: Labels = {};
  for (const [key, raw] of Object.entries(labels)) {
    assertLabelKey(key);
    const value = redactSecrets(raw).trim();
    if (!value || value.includes('\n') || value.length > MAX_LABEL_VALUE_LENGTH) {
      throw new BoardError(
        'invalid_label',
        `Label ${key} needs a one-line value of at most ${MAX_LABEL_VALUE_LENGTH} characters.`,
      );
    }
    result[key] = value;
  }
  return result;
}

/** Reads a text column; any other type means the schema and this code disagree. */
function str(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== 'string') {
    throw new Error(`Column ${column} is not text.`);
  }
  return value;
}

function int(row: Row, column: string): number {
  const value = row[column];
  if (typeof value !== 'number') {
    throw new Error(`Column ${column} is not a number.`);
  }
  return value;
}

function toMessage(row: Row): Message {
  return {
    id: str(row, 'id'),
    threadId: str(row, 'thread_id'),
    channel: str(row, 'channel'),
    author: str(row, 'author'),
    ...(typeof row.recipient === 'string' ? { to: row.recipient } : {}),
    text: str(row, 'text'),
    createdAt: str(row, 'created_at'),
    via: toVia(row),
    ...(typeof row.answers_request === 'number' ? { answersRequest: row.answers_request } : {}),
  };
}

function toVia(row: Row): Via {
  return str(row, 'via') === 'web' ? 'web' : 'cli';
}

/** A thread's title: the first line of its root message without Markdown markers. */
export function titleOf(text: string): string {
  const line = text.split('\n').find((candidate) => candidate.trim()) ?? '';
  return line
    .replace(/^#+\s*/, '')
    .replace(/\*\*|__/g, '')
    .trim()
    .slice(0, 160);
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** SQLITE_BUSY, plain or extended. */
function isBusy(error: unknown): boolean {
  return (
    error instanceof Error &&
    'errcode' in error &&
    typeof error.errcode === 'number' &&
    (error.errcode & 0xff) === 5
  );
}

function suppressExperimentalWarning<T>(load: () => T): T {
  // oxlint-disable-next-line typescript/unbound-method -- saved only to be put back unchanged
  const emitWarning = process.emitWarning;
  process.emitWarning = () => {};
  try {
    return load();
  } finally {
    process.emitWarning = emitWarning;
  }
}
