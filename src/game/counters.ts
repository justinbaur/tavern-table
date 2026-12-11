// Power/toughness counters: +1/+1, -1/-1, and asymmetric ones such as +1/+0
// or +0/+2. Any counter whose name has the shape "±P/±T" changes P/T. Names
// are kept canonical ("+1/0" becomes "+1/+0") so the same counter typed two
// ways stacks.

const PT_KIND = /^\s*([+-]?)\s*(\d{1,2})\s*\/\s*([+-]?)\s*(\d{1,2})\s*$/;

/** The P/T change one counter of this kind gives, or null if it isn't a P/T counter. */
export function parsePtKind(kind: string): { p: number; t: number } | null {
  const m = PT_KIND.exec(kind);
  if (!m) return null;
  // "+ 0" turns a -0 (from "-0") into a plain 0
  const p = Number(m[2]) * (m[1] === '-' ? -1 : 1) + 0;
  const t = Number(m[4]) * (m[3] === '-' ? -1 : 1) + 0;
  // a bare "1/1" (no signs at all) is ambiguous with a name; require a sign somewhere
  if (!m[1] && !m[3]) return null;
  if (p === 0 && t === 0) return null;
  return { p, t };
}

const signed = (n: number, negative: boolean) => `${negative ? '-' : '+'}${Math.abs(n)}`;

/**
 * Canonical counter name: P/T counters become "±P/±T". A zero takes the sign
 * of the other side ("-1/0" is "-1/-0", as printed on cards). Other names are trimmed.
 */
export function normalizeCounterKind(kind: string): string {
  const pt = parsePtKind(kind);
  if (!pt) return kind.trim();
  const negative = pt.p < 0 || pt.t < 0;
  return `${signed(pt.p, pt.p < 0 || (pt.p === 0 && negative))}/${signed(pt.t, pt.t < 0 || (pt.t === 0 && negative))}`;
}

/** Total P/T change from every P/T counter on a card. */
export function ptBonus(counters: Record<string, number>): { p: number; t: number } {
  let p = 0;
  let t = 0;
  for (const [kind, n] of Object.entries(counters)) {
    const pt = parsePtKind(kind);
    if (!pt) continue;
    p += pt.p * n;
    t += pt.t * n;
  }
  return { p, t };
}
