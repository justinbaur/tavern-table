import { expect } from 'chai';
import { menuTop, opensUp } from '../src/ui/menuPlace';

describe('where menus open', () => {
  const place = (y: number, height: number) => menuTop(y, y, height, opensUp(y, 1000), 1000);

  it('down from the upper half of the screen, up from the lower half', () => {
    expect(place(200, 300)).to.equal(200);
    expect(place(500, 300)).to.equal(500);
    expect(place(501, 300)).to.equal(201);
    expect(place(950, 300)).to.equal(650);
  });

  it('never off the screen', () => {
    expect(place(400, 700)).to.equal(292);
    expect(place(600, 700)).to.equal(8);
    expect(place(990, 300)).to.equal(690);
    expect(place(999, 300)).to.equal(692);
    // taller than the screen: the start of it shows
    expect(place(300, 1200)).to.equal(8);
  });

  it('submenus line up with the top or the bottom of their item', () => {
    expect(menuTop(195, 235, 200, false, 1000)).to.equal(195);
    expect(menuTop(795, 835, 200, true, 1000)).to.equal(635);
    // near the top of a tall menu that opened upwards there's no room above
    expect(menuTop(95, 135, 400, true, 1000)).to.equal(8);
  });
});
