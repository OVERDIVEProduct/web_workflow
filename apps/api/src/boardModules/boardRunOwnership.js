// A board execution belongs to both a verified principal and a particular board.
export function boardRunOwner(session, boardId) {
  const id = session.anonymousDev ? session.anonymousSessionId : session.id;
  if (typeof id !== "string" || !id || typeof boardId !== "string" || !boardId) throw new Error("Invalid board execution principal");
  return { kind: session.anonymousDev ? "anonymous" : "account", id, boardId };
}
export function sameBoardRunOwner(stored, expected) {
  return Boolean(stored && expected && stored.kind === expected.kind && stored.id === expected.id && stored.boardId === expected.boardId);
}
