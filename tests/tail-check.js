// The Gantry Yard v0.2.0 — tail check: deep links, portrait fit and
// HUD/manifest overflow at the size-sweep viewports.
// Run: node tests/tail-check.js
import path from 'node:path';
import os from 'node:os';
import { launchGame, makeChecker } from './browser-harness.js';

const SHOTS = path.join(os.tmpdir(), 'gantry-yard-tail-check');
const { check, summary } = makeChecker('tail-check');

async function overflowReport(page) {
  return page.evaluate(() => {
    const bad = [];
    const vw = window.innerWidth; const vh = window.innerHeight;
    document.querySelectorAll(
      '#hud .hud-plate > *, #manifest, #controls-line, .panel, .yard-card').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') return;
      if (r.left < -2 || r.top < -2 || r.right > vw + 2 || r.bottom > vh + 2) {
        bad.push(`${el.id || el.className} [${Math.round(r.left)},${Math.round(r.top)}..${Math.round(r.right)},${Math.round(r.bottom)}] vs ${vw}x${vh}`);
      }
    });
    return bad;
  });
}

for (const [w, h, label] of [[1280, 720, '1280x720'], [2560, 1080, '2560x1080'], [1080, 2340, '1080x2340']]) {
  const game = await launchGame({ width: w, height: h });
  try {
    await game.goto('?level=2&unlock=1');
    const inf = await game.page.evaluate(() => window.__gantry.info());
    check(`${label}: deep link ?level=2 starts yard 2`,
      inf.levelId === 2 && inf.screen === 'playing');
    await game.page.evaluate(() => window.__gantry.tapBay(0));
    await game.page.waitForFunction(() => !window.__gantry.info().busy, null, { timeout: 20000 });
    const held = await game.page.evaluate(() => window.__gantry.info());
    check(`${label}: crane lifts and holds`, held.holding === 0);
    const bad = await overflowReport(game.page);
    check(`${label}: no HUD/manifest overflow`, bad.length === 0, bad.join('; '));
    await game.shot(path.join(SHOTS, `gameplay-${label}.png`));
    check(`${label}: zero console/page errors`, game.errors.length === 0, game.errors.join(' | '));
  } finally {
    await game.close();
  }
}

// Yard 3 (six bays, tight budget) fits landscape + portrait.
for (const [w, h, label] of [[1280, 720, '1280x720'], [1080, 2340, '1080x2340']]) {
  const game = await launchGame({ width: w, height: h });
  try {
    await game.goto('?level=3&unlock=1');
    const inf = await game.page.evaluate(() => window.__gantry.info());
    check(`${label}: deep link ?level=3 starts yard 3`,
      inf.levelId === 3 && inf.bays === 6 && inf.budget === 6);
    await game.page.waitForTimeout(600);
    const bad = await overflowReport(game.page);
    check(`${label}: yard 3 HUD/manifest no overflow`, bad.length === 0, bad.join('; '));
    await game.shot(path.join(SHOTS, `yard3-${label}.png`));
    check(`${label}: yard 3 zero errors`, game.errors.length === 0, game.errors.join(' | '));
  } finally {
    await game.close();
  }
}

// Yard 12 (cap-5 five-high stack) fits landscape + portrait.
for (const [w, h, label] of [[1280, 720, '1280x720'], [1080, 2340, '1080x2340']]) {
  const game = await launchGame({ width: w, height: h });
  try {
    await game.goto('?level=12&unlock=1');
    const inf = await game.page.evaluate(() => window.__gantry.info());
    check(`${label}: deep link ?level=12 starts yard 12`,
      inf.levelId === 12 && inf.bays === 6 && inf.par === 10 && inf.budget === 12);
    await game.page.waitForTimeout(600);
    const bad = await overflowReport(game.page);
    check(`${label}: yard 12 HUD/manifest no overflow`, bad.length === 0, bad.join('; '));
    await game.shot(path.join(SHOTS, `yard12-${label}.png`));
    check(`${label}: yard 12 zero errors`, game.errors.length === 0, game.errors.join(' | '));
  } finally {
    await game.close();
  }
}

// Menu at portrait + unlock deep link.
{
  const game = await launchGame({ width: 1080, height: 2340 });
  try {
    await game.goto('?unlock=1');
    const inf = await game.page.evaluate(() => window.__gantry.info());
    check('portrait menu: ?unlock=1 unlocks all yards', inf.unlocked === 12);
    const bad = await overflowReport(game.page);
    check('portrait menu: panel fits', bad.length === 0, bad.join('; '));
    await game.shot(path.join(SHOTS, 'menu-1080x2340.png'));
    check('portrait menu: zero errors', game.errors.length === 0, game.errors.join(' | '));
  } finally {
    await game.close();
  }
}
process.exit(summary() > 0 ? 1 : 0);
