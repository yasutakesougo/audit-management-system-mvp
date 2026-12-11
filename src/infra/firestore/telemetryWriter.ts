import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { getDb } from './client';

/**
 * Dynamically imported by lightweight telemetry callers so `firebase/firestore`
 * stays out of initial shell bundles while preserving full tree-shaking.
 */
export async function writeTelemetryDocument(
  collectionName: string,
  fields: Record<string, unknown>,
): Promise<void> {
  await addDoc(collection(getDb(), collectionName), {
    ...fields,
    ts: serverTimestamp(),
  });
}
