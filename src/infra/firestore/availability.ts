import { get, getFlag } from '@/env';

/**
 * Lightweight Firebase write availability check without importing the Firebase SDK.
 * Keeps initial AppShell telemetry callers free of static `firebase/*` dependencies.
 */
export function isFirestoreWriteAvailable(): boolean {
  const isE2E = getFlag('VITE_E2E', false);
  if (isE2E) return false;
  const apiKey = get('VITE_FIREBASE_API_KEY');
  return !!apiKey && apiKey !== 'undefined' && apiKey !== 'null';
}
