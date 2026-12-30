import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { PAGE_ROUTE_PATTERNS } from '../apps/web/src/app/routes.ts';

const file = new URL('../infra/nginx/default.conf', import.meta.url);
const start = '    # BEGIN GENERATED PAGE ROUTES';
const end = '    # END GENERATED PAGE ROUTES';
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const pageRouteRegex = `^(?:${PAGE_ROUTE_PATTERNS.map(path => path.split('/').map(segment => segment.startsWith(':') ? '[^/]+' : escape(segment)).join('/')).join('|')})/*$`;

export async function generatePageRoutes(check = false) {
  const source = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n');
  const block = `${start}\n    # Source: apps/web/src/app/routes.ts; run npm run routes:generate.\n    location ~* ${pageRouteRegex} {\n        try_files /index.html =404;\n    }\n${end}`;
  const result = source.replace(new RegExp(`${start}[\\s\\S]*?${end}`), block);
  if (!source.includes(start) || !source.includes(end)) throw new Error('Missing page route markers.');
  if (check && result !== source) throw new Error('Nginx page routes are stale. Run npm run routes:generate.');
  if (!check) await writeFile(file, result);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await generatePageRoutes(process.argv.includes('--check'));
}
