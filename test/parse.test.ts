import { expect } from 'chai';
import { parseAny, parseCsv, parseManaboxCsv, parseText } from '../src/deck/parse';

describe('parseText', () => {
  it('reads quantities, set codes and collector numbers', () => {
    const { lines, errors } = parseText('1 Sol Ring (C21) 263\n4x Island\nArcane Signet\n2 Fire // Ice (MH2) 290 *F*');
    expect(errors).to.be.empty;
    expect(lines.map((l) => [l.qty, l.name, l.set, l.collector])).to.deep.equal([
      [1, 'Sol Ring', 'c21', '263'],
      [4, 'Island', undefined, undefined],
      [1, 'Arcane Signet', undefined, undefined],
      [2, 'Fire // Ice', 'mh2', '290'],
    ]);
  });

  it('assigns sections from headers in several styles', () => {
    const text = [
      'Commander',
      '1 Atraxa, Praetors\' Voice',
      '',
      '// Mainboard',
      '1 Sol Ring',
      'Sideboard:',
      '1 Duress',
      '# Planes (2)',
      '1 Akoum',
    ].join('\n');
    const { lines } = parseText(text);
    expect(lines.map((l) => [l.name, l.section])).to.deep.equal([
      ["Atraxa, Praetors' Voice", 'commander'],
      ['Sol Ring', 'main'],
      ['Duress', 'side'],
      ['Akoum', 'planar'],
    ]);
  });

  it("reads ManaBox's default export: [BRACKETED] headings, with card-type groups in the main deck", () => {
    const text = [
      '[COMMANDER]',
      '1 The Borg Queen',
      '',
      '[CREATURES]',
      '1 Locutus of Borg',
      '1 Võx, Child of the Collective',
      '',
      '[ARTIFACTS]',
      "1 Commander's Sphere",
      '',
      '[LANDS]',
      '4 Island',
      '',
      '[SIDEBOARD]',
      '1 Disallow',
      '[MY PET CARDS]',
      '1 Skullclamp',
    ].join('\n');
    const { lines, errors } = parseText(text);
    expect(errors).to.be.empty;
    expect(lines.map((l) => [l.qty, l.name, l.section])).to.deep.equal([
      [1, 'The Borg Queen', 'commander'],
      [1, 'Locutus of Borg', 'main'],
      [1, 'Võx, Child of the Collective', 'main'],
      [1, "Commander's Sphere", 'main'],
      [4, 'Island', 'main'],
      [1, 'Disallow', 'side'],
      [1, 'Skullclamp', 'main'], // an unknown bracketed group is a custom category
    ]);
    // and the same through format detection
    expect(parseAny(text).lines[0]).to.include({ name: 'The Borg Queen', section: 'commander' });
  });

  it('treats unbracketed card-type headings ("Creatures (19)") as main deck after a commander', () => {
    const { lines } = parseText('Commander (1)\n1 Krenko, Mob Boss\nCreatures (2)\n2 Goblin Guide\nLands\n10 Mountain');
    expect(lines.map((l) => [l.name, l.section])).to.deep.equal([
      ['Krenko, Mob Boss', 'commander'],
      ['Goblin Guide', 'main'],
      ['Mountain', 'main'],
    ]);
  });

  it('starts the main deck at the blank line after the commander when there is no "// DECK"', () => {
    const sections = (text: string) => parseText(text).lines.map((l) => l.section);
    expect(sections('// COMMANDER\n1 Tymna the Weaver\n1 Thrasios, Triton Hero\n\n1 Sol Ring\n\n30 Island\n\n// SIDEBOARD\n1 Duress')).to.deep.equal([
      'commander',
      'commander',
      'main',
      'main',
      'side',
    ]);
    // a gap before the commander isn't the end of it, and pasted text may have Windows line ends or stray spaces
    expect(sections('// COMMANDER\r\n\r\n1 Krenko, Mob Boss\r\n  \r\n1 Sol Ring')).to.deep.equal(['commander', 'main']);
  });

  it('handles *CMDR* markers, SB: prefixes and Arena "About" blocks', () => {
    const { lines } = parseText('About\nName My Deck\n\nDeck\n1 Krenko, Mob Boss *CMDR*\nSB: 1 Abrade\n1 Mountain');
    expect(lines.map((l) => [l.name, l.section])).to.deep.equal([
      ['Krenko, Mob Boss', 'commander'],
      ['Abrade', 'side'],
      ['Mountain', 'main'],
    ]);
  });
});

describe('token sections', () => {
  it('reads a Tokens section, including power/toughness descriptors', () => {
    const { lines } = parseText('Deck\n1 Krenko, Mob Boss\n\nTokens\n1 Goblin 1/1\nTreasure\n1 Clue (TMKM) 18');
    expect(lines.map((l) => [l.name, l.section, l.set])).to.deep.equal([
      ['Krenko, Mob Boss', 'main', undefined],
      ['Goblin 1/1', 'token', undefined],
      ['Treasure', 'token', undefined],
      ['Clue', 'token', 'tmkm'],
    ]);
  });

  it('maps a CSV "Tokens" board', () => {
    const csv = 'Name,Set code,Collector number,Quantity,Board\nGoblin,tm19,9,1,Tokens\nSol Ring,c21,263,1,Main';
    expect(parseManaboxCsv(csv).lines.map((l) => l.section)).to.deep.equal(['token', 'main']);
  });
});

describe('parseCsv', () => {
  it('handles quoted commas, escaped quotes and CRLF', () => {
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\r\n')).to.deep.equal([
      ['a', 'b, c', 'say "hi"'],
      ['1', '2', '3'],
    ]);
  });
});

describe('parseManaboxCsv', () => {
  const csv = [
    'Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Board',
    '"Kenrith, the Returned King",ELD,Throne of Eldraine,303,normal,mythic,1,1,abc-123,Commander',
    'Sol Ring,C21,Commander 2021,263,normal,uncommon,1,2,def-456,Main',
    'Forest,ELD,Throne of Eldraine,266,normal,common,12,3,,',
  ].join('\n');

  it('maps columns and boards', () => {
    const { lines, errors } = parseManaboxCsv(csv);
    expect(errors).to.be.empty;
    expect(lines.map((l) => [l.qty, l.name, l.set, l.collector, l.scryfallId, l.section])).to.deep.equal([
      [1, 'Kenrith, the Returned King', 'eld', '303', 'abc-123', 'commander'],
      [1, 'Sol Ring', 'c21', '263', 'def-456', 'main'],
      [12, 'Forest', 'eld', '266', undefined, 'main'],
    ]);
  });

  it('is auto-detected by parseAny', () => {
    expect(parseAny(csv).lines).to.have.length(3);
    expect(parseAny('1 Sol Ring').lines[0].name).to.equal('Sol Ring');
  });
});
