import { createHash } from "node:crypto";

/**
 * Fingerprint the exact recovery chain. The expected value must come from a
 * separately verified, complete source captured at the same board revision.
 */
export function beginCommentHistoryDigest(boardId, boardRevision, snapshot) {
  const hash = createHash("sha256");
  hash.update(JSON.stringify([
    "overdrive-comment-history-v1", boardId, boardRevision,
    Number(snapshot.revision), Number(snapshot.throughUpdateSeq),
    snapshot.stateUpdate.byteLength, snapshot.stateVector.byteLength,
  ]));
  return hash.update("\0").update(snapshot.stateUpdate).update(snapshot.stateVector);
}

export function addCommentHistoryUpdate(hash, updateSeq, updateHash) {
  hash.update(JSON.stringify(updateSeq)).update("\0").update(updateHash);
}
