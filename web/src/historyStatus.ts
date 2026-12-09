// HISTORY AFTER REFRESH: is the Start screen's History still waiting for its first answer (server or the copy on this
// device)? Per lead id, so a load for one visitor never shows "loading" (or its result) on the next visitor's screen.
// Set by aiClient.loadEarlier (visitor by phone + email) and clientHome.loadClientHistory (a Client's own work).
import { create } from 'zustand';

// settled: the lead whose first answer (or kept copy / failure) is in; until then the card says it is looking, also on the
// very first paint of Start (before the load has even started)
export const useHistoryStatus = create<{ leadId: string; loading: boolean; settled: string }>(() => ({ leadId: '', loading: false, settled: '' }));
export const historyLoading = (leadId: string | undefined, loading: boolean) => {
  if (!leadId) return;
  if (loading) useHistoryStatus.setState({ leadId, loading: true });
  else if (useHistoryStatus.getState().leadId === leadId) useHistoryStatus.setState({ loading: false, settled: leadId });
  else useHistoryStatus.setState({ settled: leadId });
};
/** Still waiting for this lead's History (no answer yet, or a load running). */
export const historyBusyFor = (s: { leadId: string; loading: boolean; settled: string }, leadId: string | undefined) => !!leadId && (s.settled !== leadId || (s.loading && s.leadId === leadId));

/** Waits for a promise, at most ms (the session check must never hold History back for long). */
export const atMost = (p: Promise<unknown>, ms: number) => Promise.race([p.catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
