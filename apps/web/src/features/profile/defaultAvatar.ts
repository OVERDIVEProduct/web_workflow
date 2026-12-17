export type AvatarKind = 'member' | 'guest';
export const memberAvatars = [1, 2, 3, 4].map(index => `/images/userimag/userimg-0${index}.svg`);
export const guestAvatars = [1, 2].map(index => `/images/userimag/userimg-guest-0${index}.svg`);

/** Stable pseudorandom assignment: the same identity renders the same avatar everywhere. */
export function defaultAvatar(kind: AvatarKind, identity: string): string {
  const key = identity.replace(/^(account|guest):/, '');
  let hash = 2166136261;
  for (const character of key) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  const pool = kind === 'member' ? memberAvatars : guestAvatars;
  return pool[(hash >>> 0) % pool.length];
}

export function isDefaultAvatar(value: unknown): value is string {
  return typeof value === 'string' && [...memberAvatars, ...guestAvatars].includes(value);
}

let transientGuest: string | undefined;
export function guestAvatarIdentity(): string {
  const key = 'overdrive:comment-guest-id';
  try {
    const previous = localStorage.getItem(key);
    if (previous) return previous;
    const identity = transientGuest ??= crypto.randomUUID();
    localStorage.setItem(key, identity);
    return identity;
  } catch {
    return transientGuest ??= crypto.randomUUID();
  }
}
