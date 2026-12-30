/**
 * SharePoint List — Read Operations
 *
 * Paginated / single-item read helpers.
 * All functions accept `SpFetchFn` + `NormalizePathFn` via closure injection.
 */

import { isDebugFlag } from '@/lib/debugFlag';
import { auditLog } from '@/lib/debugLogger';
import { readEnv } from '@/lib/env';

import { buildItemPath, resolveListPath } from './helpers';
import type { NormalizePathFn, SpFetchFn } from './spLists';
import type { JsonRecord, ListItemsOptions, SpRequestInit } from './types';
import { evaluateQueryRisk, enforceQueryPolicy } from './queryGuard';
import { beginSpQueryTelemetry, endSpQueryTelemetry } from './telemetry';

// ── Read helpers ────────────────────────────────────────────────────────────

/**
 * Fetch all items from a list by its display title (legacy API).
 * Prefer `listItems` for new code — it supports GUID identifiers and paging.
 */
export async function getListItemsByTitle<T>(
  spFetch: SpFetchFn,
  listTitle: string,
  select?: string[],
  filter?: string,
  orderby?: string,
  top: number = 500,
  signal?: AbortSignal,
  options: ListItemsOptions = {},
): Promise<T[]> {
  const { spOptions } = options;
  const buildPath = (sel?: string[]) => {
    const params = new URLSearchParams();
    if (sel?.length) params.append('$select', sel.join(','));
    if (filter) params.append('$filter', filter);
    if (orderby) params.append('$orderby', orderby);
    params.append('$top', String(top));
    return `/lists/getbytitle('${encodeURIComponent(listTitle)}')/items?${params.toString()}`;
  };

  try {
    const res = await spFetch(buildPath(select), { signal, spOptions });
    const data = await res.json();
    return data.value || [];
  } catch (error) {
    // 400 (Bad Request) または 500 (Internal Server Error) の場合は列名のドリフトや行サイズ制限を疑い、再試行
    const spError = error as { status?: number; message?: string };
    const status = spError?.status;
    
    if (status === 400 || status === 500) {
      auditLog.warn('sp:read', `getListItemsByTitle fallback: retrying due to ${status}`, {
        listTitle,
        error: spError.message,
      });

      try {
        // まずは $select なしで試行 (SharePoint 側の自動解決に期待)
        const retryRes = await spFetch(buildPath(undefined), { signal, spOptions });
        const retryData = await retryRes.json();
        return retryData.value || [];
      } catch (retryError) {
        const spRetryError = retryError as { status?: number; message?: string };
        const retryStatus = spRetryError?.status;

        // 再試行も失敗なら、絶対に必要な最小限のシステム列のみで試行
        if (retryStatus === 400 || retryStatus === 500) {
          auditLog.error('sp:read', `getListItemsByTitle fallback: second retry with minimal fields due to ${retryStatus}`, {
            listTitle,
            error: spRetryError.message,
          });
          const minimalRes = await spFetch(
            buildPath(['Id', 'Title']),
            { signal, spOptions },
          );
          const minimalData = await minimalRes.json();
          return minimalData.value || [];
        }
        throw retryError;
      }
    }
    throw error;
  }
}

/**
 * Paginated item fetcher with support for GUID & title identifiers,
 * `$expand`, `$orderby`, `$filter`, and a page cap.
 */
