import { BoardPersistenceError, unsupportedModule } from "./errors.js";

const MODULE_TYPE = /^[a-z][a-z0-9-]{0,63}$/;

export function createBoardModuleRegistry(adapters = []) {
  const byType = new Map();
  for (const adapter of adapters) {
    if (!adapter || !MODULE_TYPE.test(adapter.type) || !Number.isInteger(adapter.currentSchemaVersion) || adapter.currentSchemaVersion < 1) {
      throw new TypeError("Board module adapters require a valid type and positive schema version.");
    }
    if (byType.has(adapter.type)) throw new TypeError(`Duplicate board module type: ${adapter.type}`);
    for (const method of ["validate", "load", "save", "export", "import", "migrate", "remapReferences", "cleanup"]) {
      if (typeof adapter[method] !== "function") throw new TypeError(`Board module ${adapter.type} is missing ${method}().`);
    }
    byType.set(adapter.type, Object.freeze({ ...adapter }));
  }
  return Object.freeze({
    get(type) { return byType.get(type); },
    types() { return [...byType.keys()]; },
    validateEnvelope(envelope) {
      if (!envelope || typeof envelope.type !== "string" || !Number.isInteger(envelope.schemaVersion) || envelope.schemaVersion < 1) {
        throw new BoardPersistenceError("INVALID_MODULE_ENVELOPE", "Module envelope is invalid.");
      }
      const adapter = byType.get(envelope.type);
      if (!adapter) throw new BoardPersistenceError("UNKNOWN_MODULE", `Unknown board module: ${envelope.type}.`, 422);
      if (envelope.schemaVersion > adapter.currentSchemaVersion) throw unsupportedModule(envelope.type, envelope.schemaVersion);
      const result = adapter.validate(envelope.data, { schemaVersion: envelope.schemaVersion });
      if (result !== true) throw new BoardPersistenceError("INVALID_MODULE_DATA", typeof result === "string" ? result : `Invalid data for module ${envelope.type}.`);
      return adapter;
    },
  });
}

function isRecord(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
function isGraph(data) {
  if (!isRecord(data) || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) return false;
  const ids = new Set();
  for (const node of data.nodes) {
    if (!isRecord(node) || typeof node.id !== "string" || !node.id || ids.has(node.id) ||
        typeof node.type !== "string" || !isRecord(node.position) ||
        !Number.isFinite(node.position.x) || !Number.isFinite(node.position.y) || !isRecord(node.data)) return false;
    ids.add(node.id);
  }
  const edgeIds = new Set();
  for (const edge of data.edges) {
    if (!isRecord(edge) || typeof edge.id !== "string" || !edge.id || edgeIds.has(edge.id) ||
        typeof edge.source !== "string" || typeof edge.target !== "string" ||
        !ids.has(edge.source) || !ids.has(edge.target)) return false;
    edgeIds.add(edge.id);
  }
  return true;
}

function isCanvas(data) {
  if (!isRecord(data) || !Array.isArray(data.objects) ||
      (data.groups !== undefined && !Array.isArray(data.groups)) ||
      (data.connections !== undefined && !Array.isArray(data.connections))) return false;
  const ids = new Set();
  for (const item of data.objects) {
    if (!isRecord(item) || typeof item.id !== "string" || !item.id || ids.has(item.id)) return false;
    ids.add(item.id);
  }
  const connectionIds = new Set();
  for (const connection of data.connections ?? []) {
    if (!isRecord(connection) || typeof connection.id !== "string" || !connection.id || connectionIds.has(connection.id) ||
        typeof connection.source !== "string" || typeof connection.target !== "string") return false;
    connectionIds.add(connection.id);
  }
  const groupIds = new Set();
  for (const group of data.groups ?? []) {
    if (!isRecord(group) || typeof group.id !== "string" || !group.id || groupIds.has(group.id) ||
        typeof group.name !== "string" || !Array.isArray(group.nodeIds) || !Array.isArray(group.edgeIds) ||
        !group.nodeIds.every(id => typeof id === "string") || !group.edgeIds.every(id => typeof id === "string")) return false;
    groupIds.add(group.id);
  }
  return true;
}

const graphAdapterMethods = {
  async load(boardId, context) { return context.repository.getModule(context.executor, boardId, this.type); },
  async save(boardId, data, context) {
    return context.repository.saveModule(context.executor, {
      boardId, type: this.type, schemaVersion: this.currentSchemaVersion, data,
      expectedRevision: context.expectedRevision, updatedByUserId: context.actor.userId,
    });
  },
  async export(data) { return structuredClone(data); },
  async import(data) { return { data: structuredClone(data), references: [] }; },
  async migrate(data, fromVersion) {
    if (fromVersion !== 1) throw unsupportedModule(this.type, fromVersion);
    return structuredClone(data);
  },
  remapReferences(data) { return structuredClone(data); },
  async cleanup() {},
};

export const canvasModuleAdapter = Object.freeze({
  type: "canvas",
  storage: "module",
  currentSchemaVersion: 1,
  validate(data) { return isCanvas(data) || "Canvas data must contain an objects array."; },
  ...graphAdapterMethods,
});

export const workflowModuleAdapter = Object.freeze({
  type: "workflow",
  storage: "workflow",
  currentSchemaVersion: 1,
  validate(data) { return isGraph(data) || "Workflow data must contain valid nodes and edges."; },
  ...graphAdapterMethods,
});

export const boardModuleRegistry = createBoardModuleRegistry([canvasModuleAdapter, workflowModuleAdapter]);
