import * as Y from "yjs";

export type CommentAuthor = { id: string; name: string; avatar?: string };
export type CommentPoint = { x: number; y: number };
export type CommentMessage = {
  id: string;
  author: CommentAuthor;
  body: string;
  createdAt: number;
  editedAt?: number;
  deleted?: boolean;
};
export type CommentThread = {
  id: string;
  point: CommentPoint;
  resolved: boolean;
  root: CommentMessage;
  replies: CommentMessage[];
};

type ThreadValue = boolean | CommentPoint | Y.Map<CommentMessage> | Y.Map<boolean>;
type ThreadRecord = Y.Map<ThreadValue>;
export type CommentStore = Y.Map<ThreadRecord>;

export function getCommentStore(doc: Y.Doc): CommentStore {
  return doc.getMap<ThreadRecord>("commentThreads");
}

function messagesOf(thread?: ThreadRecord) {
  const messages = thread?.get("messages");
  return messages instanceof Y.Map ? messages as Y.Map<CommentMessage> : undefined;
}

function deletionsOf(thread?: ThreadRecord): Y.Map<boolean> | undefined {
  const deletions = thread?.get("deletions");
  return deletions instanceof Y.Map ? deletions as Y.Map<boolean> : undefined;
}

export function readCommentThreads(store: CommentStore): CommentThread[] {
  const threads: CommentThread[] = [];
  store.forEach((record, id) => {
    const messages = messagesOf(record);
    const root = messages?.get(id);
    const point = record.get("point");
    const deletions = deletionsOf(record);
    if (!root || !messages || !point || typeof point !== "object" || !("x" in point)) return;
    const replies = Array.from(messages.values())
      .filter(message => message.id !== id && !deletions?.has(message.id))
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const deleted = deletions?.has(id) ?? false;
    if (!deleted || replies.length) {
      threads.push({ id, point, root: deleted ? { ...root, body: "", deleted } : root, replies, resolved: record.get("resolved") === true });
    }
  });
  return threads.sort((a, b) => b.root.createdAt - a.root.createdAt || a.id.localeCompare(b.id));
}

function newMessage(author: CommentAuthor, body: string): CommentMessage {
  return { id: crypto.randomUUID(), author, body, createdAt: Date.now() };
}

export function createComment(store: CommentStore, author: CommentAuthor, point: CommentPoint, body: string) {
  const content = body.trim();
  if (!content || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
  const message = newMessage(author, content);
  const messages = new Y.Map<CommentMessage>([[message.id, message]]);
  store.set(message.id, new Y.Map<ThreadValue>([
    ["point", point], ["messages", messages], ["deletions", new Y.Map<boolean>()], ["resolved", false],
  ]));
  return message.id;
}

export function replyToComment(store: CommentStore, threadId: string, author: CommentAuthor, body: string) {
  const thread = store.get(threadId);
  const messages = messagesOf(thread);
  const content = body.trim();
  if (thread?.get("resolved") === true || !messages || !content ||
    !Array.from(messages.values()).some(message => !deletionsOf(thread)?.has(message.id))) return false;
  const reply = newMessage(author, content);
  messages.set(reply.id, reply);
  return true;
}

export function editComment(store: CommentStore, threadId: string, messageId: string, authorId: string, body: string) {
  const thread = store.get(threadId);
  const messages = messagesOf(thread);
  const message = messages?.get(messageId);
  const content = body.trim();
  if (!messages || !message || deletionsOf(thread)?.has(messageId) || message.author.id !== authorId || !content || message.body === content) return;
  messages.set(messageId, { ...message, body: content, editedAt: Date.now() });
}

export function deleteComment(store: CommentStore, threadId: string, messageId: string, authorId: string) {
  const thread = store.get(threadId);
  const messages = messagesOf(thread);
  const message = messages?.get(messageId);
  const deletions = deletionsOf(thread);
  if (!store.doc || !messages || !message || !deletions || deletions.has(messageId) || message.author.id !== authorId) return;
  store.doc.transact(() => {
    deletions.set(messageId, true);
    messages.set(messageId, { ...message, body: "" });
  });
}

export function resolveComment(store: CommentStore, threadId: string, resolved: boolean) {
  store.get(threadId)?.set("resolved", resolved);
}
