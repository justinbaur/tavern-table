import { expect } from 'chai';

/** A minimal in-memory Web Storage. */
class MemoryStorage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
}

const g = globalThis as Record<string, unknown>;
const local = new MemoryStorage();
const session = new MemoryStorage();
let storage: typeof import('../src/storage');

describe('seat identity and host tokens', () => {
  // storage.ts picks up the Web Storage objects when it loads, so stub them first
  before(async () => {
    g.localStorage = local;
    g.sessionStorage = session;
    storage = await import('../src/storage');
  });
  after(() => {
    delete g.localStorage;
    delete g.sessionStorage;
    delete g.location;
  });
  beforeEach(() => {
    local.clear();
    session.clear();
    delete g.location;
  });

  it('remembers one identity per room, across tabs and browser restarts', () => {
    const id = storage.seatId('ABCDEF');
    expect(storage.seatId('ABCDEF')).to.equal(id);
    // a new tab, or the browser closed and reopened: sessionStorage is gone
    session.clear();
    expect(storage.seatId('ABCDEF')).to.equal(id);
  });

  it('starts from the tab identity for a room it has not seen', () => {
    expect(storage.seatId('ROOM01')).to.equal(storage.clientId());
  });

  it('?newseat gives the tab its own identity and leaves the remembered one alone', () => {
    const remembered = storage.seatId('ABCDEF');
    g.location = { search: '?newseat' };
    const fresh = storage.seatId('ABCDEF');
    expect(fresh).to.not.equal(remembered);
    expect(storage.seatId('ABCDEF')).to.equal(fresh);
    delete g.location;
    expect(storage.seatId('ABCDEF')).to.equal(remembered);
  });

  it('forgets the oldest rooms past the cap', () => {
    const first = storage.seatId('ROOM00');
    session.clear();
    for (let i = 1; i <= 25; i++) storage.seatId(`ROOM${String(i).padStart(2, '0')}`);
    session.clear(); // a new tab id, so a forgotten room would get a different identity
    expect(storage.seatId('ROOM00')).to.not.equal(first);
  });

  it('adopts a legacy identity only when none is remembered', () => {
    storage.adoptSeat('OLDONE', 'legacy-id');
    expect(storage.seatId('OLDONE')).to.equal('legacy-id');
    storage.adoptSeat('OLDONE', 'other-id');
    expect(storage.seatId('OLDONE')).to.equal('legacy-id');
  });

  it('keeps one host token per room until the save is deleted', () => {
    const token = storage.hostToken('ABCDEF');
    expect(token).to.match(/^[a-z0-9]{8,32}$/);
    expect(storage.hostToken('ABCDEF')).to.equal(token);
    expect(storage.hostToken('ZZZZZZ')).to.not.equal(token);
    storage.deleteSave('ABCDEF');
    expect(storage.hostToken('ABCDEF')).to.not.equal(token);
  });

  it('knows when a hosted game was last open, not just when something last happened in it', () => {
    storage.saveGame('CLOSED', { phase: 'lobby' } as never);
    const save = storage.loadGame('CLOSED')!;
    expect(storage.closedAt(save)).to.equal(save.savedAt);
    const long = { ...save, savedAt: save.savedAt - 600_000 }; // ten minutes of thinking, then closed
    storage.markClosed('CLOSED');
    expect(storage.closedAt(long)).to.be.at.least(save.savedAt);
    storage.deleteSave('CLOSED');
    expect(storage.closedAt(long)).to.equal(long.savedAt);
  });

  it('keeps the tavern quiet until you ask, and ignores a volume that makes no sense', () => {
    expect(storage.loadPrefs()).to.include({ ambience: false, ambienceVolume: 0.5 });
    storage.savePrefs({ ambience: true, ambienceVolume: 0.2 });
    expect(storage.loadPrefs()).to.include({ ambience: true, ambienceVolume: 0.2 });
    for (const junk of [7, -1, NaN, 'loud']) {
      storage.savePrefs({ ambienceVolume: junk as number });
      expect(storage.loadPrefs().ambienceVolume).to.equal(0.5);
    }
  });

  it('tracks the room this tab is in', () => {
    expect(storage.loadActive()).to.equal(null);
    storage.saveActive({ code: 'ABCDEF', role: 'client', spectate: true });
    expect(storage.loadActive()).to.deep.equal({ code: 'ABCDEF', role: 'client', spectate: true });
    storage.saveActive(null);
    expect(storage.loadActive()).to.equal(null);
  });
});
