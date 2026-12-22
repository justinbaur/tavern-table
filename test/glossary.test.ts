import { expect } from 'chai';
import { ABILITY_MARKERS } from '../src/game/types';
import { GLOSSARY, GLOSSARY_CATEGORIES, findTerm, searchGlossary } from '../src/rules/glossary';

describe('rules glossary', () => {
  it('has one entry per term, each with a category, rule number and summary', () => {
    const terms = GLOSSARY.map((e) => e.term.toLowerCase());
    expect(new Set(terms).size).to.equal(terms.length);
    for (const e of GLOSSARY) {
      expect(GLOSSARY_CATEGORIES, e.term).to.include(e.category);
      expect(e.rule, e.term).to.match(/^\d{3}(\.\d+[a-z]?)?$/);
      expect(e.text.length, e.term).to.be.within(10, 400);
    }
  });

  it('only links to terms it defines', () => {
    for (const e of GLOSSARY) for (const t of e.see ?? []) expect(findTerm(t), `${e.term} → ${t}`).to.not.equal(undefined);
  });

  it('defines every ability marker offered in the card menu', () => {
    for (const m of ABILITY_MARKERS) expect(findTerm(m), m).to.not.equal(undefined);
  });

  it('finds terms by name, alias and text, best matches first', () => {
    expect(searchGlossary('trample')[0].term).to.equal('Trample');
    expect(searchGlossary('cmc')[0].term).to.equal('Mana value');
    expect(searchGlossary('EDH')[0].term).to.equal('Commander');
    expect(searchGlossary('com')[0].term).to.match(/^Com/);
    expect(searchGlossary('graveyard').map((e) => e.term)).to.include('Mill');
    expect(searchGlossary('zzzz')).to.deep.equal([]);
    expect(searchGlossary('', 'Keywords').every((e) => e.category === 'Keywords')).to.equal(true);
  });
});
