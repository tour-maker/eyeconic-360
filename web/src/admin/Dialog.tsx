// In-app dialogs (instead of window.prompt / window.confirm, so they look like the admin and tests can drive them).
//   const [dlg, dialogNode] = useDialog();   render {dialogNode} once
//   await dlg.confirm({title, text, ok})        -> true / false
//   await dlg.ask({title, label, value, choices}) -> {value, choice} or null (cancelled)
//   await dlg.info({title, text})               -> after OK
// Test ids: dialog, dialog-title, dialog-text, dialog-input, dialog-select, dialog-ok, dialog-cancel.
import { useCallback, useState, type ReactNode } from 'react';

interface Base { title: string; text?: string; ok?: string; danger?: boolean }
interface Ask extends Base { label?: string; value?: string; choices?: { value: string; label: string }[]; choice?: string; choiceLabel?: string }
type Open = { kind: 'confirm' | 'info'; o: Base; done(v: unknown): void } | { kind: 'ask'; o: Ask; done(v: unknown): void };

export interface Dialogs {
  confirm(o: Base): Promise<boolean>;
  info(o: Base): Promise<void>;
  ask(o: Ask): Promise<{ value: string; choice: string } | null>;
}

export function useDialog(): [Dialogs, ReactNode] {
  const [open, setOpen] = useState<Open | null>(null);
  const [value, setValue] = useState('');
  const [choice, setChoice] = useState('');
  const show = useCallback(<T,>(kind: Open['kind'], o: Ask) => new Promise<T>((ok) => {
    setValue(o.value ?? ''); setChoice(o.choice ?? o.choices?.[0]?.value ?? '');
    setOpen({ kind, o, done: (v: unknown) => { setOpen(null); ok(v as T); } } as Open);
  }), []);
  const [api] = useState<Dialogs>(() => ({
    confirm: (o) => show<boolean>('confirm', o),
    info: (o) => show<void>('info', o),
    ask: (o) => show<{ value: string; choice: string } | null>('ask', o),
  }));
  if (!open) return [api, null];
  const cancel = () => open.done(open.kind === 'confirm' ? false : open.kind === 'ask' ? null : undefined);
  const submit = () => {
    if (open.kind === 'ask') { if (value.trim()) open.done({ value: value.trim(), choice }); }
    else open.done(open.kind === 'confirm' ? true : undefined);
  };
  const o = open.o as Ask;
  return [api, (
    <div className="modal-back" onClick={cancel} onKeyDown={(e) => { if (e.key === 'Escape') cancel(); }}>
      <form className="modal" role="dialog" aria-modal="true" aria-label={o.title} data-testid="dialog" onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <h2 data-testid="dialog-title">{o.title}</h2>
        {o.text && <p className="hint" data-testid="dialog-text" style={{ margin: 0, whiteSpace: 'pre-line', userSelect: 'text' }}>{o.text}</p>}
        {open.kind === 'ask' && o.choices && (
          <label>{o.choiceLabel ?? 'From'}
            <select value={choice} onChange={(e) => setChoice(e.target.value)} data-testid="dialog-select">
              {o.choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </label>
        )}
        {open.kind === 'ask' && (
          <label>{o.label ?? 'Name'}
            <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} maxLength={80} data-testid="dialog-input" />
          </label>
        )}
        <div className="row end">
          {open.kind !== 'info' && <button type="button" className="abtn" onClick={cancel} data-testid="dialog-cancel">Cancel</button>}
          <button className={`abtn primary${o.danger ? ' danger' : ''}`} disabled={open.kind === 'ask' && !value.trim()} data-testid="dialog-ok" autoFocus={open.kind !== 'ask'}>{o.ok ?? 'OK'}</button>
        </div>
      </form>
    </div>
  )];
}
