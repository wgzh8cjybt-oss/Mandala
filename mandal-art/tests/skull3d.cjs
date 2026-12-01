// 3D-сценка серво-черепа (06f-skull3d.js): подготовка, стадии по порядку, физика (ничего не проваливается под пол), ремонт жрецами, чистота после, запасной путь (нет WebGL / выключатель).
// Рендер здесь программный (SwiftShader), поэтому сценка идёт в замедлении; тест ждёт по факту стадий, а не по времени.
const { launch, URL } = require('./lib.cjs');
const OUT = __dirname + '/shots/';
const SHOTS = !!process.env.SHOTS;
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('PASS', name); } else { fail++; console.log('FAIL', name, extra !== undefined ? JSON.stringify(extra) : ''); } };
const sleep = (p, ms) => p.waitForTimeout(ms);
async function fresh(opts, beforeBoot) {
  const h = await launch({ dsf: 1, ...(opts || {}) });
  if (beforeBoot) await h.page.addInitScript(beforeBoot);
  await h.page.goto(URL); await sleep(h.page, 500); await h.page.click('.modal [data-r="1"]');
  await h.page.evaluate(() => { S.settings.fx = 'full'; S.settings.skulls = true; S.settings.scenes = true; S.unlockedThemes = THEMES.map(t => t.id); save(); FX.apply(); });
  await sleep(h.page, 500);
  return h;
}
const info = p => p.evaluate(() => Scene.info());
(async () => {
  /* ---- 1. полный цикл ---- */
  {
    const { browser, page, errors } = await fresh();
    ok('Skull3D module exists and WebGL2 is supported', await page.evaluate(() => typeof Skull3D === 'object' && Skull3D.supported()));
    ok('no 3D canvas before the first scene', await page.evaluate(() => !document.querySelector('canvas.sk3d')));
    ok('prepare3D builds the scene in advance', await page.evaluate(() => Scene.prepare3D()) === true && (await info(page)).skull3d.ready === true, await info(page));
    ok('3D canvas is attached to #skullsFront (hidden until the scene)', await page.evaluate(() => { const c = document.querySelector('#skullsFront canvas.sk3d'); return !!c && c.style.opacity === '0'; }));
    ok('scene starts in 3D', await page.evaluate(() => Scene.malfunction({ x: innerWidth / 2, y: 220 })));
    let i = await info(page);
    ok('3D mode is active, 2D hero sprite is hidden', i.m3 === true && i.scene === 'glitch' && await page.evaluate(() => document.querySelector('#skullsFront .skull') ? [...document.querySelectorAll('#skullsFront .skull')].some(e => e.style.visibility === 'hidden') : false), i);
    ok('no DOM priests in 3D mode (they are 3D)', await page.evaluate(() => !document.querySelector('.priest')));
    const seq = []; let maxFree = 0, lowest = 1e9, tendrilSeen = false, welds = 0, att = 0, maxTris = 0; const t0 = Date.now();
    while (Date.now() - t0 < 170000) {
      i = await info(page);
      const ph = i.scene || 'end';
      if (seq[seq.length - 1] !== ph) { seq.push(ph); if (SHOTS) await page.screenshot({ path: OUT + 'sk3d-' + ph + '.png' }); }
      if (i.skull3d) { maxFree = Math.max(maxFree, i.skull3d.free.length); att = Math.max(att, i.skull3d.attached); maxTris = Math.max(maxTris, i.skull3d.tris); }
      const low = await page.evaluate(() => { const X = Skull3D.debug(); if (!X || !X.bodies) return null; let m = 1e9; for (const k in X.bodies) { const b = X.bodies[k]; if (b.free && !b.kin) m = Math.min(m, b.obj.position.y - b.r - X.floorY); } return m; });   // «kin» — деталь, которую несёт жрец: она едет к своему месту, физика её не ведёт
      if (low !== null && low < lowest) lowest = low;
      if (ph === 'repair' && !tendrilSeen) tendrilSeen = await page.evaluate(() => { const X = Skull3D.debug(); return !!X && X.pr.some(p => p.tend.segs[0].visible); });
      if (ph === 'end') break;
      await sleep(page, 160);
    }
    ok('stages run in order: glitch → fall → lying → in → repair → rise → leave → end', seq.join('>') === 'glitch>fall>lying>in>repair>rise>leave>end', seq);
    ok('all breakable parts come off (jaw, lens, engine, 2 thrusters, antenna) plus the body', maxFree === 7, maxFree);
    ok('physics: nothing sinks through the floor', lowest > -3, lowest);
    ok('both tech-priests are shown and bring mechadendrites during repair', tendrilSeen);
    ok('priests re-attach all 6 parts', att === 6, att);
    ok('3D scene stays within a sane triangle budget', maxTris > 0 && maxTris < 140000, maxTris);
    i = await info(page);
    ok('after the scene: no 3D canvas, no priests, scene finished', i.scene === '' && !(await page.evaluate(() => !!document.querySelector('canvas.sk3d') || !!document.querySelector('.priest'))), i);
    ok('hero sprite is visible and flying again', await page.evaluate(() => [...document.querySelectorAll('#skullsFront .skull')].every(e => e.style.visibility !== 'hidden')));
    ok('cooldown restarted', i.cool > 100, i);
    ok('3D resources released after the scene (renderer disposed)', i.skull3d.ready === false && i.skull3d.active === false, i.skull3d);
    ok('no console errors (full cycle)', errors.length === 0, errors);
    await browser.close();
  }
  /* ---- 2. ограничения и запасные пути ---- */
  {
    const { browser, page, errors } = await fresh();
    await page.evaluate(() => Scene.prepare3D());
    ok('scenes switch off releases the prepared 3D scene', await page.evaluate(() => { Scene.setScenes(false); return !document.querySelector('canvas.sk3d') && !Skull3D.info().ready; }));
    await page.evaluate(() => { Scene.setScenes(true); S.settings.fx = 'lite'; FX.apply(); }); await sleep(page, 250);
    ok('lite mode: no scene at all (so no 3D)', (await info(page)).canScene === false && !(await page.evaluate(() => Scene.malfunction())));
    await page.evaluate(() => { S.settings.fx = 'full'; FX.apply(); Scene.use3D(false); }); await sleep(page, 250);
    ok('use3D(false): flat 2.5D scene runs with DOM priests', await page.evaluate(() => Scene.malfunction({ x: innerWidth / 2, y: 220 })) && (await info(page)).m3 === false);
    await page.waitForFunction(() => document.querySelectorAll('.priest').length >= 1, null, { timeout: 60000 }).catch(() => { });
    ok('flat scene shows DOM priests', await page.evaluate(() => document.querySelectorAll('.priest').length >= 1));
    ok('flat scene does not create a 3D canvas', await page.evaluate(() => !document.querySelector('canvas.sk3d')));
    ok('no console errors (restrictions)', errors.length === 0, errors);
    await browser.close();
  }
  {
    const { browser, page, errors } = await fresh();
    await page.evaluate(() => switchTab('hq')); await sleep(page, 400);
    ok('demo button: 3D is not prepared yet', await page.evaluate(() => Scene.wants3D()));
    await page.click('[data-act="scene-demo"]'); await page.click('[data-act="scene-demo"]').catch(() => { });
    await page.waitForFunction(() => Scene.info().scene !== '', null, { timeout: 30000 }).catch(() => { });
    const i = await info(page);
    ok('demo button prepares 3D and starts the 3D scene (double press is harmless)', i.scene !== '' && i.m3 === true, i);
    ok('no console errors (demo button 3D)', errors.length === 0, errors);
    await browser.close();
  }
  {
    const { browser, page, errors } = await fresh({}, () => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return (t === 'webgl2' || t === 'webgl' || t === 'experimental-webgl') ? null : g.call(this, t, ...a); }; });
    ok('no WebGL: 3D unsupported, no crash', await page.evaluate(() => Skull3D.supported() === false));
    ok('no WebGL: prepare3D resolves false', await page.evaluate(() => Scene.prepare3D()) === false);
    ok('no WebGL: the scene still starts, flat (2.5D)', await page.evaluate(() => Scene.malfunction({ x: innerWidth / 2, y: 220 })) && (await info(page)).m3 === false);
    ok('no console errors (no WebGL)', errors.length === 0, errors);
    await browser.close();
  }
  console.log('\nskull3d: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
