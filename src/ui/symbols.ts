/** Scryfall-hosted SVG for a mana / card symbol, e.g. "W", "CHAOS", "PW". */
export function manaSymbol(c: string): string {
  return `https://svgs.scryfall.io/card-symbols/${c}.svg`;
}
