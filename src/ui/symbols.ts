/** Scryfall-hosted SVG for a mana / card symbol, e.g. "W", "CHAOS", "PW". */
export function manaSymbol(c: string): string {
  // symbol codes are parsed from peer-supplied mana costs; keep them to Scryfall's alphabet
  return `https://svgs.scryfall.io/card-symbols/${c.replace(/[^A-Za-z0-9]/g, '')}.svg`;
}
