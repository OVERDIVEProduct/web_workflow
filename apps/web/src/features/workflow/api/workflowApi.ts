import type { WorkflowDocument } from "../types/workflow";

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8787").replace(/\/$/, "");

export async function fetchWorkflowDocument(id: string): Promise<WorkflowDocument | null> {
  const response = await fetch(`${apiBaseUrl}/api/workflows/${encodeURIComponent(id)}`, { credentials: 'include' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Workflow API GET failed: ${response.status}`);
  const payload = (await response.json()) as { id: string; name: string; graph: WorkflowDocument };
  if (!payload.graph || !Array.isArray(payload.graph.nodes) || !Array.isArray(payload.graph.edges)) {
    throw new Error("Workflow API returned an invalid graph");
  }
  return { id: payload.id, nodes: payload.graph.nodes, edges: payload.graph.edges };
}

export async function saveWorkflowDocument(document: WorkflowDocument): Promise<void> {
  const response = await fetch(`${apiBaseUrl}/api/workflows/${encodeURIComponent(document.id)}`, {
    method: "PUT",
    credentials: 'include',
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: document.id,
      graph: { nodes: document.nodes, edges: document.edges },
    }),
  });
  if (!response.ok) throw new Error(`Workflow API PUT failed: ${response.status}`);
}
