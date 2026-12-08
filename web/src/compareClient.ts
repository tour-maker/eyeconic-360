// STUB: the server side of Compare (saved compare sets, the kept option) is built separately; the real version replaces
// this file. Until then nothing is sent: saveCandidates resolves null, keepCandidate does nothing.
export type Candidate = { generationId: string | null; version?: number; label: string; price?: number | null; choice: unknown; imageUrl?: string | null };

/** Save the compared options of one category (idempotent by roomId + generationId). Returns the compare set id. */
export async function saveCandidates(roomId: string, category: string, items: Candidate[]): Promise<string | null> {
  void roomId; void category; void items;
  return null;
}

/** "Keep this": the option whose picture became the next version. */
export async function keepCandidate(setId: string | null, roomId: string, generationId: string | null, version: number): Promise<void> {
  void setId; void roomId; void generationId; void version;
}
