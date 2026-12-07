// Budget (Low / Mid / High) and room size (Small / Medium / Large with feet and metres): the pickers used on the
// size + theme screen, after naming uploaded photos, and in the room screen's small sheets.
import { SIZES, sizeKindOf, sizeText, type RoomSize } from '../roomSize';
import { TIERS, type Tier } from '../tier';

export function BudgetPick({ value, onPick, label = 'Your budget' }: { value: Tier | null; onPick(t: Tier): void; label?: string }) {
  return (
    <>
      {label && <p className="lbl">{label}</p>}
      <div className="seg budget-seg" role="radiogroup" aria-label="Budget" style={{ gridTemplateColumns: 'repeat(3,1fr)' }} data-testid="budget-pick">
        {TIERS.map((t) => (
          <button key={t.id} type="button" role="radio" aria-checked={value === t.id} className={value === t.id ? 'on' : ''} onClick={() => onPick(t.id)} data-testid={`budget-${t.id}`}>
            {t.name}<small>{t.id === 'value' ? 'Most affordable' : t.id === 'premium' ? 'More choice' : 'Every option'}</small>
          </button>
        ))}
      </div>
    </>
  );
}

export function SizePick({ roomId, name, value, onPick }: { roomId: string; name: string; value: RoomSize; onPick(z: RoomSize): void }) {
  const kind = sizeKindOf(roomId, name);
  return (
    <div className="seg size-seg" role="radiogroup" aria-label="Room size" style={{ gridTemplateColumns: 'repeat(3,1fr)' }}>
      {SIZES.map((z) => (
        <button key={z} type="button" role="radio" aria-checked={value === z} className={value === z ? 'on' : ''} onClick={() => onPick(z)} data-testid={`size-${z.toLowerCase()}`}>
          {z}<small>{sizeText(kind, z).replace(/ \(.*$/, '')}</small>
        </button>
      ))}
    </div>
  );
}
