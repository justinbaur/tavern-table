# src/deck — deck import

- `src/deck/`: `parse.ts` handles text lists and ManaBox CSV. Section headings can be plain, `//`- or `#`-prefixed, colon- or count-suffixed, or `[BRACKETED]` as in ManaBox's default export. Card-type groups (Creatures, Lands…) and unknown bracketed headings count as main deck. A blank line after the commander also starts the main deck, because some ManaBox exports have no `// DECK`. `scryfall.ts` does a batch lookup through `/cards/collection` (75 per request), then falls back to a name-only lookup, then a fuzzy one.
- ManaBox share URLs are not supported, because they have no CORS headers. The deck is embedded as Astro island props in the HTML, so a v2 fix needs a proxy such as a Cloudflare Worker.
