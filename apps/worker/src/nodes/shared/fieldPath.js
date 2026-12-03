export const field = (json, path) => {
  if (!/^[$a-zA-Z_][\w$]*(?:\.[$a-zA-Z_][\w$]*|\[\d+\])*$/.test(path))
    throw Error(`Invalid field path: ${path}`);
  return path
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .reduce((v, k) => (v == null ? undefined : v[k]), json);
};
