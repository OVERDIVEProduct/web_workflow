import { isDeepStrictEqual } from 'node:util';
import * as Y from 'yjs';

const fail = (message, status = 422) => { throw Object.assign(new Error(message), { status, code: 'COMMENT_ACCESS' }); };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key));
const validTime = value => Number.isSafeInteger(value) && value >= 0 && value <= 8_640_000_000_000_000;
function assertMessage(id, message) {
  if (!exactKeys(message, ['id','author','body','createdAt','editedAt']) || message.id !== id ||
      !exactKeys(message.author, ['id','name','avatar']) || typeof message.author.id !== 'string' ||
      !message.author.id || message.author.id.length > 128 || typeof message.author.name !== 'string' ||
      !message.author.name.trim() || message.author.name.length > 160 ||
      (message.author.avatar !== undefined && (typeof message.author.avatar !== 'string' ||
        message.author.avatar.length > 64_000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(message.author.avatar))) ||
      typeof message.body !== 'string' || message.body.length > 16_000 || !validTime(message.createdAt) ||
      (message.editedAt !== undefined && !validTime(message.editedAt))) fail('Invalid comment message.');
}

// The main branch only checked comment ownership in the UI. The durable room
// must also verify visible changes before writing/broadcasting the Yjs update.
export function validateCommentUpdate(previous, candidate, actor) {
  const before = previous.getMap('commentThreads').toJSON();
  const candidateStore = candidate.getMap('commentThreads');
  for (const [id, entry] of candidateStore) {
    if (!/^[a-zA-Z0-9-]{1,128}$/.test(id) || !(entry instanceof Y.Map) || !(entry.get('messages') instanceof Y.Map) || !(entry.get('deletions') instanceof Y.Map)) fail('Invalid Yjs comment structure.');
    for (const [mid, message] of entry.get('messages')) if (!/^[a-zA-Z0-9-]{1,128}$/.test(mid) || !record(message) || message instanceof Y.AbstractType) fail('Invalid Yjs comment message.');
  }
  const after = candidateStore.toJSON();
  if (isDeepStrictEqual(before, after)) return null;
  const verifiedAuthors = new Map();
  let requiresOwner = false;
  const authorId = actor.userId ? `account:${actor.userId}` : actor.anonymousSessionId ? `guest:${actor.anonymousSessionId}` : null;
  if (!authorId) fail('Comments require a verified participant.', 403);
  const name = String(actor.displayName ?? '');
  for (const id of Object.keys(before)) if (!Object.hasOwn(after, id)) fail('Comment history cannot be removed.', 403);
  for (const [id, thread] of Object.entries(after)) {
    const old = Object.hasOwn(before, id) ? before[id] : undefined;
    if (isDeepStrictEqual(old, thread)) continue;
    if (!exactKeys(thread, ['point','messages','deletions','resolved']) || !exactKeys(thread.point, ['x','y']) ||
        !Number.isFinite(thread.point.x) || !Number.isFinite(thread.point.y) || !record(thread.messages) ||
        !Object.hasOwn(thread.messages,id) || !record(thread.deletions) || typeof thread.resolved !== 'boolean') fail('Invalid comment thread.');
    if (old && !isDeepStrictEqual(old.point, thread.point)) fail('Comment coordinates are immutable.',403);
    if ((!old && thread.resolved) || (old && old.resolved !== thread.resolved && !actor.userId)) fail('Only the board owner can resolve an existing discussion.',403);
    if (old && old.resolved !== thread.resolved) requiresOwner = true;
    const hidden = old && Object.keys(old.messages).every(mid => Object.hasOwn(old.deletions, mid));
    for (const mid of Object.keys(old?.messages ?? {})) if (!Object.hasOwn(thread.messages,mid)) fail('Comment messages cannot be removed.',403);
    for (const mid of Object.keys(old?.deletions ?? {})) if (thread.deletions[mid] !== true) fail('Deleted messages cannot be restored.',403);
    for (const [mid, deleted] of Object.entries(thread.deletions)) {
      if (deleted !== true || !Object.hasOwn(thread.messages, mid)) fail('Invalid comment deletion.');
      if (!old?.deletions?.[mid] && thread.messages[mid]?.author?.id !== authorId) fail('Cannot delete another participant’s comment.',403);
    }
    for (const [mid,message] of Object.entries(thread.messages)) {
      const prior = old?.messages && Object.hasOwn(old.messages,mid) ? old.messages[mid] : undefined;
      if (isDeepStrictEqual(prior,message)) continue;
      assertMessage(mid,message);
      if (!prior) {
        if (hidden) fail("Cannot reply to a deleted discussion.", 403);
        if (message.author.id !== authorId || message.author.name !== name || (old?.resolved && thread.resolved)) fail('Cannot impersonate a participant or reply to a resolved discussion.',403);
        if (actor.userId && !actor.anonymousGuest && !actor.anonymousDev) {
          verifiedAuthors.set(mid, { kind: 'member', userAccountId: actor.userId, authorId });
        }
      } else {
        if (prior.author.id !== authorId || !isDeepStrictEqual(prior.author,message.author) || prior.createdAt !== message.createdAt) fail('Cannot edit another participant’s comment.',403);
        if (old.deletions?.[mid]) fail('Deleted messages cannot be edited.',403);
      }
      if (thread.deletions[mid] ? message.body !== '' : !message.body.trim()) fail('Invalid comment content.');
    }
    for (const mid of Object.keys(thread.deletions)) if (thread.messages[mid].body !== '') fail('Deleted comment must have empty content.');
  }
  return { verifiedAuthors, requiresOwner };
}
