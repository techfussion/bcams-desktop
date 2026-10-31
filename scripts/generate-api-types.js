#!/usr/bin/env node
/**
 * BCAMS Desktop — OpenAPI Type Generator (C2.4 / L7)
 *
 * Reads the frozen OpenAPI v1 specification, ensures distinct operationIds across
 * route aliases, and generates strictly typed interfaces via openapi-typescript.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const sourcePath = fs.existsSync(path.resolve(__dirname, '../../bcams-be/docs/programme/backend/openapi.json'))
  ? path.resolve(__dirname, '../../bcams-be/docs/programme/backend/openapi.json')
  : path.resolve(__dirname, '../docs/openapi.json');

const targetSchemaPath = path.resolve(__dirname, '../src/api/generated/schema.ts');
const tempSpecPath = path.resolve(__dirname, '../docs/openapi-dedup.json');

console.log(`Reading OpenAPI specification from: ${sourcePath}`);
const spec = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));

// Deduplicate operationIds across route aliases (e.g. /admin-users vs /admin/users)
const seen = new Set();
let duplicates = 0;

for (const [pathUrl, pathItem] of Object.entries(spec.paths)) {
  for (const [method, op] of Object.entries(pathItem)) {
    if (op && typeof op === 'object' && op.operationId) {
      if (seen.has(op.operationId)) {
        duplicates++;
        const safeSuffix = pathUrl.replace(/[^a-zA-Z0-9]/g, '_');
        op.operationId = `${op.operationId}_${safeSuffix}`;
      }
      seen.add(op.operationId);
    }
  }
}

if (duplicates > 0) {
  console.log(`Deduplicated ${duplicates} alias operationIds for TypeScript interface emission.`);
}

fs.writeFileSync(tempSpecPath, JSON.stringify(spec, null, 2), 'utf8');

const openapiTsBin = path.resolve(__dirname, '../node_modules/.bin/openapi-typescript');
execSync(`"${openapiTsBin}" "${tempSpecPath}" -o "${targetSchemaPath}"`, {
  stdio: 'inherit',
});

if (fs.existsSync(tempSpecPath)) {
  fs.unlinkSync(tempSpecPath);
}

console.log(`Successfully emitted TypeScript definitions to: ${targetSchemaPath}`);

