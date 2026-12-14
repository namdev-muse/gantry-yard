// The Gantry Yard v0.4.0 — capture the README / scorecard set:
// menu + active play at desktop, ultrawide and portrait, a crane
// mid-lift motion sequence, complete and game-over states.
// Run: node tests/screenshots.js
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchGame, makeChecker } from './browser-harness.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'screenshots');
const { check, summary } = makeChecker('screenshots');

async function waitIdle(page) {
  await page.waitForFunction(() => !window.__gantry.info().busy, null, { timeout: 20000 });
}
async function tap(page, bay) {
  await page.evaluate((b) => window.__gantry.tapBay(b), bay);
  await waitIdle(page);
}

// Desktop set + motion sequence + end states.
{
  const game = await launchGame({ width: 1280, height: 720 });
  try {
    const { page } = game;
    await game.goto('');
    await page.waitForTimeout(700);
    check('menu-1280x720', await game.shot(path.join(OUT, 'menu-1280x720.png')));
    await page.evaluate(() => window.__gantry.startLevel(1));
    await page.waitForTimeout(900);
    check('gameplay-1280x720', await game.shot(path.join(OUT, 'gameplay-1280x720.png')));
    // Motion: lift (anticipation) -> swing with box -> settle.
    await page.evaluate(() => window.__gantry.tapBay(0));
    await page.waitForTimeout(420);
    check('motion-a-lift', await game.shot(path.join(OUT, 'motion-a-lift-1280x720.png')));
    await waitIdle(page);
    await page.evaluate(() => window.__gantry.tapBay(4));
    await page.waitForTimeout(650);
    check('motion-b-swing', await game.shot(path.join(OUT, 'motion-b-swing-1280x720.png')));
    await waitIdle(page);
    await page.waitForTimeout(250);
    check('motion-c-settle', await game.shot(path.join(OUT, 'motion-c-settle-1280x720.png')));
    // Finish yard 1 for the complete shot.
    for (const [from, to] of [[1, 4], [2, 5], [3, 5]]) {
      await tap(page, from); await tap(page, to);
    }
    await page.waitForTimeout(1500);
    check('complete-1280x720', await game.shot(path.join(OUT, 'complete-1280x720.png')));
    // Yard 3 active play + game over.
    await page.evaluate(() => window.__gantry.startLevel(3));
    await page.waitForTimeout(900);
    check('yard3-1280x720', await game.shot(path.join(OUT, 'yard3-tight-1280x720.png')));
    for (let i = 0; i < 6; i++) {
      await tap(page, i % 2 ? 5 : 0);
      await tap(page, i % 2 ? 0 : 5);
    }
    await page.waitForTimeout(1500);
    check('gameover-1280x720', await game.shot(path.join(OUT, 'gameover-1280x720.png')));
    // Combined-systems yard 12 (fuel + heavy + fragile + tide).
    await page.evaluate(() => window.__gantry.startLevel(12));
    await page.waitForTimeout(900);
    check('yard12-combined-1280x720', await game.shot(path.join(OUT, 'yard12-combined-1280x720.png')));
    check('desktop: zero errors', game.errors.length === 0, game.errors.join(' | '));
  } finally { await game.close(); }
}
// Ultrawide + portrait.
for (const [w, h, label] of [[2560, 1080, '2560x1080'], [1080, 2340, '1080x2340']]) {
  const game = await launchGame({ width: w, height: h });
  try {
    await game.goto('?level=2&unlock=1');
    await game.page.waitForTimeout(900);
    check(`gameplay-${label}`, await game.shot(path.join(OUT, `gameplay-${label}.png`)));
    await game.goto('?unlock=1');
    await game.page.waitForTimeout(700);
    check(`menu-${label}`, await game.shot(path.join(OUT, `menu-${label}.png`)));
    check(`${label}: zero errors`, game.errors.length === 0, game.errors.join(' | '));
  } finally { await game.close(); }
}
process.exit(summary() > 0 ? 1 : 0);
