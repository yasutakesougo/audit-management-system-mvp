/**
 * SharePoint Client — Type Definitions (Single Source of Truth)
 *
 * Consolidated from former types.ts + spTypes.ts.
 * Every SP module imports types from this file only.
 */
import { auditLog } from '@/lib/debugLogger';
import { z } from 'zod';

// ─── Basic types ─────────────────────────────────────────────────

export type JsonRecord = Record<string, unknown>;

// ─── Retry types ─────────────────────────────────────────────────

export type RetryReason = 'throttle' | 'timeout' | 'server';

export type SharePointRetryMeta = {
  attempt: number;
  status?: number;
  reason: RetryReason;
  delayMs: number;
};

export interface SpClientOptions {
  onRetry?: (response: Response, meta: SharePointRetryMeta) => void;
}

// ─── Batch types ─────────────────────────────────────────────────

export type SharePointBatchOperation =
  | {
      kind: 'create';
      list: string;
      body: JsonRecord;
      headers?: Record<string, string>;
    }
  | {
      kind: 'update';
      list: string;
      id: number;
      body: JsonRecord;
      etag?: string;
      method?: 'PATCH' | 'MERGE';
      headers?: Record<string, string>;
    }
  | {
      kind: 'delete';
      list: string;
      id: number;
      etag?: string;
      headers?: Record<string, string>;
    };

export type SharePointBatchResult<T = unknown> = {
  ok: boolean;
  status: number;
  data?: T | string;
};

// ─── Field / List types ──────────────────────────────────────────

export type SpFieldType =
  | 'Text'
  | 'Note'
  | 'Choice'
  | 'MultiChoice'
  | 'Number'
  | 'Boolean'
  | 'Lookup'
  | 'DateTime'
  | 'Currency';

export interface SpFieldDef {
  internalName: string;
  type: SpFieldType;
  displayName?: string;
  description?: string;
  required?: boolean;
  /** SharePoint restrictions bypass: True ensures column is always created even if not marked required */
  forceCreate?: boolean;
  choices?: readonly string[];
  default?: string | number | boolean;
  lookupListId?: string;
  lookupFieldName?: string;
  allowMultiple?: boolean;
  dateTimeFormat?: 'DateOnly' | 'DateTime';
  richText?: boolean;
  addToDefaultView?: boolean;
  /** インデックスを付与する（5000件制限回避のため、フィルター対象フィールドに必須） */
  indexed?: boolean;
  /**
   * フィールド解決の候補名リスト。
   * 指定されている場合、既存フィールドのチェック時にこれらも含めて検索し、二重作成を防止する。
   */
  candidates?: readonly string[];
  /**
   * 健全性診断において、この列が欠落していても警告を発報しない（FAIL:0 / WARN 抑制方針）。
   */
  isSilent?: boolean;
  /**
   * 退役予定のレガシーな物理列名リスト。
   * 検出時に「乖離（Drift）」警告を出さず、「レガシー許容（Tolerated）」として扱う。
   */
  legacyCandidates?: readonly string[];
  /**
   * フィールド自体がレガシーであることを示すフラグ。
   */
  isLegacy?: boolean;
  /**
   * インフラ統治の 4 階層モデル (Phase 2):
   * - allow: レジストリ定義済み（正常）
   * - candidate: レジストリ未定義だがコード使用あり（レジストリ追加候補）
   * - provision: レジストリ未定義、コード使用なし、データあり（温存）
   * - keep-warn: データなし、コード使用なし、削除保留（ゾンビ候補）
   */
  governance?: 'allow' | 'candidate' | 'provision' | 'keep-warn';
}

export interface EnsureListOptions {
  baseTemplate?: number;
  /**
   * If true, prevents addFieldToList from being called for any field.
   * Useful for split architecture or when reaching SharePoint row limits.
   */
  preventPhysicalCreation?: boolean;
}

export interface ExistingFieldShape {
  InternalName: string;
  TypeAsString?: string;
  Required?: boolean;
  Indexed?: boolean;
}

export type FailedFieldReason =
  | 'row_size_limit'
  | 'indexed_column_limit'
  | 'http_error'
  | 'unknown';

export interface FailedFieldInfo {
  internalName: string;
  required: boolean;
  reason: FailedFieldReason;
  status?: number;
  detail?: string;
}

export interface EnsureListResult {
  listId: string;
  title: string;
  /** Fields that were attempted but not physically created. Present only when at least one attempt failed. */
  failedFields?: FailedFieldInfo[];
}

export interface SharePointListMetadata {
  Id?: string;
  Title?: string;
  d?: {
    Id?: string;
    Title?: string;
  };
}

// ─── Fields Cache types ──────────────────────────────────────────

