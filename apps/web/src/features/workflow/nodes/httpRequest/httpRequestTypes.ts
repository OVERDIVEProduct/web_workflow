import type { ValueMode } from "../shared/parameterMapping";
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
export type InputTab = "JSON" | "Schema";
export type OutputTab = "Table" | "JSON" | "Schema";

export type HttpRow = {
  id: string;
  enabled: boolean;
  name: string;
  value: string;
  expression: boolean;
  valueMode?: ValueMode;
};

export type Config = {
  method: HttpMethod;
  url: string;
  urlMode?: ValueMode;
  auth: "None";
  query: HttpRow[];
  headers: HttpRow[];
  bodyEnabled: boolean;
  body: string;
  bodyMode?: ValueMode;
  timeout: number;
};

export type Outcome = {
  statusCode: number;
  statusText: string;
  headers: Record<string, string>;
  data: unknown;
  type: "json" | "text" | "empty";
  durationMs: number;
  responseBytes: number;
  itemCount: number | null;
};
