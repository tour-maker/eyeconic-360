// "Prepare for offline": downloads the whole visitor site onto THIS browser, once, and proves it is stored.
import { useEffect, useState } from 'react';
import { canOffline, checkOffline, downloadAll, offlineStatus, registerWorker } from '../offline';

export function OfflineButton({ notify }: { notify(m: string, ok?: boolean): void }) {
  const [state, setState] = useState<'idle' | 'busy' | 'ready'>('idle');
  const [pct, setPct] = useState(0);
  useEffect(() => { if (canOffline() && offlineStatus()) checkOffline().then((c) => c.app && !c.missing && setState('ready')).catch(() => {}); }, []);
  const run = async () => {
    setState('busy');
    setPct(0);
    try {
      await registerWorker();
      const s = await downloadAll((d, t) => setPct(Math.floor((100 * d) / t)), true);
      const c = await checkOffline();
      if (!c.app || c.missing) throw new Error('Not everything was stored. Please try again.');
      const kept = await navigator.storage?.persist?.().catch(() => false);
      setState('ready');
      notify(`Ready for offline on this browser: ${s.files} files, ${(s.bytes / 1048576).toFixed(1)} MB.${kept ? '' : ' Open the site here once a day so the browser keeps it.'}`, true);
    } catch (e) {
      setState('idle');
      notify((e as Error).message);
    }
  };
  const s = offlineStatus();
  return (
    <button className="abtn" onClick={run} disabled={state === 'busy' || !canOffline()} data-testid="prepare-offline" data-state={state}
      title={!canOffline() ? 'Works on the built site, not in development' : state === 'ready' && s ? `${s.files} files, stored ${new Date(s.at).toLocaleString('en-IN')}. Press to refresh.` : 'Downloads the visitor site onto this device'}>
      {state === 'busy' ? `Downloading ${pct}%` : state === 'ready' ? 'Offline ready ✓' : 'Prepare for offline'}
    </button>
  );
}