export type FieldsCacheEntry = {
  v: 1;
  savedAt: number;
  listTitle: string;
  siteUrl: string;
  internalNames: string[];
};

// ─── E2E Debug ───────────────────────────────────────────────────

export type E2eDebugWindow = Window & {
  __E2E_BATCH_URL__?: string;
  __E2E_BATCH_ATTEMPTS__?: number;
};

// ─── Zod helper ──────────────────────────────────────────────────

export type SpListItems<T extends z.ZodTypeAny> = z.infer<T>[];

// ─── List items query ────────────────────────────────────────────

export type ListItemsOptions = {
  select?: string[];
  filter?: string;
  orderby?: string;
  expand?: string;
  top?: number;
  pageCap?: number;
  /** Read-only observation: reject incomplete paging or projection fallback. */
  requireComplete?: boolean;
  signal?: AbortSignal;
  /** ドリフトやゾンビ列が原因で 400 エラーが発生し、フィールドが除外された際の通知 */
  onFieldRemoved?: (fieldName: string, status: number, errorMsg: string) => void;
  /** 識別不能なエラーや連続失敗により、最小構成（Id, Title）への強制フォールバックが発生した際の通知 */
  onCriticalFallback?: (status: number, errorMsg: string) => void;
  /** SharePoint リクエスト制御オプション */
  spOptions?: SpRequestOptions;
};

export type WriteItemOptions = {
  signal?: AbortSignal;
  spOptions?: SpRequestOptions;
};

export type UpdateItemOptions = WriteItemOptions & {
  ifMatch?: string;
  /** Assignment saves pass `none` so a 412 does not replay the original body. */
  conflictRetry?: 'none';
};

// ─── Staff identifier ────────────────────────────────────────────

export type StaffIdentifier = { type: 'guid' | 'title'; value: string };

// ─── Response parsing ────────────────────────────────────────────

/**
 * Parse a SharePoint REST API list response with per-item Zod validation.
 * Invalid items are logged but not included in the result (Partial Failure pattern).
 */
export function parseSpListResponse<T extends z.ZodTypeAny>(
  json: unknown,
  itemSchema: T,
): z.infer<T>[] {
  // 1. Validate the outer OData envelope shape first
  const envelopeSchema = z.object({ value: z.array(z.unknown()).default([]) });
  const envelopeParsed = envelopeSchema.safeParse(json);

  if (!envelopeParsed.success) {
    auditLog.error('sp', 'envelope_mismatch', { error: envelopeParsed.error.format() });
    throw new Error('SharePoint response envelope validation failed. Expected { value: [...] }');
  }

  const rawItems = envelopeParsed.data.value;
  const validItems: z.infer<T>[] = [];
  const errors: { index: number; id?: unknown; issues: z.ZodFormattedError<unknown> }[] = [];

  // 2. Safely parse each item individually to support Partial Failures
  rawItems.forEach((rawItem, index) => {
    const itemParsed = itemSchema.safeParse(rawItem);
    if (itemParsed.success) {
      validItems.push(itemParsed.data);
    } else {
      // Capture identifier if available to help with tracing
      const id =
        (rawItem as Record<string, unknown>)?.Id ?? (rawItem as Record<string, unknown>)?.ID;
      errors.push({
        index,
        id,
        issues: itemParsed.error.format(),
      });
    }
  });

  // 3. Telemetry hook: Log specific item failures without crashing the whole list
  if (errors.length > 0) {
    auditLog.error(
      'sp',
      'partial_validation_failure',
      {
        failedCount: errors.length,
        totalCount: rawItems.length,
        errors,
      },
    );
  }

  return validItems;
}

// ─── Request types ───────────────────────────────────────────────

export interface SpRequestOptions {
  /** Suppress error logging for these status codes. Error will still be thrown if throwOnError is true. */
  quietStatuses?: number[];
  /** If true, do not log any errors to auditLog. */
  silent?: boolean;
  /** Disable automatic retry for this specific request. */
  skipRetry?: boolean;
  /** Custom timeout in ms to replace the default 30s timeout. */
  timeoutMs?: number;
  /** Explicitly set the number of retries for this request */
  retries?: number;
}

/** Opt-in metadata read contract; ordinary provisioning callers remain unchanged. */
export type SpListMetadataOptions = SpRequestOptions & {
  requireConsistentIdentity?: boolean;
  signal?: AbortSignal;
};

/** Extended RequestInit with SharePoint-specific steering options */
export type SpRequestInit = RequestInit & {
  spOptions?: SpRequestOptions;
};

// ─── XML / GUID helpers (re-exported from spSchema for backward compat) ──

export { escapeXml, trimGuidBraces, withGuidBraces } from './spSchema';
