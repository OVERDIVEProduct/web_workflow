import {verifyMigrationManifest, verifyErd} from './migration-manifest.mjs';
verifyMigrationManifest();
verifyErd();
await import('./build-s14-schema-sql.mjs');
