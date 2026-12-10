import type { CardDef } from '../game/types';
import { safeImage } from '../game/validate';
import { useStore } from '../store';

export function CardBack() {
  return (
    <div className="card-back">
      <div className="card-back-oval" />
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

/** Effective power/toughness including +1/+1 and -1/-1 counters, if relevant. */
export function ptLabel(def: CardDef | undefined, transformed: boolean, counters: Record<string, number>): string | null {
  const face = def ? (transformed && def.faces[1] ? def.faces[1] : def.faces[0]) : undefined;
  const plus = (counters['+1/+1'] ?? 0) - (counters['-1/-1'] ?? 0);
  if (!face?.power || !face.toughness || plus === 0) return null;
  const p = Number(face.power);
  const t = Number(face.toughness);
  if (Number.isNaN(p) || Number.isNaN(t)) return null;
  return `${p + plus}/${t + plus}`;
}
