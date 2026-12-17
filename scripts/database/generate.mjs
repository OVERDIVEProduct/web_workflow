import {verifyMigrationManifest, verifyErd} from './migration-manifest.mjs';
verifyMigrationManifest();
verifyErd();
await import('./build-overdrive-schema-sql.mjs');
await import('./build-board-schema-sql.mjs');
