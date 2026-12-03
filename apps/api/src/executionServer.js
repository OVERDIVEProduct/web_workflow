import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import {
  planExecutionTarget,
  runWorkflow,
  validateGraph,
  runNodeStep,
} from "../../worker/src/engine.js";

const runs = new Map();
const active = new Map();
const port = Number(process.env.API_PORT || 3001);
const host = process.env.EXECUTION_BIND_HOST ?? "127.0.0.1";
const owners = new Map();
const publicRuns = new Map();
const publicOwners = new Map();
const publicActive = new Map();
const publicNodeTypes = new Set(["manualTrigger", "httpRequest", "filter", "set", "sort", "limit", "if", "output", "stickyNote"]);
const json = (res, status, value) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(value));
};
const youBikeUrl = "https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json";
const fakerCardUrl = "https://fakerapi.it/api/v2/creditCards?_quantity=1";
const publicHttpSources = new Map([
  [youBikeUrl, { id: "public-youbike" }],
  [fakerCardUrl, { id: "public-faker-card" }],
]);

async function readPublicStep(url) {
  const source = publicHttpSources.get(url);
  if (!source) throw Error("公開白板不支援此資料來源。");
  if (Date.now() < (source.expires ?? 0)) return source.result;
  source.pending ??= runNodeStep(
    {
      id: source.id,
      type: "httpRequest",
      data: { config: { method: "GET", url, headers: { Accept: "application/json" } } },
    },
    [{ json: {} }],
  ).then((result) => {
    source.result = result;
    source.expires = Date.now() + (result.status === "success" ? 30000 : 5000);
    return result;
  }).finally(() => { source.pending = undefined; });
  return source.pending;
}

function publicNode(node) {
  if (!node || !publicNodeTypes.has(node.type)) throw Error("公開白板不支援此節點類型。");
  const config = node.data?.config ?? {};
  for (const entries of [config.fields, config.conditions]) {
    if (Array.isArray(entries) && entries.length > 16) {
      throw Error("公開節點最多支援 16 個欄位或條件。");
    }
  }
  if (node.type !== "httpRequest") return node;
  const headers = config.headers ?? [];
  if (config.method !== "GET" || !publicHttpSources.has(config.url?.trim()) ||
      config.bodyEnabled ||
      !Array.isArray(config.query ?? []) || config.query?.some(row => row.enabled !== false) ||
      !Array.isArray(headers) || headers.some(row => row.enabled !== false && (
        row.name?.toLowerCase() !== "accept" || row.value !== "application/json" || row.expression
      ))) {
    throw Error("公開 HTTP Request 支援 YouBike 即時資料及 FakerAPI 測試資料的指定 GET 網址。");
  }
  return node;
}

async function publicFetch(url, init) {
  if (init?.method !== "GET") {
    throw Error("公開白板無法連線到此資料來源。");
  }
  const result = await readPublicStep(String(url));
  if (result.status !== "success") throw Error(result.error || "無法讀取公開資料。");
  return Response.json(result.outputItemsByPort.main.map(item => item.json));
}