export async function listItems<TRow = JsonRecord>(
  spFetch: SpFetchFn,
  normalizePath: NormalizePathFn,
  listIdentifier: string,
  options: ListItemsOptions = {},
): Promise<TRow[]> {
  const { pageCap, signal, requireComplete } = options;
  
  // 1. Evaluate Query Risk
  const evaluation = evaluateQueryRisk({
    listName: listIdentifier,
    queryKind: 'list',
    top: options.top,
    select: options.select,
    expand: options.expand ? options.expand.split(',') : undefined,
    orderBy: options.orderby,
    filter: options.filter
  });

  // 2. Enforce Policy (Phase 1.5: log high risk, but don't strictly throw yet)
  const guardResult = enforceQueryPolicy(evaluation, {
    throwOnHighRisk: false 
  });

  const sanitized = guardResult.sanitized;
  if (requireComplete && (
    (options.select && (options.select.length !== sanitized.select?.length || options.select.some(field => !sanitized.select?.includes(field)))) ||
    (options.filter && options.filter !== sanitized.filter)
  )) throw new Error('Complete observation projection or filter changed');
  const telemetryPayload = beginSpQueryTelemetry(sanitized, guardResult.riskLevel, guardResult.warningCodes);

  const params = new URLSearchParams();
  if (sanitized.select?.length) params.append('$select', sanitized.select.join(','));
  if (sanitized.filter) params.append('$filter', sanitized.filter);
  params.append('$orderby', sanitized.orderBy || 'ID asc');
  if (sanitized.expand?.length) params.append('$expand', sanitized.expand.join(','));
  params.append('$top', String(sanitized.top));

  const basePath = resolveListPath(listIdentifier);
  const query = params.toString();
  const initialPath = query ? `${basePath}/items?${query}` : `${basePath}/items`;

  const AUDIT_DEBUG = isDebugFlag(readEnv('VITE_AUDIT_DEBUG', ''));
  if (AUDIT_DEBUG) {
    auditLog.debug('sp:read', 'list_items_start', { path: initialPath });
  }

  const rows: TRow[] = [];
  let nextPath: string | null = initialPath;
  let pages = 0;
  const visitedPaths = new Set<string>();
  const maxPages =
    typeof pageCap === 'number' && pageCap > 0
      ? Math.floor(pageCap)
      : Number.POSITIVE_INFINITY;

  let finalResponse: Response | undefined;
  let finalError: Error | unknown;
  let attemptCount = 0; // spFetch actually retries internally, this just shows higher level req count

  try {
    while (nextPath && pages < maxPages) {
      signal?.throwIfAborted();
      if (visitedPaths.has(nextPath)) {
        throw new Error(`SharePoint list pagination cycle detected at ${nextPath}`);
      }
      visitedPaths.add(nextPath);
      if (AUDIT_DEBUG) {
        auditLog.debug('sp:read', 'list_items_page', { path: nextPath });
      }
      attemptCount += 1;
      let res: Response | undefined = undefined;
      const maxRetries = 10; // 複数ドリフトへの連鎖許容上限
      let retries = 0;
      const removedFields = new Set<string>();

      while (retries < maxRetries) {
        try {
          res = await spFetch(nextPath, { signal, spOptions: options.spOptions });
          break; // 成功
        } catch (error) {
          const spError = error as { status?: number; message?: string };
          const status = spError?.status;

          // Once pagination has started, never retry a failed continuation with a
          // different projection: returning the first page would be a partial result.
          if (requireComplete || pages > 0) {
            throw error;
          }

          // 400 (Bad Request) または 500 (Internal Server Error) の場合にフィールド除去を試行
          if ((status === 400 || status === 500) && sanitized.select && sanitized.select.length > 2) {
            const errorMsg = spError.message || '';
            const match = errorMsg.match(/'([^']+)'/);
            const missingField = match?.[1];

            if (missingField && sanitized.select.includes(missingField) && !removedFields.has(missingField)) {
              auditLog.warn('sp:read', `listItems fallback retry ${retries + 1}: removing field "${missingField}" due to ${status}`, {
                listIdentifier,
                error: errorMsg,
              });

              // 呼び出し元へ通知（ドリフト記録など）
              options.onFieldRemoved?.(missingField, status, errorMsg);

              removedFields.add(missingField);
              sanitized.select = sanitized.select.filter(f => f !== missingField);

              // 検索対象の再構築
              const retryParams = new URLSearchParams();
              if (sanitized.select.length) retryParams.append('$select', sanitized.select.join(','));
              if (sanitized.filter) retryParams.append('$filter', sanitized.filter);
              if (sanitized.orderBy) retryParams.append('$orderBy', sanitized.orderBy);
              if (sanitized.expand?.length) retryParams.append('$expand', sanitized.expand.join(','));
              retryParams.append('$top', String(sanitized.top));

              nextPath = `${basePath}/items?${retryParams.toString()}`;
              retries++;
              continue;
            } else {
              // これ以上絞れない、または原因を特定できない場合は最小構成で緊急フォールバック
              auditLog.warn('sp:read', `listItems critical fallback: retrying with minimal fields (Id,Title) due to ${status} (unextractable or recursive)`, {
                listIdentifier,
                error: errorMsg,
              });

              options.onCriticalFallback?.(status, errorMsg);

              const fallbackParams = new URLSearchParams();
              fallbackParams.append('$select', 'Id,Title');
              if (sanitized.filter) fallbackParams.append('$filter', sanitized.filter);
              fallbackParams.append('$top', String(sanitized.top));
              
              const finalPath = `${basePath}/items?${fallbackParams.toString()}`;
              res = await spFetch(finalPath, { signal, spOptions: options.spOptions });
              break;
            }
          } else {
            throw error; // 修復不能なエラー
          }
        }
      }
      
      // もし loop を抜けた時点で成功していない（res 未定義）場合、最後の手段として最小構成で試行
      if (!res) {
        auditLog.error('sp:read', `listItems fallback limit reached (${maxRetries}). Forcing final minimal fallback.`, { listIdentifier });
        options.onCriticalFallback?.(500, 'fallback limit reached'); // status は仮定だが致命的
        const finalParams = new URLSearchParams();
        finalParams.append('$select', 'Id,Title');
        if (sanitized.filter) finalParams.append('$filter', sanitized.filter);
        finalParams.append('$top', String(sanitized.top));
        res = await spFetch(`${basePath}/items?${finalParams.toString()}`, { signal, spOptions: options.spOptions });
      }

      finalResponse = res;
      
      if (res.ok === false || (typeof res.status === 'number' && res.status >= 400)) {
        throw new Error(`SharePoint list request failed with HTTP ${res.status}`);
      }

      const parsedPayload: unknown = await res.json();
      if (
        parsedPayload === null ||
        typeof parsedPayload !== 'object' ||
        Array.isArray(parsedPayload) ||
        !Array.isArray((parsedPayload as { value?: unknown }).value)
      ) {
        throw new Error('SharePoint list response is missing a value array');
      }

      const payload = parsedPayload as {
        value?: unknown[];
        '@odata.nextLink'?: string;
        'odata.nextLink'?: string;
        nextLink?: string;
      };
      
      const batch = (Array.isArray(payload.value) ? payload.value : []) as TRow[];
      rows.push(...batch);
      pages += 1;

      if (requireComplete) {
        const links = [payload['@odata.nextLink'], payload['odata.nextLink'], payload.nextLink].filter(value => value != null);
        if (links.some(value => typeof value !== 'string' || value.trim() === '') || new Set(links).size > 1) {
          throw new Error('Invalid SharePoint continuation metadata');
        }
      }
      const nextLinkRaw =
        typeof payload['@odata.nextLink'] === 'string'
          ? payload['@odata.nextLink']
          : typeof payload['odata.nextLink'] === 'string'
            ? payload['odata.nextLink']
            : typeof payload.nextLink === 'string'
              ? payload.nextLink
              : null;
      if (!nextLinkRaw) {
        if (requireComplete && batch.length >= (sanitized.top ?? 200)) throw new Error('Incomplete SharePoint observation: full page without continuation');
        nextPath = null;
        continue;
      }
      const normalizedNextPath = normalizePath(nextLinkRaw);
      if (/^https?:\/\//i.test(normalizedNextPath)) {
        throw new Error('SharePoint list pagination link resolved outside the configured SharePoint origin');
      }
      if (requireComplete) {
        const [path, query] = normalizedNextPath.split('?');
        const continuation = new URLSearchParams(query);
        // Do not accept a same-list continuation that changes or omits the original query.
        // A provider that supplies only a token is UNKNOWN, not a clean observation.
        if (path !== initialPath.split('?')[0] || normalizedNextPath.includes('#') ||
          [...params.keys()].some(key => JSON.stringify(params.getAll(key)) !== JSON.stringify(continuation.getAll(key))) ||
          [...continuation.keys()].some(key => !params.has(key) && key !== '$skiptoken' && key !== '$skip')) {
          throw new Error('Incomplete SharePoint observation: continuation differs from the requested query');
        }
      }
      nextPath = normalizedNextPath;
    }
    if (requireComplete && nextPath) throw new Error('Incomplete SharePoint observation: page cap reached');
  } catch (err) {
    finalError = err;
    throw err;
  } finally {
    // 2. End Telemetry
    endSpQueryTelemetry({
      payload: telemetryPayload,
      response: finalResponse,
      error: finalError,
      retryCount: Math.max(0, attemptCount - 1), 
      resultCount: rows.length
    });
  }

  return rows;
}

