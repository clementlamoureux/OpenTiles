// Free-play recordings (see freeplay/recorder.ts), in IndexedDB on this device only.
import { db } from './db';
import type { Recording } from './db';

export type { Recording };

/** Every recording, newest first. */
export async function listRecordings(): Promise<(Recording & { id: number })[]> {
  const rows = await db.recordings.orderBy('createdAt').reverse().toArray();
  return rows.filter((r): r is Recording & { id: number } => r.id !== undefined);
}

/** Saves a new recording; returns its id. */
export async function addRecording(recording: Omit<Recording, 'id'>): Promise<number> {
  return db.recordings.add(recording);
}

export async function renameRecording(id: number, title: string): Promise<void> {
  await db.recordings.update(id, { title: title.trim().slice(0, 200) });
}

export async function deleteRecording(id: number): Promise<void> {
  await db.recordings.delete(id);
}
