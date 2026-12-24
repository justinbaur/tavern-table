// What a card's text says should happen to its own player, read separately from
// the bot's own reader (src/bot/effects.ts) so the two can be compared. It must
// not import anything from there, or it would share its mistakes.

export interface Facts {
  draw: number;
  life: number;
  tokens: number;
  /** Cards taken out of the library by a search. */
  found: number;
  counters: number;
  discard: number;
  /** Its own permanents gone, exiled ones too. */
  sacrifice: number;
  mill: number;
}
export type Fact = keyof Facts;

export const noFacts = (): Facts => ({ draw: 0, life: 0, tokens: 0, found: 0, counters: 0, discard: 0, sacrifice: 0, mill: 0 });

const N: Record<string, number> = { a: 1, an: 1, another: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const COUNT = '(a|an|another|one|two|three|four|five|six|seven|eight|nine|ten|\\d+)';
const n = (w: string) => N[w.toLowerCase()] ?? Number(w);

/** Words that make the amount, or whether it happens at all, depend on the game. */
const DEPENDS = /\b(if|unless|instead|for each|equal to|x|where|choose|when you do|that many|that much|any number|half|twice|otherwise|as long as|flip|roll|vote|pay|may sacrifice|may discard|may reveal|repeat)\b/i;

const SUBJECT = '(?<who>you and (?:target|that) (?:opponent|player) each|each player|each (?:other player|opponent)|(?:target|that|defending|chosen|another target) (?:player|opponent)|an opponent|its (?:controller|owner)|their controllers?|they|you)\\b';
const DOES: [Fact, string][] = [
  ['draw', `draws? ${COUNT} (?:additional )?cards?\\b`],
  ['life', `gains? (\\d+) life\\b`],
  ['life', `loses? (\\d+) life\\b`],
  ['life', `deals (\\d+) damage to (?:you|each player|each creature and each player)\\b`],
  ['tokens', `creates? [^.]*?\\btokens?\\b[^.]*`],
  ['found', `search(?:es)? (?:your|their) library for (?:up to )?${COUNT}\\b`],
  ['counters', `(?:puts?|enters(?: tapped)? with) ${COUNT} (?:additional )?[^.]{1,30}? counters? on\\b`],
  ['discard', `discards? ${COUNT} cards?\\b`],
  ['discard', `discards? (?:your|their) hand\\b`],
  ['sacrifice', `sacrifices? (?:${COUNT}|this|it)\\b`],
  ['mill', `mills? ${COUNT} cards?\\b`],
];
const STEP = new RegExp(`${SUBJECT}|(?<does>\\b(?:${DOES.map(([, re]) => re.replace(/\((?!\?)/g, '(?:')).join('|')}))`, 'gi');

export interface Expected {
  facts: Facts;
  /** Facts that depend on the game, so no amount can be expected. */
  depends: Set<Fact>;
  /** "You may", "up to", or a player of its choice: the amount is known, but leaving it out is allowed. */
  optional: Set<Fact>;
}

/** Read one line. The subject carries on through a sentence: "target player draws two cards and loses 2 life". */
export function expected(line: string): Expected {
  const out: Expected = { facts: noFacts(), depends: new Set(), optional: new Set() };
  const text = line.replace(/\([^)]*\)/g, '').replace(/"[^"]*"/g, '""').replace(/\binvestigate\b/gi, 'create a Clue token');
  for (const sentence of text.split(/(?<=\.)\s+/)) {
    // "That creature's controller creates…", and a cost it never pays
    let who = /^(that|the) [\w' ]*controller\b/i.test(sentence) ? 'its controller' : 'you';
    if (/^(flashback|escape|cycling|buyback)\b/i.test(sentence)) continue;
    for (const m of sentence.matchAll(STEP)) {
      if (m.groups!.who) {
        who = m.groups!.who.toLowerCase();
        continue;
      }
      const does = m.groups!.does;
      const [fact, re] = DOES.find(([, x]) => new RegExp(`^${x}`, 'i').test(does))!;
      // a player it targets is the bot itself for cards and life gained
      const good = /^(draw|gain)/i.test(does) || (/^lose/i.test(does) && /\btarget player draws\b/i.test(sentence));
      if (!/^you|^each player$/.test(who) && !(who === 'target player' && good)) continue;
      if (DEPENDS.test(sentence)) out.depends.add(fact);
      if (/\b(may|up to)\b/i.test(sentence.slice(0, m.index! + does.length)) || who === 'target player') out.optional.add(fact);
      if (fact === 'tokens') {
        for (const t of does.matchAll(new RegExp(`\\b${COUNT} (?:[^.,]*? )?tokens?\\b`, 'gi'))) out.facts.tokens += n(t[1]);
        if (/\b(that's|that are) (a )?cop(y|ies)\b/i.test(does)) out.depends.add('tokens');
        continue;
      }
      const amount = n(new RegExp(re, 'i').exec(does)?.[1] ?? '1');
      out.facts[fact] += fact === 'life' && /^(lose|deals)/i.test(does) ? -amount : amount;
    }
  }
  return out;
}

/** Amounts that grow with something counted: only whether it happened can be checked. */
export const grows = (line: string) => /\bfor each\b|\bcounters? on each\b|\b(your|their) hand,/i.test(line);

/** What a target must be, from "target nonblack creature with mana value 3 or less". Null when the line has no such target. */
export interface Wanted {
  text: string;
  /** Checks a permanent: the reasons it isn't a legal target. */
  wrong(c: { type: string; colors: string[]; power: number; toughness: number; manaValue: number; keywords: string[]; tapped: boolean; mine: boolean; commander: boolean }): string[];
}

const COLORS: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };

export function wanted(line: string): Wanted | null {
  const m = /\btarget ((?:[\w'+/-]+,? ){0,6}?(?:creature|artifact|enchantment|planeswalker|permanent|land)s?(?: or (?:[\w-]+ )?(?:creature|artifact|enchantment|planeswalker|land)s?)*)(?![a-z]| cards?\b)((?: (?:with|you|an?|that|of|your|defending|tapped|token)\b[^.,]*)?)/i.exec(line);
  if (!m || /\bcards?\b/i.test(m[1] + m[2].slice(0, 12))) return null;
  const what = m[1].toLowerCase();
  const rest = m[2].toLowerCase();
  const lastOnly = /,? (or|and) creatures?$/.test(what); // "artifact or creature with flying"
  return {
    text: `${m[1]}${m[2]}`,
    wrong(c) {
      const out: string[] = [];
      const words = what.split(/[\s,]+/);
      const isType = (w: string) => new RegExp(`\\b${w}\\b`, 'i').test(c.type);
      const kinds = [...what.matchAll(/(?<!non)\b(creature|artifact|enchantment|planeswalker|land)s?\b/g)].map((x) => x[1]);
      if (kinds.length && !(/ or |,/.test(what) ? kinds.some(isType) : kinds.every(isType))) out.push(`not a ${kinds.join('/')}`);
      for (const w of words) {
        const no = /^non-?(\w+)$/.exec(w)?.[1];
        if (no && COLORS[no] && c.colors.includes(COLORS[no])) out.push(w);
        else if (no === 'token' ? /^Token\b/.test(c.type) : no && isType(no)) out.push(w);
        if (COLORS[w] && !c.colors.includes(COLORS[w])) out.push(w);
        if (w === 'colorless' && c.colors.length) out.push(w);
        if (w === 'multicolored' && c.colors.length < 2) out.push(w);
        if (w === 'legendary' && !isType('legendary')) out.push(w);
        if (w === 'commander' && !c.commander) out.push(w);
        if (w === 'tapped' && !c.tapped) out.push(w);
        if (w === 'untapped' && c.tapped) out.push(w);
        if (/^(attacking|blocking)$/.test(w)) out.push(w); // nobody is in combat in the bot's main step
      }
      const spared = lastOnly && !isType('creature');
      const num = (re: RegExp, have: number) => {
        const x = spared ? null : re.exec(rest);
        if (x && (x[2] === 'less' ? have > Number(x[1]) : have < Number(x[1]))) out.push(x[0]);
      };
      num(/\bpower (\d+) or (less|greater)/, c.power);
      num(/\btoughness (\d+) or (less|greater)/, c.toughness);
      num(/\bmana value (\d+) or (less|greater)/, c.manaValue);
      const kw = /\bwith (flying|defender|trample|haste|deathtouch|reach)\b/.exec(rest)?.[1];
      if (kw && !spared && !c.keywords.includes(kw)) out.push(`with ${kw}`);
      const not = /\bwithout (flying|defender)\b/.exec(rest)?.[1];
      if (not && c.keywords.includes(not)) out.push(`without ${not}`);
      if (/^ you (control|own)\b/.test(rest) && !c.mine) out.push('its own');
      if (/^ (you don't control|an opponent controls)\b/.test(rest) && c.mine) out.push("you don't control");
      return out;
    },
  };
}