/**
 * Fetch a single item by numeric ID.
 */
export async function getItemById<T>(
  spFetch: (path: string, init?: SpRequestInit) => Promise<Response>,
  listTitle: string,
  id: number,
  options: ListItemsOptions = {},
): Promise<T> {
  const { select = [], signal } = options;
  let currentSelect = [...select];
  const maxRetries = 10;
  let retries = 0;
  const removedFields = new Set<string>();

  while (retries < maxRetries) {
    const path = buildItemPath(listTitle, id, currentSelect);
    try {
      const res = await spFetch(path, { signal, spOptions: options.spOptions });
      return (await res.json()) as T;
    } catch (error) {
      const spError = error as { status?: number; message?: string };
      const status = spError?.status;

      if ((status === 400 || status === 500) && currentSelect.length > 2) {
        const errorMsg = spError.message || '';
        const match = errorMsg.match(/'([^']+)'/);
        const missingField = match?.[1];

        if (missingField && currentSelect.includes(missingField) && !removedFields.has(missingField)) {
          options.onFieldRemoved?.(missingField, status, errorMsg);
          removedFields.add(missingField);
          currentSelect = currentSelect.filter(f => f !== missingField);
          retries++;
          continue;
        } else {
          // Critical fallback
          options.onCriticalFallback?.(status, errorMsg);
          const fallbackPath = buildItemPath(listTitle, id, ['Id', 'Title']);
          const res = await spFetch(fallbackPath, { signal, spOptions: options.spOptions });
          return (await res.json()) as T;
        }
      }
      throw error;
    }
  }
  
  // Final fallback if limit reached
  options.onCriticalFallback?.(500, 'fallback limit reached');
  const finalPath = buildItemPath(listTitle, id, ['Id', 'Title']);
  const res = await spFetch(finalPath, { signal, spOptions: options.spOptions });
  return (await res.json()) as T;
}

/**
 * Fetch a single item by numeric ID together with its ETag (for optimistic concurrency).
 */
export async function getItemByIdWithEtag<T>(
  spFetch: SpFetchFn,
  listTitle: string,
  id: number,
  select: string[] = [],
  signal?: AbortSignal,
): Promise<{ item: T; etag: string | null }> {
  const path = buildItemPath(listTitle, id, select);
  const res = await spFetch(path, signal ? { signal } : undefined);
  const item = (await res.json()) as T;
  const etag = res.headers.get('ETag');
  return { item, etag };
}
