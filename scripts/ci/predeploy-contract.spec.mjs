// @vitest-environment node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
const { test } = process.env.VITEST ? await import('vitest') : await import('node:test');
import { parse } from 'yaml';

const workflow = parse(readFileSync(resolve('.github/workflows/pre-deploy-gate.yml'), 'utf8'));
const source = (job) => JSON.stringify(job ?? null);

test('main push keeps the source gate and has no production credentials or broad output', () => {
  assert.deepEqual(workflow.on.push.branches, ['main']);
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  const auto = workflow.jobs['predeploy-gate'];
  const text = source(auto);
  for (const value of ['npm run lint', 'npm run typecheck', 'Hardcoded demo mode']) assert.ok(text.includes(value), value);
  assert.equal(auto.steps[0].with['persist-credentials'], false);
  assert.doesNotMatch(text, /secrets\.|nightly-patrol|upload-artifact|\bcurl\b|\bwrangler\b/);
  assert.match(text, /Production configuration: not verified/);
});

test('production configuration is explicitly opted in on main, separate and logs no IDs', () => {
  const option = workflow.on.workflow_dispatch.inputs.verify_production_config;
  assert.equal(option.type, 'boolean');
  assert.equal(option.default, false);
  const manual = workflow.jobs['production-config-check'];
  assert.match(manual.if, /github\.event_name == 'workflow_dispatch'.*github\.ref == 'refs\/heads\/main'.*inputs\.verify_production_config == true/);
  assert.deepEqual(manual.needs, ['predeploy-gate']);
  assert.equal(manual.steps.length, 1);
  assert.deepEqual(Object.keys(manual.steps[0].env).sort(), ['VITE_MSAL_CLIENT_ID', 'VITE_MSAL_TENANT_ID']);
  assert.doesNotMatch(manual.steps[0].run, /\bcurl\b|\bfetch\b|\bnode\b|\bnpm\b|\bwrangler\b|(?:echo|printf)[^\n]*\$\{/);
});
