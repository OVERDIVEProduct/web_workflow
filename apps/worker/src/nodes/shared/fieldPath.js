import { parseSplitOutFieldPath, readSplitOutField } from '../../../../../packages/shared/src/splitOutConfig.js';
export const field = (json, path) => {
  const segments = parseSplitOutFieldPath(path);
  if (!segments) throw Error(`Invalid field path: ${path}`);
  return readSplitOutField(json, segments);
};
