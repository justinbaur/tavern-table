import { parsePtKind, ptBonus } from '../game/counters';
import type { CardDef } from '../game/types';
import { safeImage } from '../game/validate';
import { useState } from 'react';
import { useStore } from '../store';

/**
 * The standard Magic card back, served by Scryfall like the card images (so
 * the CSP's *.scryfall.io image rule already covers it). The id is the
 * default `card_back_id` on Scryfall card objects.
 */
const CARD_BACK_URL = 'https://backs.scryfall.io/normal/0/a/0aeebaf5-8c7d-4636-9e82-8c27447861f7.jpg';

/** Remember a failed load (e.g. offline) so every back switches to the drawn one at once. */
let backFailed = false;

export function CardBack() {
  const [failed, setFailed] = useState(backFailed);
  return (
    <div className="card-back">
      {/* drawn fallback, under the image */}
      <div className="card-back-fallback">
        <div className="card-back-oval" />
      </div>
      {!failed && (
        <img
          className="card-back-img"
          src={CARD_BACK_URL}
          alt="Card back"
          draggable={false}
          onError={() => {
            backFailed = true;
            setFailed(true);
          }}
        />
      )}
    </div>
  );
}

export function CardImage({ def, transformed }: { def: CardDef | undefined; transformed?: boolean }) {
  if (!def) return <CardBack />;
  // defs come from peers: only ever load Scryfall-hosted images
  const img = safeImage(transformed && def.images[1] ? def.images[1] : def.images[0]);
  const rotate = transformed && def.rotateOnTransform;
  if (!img) {
    const face = transformed && def.faces[1] ? def.faces[1] : def.faces[0];
    return (
      <div className="card-text">
        <strong>{face.name}</strong>
        <span>{face.typeLine}</span>
      </div>
    );
  }
  return <img className={`card-img${rotate ? ' rot180' : ''}`} src={img} alt={def.name} draggable={false} />;
}

/** Image or back for a def, subscribing to the store for the def. */
export function CardFace({ defId, transformed, hidden }: { defId: string; transformed?: boolean; hidden?: boolean }) {
  const def = useStore((s) => s.game?.defs[defId]);
  if (hidden) return <CardBack />;
  return <CardImage def={def} transformed={transformed} />;
}

/** Effective power/toughness including P/T counters (+1/+1, -1/-1, +1/+0…), if any apply. */
export function ptLabel(def: CardDef | undefined, transformed: boolean, counters: Record<string, number>): string | null {
  const face = def ? (transformed && def.faces[1] ? def.faces[1] : def.faces[0]) : undefined;
  const bonus = ptBonus(counters);
  if (!face?.power || !face.toughness || (bonus.p === 0 && bonus.t === 0)) return null;
  const p = Number(face.power);
  const t = Number(face.toughness);
  if (Number.isNaN(p) || Number.isNaN(t)) return null;
  return `${p + bonus.p}/${t + bonus.t}`;
}

/** Badge text and colour class for one kind of counter on a card. */
export function counterBadge(kind: string, n: number): { text: string; cls: string } {
  if (kind === '+1/+1') return { text: `+${n}`, cls: 'c-plus' };
  if (kind === '-1/-1') return { text: `−${n}`, cls: 'c-minus' };
  const pt = parsePtKind(kind);
  if (pt) {
    // show the stack's total, e.g. two +1/+0 counters read "+2/+0"
    const p = pt.p * n;
    const t = pt.t * n;
    const negative = p < 0 || t < 0;
    const side = (v: number) => `${v < 0 || (v === 0 && negative) ? '−' : '+'}${Math.abs(v)}`;
    const cls = p >= 0 && t >= 0 ? 'c-plus' : p <= 0 && t <= 0 ? 'c-minus' : 'c-mixed';
    return { text: `${side(p)}/${side(t)}`, cls };
  }
  return { text: `${n} ${kind}`, cls: `c-${kind.replace(/[^a-z0-9]/gi, '')}` };
}
