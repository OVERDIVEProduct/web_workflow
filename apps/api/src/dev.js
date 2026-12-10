const port = Number(process.env.PORT ?? 8787);

try {
  const response = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(1500) });
  if (response.ok) {
    const health = await response.json();
    if (health.ok === true && health.database === 'up') {
      console.log(`API already running and healthy at http://127.0.0.1:${port}`);
      process.exit(0);
    }
  }
} catch {
  // No healthy API is listening; start a new development server below.
}

await import('./server.js');
