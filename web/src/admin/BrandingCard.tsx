// Showroom logo (Staff tab, works with FEATURE_SHOWROOMS off): upload a logo file; it is stored with the catalogue
// pictures (admin 'preview' action) and saved as dataset.branding.logoUrl (admin 'branding' action: the settings row
// 'branding' with a database, else dataset.json). The studio draws it in the lower-right corner of the saved design image.
// With workspaces on, a workspace's own branding (Workspaces page) wins on its showroom link.
import { useEffect, useState } from 'react';
import { api } from './api';
import { uploadLogo } from './ShowroomsView';

export function BrandingCard({ notify }: { notify(text: string, ok?: boolean): void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.branding().then((r) => setUrl(r.logoUrl || '')).catch(() => setUrl('')); }, []);
  const save = async (fn: () => Promise<string>, ok: string) => {
    setBusy(true);
    try { const u = await fn(); await api.brandingSave(u); setUrl(u); notify(ok, true); } catch (e) { notify((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="brand-card" data-testid="branding-card">
      <h3>Showroom logo</h3>
      <p className="hint">Shown in the corner of the design image visitors save. PNG with a transparent background works best.</p>
      <div className="brand-row">
        {url ? <img src={url} alt="Showroom logo" className="brand-logo-big" data-testid="branding-logo" /> : <span className="hint" data-testid="branding-none">{url === null ? 'Loading…' : 'No logo yet: the image shows only 360Eye.'}</span>}
        <label className={`abtn primary brand-logo-up${busy ? ' busy' : ''}`} data-testid="branding-upload-label">
          {busy ? 'Saving…' : url ? 'Change logo' : 'Upload logo'}
          <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" style={{ display: 'none' }} disabled={busy} data-testid="branding-upload"
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void save(() => uploadLogo('site', f), 'Showroom logo saved.'); }} />
        </label>
        {url ? <button className="abtn" disabled={busy} onClick={() => void save(async () => '', 'Showroom logo removed.')} data-testid="branding-remove">Remove</button> : null}
      </div>
    </section>
  );
}
