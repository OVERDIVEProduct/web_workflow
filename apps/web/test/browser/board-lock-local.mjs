// Only the isolated Vite server loads this plugin. Production routing rejects
// demo/local IDs and forces server mode. Exercise the retained IndexedDB path
// with the editor's existing boardMode resolver, without changing lock logic.
export const localBoards = {
  name: "board-lock-local-fixture",
  enforce: "pre",
  // Never proxy an unmatched request to a developer's running services.
  configResolved(config) {
    config.server.proxy = undefined;
  },
  transformIndexHtml: {
    order: "pre",
    handler(html, ctx) {
      if (ctx.path === "/index.html")
        return html.replace(
          "/src/main.tsx",
          "/test/browser/board-lock-entry.tsx",
        );
    },
  },
  transform(code, id) {
    if (!id.endsWith("/features/workflow/components/WorkflowEditor.tsx"))
      return;
    const mode =
      /demoMode\s*\|\|\s*templateTest\s*\?\s*boardMode\(workflowId, catalogueMetadata\)\s*:\s*"server"/;
    if (!mode.test(code))
      throw Error("Review local board fixture after editor mode change");
    return code.replace(mode, "boardMode(workflowId, catalogueMetadata)");
  },
};
