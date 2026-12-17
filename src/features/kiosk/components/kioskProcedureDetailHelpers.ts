import type { SaveConfirmation } from '@/features/daily/hooks/useExecutionRecord';
import type { ExecutionRecord } from '@/features/daily/domain/executionRecordTypes';

export type RecordSnapshot = {
  id: string;
  status: string;
  recordedAt: string;
  memo: string;
} | null;

export const createRecordSnapshot = (r: ExecutionRecord | undefined): RecordSnapshot => {
  if (!r) return null;
  return {
    id: String(r.id ?? ''),
    status: String(r.status ?? ''),
    recordedAt: String(r.recordedAt ?? ''),
    memo: String(r.memo ?? ''),
  };
};

export type ShapedSaveConfirmation = Extract<SaveConfirmation, { outcome: 'unique' | 'unclassified' }>;

const isShapedSaveConfirmation = (
  value: unknown,
  outcome: ShapedSaveConfirmation['outcome'],
): value is ShapedSaveConfirmation => {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<ShapedSaveConfirmation>;
  return candidate.outcome === outcome
    && typeof candidate.identityKey === 'string'
    && typeof candidate.generation === 'number'
    && typeof candidate.record === 'object'
    && candidate.record !== null;
};

export const isUniqueSaveConfirmation = (
  value: unknown,
): value is Extract<SaveConfirmation, { outcome: 'unique' }> => isShapedSaveConfirmation(value, 'unique');

// Positive evidence of a classifier-less local save, not a target match.
// useExecutionRecord.ts confirmSavedRecord returns outcome 'unclassified' only after
// commitUpsert's upsertRecord has resolved and classifyRef.current is absent.
export const isClassifierLessLocalSave = (
  value: unknown,
): value is Extract<SaveConfirmation, { outcome: 'unclassified' }> => isShapedSaveConfirmation(value, 'unclassified');

export const isSkippedSaveResult = (
  value: unknown,
): value is Extract<SaveConfirmation, { outcome: 'skipped' }> => (
  typeof value === 'object'
  && value !== null
  && (value as { outcome?: unknown }).outcome === 'skipped'
);

export const isRecordSnapshotEqual = (a: RecordSnapshot, b: RecordSnapshot): boolean => {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return (
    a.id === b.id &&
    a.status === b.status &&
    a.recordedAt === b.recordedAt &&
    a.memo === b.memo
  );
};

export const EMPTY_ATTENDANCE_USER_CANDIDATES: string[] = [];

export const MOOD_CHIPS = ['落ち着いていた', '不安そう', '拒否あり', '興奮あり', '切り替え困難'] as const;
export const ACTION_CHIPS = ['見守り', '声かけ', '環境調整', '活動変更', '距離を取る', 'クールダウン'] as const;
export const RESULT_CHIPS = ['改善した', '変化なし', '悪化した', '途中で落ち着いた'] as const;

export const buildScheduleItemIdCandidates = (
  procedure: { id?: unknown; rowNo?: unknown } | null,
  slotKey: string | undefined,
  normalizeId: (value: unknown) => string,
): string[] => {
  const keys = new Set<string>();
  const push = (value: unknown) => {
    const normalized = normalizeId(value);
    if (normalized) keys.add(normalized);
  };

  const rowNo = normalizeId(procedure?.rowNo);
  const slotIndex = Number.parseInt(String(slotKey ?? ''), 10);
  const indexPlusOne = Number.isNaN(slotIndex) ? '' : String(slotIndex + 1);
  const rowCandidates = [rowNo, indexPlusOne].filter(Boolean);

  push(procedure?.id);
  // Do not add raw route-index based candidates.
  // route index is 0-based and can collide with rowNo-based persisted records.
  for (const rowCandidate of rowCandidates) {
    push(rowCandidate);
    push(`base-${rowCandidate}`);
    push(`row-${rowCandidate}`);
    push(`procedure-${rowCandidate}`);
    push(`slot-${rowCandidate}`);
    push(`slot_${rowCandidate}`);
    push(`step-${rowCandidate}`);
  }

  return Array.from(keys);
};

export type OutcomeHold = {
  screenKey: string;
  identityKey: string;
  seq: number;
  attemptId: number;
};

// The newer attempt keeps ownership of the hold. The release point is the
// later of the two ends, so only a recheck started after both ended clears it.
export function mergeOutcomeHold(existing: OutcomeHold | undefined, incoming: OutcomeHold): OutcomeHold {
  if (!existing) return incoming;
  const owner = existing.attemptId > incoming.attemptId ? existing : incoming;
  return { ...owner, seq: Math.max(existing.seq, incoming.seq) };
}
