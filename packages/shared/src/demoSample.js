export const demoStationsUrl = 'https://tcgbusfs.blob.core.windows.net/dotapp/youbike/v2/youbike_immediate.json';

function configured(rows) {
  return Array.isArray(rows) ? rows.some(row => row?.enabled !== false && row?.name) :
    Object.keys(rows ?? {}).length !== 0;
}

// Imported boards receive fresh IDs. Match the request itself so the UI and
// the isolated executor agree about when an offline retry is possible.
export function demoStationRequest(nodes) {
  const requests = nodes.filter(node => node.type === 'httpRequest');
  if (requests.length !== 1 || nodes.some(node => node.type === 'discord' || node.type === 'scheduleTrigger')) return;
  const config = requests[0].data?.config;
  if (config?.url === demoStationsUrl && config.urlMode !== 'expression' &&
      String(config.method ?? 'GET').toUpperCase() === 'GET' && !config.bodyEnabled &&
      !configured(config.query) && !configured(config.headers)) return requests[0];
}
