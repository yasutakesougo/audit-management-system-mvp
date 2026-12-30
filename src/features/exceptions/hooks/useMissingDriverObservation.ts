import { useCallback, useEffect, useState } from 'react';
import { useSP } from '@/lib/spClient';
import { getActiveProviderType } from '@/lib/data/createDataProvider';
import { isSchedulesFeatureEnabled, shouldSkipLogin, shouldSkipSharePoint } from '@/lib/env';
import { useScheduleRepository } from '@/features/schedules/repositoryFactory';
import { jstCalendarDateKey, msUntilNextJstMidnight } from '@/features/today/transport/transportStatusLogic';
import type { ExceptionItem } from '../domain/exceptionLogic';
import { readMissingDriverObservation } from '../infra/readMissingDriverObservation';

const dateNow = () => jstCalendarDateKey(new Date().toISOString()) ?? '';
type Observation = { date: string; revision: number; status: 'loading' | 'ready' | 'unknown' | 'error'; items: ExceptionItem[]; observedAt?: string };
const empty: ExceptionItem[] = [];

/** Independently refreshed display source. Never mounts Today transport mutation effects. */
export function useMissingDriverObservation() {
  const repository = useScheduleRepository();
  const sp = useSP();
  const [date, setDate] = useState(dateNow);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<Observation>({ date, revision, status: 'loading', items: empty });
  const mode = !isSchedulesFeatureEnabled() ? 'unknown' : shouldSkipSharePoint() && getActiveProviderType() === 'memory'
    ? 'fixture' : !shouldSkipLogin() && getActiveProviderType() === 'sharepoint' ? 'sharepoint' : 'unknown';
  const refresh = useCallback(() => { setDate(dateNow()); setRevision(value => value + 1); }, []);
  useEffect(() => {
    const timer = window.setTimeout(refresh, msUntilNextJstMidnight());
    window.addEventListener('focus', refresh);
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', refresh); };
  }, [date, refresh]);
  useEffect(() => {
    const abort = new AbortController();
    let staleTimer: number | undefined;
    setState({ date, revision, status: 'loading', items: empty });
    void readMissingDriverObservation(sp, repository, mode, date, abort.signal).then(result => {
      if (abort.signal.aborted || date !== dateNow()) return;
      setState({ date, revision, ...result, observedAt: new Date().toISOString() });
      // A stale observation must not continue presenting a clear board as current.
      staleTimer = window.setTimeout(() => setState({ date, revision, status: 'unknown', items: empty }), 120_000);
    }).catch(() => {
      if (!abort.signal.aborted && date === dateNow()) setState({ date, revision, status: 'error', items: empty });
    });
    return () => { abort.abort(); if (staleTimer != null) window.clearTimeout(staleTimer); };
  }, [sp, repository, mode, date, revision]);
  const current = state.date === date && date === dateNow() && state.revision === revision;
  return { ...(current ? state : { status: 'loading' as const, items: empty }), mode, refresh };
}
