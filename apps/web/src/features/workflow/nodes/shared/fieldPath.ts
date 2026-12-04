export const fieldPath = (s: string) =>
  s
    .trim()
    .replace(/^{{\s*\$json\./, "")
    .replace(/\s*}}$/, "")
    .replace(/^\$json\./, "");
