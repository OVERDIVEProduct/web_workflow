import { useEffect, useRef, useState } from "react";
import { resolveHttpEntries } from "../../../../../../../packages/shared/src/httpParameters.js";
import type { Config, Outcome } from "./httpRequestTypes";
import { evaluate, evaluateBody } from "./httpRequestUtils";

export function useHttpRequestExecution(config: Config, parsed: { value: unknown; error: string }, resetPage: () => void) {
  const [result, setResult] = useState<Outcome | null>(null);
  const [status, setStatus] = useState<"idle" | "running" | "success" | "failed" | "cancelled">("idle");
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStatus("cancelled");
    setError("已停止等待回應；若請求已發出，外部服務仍可能處理。");
  };

  const run = async () => {
    if (parsed.error) {
      setError("INPUT JSON 錯誤：" + parsed.error);
      return;
    }
    setResult(null);
    setError("");
    setStatus("running");
    resetPage();
    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = performance.now();
    const timeout = setTimeout(() => controller.abort("timeout"), Math.max(1000, Math.min(60000, config.timeout)));
    try {
      const raw = evaluate(config.url, parsed.value, config.urlMode);
      const url = new URL(raw);
      if (!["http:", "https:"].includes(url.protocol)) throw Error("只允許 HTTP / HTTPS 網址");
      // Local demo restriction, not a security boundary. Browser CORS still applies.
      if (!["tcgbusfs.blob.core.windows.net", "jsonplaceholder.typicode.com", "httpbin.org"].includes(url.hostname))
        throw Error("此網址不在展示版的允許清單中");
      for (const [name, value] of resolveHttpEntries(config.query, parsed.value)) url.searchParams.append(name, value);
      const headers: Record<string, string> = {};
      for (const row of config.headers) if (row.enabled && row.name) headers[row.name] = evaluate(row.value, parsed.value, row.valueMode);
      const method = config.method;
      const body = config.bodyEnabled && !["GET", "HEAD"].includes(method) ? evaluateBody(config.body, parsed.value, config.bodyMode) : undefined;
      if (body) {
        JSON.parse(body);
        if (!Object.keys(headers).some((header) => header.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
      }
      const response = await fetch(url.toString(), { method, headers, body, signal: controller.signal, redirect: "manual", credentials: "omit" });
      const responseText = method === "HEAD" ? "" : await response.text();
      const responseBytes = new Blob([responseText]).size;
      if (responseBytes > 5 * 1024 * 1024) throw Error("回應超過 5 MB 展示限制");
      const type = responseText ? (() => { try { JSON.parse(responseText); return "json" as const; } catch { return "text" as const; } })() : "empty" as const;
      const data: unknown = type === "json" ? JSON.parse(responseText) : type === "text" ? responseText : null;
      const headersOut: Record<string, string> = {};
      response.headers.forEach((value, key) => { headersOut[key] = value; });
      if (controller.signal.aborted) return;
      setResult({ statusCode: response.status, statusText: response.statusText, headers: headersOut, data, type, durationMs: Math.round(performance.now() - startedAt), responseBytes, itemCount: type === "json" ? Array.isArray(data) ? data.length : 1 : type === "empty" ? 0 : null });
      setStatus(response.ok ? "success" : "failed");
      if (!response.ok) setError(`外部 API 回傳 HTTP ${response.status}`);
    } catch (cause) {
      if (controller.signal.aborted) {
        setStatus("cancelled");
        setError(controller.signal.reason === "timeout" ? "請求逾時" : "已取消等待回應");
      } else {
        setStatus("failed");
        setError((cause instanceof Error ? cause.message : "請求失敗") + "。若是 Failed to fetch，可能是 API CORS 政策或網路問題。");
      }
    } finally {
      clearTimeout(timeout);
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  return { result, setResult, status, error, setError, run, cancel };
}
