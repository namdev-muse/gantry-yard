// The Gantry Yard v1.0.0 — headless render + interaction check.
// Drives the real game through its public hooks, keys and buttons:
// menu, a full solver-route win on yard 1, named denials, pause,
// settings/accessibility toggles, restart and a budget game-over.
// Run: node tests/render-check.js
import path from 'node:path';
import os from 'node:os';
import { launchGame, makeChecker } from './browser-harness.js';

const SHOTS = path.join(os.tmpdir(), 'gantry-yard-render-check');
const { check, summary } = makeChecker('render-check');

async function info(page) { return page.evaluate(() => window.__gantry.info()); }
async function waitIdle(page) {
  await page.waitForFunction(() => !window.__gantry.info().busy, null, { timeout: 20000 });
}
async function tap(page, bay) {
  await page.evaluate((b) => window.__gantry.tapBay(b), bay);
  await waitIdle(page);
}

const game = await launchGame({ width: 1280, height: 720 });
try {
  const { page } = game;
  await game.goto('');
  let inf = await info(page);
  check('menu renders over the live yard', inf.screen === 'menu' && inf.version === '1.0.0');
  check('menu shows 12 yard cards', await page.locator('.yard-card').count() === 12);
  check('yard 2 locked before any clear',
    await page.locator('.yard-card').nth(1).isDisabled());
  await game.shot(path.join(SHOTS, 'menu-1280x720.png'));

  // How + settings screens, accessibility toggles.
  await page.click('#btn-how');
  await page.waitForTimeout(450);
  check('how screen opens', (await info(page)).screen === 'how');
  await game.shot(path.join(SHOTS, 'how-1280x720.png'));
  await page.click('#btn-how-back');
  await page.click('#btn-settings');
  await page.waitForTimeout(450);
  check('settings screen opens', (await info(page)).screen === 'settings');
  await page.check('#set-text');
  await page.check('#set-contrast');
  check('large-text + high-contrast toggles apply',
    await page.evaluate(() => document.body.classList.contains('large-text')
      && document.body.classList.contains('high-contrast')));
  await page.uncheck('#set-text');
  await page.uncheck('#set-contrast');
  await page.click('#btn-settings-back');
  await page.waitForTimeout(400);

  // Start yard 1 from the primary button.
  await page.click('#btn-play');
  await page.waitForTimeout(600);
  inf = await info(page);
  check('yard 1 starts playing', inf.screen === 'playing' && inf.levelId === 1
    && inf.moves === 0 && inf.budget === 6 && inf.par === 4);
  check('manifest lists every bay',
    await page.locator('.manifest-row').count() === 6);
  check('locked system chips present',
    await page.locator('.chip-locked').count() === 3);
  await page.click('#chip-fuel');
  check('locked chip explains itself',
    (await page.locator('#system-line').textContent()).includes('sealed page'));
  await game.shot(path.join(SHOTS, 'gameplay-1280x720.png'));

  // Named denial: lift an empty bay.
  await tap(page, 4);
  inf = await info(page);
  check('empty-bay lift denied, no move spent', inf.moves === 0 && inf.holding === null);
  check('denial toast names the reason',
    (await page.locator('#toast-text').textContent()).includes('empty'));

  // Keyboard: arrows choose, Enter lifts, number key drops.
  await page.keyboard.press('ArrowRight');
  check('arrow moves bay focus', (await info(page)).focusBay === 5);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter'); // focus bay is 5 (index 4, empty) -> denial
  await waitIdle(page);
  check('Enter on empty bay denied', (await info(page)).holding === null);

  // Record every score pop (they expire faster than slow headless
  // frames finish a crane beat, so observe, don't sample).
  await page.evaluate(() => {
    window.__pops = [];
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) window.__pops.push(n.textContent);
    }).observe(document.getElementById('pops'), { childList: true });
  });
  // Solver route for yard 1 at par: 1->5, 2->5, 3->6, 4->6 (1-based).
  for (const [from, to] of [[0, 4], [1, 4], [2, 5], [3, 5]]) {
    await tap(page, from);
    inf = await info(page);
    check(`crane holding from bay ${from + 1}`, inf.holding === from);
    await tap(page, to);
    if (from === 0) {
      // Lifting rust off bay 1 stows bay 1 itself — the flash must
      // name bay 1, not the drop bay (M2 blemish, fixed M3).
      const pops = await page.evaluate(() => window.__pops);
      check('STOWED flash names the source bay it completed',
        pops.some((x) => x.includes('BAY 1 STOWED')), pops.join(' | '));
    }
  }
  inf = await info(page);
  check('yard 1 won at par 4', inf.status === 'won' && inf.moves === 4
    && inf.matched === 6, JSON.stringify(inf));
  await page.waitForTimeout(1400);
  inf = await info(page);
  check('complete screen shows rank S',
    inf.screen === 'complete'
    && (await page.locator('#complete-rank').textContent()) === 'S');
  check('yard 2 unlocked after clear', inf.unlocked >= 2);
  await game.shot(path.join(SHOTS, 'complete-1280x720.png'));

  // Next yard, pause/resume, restart.
  await page.click('#btn-next');
  await page.waitForTimeout(600);
  inf = await info(page);
  check('next yard starts (yard 2, par 5)', inf.levelId === 2 && inf.par === 5
    && inf.screen === 'playing');
  await page.keyboard.press('p');
  await page.waitForTimeout(400);
  check('pause opens', (await info(page)).screen === 'pause');
  await game.shot(path.join(SHOTS, 'pause-1280x720.png'));
  await page.click('#btn-resume');
  await page.waitForTimeout(400);
  check('resume returns to play', (await info(page)).screen === 'playing');
  await tap(page, 0); await tap(page, 4); // park cream in the spare bay
  check('move counted once per lift+drop', (await info(page)).moves === 1);
  await page.keyboard.press('r');
  await page.waitForTimeout(500);
  inf = await info(page);
  check('R restows the yard fresh', inf.moves === 0 && inf.status === 'playing');

  // Input buffering (M3): both taps fired mid-swing, none eaten.
  await page.evaluate(() => { window.__gantry.tapBay(0); window.__gantry.tapBay(4); });
  await waitIdle(page);
  inf = await info(page);
  check('buffered taps run in order (lift+drop = 1 move)',
    inf.moves === 1 && inf.holding === null && inf.queued === 0, JSON.stringify(inf));
  await page.keyboard.press('r');
  await page.waitForTimeout(500);

  // Heavy holding prompt names the kind (yard 8 heavy rust, bay 3).
  await page.evaluate(() => window.__gantry.startLevel(8));
  await page.waitForTimeout(500);
  await tap(page, 2); await tap(page, 5); // rust off the heavy box
  await tap(page, 2); // lift the heavy rust
  check('holding prompt names heavy boxes',
    (await page.locator('#toast-text').textContent()).includes('heavy rust'));
  await tap(page, 2); // set it back down

  // M4 fuel: yard 4 chip is a live gauge; a long swing burns 2.
  await page.evaluate(() => window.__gantry.startLevel(4));
  await page.waitForTimeout(500);
  inf = await info(page);
  check('yard 4 fuel bound at 10', inf.fuelLeft === 10, JSON.stringify(inf));
  check('fuel chip unsealed into a live gauge',
    (await page.locator('#chip-fuel').textContent()).includes('Fuel 10')
    && await page.locator('#chip-fuel.chip-live').count() === 1);
  check('fuel teach line on the manifest',
    (await page.locator('#system-line').textContent()).includes('crane fuel'));
  await tap(page, 0); await tap(page, 5); // rust bay1 -> bay6, long swing
  inf = await info(page);
  check('long swing burns 2 fuel', inf.fuelLeft === 8 && inf.moves === 1,
    JSON.stringify(inf));
  await game.shot(path.join(SHOTS, 'yard4-fuel-1280x720.png'));

  // M4 heavy/reinforced: yard 7 heavy teal only lands on R bays.
  await page.evaluate(() => window.__gantry.startLevel(7));
  await page.waitForTimeout(500);
  check('heavy chip names reinforced bays',
    (await page.locator('#chip-heavy').textContent()).includes('1·3·6'));
  await tap(page, 0); await tap(page, 5); // cream off the heavy box
  await tap(page, 0); // lift heavy teal
  await tap(page, 1); // bay 2 is not reinforced -> named denial
  inf = await info(page);
  check('heavy onto plain bay denied, still holding, no move spent',
    inf.holding === 0 && inf.moves === 1, JSON.stringify(inf));
  check('overweight denial names reinforced bays',
    (await page.locator('#toast-text').textContent()).includes('reinforced'));
  await tap(page, 0); // set it back down
  await game.shot(path.join(SHOTS, 'yard7-reinforced-1280x720.png'));

  // M4 tide: yard 9 chip counts down to the sailing move.
  await page.evaluate(() => window.__gantry.startLevel(9));
  await page.waitForTimeout(500);
  inf = await info(page);
  check('yard 9 tide bound at move 8', inf.deadline === 8, JSON.stringify(inf));
  check('tide chip unsealed into a countdown',
    (await page.locator('#chip-tide').textContent()).includes('Tide in 8'));
  await game.shot(path.join(SHOTS, 'yard9-tide-1280x720.png'));

  // Budget game-over: shuttle one box until the budget is spent.
  await page.evaluate(() => window.__gantry.startLevel(3));
  await page.waitForTimeout(500);
  for (let i = 0; i < 6; i++) {
    await tap(page, i % 2 ? 5 : 0);
    await tap(page, i % 2 ? 0 : 5);
  }
  inf = await info(page);
  check('budget exhaustion fails yard 3', inf.status === 'failed'
    && inf.failReason === 'budget', JSON.stringify(inf));
  await page.waitForTimeout(1400);
  check('game-over screen shows', (await info(page)).screen === 'gameover');
  await game.shot(path.join(SHOTS, 'gameover-1280x720.png'));
  await page.click('#btn-retry');
  await page.waitForTimeout(500);
  check('retry restarts clean', (await info(page)).status === 'playing');

  check('zero console/page errors', game.errors.length === 0, game.errors.join(' | '));
} finally {
  await game.close();
}
process.exit(summary() > 0 ? 1 : 0);