const server = createServer(async (req, res) => {
  // This public route accepts no request configuration and fetches one fixed feed.
  if (req.url === "/api/public/youbike") {
    if (req.method !== "GET") return json(res, 405, { error: "僅支援 GET" });
    try {
      return json(res, 200, await readPublicStep(youBikeUrl));
    } catch {
      return json(res, 502, { error: "目前無法讀取 YouBike 即時資料。" });
    }
  }
  const publicRequest = /^\/api\/public\/(?:steps|runs(?:\/[a-z0-9-]+(?:\/cancel)?)?)$/i.test(req.url ?? "");
  const runStore = publicRequest ? publicRuns : runs;
  const ownerStore = publicRequest ? publicOwners : owners;
  const activeStore = publicRequest ? publicActive : active;
  const localHost = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;
  const { host, origin } = req.headers;
  if (!publicRequest && (!localHost.test(host ?? "") ||
      (origin && !/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)) ||
      req.headers["cf-ray"] || req.headers["x-forwarded-host"])) {
    return json(res, 403, { error: "Execution is available from the local workspace only" });
  }
  const url = new URL(req.url, "http://localhost");
  const pathname = publicRequest ? url.pathname.replace("/api/public/", "/api/") : url.pathname;
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "http://127.0.0.1:5173",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "Content-Type, X-Execution-Session",
    });
    return res.end();
  }
  if (url.pathname === "/health") return json(res, 200, { ok: true });
  // This demo API is intentionally loopback-only, not production authentication.
  const found = pathname.match(/^\/api\/runs\/([a-z0-9-]+)(\/cancel)?$/i);
  if (found) {
    const run = runStore.get(found[1]);
    if (!run) return json(res, 404, { error: "Run not found" });
    const owner = ownerStore.get(found[1]);
    if (owner && owner !== req.headers["x-execution-session"])
      return json(res, 404, { error: "Run not found" });
    if (req.method === "GET" && !found[2]) return json(res, 200, run);
    if (req.method === "POST" && found[2]) {
      activeStore.get(found[1])?.abort();
      return json(res, 202, { cancelling: true });
    }
  }
  if (req.method === "POST" && pathname === "/api/steps") {
    try {
      let raw = "";
      for await (const part of req) {
        raw += part;
        if (raw.length > (publicRequest ? 128_000 : 1_000_000)) throw Error("Step payload too large");
      }
      const { node, inputItems } = JSON.parse(raw);
      const controller = new AbortController();
      res.once("close", () => controller.abort());
      if (publicRequest && publicActive.size >= 2) {
        return json(res, 429, { error: "公開執行忙碌中，請稍後再試。" });
      }
      const stepNode = publicRequest ? publicNode(node) : node;
      const stepId = randomUUID();
      if (publicRequest) publicActive.set(stepId, controller);
      const result = await runNodeStep(stepNode, inputItems, {
        signal: controller.signal,
        fetchImpl: publicRequest ? publicFetch : fetch,
      }).finally(() => publicActive.delete(stepId));
      if (publicRequest && JSON.stringify(result).length > 8_000_000) {
        return json(res, 413, { error: "公開測試結果超過大小上限。" });
      }
      if (!res.destroyed) return json(res, 200, result);
    } catch (e) {
      if (res.destroyed) return;
      return json(res, 400, {
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  if (req.method === "POST" && pathname === "/api/runs") {
    try {
      let raw = "";
      for await (const part of req) {
        raw += part;
        if (raw.length > (publicRequest ? 128_000 : 1_000_000)) throw Error("Workflow payload too large");
      }
      const payload = JSON.parse(raw);
      if (publicRequest) {
        if (!Array.isArray(payload.graph?.nodes) || payload.graph.nodes.length > 12 ||
            !Array.isArray(payload.graph?.edges) || payload.graph.edges.length > 24) {
          return json(res, 400, { error: "公開流程上限為 12 個節點與 24 條連線。" });
        }
        if (publicActive.size >= 2) return json(res, 429, { error: "公開執行忙碌中，請稍後再試。" });
        payload.graph.nodes = payload.graph.nodes.map(publicNode);
      }
      const errors = validateGraph(payload.graph, payload.triggerId);
      if (errors.length) return json(res, 400, { errors });
      const { targetNodeId, sessionKey } = payload;
      if (
        (publicRequest || sessionKey !== undefined) &&
        (typeof sessionKey !== "string" || !/^[a-f0-9-]{36}$/i.test(sessionKey))
      ) {
        return json(res, 400, { error: "Invalid execution session" });
      }
      let previousRuns = [];
      if (targetNodeId !== undefined) {
        if (!sessionKey || typeof targetNodeId !== "string" || !targetNodeId) {
          return json(res, 400, {
            error: "Invalid execution target or session",
          });
        }
        const scope = planExecutionTarget(
          payload.graph,
          payload.triggerId,
          targetNodeId,
        );
        previousRuns = [...runStore.values()]
          .reverse()
          .filter(
            (run) =>
              ownerStore.get(run.id) === sessionKey &&
              run.workflowId === payload.graph.id &&
              run.status === "success",
          )
          .slice(0, 10)
          .reverse();
        const writes = payload.graph.nodes.filter(
          (node) =>
            scope.has(node.id) &&
            node.type === "httpRequest" &&
            ["POST", "PUT", "PATCH", "DELETE"].includes(
              String(node.data?.config?.method).toUpperCase(),
            ),
        );
        if (writes.length && payload.confirmWrites !== true) {
          return json(res, 409, {
            code: "CONFIRM_WRITES",
            error: "這次測試可能會發送修改外部資料的 HTTP 請求，是否繼續？",
          });
        }
      }
      const id = randomUUID();
      const controller = new AbortController();
      if (publicRequest) {
        for (const key of publicRuns.keys()) {
          if (publicRuns.size < 8) break;
          if (publicActive.has(key)) continue;
          publicRuns.delete(key);
          publicOwners.delete(key);
        }
        setTimeout(() => {
          publicActive.get(id)?.abort();
          publicRuns.delete(id);
          publicOwners.delete(id);
        }, 5 * 60_000).unref();
      }
      if (sessionKey) ownerStore.set(id, sessionKey);
      const placeholder = { id, status: "queued", nodeRuns: [] };
      runStore.set(id, placeholder);
      activeStore.set(id, controller);
      void runWorkflow(payload.graph, {
        triggerId: payload.triggerId,
        targetNodeId,
        previousRuns,
        runId: id,
        signal: controller.signal,
        fetchImpl: publicRequest ? publicFetch : fetch,
        onEvent: (run) => {
          if (!runStore.has(id)) return;
          if (publicRequest && JSON.stringify(run).length > 8_000_000) {
            controller.abort();
            runStore.set(id, { ...placeholder, status: "failed", error: "公開流程結果超過大小上限。" });
            return;
          }
          if (!(publicRequest && controller.signal.aborted && runStore.get(id)?.status === "failed")) {
            runStore.set(id, run);
          }
        },
      })
        .catch((error) => {
          if (!runStore.has(id)) return;
          runStore.set(id, {
            ...runStore.get(id),
            status: "failed",
            error: error.message,
          });
        })
        .finally(() => activeStore.delete(id));
      return json(res, 202, { runId: id });
    } catch (e) {
      return json(res, 400, { error: e.message });
    }
  }
  json(res, 404, { error: "Not found" });
});
server.listen(port, host, () =>
  console.log(`Execution API http://${host}:${port}`),
);
