import { normalizeItems } from "../../../../../packages/shared/src/workflowData.js";
import { markItemOutputSource } from "../../itemLineage.js";
import { validatePublicUrl } from "../../publicHttp.js";
import { resolveMappedParameter as resolveMapped, resolveExpression as resolve } from "../../../../../packages/shared/src/expression.js";

function normalizeHttpRows(rows, json, runId, expressionContext) {
  if (Array.isArray(rows))
    return Object.fromEntries(
      rows
        .filter((r) => r.enabled !== false && r.name)
        .map((r) => [r.name, String(resolveMapped(r.value, r.valueMode, json, runId, expressionContext) ?? "")]),
    );
  return Object.fromEntries(
    Object.entries(rows || {}).map(([key, v]) => [
      key,
      String(resolve(v, json, runId, expressionContext) ?? ""),
    ]),
  );
}
async function callHttp(config, item, runId, signal, httpFetch, reportHttp, allowAnyHost = false, expressionContext = {}) {
  const context = { ...expressionContext, item };
  const url = new URL(String(resolveMapped(config.url || "", config.urlMode, item.json, runId, context)));
  const allow = (
    process.env.HTTP_ALLOWED_HOSTS ||
    "jsonplaceholder.typicode.com,httpbin.org,tcgbusfs.blob.core.windows.net,fakerapi.it"
  )
    .split(",")
    .map((s) => s.trim().toLowerCase());
  if (!allowAnyHost && !allow.includes(url.hostname.toLowerCase()))
    throw Error(`Host is not in HTTP_ALLOWED_HOSTS: ${url.hostname}`);
  validatePublicUrl(url);
  const query = normalizeHttpRows(config.query, item.json, runId, context);
  for (const [k, v] of Object.entries(query)) url.searchParams.append(k, v);
  const method = String(config.method || "GET").toUpperCase();
  if (!["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(method))
    throw Error("Invalid HTTP method");
  const headers = normalizeHttpRows(config.headers, item.json, runId, context);
  let body;
  if (config.bodyEnabled && method !== "GET" && method !== "HEAD") {
    const resolved = resolveMapped(config.body ?? "", config.bodyMode, item.json, runId, context);
    body = typeof resolved === "string" ? resolved : JSON.stringify(resolved);
    if (body) {
      JSON.parse(body);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type"))
        headers["Content-Type"] = "application/json";
    }
  }
  const configuredTimeout =
    config.timeout === undefined ? 30000 : Number(config.timeout);
  if (
    !Number.isFinite(configuredTimeout) ||
    configuredTimeout < 1000 ||
    configuredTimeout > 60000
  )
    throw Error("HTTP timeout must be between 1000 and 60000 ms");
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(
    () => controller.abort(new Error("HTTP request timed out")),
    configuredTimeout,
  );
  let response;
  let content;
  const started = Date.now();
  try {
    response = await httpFetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
      redirect: "manual",
    });
    const sizeHeader = Number(response.headers?.get?.("content-length") || 0);
    if (sizeHeader > 5 * 1024 * 1024) throw Error("HTTP response exceeds 5 MB");
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks = [];
      let length = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > 5 * 1024 * 1024) {
            await reader.cancel();
            throw Error("HTTP response exceeds 5 MB");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      content = new TextDecoder().decode(
        Buffer.concat(
          chunks.map((c) => Buffer.from(c)),
          length,
        ),
      );
    } else {
      content = await response.text();
      if (Buffer.byteLength(content, "utf8") > 5 * 1024 * 1024)
        throw Error("HTTP response exceeds 5 MB");
    }
    if (controller.signal.aborted)
      throw controller.signal.reason || Error("HTTP request cancelled");
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted)
      throw Error("HTTP request timed out");
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.("abort", abort);
  }
  reportHttp?.({
    statusCode: response.status,
    statusText: response.statusText,
    method,
    durationMs: Date.now() - started,
    responseBytes: Buffer.byteLength(content, "utf8"),
    contentType: response.headers?.get?.("content-type") || "",
  });
  if (response.status >= 300 && response.status < 400)
    throw Error(`HTTP redirect disallowed (${response.status})`);
  if (!response.ok)
    throw Error(`HTTP ${response.status} ${response.statusText}`);
  if (!content) return [];
  let value;
  try {
    value = JSON.parse(content);
  } catch {
    if (config.responseFormat === "json")
      throw Error("HTTP response is not valid JSON");
    value = content;
  }
  return config.keepResponseAsOneItem
    ? normalizeItems({ response: value })
    : normalizeItems(value);
}

export async function executeHttpRequest(
  config,
  input,
  runId,
  signal,
  httpFetch,
  reportHttp,
  allowAnyHost,
  maxItems,
  expressionContext = {},
) {
  const values = [];
  for (const [index, item] of input.entries()) {
    if (signal.aborted) throw Error("Cancelled");
    try {
      values.push(
        ...(await callHttp(
          config,
          item,
          runId,
          signal,
          httpFetch,
          reportHttp,
          allowAnyHost,
          expressionContext,
        )).map((outputItem) => markItemOutputSource(outputItem, item.itemId)),
      );
    } catch (error) {
      throw Error(
        `HTTP input item ${index + 1}/${input.length}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (values.length > maxItems) throw Error("Item limit exceeded");
  }
  return { main: values };
}
