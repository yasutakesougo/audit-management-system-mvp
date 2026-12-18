// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const fixturePath = 'tests/unit/fixtures/indexAuditIndexedFields.json';
const baseline = JSON.parse(readFileSync(join(root, fixturePath), 'utf8')) as Record<string, string[]>;

function audit(fixture: unknown, args = ['--offline', '--json']) {
  const cwd = mkdtempSync(join(tmpdir(), 'index-audit-offline-'));
  try {
    mkdirSync(join(cwd, 'tests/unit/fixtures'), { recursive: true });
    if (fixture !== undefined) writeFileSync(join(cwd, fixturePath), JSON.stringify(fixture));
    // Even when a working-looking credential appears in local config, offline must not read it.
    writeFileSync(join(cwd, '.env'), 'SP_TOKEN=OFFLINE_DOTENV_SENTINEL\n');
    const preload = 'data:text/javascript,' + encodeURIComponent(
      "globalThis.fetch = () => { throw Error('OFFLINE_FETCH_SENTINEL'); };",
    );
    const result = spawnSync(process.execPath, [
      '--import', pathToFileURL(join(root, 'node_modules/tsx/dist/loader.mjs')).href,
      '--import', preload, join(root, 'scripts/ops/index-audit.ts'), ...args,
    ], {
      cwd, encoding: 'utf8', timeout: 15000,
      env: { PATH: process.env.PATH, TSX_TSCONFIG_PATH: join(root, 'tsconfig.json') },
    });
    if (result.error) throw result.error;
    expect(result.stdout + result.stderr).not.toMatch(/OFFLINE_(FETCH|DOTENV)_SENTINEL/);
    expect(existsSync(join(cwd, 'docs/nightly-patrol/index-pressure.json'))).toBe(false);
    return result;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

describe('Index Audit offline CI gate', () => {
  it('requires positive list and field coverage without claiming production verification', () => {
    const r = audit(baseline);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ mode: 'offline-fixture', productionVerified: false });
    const { results } = JSON.parse(r.stdout);
    expect(results).toHaveLength(12);
    expect(results.flatMap((list: { okIndexes: unknown[] }) => list.okIndexes)).toHaveLength(21);
    expect(results.every((list: { status: string }) => list.status === 'PASS')).toBe(true);
  });

  it('uses the existing registry alias to recognize a drifted indexed field', () => {
    const r = audit({ ...baseline, DailyRecordRows: ['Parent_x0020_ID', 'UserID'] });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).results).toContainEqual(expect.objectContaining({
      list: 'DailyRecordRows',
      okIndexes: expect.arrayContaining([
        { internalName: 'ParentID', physicalName: 'Parent_x0020_ID', drifted: true },
      ]),
    }));
  });

  it('fails when the required field exists only in another fixture list', () => {
    const r = audit({ ...baseline, DailyRecordRows: ['ParentID'], ActivityDiary: ['Date', 'UserID'] });
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout).results).toContainEqual(expect.objectContaining({
      list: 'DailyRecordRows', status: 'FAIL', missingIndexes: ['UserID'],
    }));
  });

  it('fails for a missing list, invalid field shape, or missing fixture', () => {
    const incomplete = { ...baseline };
    delete incomplete.Users_Master;
    for (const fixture of [incomplete, { ...baseline, Users_Master: [null] }, undefined]) {
      expect(audit(fixture).status).toBe(1);
    }
  });

  it('rejects a misspelled offline flag before any auth or writes', () => {
    expect(audit(baseline, ['--offine']).status).toBe(1);
  });
});
