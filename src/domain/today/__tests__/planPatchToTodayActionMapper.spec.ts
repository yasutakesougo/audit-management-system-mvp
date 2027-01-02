import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanPatchForPlan } from '@/domain/isp/planPatch';
import { mapPlanPatchToTodayActionSource } from '../planPatchToTodayActionMapper';

function makePatch(overrides: Partial<PlanPatchForPlan> = {}): PlanPatchForPlan {
  return {
    id: 'patch-1',
    planningSheetId: 'sheet-1',
    baseVersion: '1',
    target: 'plan',
    before: {},
    after: { status: 'revision_pending' },
    reason: '会議結果の反映が必要',
    evidenceIds: ['meeting-1'],
    status: 'needs_update',
    dueAt: '2026-12-31',
    createdAt: '2026-04-12T00:00:00.000Z',
    updatedAt: '2026-04-12T00:00:00.000Z',
    ...overrides,
  };
}

describe('mapPlanPatchToTodayActionSource', () => {
  beforeEach(() => {
    // isPlanPatchOverdue compares UTC calendar days. Freeze only Date so the
    // pending and overdue fixtures never depend on the day CI happens to run.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-04-12T12:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('maps a pending patch into Today navigate action', () => {
    const result = mapPlanPatchToTodayActionSource({
      patch: makePatch(),
      userId: 'U001',
      userName: '山田太郎',
    });

    expect(result.sourceType).toBe('plan_patch');
    expect(result.title).toContain('計画更新');
    expect(result.payload).toMatchObject({
      patchId: 'patch-1',
      planningSheetId: 'sheet-1',
      userId: 'U001',
      path: '/support-planning-sheet/sheet-1?tab=planning',
    });
  });

  it('maps overdue patch title with deadline breach wording', () => {
    const result = mapPlanPatchToTodayActionSource({
      patch: makePatch({ dueAt: '2026-04-01' }),
      userId: 'U001',
      userName: '山田太郎',
    });

    expect(result.title).toContain('期限超過');
  });

  it.each([
    ['2026-12-30T23:59:59.999Z', '計画更新'],
    ['2026-12-31T23:59:59.999Z', '計画更新'],
    ['2027-01-01T00:00:00.000Z', '更新期限超過'],
  ])('uses UTC calendar-day deadline semantics at %s', (now, expectedTitle) => {
    vi.setSystemTime(new Date(now));
    const result = mapPlanPatchToTodayActionSource({
      patch: makePatch(),
      userId: 'U001',
      userName: '山田太郎',
    });

    expect(result.title).toContain(expectedTitle);
  });

  it('maps confirmed status and trims fallback displayName for boundary cases', () => {
    const result = mapPlanPatchToTodayActionSource({
      patch: makePatch({ status: 'confirmed', dueAt: '2026-04-01' }),
      userId: 'U001',
      userName: '   ',
    });

    expect(result.isCompleted).toBe(true);
    expect(result.title).toContain('計画更新');
    expect(result.title).not.toContain('更新期限超過');
    expect((result.payload as { userName: string }).userName).toBe('U001');
  });
});
