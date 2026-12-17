export class YjsPersistencePipelineError extends Error {
  constructor(stage, { durable, applied, cause }) {
    super(`Yjs update pipeline failed during ${stage}.`, { cause });
    this.name = "YjsPersistencePipelineError";
    this.code = "YJS_PERSISTENCE_PIPELINE_FAILED";
    this.stage = stage;
    this.durable = durable;
    this.applied = applied;
  }
}

/**
 * Internal ordering primitive for a future ACL-protected collaboration adapter.
 * It does not open rooms or register HTTP/WebSocket handlers.
 */
export class YjsPersistencePipeline {
  #tails = new Map();

  constructor({ persist, apply, broadcast }) {
    for (const [name, callback] of Object.entries({ persist, apply, broadcast })) {
      if (typeof callback !== "function") throw new TypeError(`Yjs persistence pipeline requires ${name}().`);
    }
    this.persist = persist;
    this.apply = apply;
    this.broadcast = broadcast;
  }

  #queue(boardId) {
    const previous = this.#tails.get(boardId) ?? Promise.resolve();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const tail = previous.catch(() => {}).then(() => gate);
    this.#tails.set(boardId, tail);
    return {
      wait: previous.catch(() => {}),
      release: () => {
        release();
        if (this.#tails.get(boardId) === tail) this.#tails.delete(boardId);
      },
    };
  }

  async submit({ boardId, update, modules, expectedRevisions, actor, commentChange }) {
    if (typeof boardId !== "string" || !boardId) throw new TypeError("A boardId is required.");
    const queue = this.#queue(boardId);
    await queue.wait;

    let receipt;
    try {
      // The caller should bind this to BoardPersistenceService.appendYjsUpdate,
      // which performs server-side board authorization and durable MySQL append.
      receipt = await this.persist({ boardId, update, modules, expectedRevisions, actor, commentChange });
    } catch (cause) {
      queue.release();
      throw new YjsPersistencePipelineError("persist", { durable: false, applied: false, cause });
    }

    try {
      // Yjs updates are idempotent; replay on duplicate receipts repairs a prior
      // durable-but-not-applied attempt after a process-local failure.
      receipt = { ...receipt, durable: true };
      await this.apply({ boardId, update, actor, receipt });
    } catch (cause) {
      queue.release();
      throw new YjsPersistencePipelineError("apply", { durable: true, applied: false, cause });
    }

    try {
      await this.broadcast({ boardId, update, actor, receipt });
    } catch (cause) {
      queue.release();
      throw new YjsPersistencePipelineError("broadcast", { durable: true, applied: true, cause });
    }

    queue.release();
    return {
      boardId,
      updateSeq: receipt.updateSeq,
      duplicate: Boolean(receipt.duplicate),
      moduleRevisions: receipt.moduleRevisions,
      boardRevision: receipt.boardRevision,
      durable: true,
      applied: true,
      broadcast: true,
    };
  }
}
