import { schemaVersion } from './schemaContract.js';

const port = Number(process.env.PORT ?? 8787);
let existingHealth;
try {
  const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
  if (response.ok) existingHealth = await response.json();
} catch {
  // No healthy API is listening; start a new development server below.
}
if (existingHealth?.ok === true && existingHealth.database === 'up') {
  if (existingHealth.schemaVersion !== schemaVersion) throw new Error(`Stop the existing API: its schema version differs from ${schemaVersion}.`);
  console.log(`API already running and healthy at http://127.0.0.1:${port}`);
  process.exit(0);
}
await import('./server.js');
