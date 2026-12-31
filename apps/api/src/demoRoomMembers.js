import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

// Invitations and individual sessions have different lifetimes. The owner's
// private credential is only exchanged at join, never put in a sharing URL.
export const newToken = () => randomBytes(32).toString('base64url');
const matches = (expected, value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
  && timingSafeEqual(Buffer.from(expected), Buffer.from(value));
export function rejectDemo(status = 400, code = 'DEMO_INVALID') {
  throw Object.assign(new Error(code), { status, code });
}
const unavailable = () => rejectDemo(404, 'DEMO_ROOM_NOT_FOUND');
export const forbidden = () => rejectDemo(403, 'DEMO_PERMISSION');
const defaults = {
  allowEditorRun: true, allowEditorShare: true, allowEditorCopy: true,
  allowViewerComments: false, allowViewerResults: true, sharingEnabled: true,
};
function label(value, limit, fallback) {
  if (value === undefined || value === '') return fallback;
  if (typeof value !== 'string' || value.length > limit || /[\u0000-\u001f\u007f]/.test(value)) rejectDemo();
  return value.trim() || fallback;
}
function participant(role, name) {
  const id = randomUUID();
  return { id, role, token: newToken(), nickname: label(name, 24, '訪客-' + id.slice(-4)) };
}
export function legacySocketMember(room, role) {
  // Earlier shared links open a socket without first joining via HTTP. Give
  // even these sockets a visible, removable identity only while connected.
  const member = participant(role);
  room.members.set(member.id, member);
  return member;
}
export function newRoomMembers({ name, nickname }) {
  const owner = participant('owner', nickname);
  return {
    name: label(name, 60, '範例協作房間'),
    ownerToken: newToken(), editorToken: newToken(), viewerToken: newToken(),
    permissions: { ...defaults }, members: new Map([[owner.id, owner]]), owner,
  };
}

function findMember(room, credential) {
  if (typeof credential !== 'string') return;
  for (const member of room.members.values()) if (matches(member.token, credential)) return member;
}
function inviteRole(room, credential) {
  if (!room.permissions.sharingEnabled) return;
  if (matches(room.editorToken, credential)) return 'editor';
  if (matches(room.viewerToken, credential)) return 'viewer';
}
export function roomAccess(room, credential) {
  if (!room || room.expired || room.expiresAt <= Date.now()) return;
  const member = findMember(room, credential);
  const role = member?.role ?? inviteRole(room, credential);
  if (role) return { room, role, member };
}
export function joinRoom(room, { token, participantToken, previousByRole, nickname }) {
  if (matches(room.ownerToken, token)) return room.owner;
  const role = inviteRole(room, token);
  // Reopening an invitation should retain the guest's own messages and nickname.
  // Only the validated invite role can select a session. Never inherit ownership.
  const previous = findMember(room, participantToken ?? (role && previousByRole?.[role]));
  if (previous && (!token || role === previous.role)) return previous;
  if (participantToken && !token) forbidden();
  if (!role) unavailable();
  // Members can reconnect with their personal token, even after the public
  // invitation rotates. Bound this separately from simultaneous sockets.
  if (room.members.size >= 48) rejectDemo(429, 'DEMO_BUSY');
  const member = participant(role, nickname);
  room.members.set(member.id, member);
  return member;
}
export function describeRoom(room, role) {
  const mayShare = room.permissions.sharingEnabled && (role === 'owner' ||
    (role === 'editor' && room.permissions.allowEditorShare));
  return { id: room.id, name: room.name, role, expiresAt: room.expiresAt,
    ...(mayShare ? { editorToken: room.editorToken, viewerToken: room.viewerToken } : {}) };
}
export function describeSession(room, member) {
  const online = new Set([...room.clients].map(ws => ws.member?.id));
  return {
    ...describeRoom(room, member.role), token: member.token, participantId: member.id,
    nickname: member.nickname, permissions: room.permissions,
    participants: [...room.members.values()].map(({ id, nickname, role }) =>
      ({ id, nickname, role, online: online.has(id) })),
  };
}
function rotate(room, role) {
  if (role !== undefined && !['editor', 'viewer'].includes(role)) rejectDemo();
  if (role !== 'viewer') room.editorToken = newToken();
  if (role !== 'editor') room.viewerToken = newToken();
  // Old clients that used the invitation itself as a socket credential have
  // no individual session. They must rejoin with a current invitation.
  for (const ws of room.clients) {
    if (ws.inviteRole && (!role || role === ws.inviteRole)) ws.close(4403, 'Invitation revoked');
  }
}
export function manageRoom(room, member, body, closeRoom) {
  if (body.action === 'state') return describeSession(room, member);
  if (body.action === 'nickname') member.nickname = label(body.nickname, 24, member.nickname);
  else {
    if (member.role !== 'owner') forbidden();
    switch (body.action) {
      case 'rename':
        room.name = label(body.name, 60, room.name);
        break;
      case 'permissions': {
        const changes = body.permissions;
        if (!changes || typeof changes !== 'object' || Array.isArray(changes) ||
          Object.entries(changes).some(([key, value]) => !Object.hasOwn(defaults, key) || typeof value !== 'boolean')) rejectDemo();
        if (room.permissions.sharingEnabled && changes.sharingEnabled === false) rotate(room);
        Object.assign(room.permissions, changes);
        break;
      }
      case 'rotate':
        rotate(room, body.role);
        break;
      case 'remove': {
        const target = room.members.get(body.participantId);
        if (!target || target.role === 'owner') rejectDemo();
        room.members.delete(target.id);
        for (const ws of room.clients) if (ws.member === target) ws.close(4403, 'Session revoked');
        rotate(room, target.role);
        break;
      }
      case 'close':
        closeRoom(room);
        return { closed: true };
      default: rejectDemo();
    }
  }
  return describeSession(room, member);
}

// Room conversations are intentionally kept outside of the shared graph.
// Only server-issued participant identities can write/edit messages.
export function roomComments(room, member, body) {
  const { threads } = room;
  if (body.action === 'list') return { threads };
  const viewer = member.role === 'viewer';
  if (viewer && !room.permissions.allowViewerComments) forbidden();
  const messageText = () => {
    if (typeof body.body !== 'string' || !body.body.trim() || body.body.length > 2000) rejectDemo();
    return body.body.trim();
  };
  const message = () => {
    if (threads.reduce((n, thread) => n + thread.messages.length, 0) >= 100) rejectDemo(429, 'DEMO_BUSY');
    return { id: randomUUID(), authorId: member.id, authorName: member.nickname,
      body: messageText(), createdAt: Date.now() };
  };
  if (body.action === 'add') {
    const { x, y } = body.point ?? {};
    if (![x,y].every(n => Number.isFinite(n) && Math.abs(n) <= 1e7)) rejectDemo();
    threads.push({ id: randomUUID(), point: { x, y }, createdAt: Date.now(), resolved: false, messages: [message()] });
    return { threads };
  }
  const thread = threads.find(item => item.id === body.threadId);
  if (!thread) rejectDemo();
  if (body.action === 'reply') thread.messages.push(message());
  else if (body.action === 'resolve') {
    if (viewer) forbidden();
    if (typeof body.resolved !== 'boolean') rejectDemo();
    thread.resolved = body.resolved;
  } else {
    const item = thread.messages.find(entry => entry.id === body.messageId);
    if (!item || !['edit', 'delete'].includes(body.action)) rejectDemo();
    if (item.authorId !== member.id && !(member.role === 'owner' && body.action === 'delete')) forbidden();
    if (body.action === 'edit') item.body = messageText();
    else {
      thread.messages.splice(thread.messages.indexOf(item), 1);
      if (!thread.messages.length) threads.splice(threads.indexOf(thread), 1);
    }
  }
  return { threads };
}
