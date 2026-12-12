import { expect } from 'chai';
import { BAD_MISSES, LinkTracker, netQuality, sanitizeLinks } from '../src/net/latency';

describe('link latency', () => {
  it('measures round trips as the median of recent pings, with the worst alongside', () => {
    const l = new LinkTracker();
    expect(l.snapshot()).to.deep.equal({ rtt: null, worst: null, missed: 0, route: null });
    const rtts = [40, 50, 300, 45, 55];
    rtts.forEach((rtt, i) => {
      l.ping(i + 1, i * 3000);
      expect(l.pong(i + 1, i * 3000 + rtt)).to.equal(rtt);
    });
    // one spike doesn't swing the typical value, but shows as the worst
    expect(l.snapshot()).to.include({ rtt: 50, worst: 300, missed: 0 });
  });

  it('counts unanswered pings and clears the count on the next answer', () => {
    const l = new LinkTracker();
    l.ping(1, 0);
    l.ping(2, 3000); // 1 never came back
    l.ping(3, 6000);
    expect(l.snapshot().missed).to.equal(2);
    l.pong(3, 6080);
    expect(l.snapshot()).to.include({ missed: 0, rtt: 80 });
  });

  it('ignores echoes it is not waiting for (late, repeated or made up)', () => {
    const l = new LinkTracker();
    l.ping(1, 0);
    l.ping(2, 3000);
    expect(l.pong(1, 3100)).to.equal(null); // late answer to a replaced ping
    expect(l.pong('2', 3100)).to.equal(null);
    expect(l.pong(2, 3100)).to.equal(100);
    expect(l.pong(2, 3200)).to.equal(null); // same echo twice
  });

  it('bands seats into green, amber and red', () => {
    const link = (rtt: number | null, missed = 0) => ({ rtt, worst: rtt, missed, route: null });
    expect(netQuality({ online: false, isHost: false, link: link(20) })).to.equal('offline');
    expect(netQuality({ online: true, isHost: true })).to.equal('host');
    expect(netQuality({ online: true, isHost: true, hostSilent: true })).to.equal('bad');
    expect(netQuality({ online: true, isHost: false })).to.equal('good');
    expect(netQuality({ online: true, isHost: false, link: link(60) })).to.equal('good');
    expect(netQuality({ online: true, isHost: false, link: link(200) })).to.equal('slow');
    expect(netQuality({ online: true, isHost: false, link: link(60, 1) })).to.equal('slow');
    expect(netQuality({ online: true, isHost: false, link: link(900) })).to.equal('bad');
    expect(netQuality({ online: true, isHost: false, link: link(60, BAD_MISSES) })).to.equal('bad');
  });

  it("cleans up the host's report before showing it", () => {
    const links = sanitizeLinks({
      a: { rtt: 42.4, worst: 90, missed: 1, route: 'direct' },
      b: { rtt: -5, worst: 'x', missed: 1.5, route: 'carrier-pigeon' },
      c: 'nonsense',
    });
    expect(links).to.deep.equal({
      a: { rtt: 42, worst: 90, missed: 1, route: 'direct' },
      b: { rtt: null, worst: null, missed: 0, route: null },
    });
    expect(sanitizeLinks([1, 2])).to.deep.equal({});
    expect(sanitizeLinks(null)).to.deep.equal({});
  });
});
