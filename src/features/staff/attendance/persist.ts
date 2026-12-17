import { useStaffAttendanceStore } from './store';
import type { StaffAttendance } from './types';

const STORAGE_KEY = 'staff-attendance.v1';

type PersistShape = {
  attendances: StaffAttendance[];
};

export function hydrateStaffAttendanceFromStorage(): void {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;

    const parsed = JSON.parse(raw) as PersistShape;
    if (!parsed?.attendances || !Array.isArray(parsed.attendances)) return;

    const store = useStaffAttendanceStore();
    parsed.attendances.forEach((att) => {
      store.upsert(att, { silent: true });
    });

    console.info(
      '[staff-attendance] hydrated from localStorage:',
      parsed.attendances.length
    );
  } catch (error) {
    console.warn('[staff-attendance] hydration failed:', error);
  }
}

export function saveStaffAttendanceToStorage(): void {
  try {
    const store = useStaffAttendanceStore();
    const attendances = store.listAll();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ attendances }));
  } catch (error) {
    console.warn('[staff-attendance] save failed:', error);
  }
}

/**
 * ストア変更を購読し、デバウンス付きで localStorage に永続化する。
 * 未変更時は一切シリアライズ／I/O を行わない。
 */
export function subscribeStaffAttendancePersistence(debounceMs = 500): () => void {
  const store = useStaffAttendanceStore();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (!dirty) return;
    dirty = false;
    saveStaffAttendanceToStorage();
  };

  const unsubscribe = store.subscribe(() => {
    dirty = true;
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      if (!dirty) return;
      dirty = false;
      saveStaffAttendanceToStorage();
    }, debounceMs);
  });

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
  }

  return () => {
    unsubscribe();
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('beforeunload', flush);
    }
    flush();
  };
}
