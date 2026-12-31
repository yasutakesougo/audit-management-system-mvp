import { useEffect, useMemo, useRef, useState } from 'react';
import { readEnv } from '@/lib/env';
import { isIrcFixtureReadClient } from './ircFixtureReadClient';
export { createIrcFixtureReadClient } from './ircFixtureReadClient';
import { readIrcStaffLanes, type IrcStaffLane, type IrcStaffReadClient } from '@/features/staff';
import { readIrcPlannedSchedules, type IrcPlannedSchedule } from '@/features/schedules';

type Mode = 'fixture' | 'unavailable';
type Observation<T> = { status: 'loading' | 'ready' | 'unknown'; items: T[] };
type Generation = { client: IrcStaffReadClient | null; day: string; mode: Mode; endpoint: string; lists: string };
type State = { generation: Generation; day: string; mode: Mode; staff: Observation<IrcStaffLane>; plans: Observation<IrcPlannedSchedule> };
const loading = <T>(): Observation<T> => ({ status: 'loading', items: [] });
const unknown = <T>(): Observation<T> => ({ status: 'unknown', items: [] });
const initial = (generation: Generation): State => ({ generation, day: generation.day, mode: generation.mode, staff: generation.mode === 'unavailable' ? unknown() : loading(), plans: generation.mode === 'unavailable' ? unknown() : loading() });

/** Real IRC remains HOLD until actor/resource/list authority can be independently proved. */
export function ircObservationMode(client: IrcStaffReadClient | null = null): Mode {
  return isIrcFixtureReadClient(client) ? 'fixture' : 'unavailable';
}

export function useIrcReadOnlyObservation(client: IrcStaffReadClient | null, day: string, requestedMode?: Mode) {
  // Existing injected reader tests can exercise the state machine only in the unit-test build.
  // Browser production code cannot opt arbitrary clients into fixture mode.
  const mode = requestedMode === 'unavailable' ? 'unavailable' :
    import.meta.env.MODE === 'test' && requestedMode === 'fixture' && client !== null ? 'fixture' : ircObservationMode(client);
  const endpoint = JSON.stringify(['VITE_SP_RESOURCE', 'VITE_SP_SITE_RELATIVE', 'VITE_SP_SITE'].map(key => readEnv(key, '')));
  const lists = JSON.stringify(['VITE_SP_LIST_STAFF', 'VITE_SP_LIST_STAFF_GUID', 'VITE_SCHEDULES_LIST_TITLE', 'VITE_SP_LIST_SCHEDULES'].map(key => readEnv(key, '')));
  // useSP captures its endpoint configuration in the client. If that same client
  // observes a different endpoint, require a new client rather than reading the
  // old endpoint under new labels. List changes do start a new observation.
  const boundEndpoints = useRef(new WeakMap<IrcStaffReadClient, string>());
  const bound = client === null ? undefined : boundEndpoints.current.get(client);
  const effectiveMode = bound !== undefined && bound !== endpoint ? 'unavailable' : mode;
  const generation = useMemo<Generation>(() => ({ client, day, mode: effectiveMode, endpoint, lists }), [client, day, effectiveMode, endpoint, lists]);
  const [state, setState] = useState<State>(() => initial(generation));
  useEffect(() => {
    const abort = new AbortController();
    setState(initial(generation));
    if (generation.mode !== 'unavailable' && client !== null) {
      boundEndpoints.current.set(client, generation.endpoint);
      const update = (patch: Partial<Pick<State, 'staff' | 'plans'>>) => {
        if (!abort.signal.aborted) setState(prev => prev.generation === generation ? { ...prev, ...patch } : prev);
      };
      void readIrcStaffLanes(client, abort.signal).then(items => {
        update({ staff: { status: 'ready', items } });
      }).catch(() => {
        update({ staff: unknown() });
      });
      void readIrcPlannedSchedules(client, generation.day, abort.signal).then(items => {
        update({ plans: { status: 'ready', items } });
      }).catch(() => {
        update({ plans: unknown() });
      });
    }
    return () => abort.abort();
  }, [client, generation]);
  // Suppress old state on the first render, before effect cleanup or network
  // completion, including A→B→A switches where the client object repeats.
  const current = state.generation === generation ? state : initial(generation);
  // The view never guesses a staff identity or shows titles without confirmed lanes.
  if (current.staff.status !== 'ready') return { ...current, plans: current.staff.status === 'unknown' ? unknown<IrcPlannedSchedule>() : loading<IrcPlannedSchedule>() };
  if (current.plans.status === 'ready') {
    const ids = new Set(current.staff.items.map(row => row.id));
    if (current.plans.items.some(plan => !ids.has(plan.staffId))) return { ...current, plans: unknown<IrcPlannedSchedule>() };
  }
  return current;
}
