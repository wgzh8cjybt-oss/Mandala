/* ============================================================================
   06f-skull3d: сценка «сервочереп ломается, падает, техножрецы его чинят» в настоящем 3D (Three.js, тот же бандл M3D, что и у фигурок).
   Что здесь настоящее: оригинальная модель черепа из деталей (череп, броневая шапка, челюсть, красная линза, турбина, сопла, антенна, кабели),
   простая физика твёрдых тел (гравитация, отскоки, качение, столкновения деталей, пол = верх нижней панели), кабели на верёвочной модели,
   искры и дым, техножрецы — «объём из картинки» из картинок владельца (assets/figures_web/wh_adept, wh_magos) с механодендритами-цепями,
   которые тянутся к деталям, поднимают их и приваривают на место.
   Честно: модель черепа нарисована кодом (не копия картинки владельца), жрецы — надутые картинки без своих суставов (ходят покачиванием),
   физика упрощена (детали — шары, без точных контуров). Холст полноэкранный, но живёт только на время сценки и только на теме WH в режиме «полные».
   Сценой управляет Scene (03b-skull.js): begin → step(dt) каждый кадр → end. Нет WebGL2 / не получилось собрать — остаётся плоская сценка (2.5D).
   ============================================================================ */
const Skull3D = (() => {
  const PI = Math.PI, TAU = PI * 2;
  const cl = (v, a, b) => Math.min(b, Math.max(a, v));
  const rr = (a, b) => a + Math.random() * (b - a);
  const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
  const G = 1750;                                   // гравитация, px/с²
  let m = null, X = null, failed = false, pending = null;

  /* ---------- текстуры и материалы ---------- */
  function mkTex(w, h, draw, rep) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
    const t = new m.CanvasTexture(c);
    if (rep) { t.wrapS = t.wrapT = m.RepeatWrapping; t.repeat.set(rep, rep); }
    return t;
  }
  function boneBump(x, w, h) {
    x.fillStyle = '#808080'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { const v = 100 + Math.random() * 60; x.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',.55)'; x.beginPath(); x.arc(Math.random() * w, Math.random() * h, rr(.4, 1.6), 0, TAU); x.fill(); }
    x.strokeStyle = 'rgba(40,40,40,.7)'; x.lineWidth = 1;
    for (let i = 0; i < 7; i++) { let px = Math.random() * w, py = Math.random() * h; x.beginPath(); x.moveTo(px, py); for (let j = 0; j < 6; j++) { px += rr(-14, 14); py += rr(-10, 16); x.lineTo(px, py); } x.stroke(); }
  }
  function boneColor(x, w, h) {                      // выдержанная кость: желтизна, потёки сверху вниз, копоть, трещины, жирные пятна
    const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#b3a688'); g.addColorStop(.55, '#9a8c72'); g.addColorStop(1, '#6f6451'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 70; i++) { x.fillStyle = 'rgba(' + (Math.random() < .5 ? '40,30,20' : '120,100,70') + ',' + rr(.05, .2) + ')'; x.beginPath(); x.ellipse(Math.random() * w, Math.random() * h, rr(4, 20), rr(3, 14), rr(0, PI), 0, TAU); x.fill(); }
    for (let i = 0; i < 40; i++) { const px = Math.random() * w, l = rr(10, 60); const gr = x.createLinearGradient(0, 0, 0, l); gr.addColorStop(0, 'rgba(30,22,12,.34)'); gr.addColorStop(1, 'rgba(30,22,12,0)'); x.save(); x.translate(px, Math.random() * h * .8); x.fillStyle = gr; x.fillRect(0, 0, rr(1, 3), l); x.restore(); }
    x.strokeStyle = 'rgba(30,22,14,.6)'; x.lineWidth = 1;
    for (let i = 0; i < 9; i++) { let px = Math.random() * w, py = Math.random() * h; x.beginPath(); x.moveTo(px, py); for (let j = 0; j < 7; j++) { px += rr(-10, 10); py += rr(2, 12); x.lineTo(px, py); } x.stroke(); }
  }
  function metalMap(x, w, h) {                       // шлифовка вдоль + царапины + крапинки: карта шероховатости/рельефа
    x.fillStyle = '#8c8c8c'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) { const v = 90 + Math.random() * 90, y = Math.random() * h, l = rr(w * .15, w * .7), x0 = Math.random() * w; x.strokeStyle = 'rgba(' + v + ',' + v + ',' + v + ',.28)'; x.lineWidth = rr(.4, 1.3); x.beginPath(); x.moveTo(x0, y); x.lineTo(x0 + l, y + rr(-.6, .6)); x.stroke(); }
    for (let i = 0; i < 26; i++) { x.strokeStyle = 'rgba(' + (Math.random() < .5 ? '235,235,235' : '40,40,40') + ',.5)'; x.lineWidth = rr(.4, 1); x.beginPath(); const a = rr(-.6, .6), px = Math.random() * w, py = Math.random() * h, l = rr(8, 36); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke(); }
    for (let i = 0; i < 500; i++) { const v = Math.random() < .5 ? 40 : 200; x.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',.3)'; x.fillRect(Math.random() * w, Math.random() * h, 1, 1); }
  }
  function aquila(x, w, h) {                         // латунная пластина с крылатым черепом (оригинальный упрощённый знак)
    const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#c49a52'); g.addColorStop(1, '#7d5c28'); x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#2f200b'; x.lineWidth = 2.2; x.lineCap = 'round';
    for (const s of [-1, 1]) for (let i = 0; i < 5; i++) { x.beginPath(); x.moveTo(w / 2 + s * 10, h * .55); x.quadraticCurveTo(w / 2 + s * (28 + i * 10), h * (.2 + i * .04), w / 2 + s * (34 + i * 12), h * (.38 + i * .1)); x.stroke(); }
    x.fillStyle = '#e8d9b4'; x.beginPath(); x.arc(w / 2, h * .5, 9, 0, TAU); x.fill(); x.fillRect(w / 2 - 5, h * .5 + 4, 10, 8);
    x.fillStyle = '#2f200b'; x.beginPath(); x.arc(w / 2 - 3.5, h * .48, 2.3, 0, TAU); x.arc(w / 2 + 3.5, h * .48, 2.3, 0, TAU); x.fill();
    x.strokeStyle = '#2f200b'; x.lineWidth = 3; x.strokeRect(1.5, 1.5, w - 3, h - 3);
  }
  const glowTex = (col, soft) => mkTex(64, 64, (x, w) => { const g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(soft || .3, col); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, w, w); });
  const shadowTex = () => mkTex(128, 32, (x, w, h) => { const g = x.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2); g.addColorStop(0, 'rgba(0,0,0,.62)'); g.addColorStop(.55, 'rgba(0,0,0,.28)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.save(); x.translate(0, h / 2); x.scale(1, h / w); x.translate(0, -w / 2); x.fillStyle = g; x.fillRect(0, 0, w, w); x.restore(); });

  function materials() {
    const mb = mkTex(128, 128, boneBump, 1), mm = mkTex(256, 256, metalMap, 1.6), bc = mkTex(256, 256, boneColor, 1);
    const M = {
      bone: new m.MeshStandardMaterial({ color: 0x8e8a80, map: bc, roughness: .86, bumpMap: mb, bumpScale: 1.8, envMapIntensity: .3 }),
      boneDeep: new m.MeshStandardMaterial({ color: 0x6d5f48, roughness: .9 }),
      hole: new m.MeshStandardMaterial({ color: 0x070605, roughness: 1, metalness: 0 }),
      gun: new m.MeshPhysicalMaterial({ color: 0x5d646d, metalness: .95, roughness: .46, roughnessMap: mm, bumpMap: mm, bumpScale: 1.6, clearcoat: .18, clearcoatRoughness: .55, envMapIntensity: 1.1, side: m.DoubleSide }),
      steel: new m.MeshPhysicalMaterial({ color: 0x8b929b, metalness: .96, roughness: .34, roughnessMap: mm, bumpMap: mm, bumpScale: 1, envMapIntensity: 1.2 }),
      dark: new m.MeshStandardMaterial({ color: 0x1f2226, metalness: .85, roughness: .55, roughnessMap: mm, envMapIntensity: .8 }),
      brass: new m.MeshPhysicalMaterial({ color: 0xb98f4a, metalness: .94, roughness: .4, roughnessMap: mm, envMapIntensity: 1.1 }),
      plaque: new m.MeshStandardMaterial({ map: mkTex(128, 64, aquila), metalness: .75, roughness: .5 }),
      lens: new m.MeshPhysicalMaterial({ color: 0x2a0000, emissive: 0xff2412, emissiveIntensity: 2.4, roughness: .12, clearcoat: 1, clearcoatRoughness: .05 }),
      lensOff: new m.MeshPhysicalMaterial({ color: 0x1a0505, emissive: 0x551008, emissiveIntensity: .6, roughness: .2, clearcoat: 1 }),
      cable: new m.MeshStandardMaterial({ color: 0x15171a, metalness: .6, roughness: .5 }),
      flameO: new m.MeshBasicMaterial({ color: 0xff7a22, transparent: true, opacity: .85, blending: m.AdditiveBlending, depthWrite: false }),
      flameC: new m.MeshBasicMaterial({ color: 0xfff1c9, transparent: true, opacity: .95, blending: m.AdditiveBlending, depthWrite: false }),
      flameB: new m.MeshBasicMaterial({ color: 0x5fb6ff, transparent: true, opacity: .8, blending: m.AdditiveBlending, depthWrite: false }),
      mm, mb, bc
    };
    return M;
  }

  /* ---------- модель черепа ---------- */
  const mesh = (g, mt, x, y, z) => { const o = new m.Mesh(g, mt); o.position.set(x || 0, y || 0, z || 0); return o; };
  function plume(M, len, rad, blue) {                // факел из двух конусов, вдоль +z (корень в начале координат)
    const g = new m.Group();
    const o = new m.Mesh(new m.ConeGeometry(rad, len, 14, 1, true), blue ? M.flameB : M.flameO), c = new m.Mesh(new m.ConeGeometry(rad * .45, len * .6, 12, 1, true), M.flameC);
    for (const e of [o, c]) { e.rotation.x = PI / 2; e.position.z = e === o ? len / 2 : len * .3; g.add(e); }
    g.userData.k = 0; g.visible = false; return g;
  }
  function buildSkull(M) {
    const core = new m.Group(), P = {};
    /* череп */
    const cg = new m.SphereGeometry(.5, 44, 30), pa = cg.attributes.position;
    for (let i = 0; i < pa.count; i++) {
      let x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
      if (y < -.06) { const k = cl((-.06 - y) / .44, 0, 1); x *= 1 - .27 * k; z *= 1 - (z > 0 ? .24 : .12) * k; y += .035 * k; }
      if (z > 0) { const k = Math.sin(cl((y + .22) / .34, 0, 1) * PI); x *= 1 + .07 * k; }   // скулы
      pa.setXYZ(i, x * .97, y * 1.03, z * 1.02);
    }
    cg.computeVertexNormals();
    core.add(mesh(cg, M.bone, 0, .05, 0));
    for (const s of [-1, 1]) {                       // глазницы
      const sock = mesh(new m.SphereGeometry(.125, 22, 16), M.hole, s * .185, -.015, .41); sock.scale.set(1, 1.1, .55); core.add(sock);
      const rim = mesh(new m.TorusGeometry(.128, .02, 8, 28), M.bone, s * .185, -.015, .435); rim.scale.set(1, 1.1, 1); core.add(rim);
    }
    const eyeR = mesh(new m.TorusGeometry(.098, .024, 10, 24), M.steel, .185, -.015, .45); core.add(eyeR);    // правый глаз — оптический блок
    core.add(mesh(new m.SphereGeometry(.07, 16, 12), M.dark, .185, -.015, .43));
    for (let i = 0; i < 6; i++) { const b = mesh(new m.BoxGeometry(.012, .06, .006), M.steel, .185 + Math.cos(i * 1.047) * .035, -.015 + Math.sin(i * 1.047) * .035, .5); b.rotation.z = i * 1.047 + PI / 2; core.add(b); }
    const nose = mesh(new m.ConeGeometry(.052, .11, 3), M.hole, 0, -.15, .455); nose.rotation.z = PI; nose.scale.z = .55; core.add(nose);
    for (let i = 0; i < 8; i++) {                    // верхние зубы
      const a = (i - 3.5) * .2, t = mesh(new m.BoxGeometry(.043, .085, .04), M.bone, Math.sin(a) * .235, -.325, Math.cos(a) * .245 + .09); t.rotation.y = a; core.add(t);
    }
    /* броневая шапка с рёбрами и заклёпками */
    const cap = mesh(new m.SphereGeometry(.545, 44, 22, 0, TAU, 0, 1.2), M.gun, 0, .05, -.015); cap.scale.set(1, 1.03, 1.02); cap.rotation.x = -.1; core.add(cap);
    for (const th of [.42, .78, 1.13]) {
      const rad = .548 * Math.sin(th), yy = .05 + .548 * 1.03 * Math.cos(th) - .01, ring = mesh(new m.TorusGeometry(rad, .017, 10, 48), M.steel, 0, yy, -.015); ring.rotation.x = PI / 2 - .1; core.add(ring);
      const n = Math.max(8, Math.round(rad * 40)); for (let i = 0; i < n; i++) { const a = i / n * TAU; core.add(mesh(new m.SphereGeometry(.014, 8, 6), M.brass, Math.cos(a) * rad, yy + Math.sin(a) * .0 - .012, Math.sin(a) * rad - .015)); }
    }
    const crest = mesh(new m.BoxGeometry(.035, .06, .62), M.dark, 0, .575, -.02); crest.rotation.x = -.1; core.add(crest);
    const plaque = mesh(new m.BoxGeometry(.2, .1, .02), M.plaque, 0, .31, .5); plaque.rotation.x = -.5; core.add(plaque);
    const pipe = new m.Group(); pipe.add(mesh(new m.CylinderGeometry(.04, .052, .26, 14), M.dark, 0, .13, 0)); pipe.add(mesh(new m.TorusGeometry(.05, .012, 8, 16), M.brass, 0, .24, 0).rotateX(PI / 2));
    pipe.position.set(.31, .48, -.03); pipe.rotation.z = -.3; core.add(pipe); core.userData.pipe = pipe;
    /* челюсть */
    const jaw = new m.Group();
    const arc = mesh(new m.TorusGeometry(.275, .052, 12, 30, PI), M.bone); arc.rotation.z = PI; const arcH = new m.Group(); arcH.add(arc); arcH.rotation.x = -PI / 2; arcH.position.set(0, 0, -.06); jaw.add(arcH);
    for (const s of [-1, 1]) { const r = mesh(new m.CylinderGeometry(.04, .05, .26, 10), M.bone, s * .275, .13, -.06); jaw.add(r); jaw.add(mesh(new m.CylinderGeometry(.03, .03, .08, 10), M.steel, s * .3, .24, -.06).rotateZ(PI / 2)); }
    for (let i = 0; i < 8; i++) { const a = (i - 3.5) * .2, t = mesh(new m.BoxGeometry(.04, .07, .036), M.bone, Math.sin(a) * .24, .045, Math.cos(a) * .24 - .06 + .0); t.rotation.y = a; jaw.add(t); }
    const brace = mesh(new m.CylinderGeometry(.018, .018, .5, 8), M.brass, 0, -.02, .1); brace.rotation.z = PI / 2; jaw.add(brace);
    jaw.position.set(0, -.405, .09); P.jaw = { g: jaw, r: .3, mass: 1.5, e: .45, roll: .35, fric: 2.6 };
    /* красная линза (левый глаз) */
    const lens = new m.Group();
    lens.add(mesh(new m.TorusGeometry(.1, .03, 10, 26), M.steel)); lens.add(mesh(new m.SphereGeometry(.082, 20, 14), M.lens, 0, 0, -.008));
    const hood = mesh(new m.CylinderGeometry(.115, .1, .06, 20, 1, true), M.dark, 0, 0, -.03); hood.rotation.x = PI / 2; lens.add(hood);
    lens.add(mesh(new m.CylinderGeometry(.012, .012, .13, 6), M.cable, .08, -.03, -.08).rotateX(PI / 2));
    lens.position.set(-.185, -.015, .445); P.lens = { g: lens, r: .11, mass: .35, e: .6, roll: .9, fric: 1.8 };
    /* турбина-«кувшин» на щеке (справа от зрителя): ось вдоль z, вентилятор смотрит вперёд, факел — назад */
    const eng = new m.Group();
    const body = mesh(new m.CylinderGeometry(.13, .115, .3, 24), M.gun); body.rotation.x = PI / 2; eng.add(body);
    for (const zz of [-.09, 0, .09]) eng.add(mesh(new m.TorusGeometry(.13, .014, 8, 28), M.steel, 0, 0, zz));
    const intake = mesh(new m.TorusGeometry(.105, .02, 8, 24), M.brass, 0, 0, .155); eng.add(intake);
    const fanG = new m.Group(); fanG.position.z = .125;
    for (let i = 0; i < 9; i++) { const a2 = i / 9 * TAU, bl = mesh(new m.BoxGeometry(.085, .022, .008), M.dark, Math.cos(a2) * .05, Math.sin(a2) * .05, 0); bl.rotation.z = a2; bl.rotation.x = .45; fanG.add(bl); }
    fanG.add(mesh(new m.SphereGeometry(.03, 10, 8), M.brass)); eng.add(fanG);
    const nz = mesh(new m.CylinderGeometry(.085, .11, .1, 18, 1, true), M.dark, 0, 0, -.18); nz.rotation.x = PI / 2; eng.add(nz);
    const pl = plume(M, .5, .085, false); pl.rotation.y = PI; pl.position.z = -.22; eng.add(pl);
    eng.position.set(.53, -.05, -.02); eng.userData.fan = fanG; eng.userData.plume = pl; P.eng = { g: eng, r: .17, mass: 2.4, e: .32, roll: .8, fric: 2.2 };
    /* задние сопла */
    for (const s of [-1, 1]) {
      const th = new m.Group();
      th.add(mesh(new m.CylinderGeometry(.065, .085, .2, 16), M.gun).rotateX(PI / 2)); th.add(mesh(new m.TorusGeometry(.08, .014, 8, 20), M.brass, 0, 0, -.06));
      const nz2 = mesh(new m.CylinderGeometry(.055, .08, .08, 14, 1, true), M.dark, 0, 0, -.13); nz2.rotation.x = PI / 2; th.add(nz2);
      const p2 = plume(M, .55, .065, false); p2.rotation.y = PI; p2.position.z = -.17; th.add(p2); th.userData.plume = p2;
      th.position.set(s * .27, .22, -.45); P[s < 0 ? 'thL' : 'thR'] = { g: th, r: .12, mass: .9, e: .4, roll: .6, fric: 2.2 };
    }
    /* антенна */
    const ant = new m.Group();
    ant.add(mesh(new m.CylinderGeometry(.009, .015, .42, 8), M.steel, 0, 0, 0)); ant.add(mesh(new m.SphereGeometry(.03, 10, 8), M.lens, 0, .22, 0)); ant.add(mesh(new m.TorusGeometry(.03, .008, 6, 14), M.brass, 0, -.08, 0).rotateX(PI / 2));
    ant.position.set(-.3, .6, -.03); ant.rotation.z = .35; P.ant = { g: ant, r: .1, mass: .3, e: .5, roll: .7, fric: 1.6 };
    /* нижний антигравитационный ствол */
    const bar = new m.Group(); bar.add(mesh(new m.CylinderGeometry(.06, .075, .22, 16), M.gun).rotateX(PI / 4)); bar.position.set(.13, -.44, .0); bar.rotation.x = .5; core.add(bar);
    const plB = plume(M, .5, .06, true); plB.position.set(.13, -.5, .02); plB.rotation.x = PI / 2; core.add(plB);
    core.userData.plumeB = plB;
    for (const k of Object.keys(P)) { P[k].g.userData.home = { p: P[k].g.position.clone(), q: P[k].g.quaternion.clone() }; core.add(P[k].g); P[k].name = k; }
    return { core, P };
  }

  /* ---------- кабели: верёвочная модель ---------- */
  function buildRopes(M) {
    const ropes = [], anchors = [[-.14, -.44, .08], [.02, -.46, .1], [.18, -.43, .06]];
    anchors.forEach((a, ri) => {
      const N = 8, pts = [], segs = [];
      for (let i = 0; i < N; i++) pts.push({ p: new m.Vector3(), o: new m.Vector3() });
      for (let i = 0; i < N - 1; i++) { const s = new m.Mesh(new m.CylinderGeometry(1, 1, 1, 7), i % 3 === 2 ? M.brass : M.cable); segs.push(s); }
      const claw = new m.Mesh(new m.ConeGeometry(1, 2.4, 5), M.steel); segs.push(claw);
      ropes.push({ a: new m.Vector3(a[0], a[1], a[2]), pts, segs, N, L: .075 + ri * .006 });
    });
    return ropes;
  }

  /* ---------- сборка рабочего состояния ---------- */
  function newState(canvas) {
    const renderer = new m.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setClearColor(0x000000, 0); renderer.outputColorSpace = m.SRGBColorSpace; renderer.toneMapping = m.ACESFilmicToneMapping; renderer.toneMappingExposure = .88;
    const scene = new m.Scene(), camera = new m.PerspectiveCamera(24, 1, 20, 4000);
    const pm = new m.PMREMGenerator(renderer), env = pm.fromScene(new m.RoomEnvironment(), .04); scene.environment = env.texture; scene.environmentIntensity = .6; pm.dispose();
    scene.add(new m.HemisphereLight(0xdfe6ff, 0x1c140c, .38));
    const key = new m.DirectionalLight(0xfff0dc, 1.7); key.position.set(-300, 500, 700); scene.add(key);
    const rim = new m.DirectionalLight(0xff7a3c, 1.8); rim.position.set(500, 200, -400); scene.add(rim);
    const eyeL = new m.PointLight(0xff2a18, 0, 190, 1.6), weldA = new m.PointLight(0xbfe4ff, 0, 240, 1.6), weldB = new m.PointLight(0xffb070, 0, 240, 1.6);
    scene.add(eyeL, weldA, weldB);
    return { renderer, scene, camera, env, key, rim, eyeL, weldA, weldB };
  }

  /* ---------- частицы: искры (Points), дым и вспышки (Sprite) ---------- */
  function buildFx(M) {
    const N = 260, pos = new Float32Array(N * 3), col = new Float32Array(N * 3), g = new m.BufferGeometry();
    g.setAttribute('position', new m.BufferAttribute(pos, 3)); g.setAttribute('color', new m.BufferAttribute(col, 3));
    const pts = new m.Points(g, new m.PointsMaterial({ size: 5.5, sizeAttenuation: false, map: glowTex('rgba(255,170,70,.8)', .25), vertexColors: true, transparent: true, depthWrite: false, blending: m.AdditiveBlending }));
    pts.frustumCulled = false;
    const sp = []; for (let i = 0; i < N; i++) sp.push({ v: new m.Vector3(), life: 0, max: 1, c: [1, .7, .3] });
    const smokeTex = glowTex('rgba(70,66,62,.55)', .05), smoke = [];
    for (let i = 0; i < 18; i++) { const s = new m.Sprite(new m.SpriteMaterial({ map: smokeTex, color: 0x2a2724, transparent: true, opacity: 0, depthWrite: false })); s.visible = false; smoke.push({ s, v: new m.Vector3(), life: 0, max: 1, sz: 20 }); }
    const flashTex = glowTex('rgba(255,210,150,.55)', .12), flashes = [];
    for (let i = 0; i < 4; i++) { const s = new m.Sprite(new m.SpriteMaterial({ map: flashTex, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: m.AdditiveBlending })); s.visible = false; flashes.push({ s, life: 0, max: .3, sz: 90 }); }
    return { pts, pos, col, sp, N, smoke, flashes, next: 0, smokeNext: 0, flashNext: 0 };
  }
  function spark(F, p, n, sp, up, spread, hot) {
    for (let k = 0; k < n; k++) {
      const q = F.sp[F.next]; F.next = (F.next + 1) % F.N;
      const a = rr(0, TAU), b = rr(0, spread == null ? 1 : spread), s = sp * rr(.35, 1);
      q.v.set(Math.cos(a) * b * s, Math.abs(Math.sin(a)) * s * .6 + (up || 0) * s * rr(.3, 1), Math.sin(a) * b * s * .4);
      q.life = q.max = rr(.35, .9); q.c = hot ? [.75, .9, 1] : [1, rr(.55, .8), rr(.2, .4)];
      const i = (F.sp.indexOf(q)) * 3; F.pos[i] = p.x; F.pos[i + 1] = p.y; F.pos[i + 2] = p.z;
    }
  }
  function puff(F, p, sz, vy, life) {
    const q = F.smoke[F.smokeNext]; F.smokeNext = (F.smokeNext + 1) % F.smoke.length;
    q.s.position.copy(p); q.v.set(rr(-8, 8), vy || 36, rr(-4, 4)); q.life = q.max = life || rr(1, 1.6); q.sz = sz || 22; q.s.visible = true;
  }
  function flash(F, p, sz, life, col) {
    const q = F.flashes[F.flashNext]; F.flashNext = (F.flashNext + 1) % F.flashes.length;
    q.s.position.copy(p); q.life = q.max = life || .3; q.sz = sz || 90; q.s.material.color.set(col || 0xffffff); q.s.visible = true;
  }
  function stepFx(F, dt) {
    for (let i = 0; i < F.N; i++) {
      const q = F.sp[i], o = i * 3;
      if (q.life <= 0) { F.col[o] = F.col[o + 1] = F.col[o + 2] = 0; continue; }
      q.life -= dt; q.v.y -= G * .55 * dt;
      F.pos[o] += q.v.x * dt; F.pos[o + 1] += q.v.y * dt; F.pos[o + 2] += q.v.z * dt;
      const a = cl(q.life / q.max, 0, 1); F.col[o] = q.c[0] * a; F.col[o + 1] = q.c[1] * a; F.col[o + 2] = q.c[2] * a;
    }
    F.pts.geometry.attributes.position.needsUpdate = true; F.pts.geometry.attributes.color.needsUpdate = true;
    for (const q of F.smoke) {
      if (q.life <= 0) { q.s.visible = false; continue; }
      q.life -= dt; q.s.position.addScaledVector(q.v, dt); q.v.multiplyScalar(1 - .5 * dt);
      const a = 1 - cl(q.life / q.max, 0, 1); q.s.scale.setScalar(q.sz * (1 + a * 1.8)); q.s.material.opacity = Math.sin(a * PI) * .55;
    }
    for (const q of F.flashes) {
      if (q.life <= 0) { q.s.visible = false; continue; }
      q.life -= dt; const a = cl(q.life / q.max, 0, 1); q.s.scale.setScalar(q.sz * (1.4 - a * .5)); q.s.material.opacity = a * a;
    }
  }

  /* ---------- сборка жреца: «объём из картинки» + цепной механодендрит ---------- */
  function buildTendril(M) {
    const N = 10, pts = [], segs = [], joints = [];
    for (let i = 0; i < N; i++) pts.push(new m.Vector3());
    for (let i = 0; i < N - 1; i++) { segs.push(new m.Mesh(new m.CylinderGeometry(1, 1, 1, 8), i % 2 ? M.steel : M.dark)); joints.push(new m.Mesh(new m.SphereGeometry(1, 8, 6), M.brass)); }
    const tip = new m.Mesh(new m.SphereGeometry(1, 10, 8), new m.MeshBasicMaterial({ color: 0xcfeaff }));
    return { N, pts, segs, joints, tip, L: 24, ext: 0 };
  }
  async function buildPriest(M, fig, PH, side) {
    const model = await Fig3D.build(fig, 'volume', 'lite', {});
    const root = new m.Group(); root.add(model.group); root.scale.setScalar(PH);
    return { model, root, asp: model.asp, w: model.asp * PH, h: PH, side, x: 0, tx: 0, ph: Math.random(), yaw: 0, st: 'wait', sp: 70, rs: Math.random() * 6, tend: buildTendril(M), job: null, lean: 0 };
  }

  /* ---------- подготовка: собрать всё заранее, пока сценка ещё не началась ---------- */
  function ok3d() { return typeof Fig3D !== 'undefined' && Fig3D.supported() && typeof FIGURES !== 'undefined'; }
  function prepare() {
    if (X && X.ready) return Promise.resolve(true);
    if (failed || !ok3d()) return Promise.resolve(false);
    if (pending) return pending;
    pending = (async () => {
      let canvas = null, S = null;
      try {
        m = Fig3D.lib(); if (!m) throw new Error('no lib');
        dq = new m.Quaternion(); ax = new m.Vector3();
        const pick = id => FIGURES.find(f => f.id === id);
        const fa = pick('wh_adept'), fm = pick('wh_magos'); if (!fa || !fm || Fig3D.modeOf(fa) !== 'volume' || Fig3D.modeOf(fm) !== 'volume') throw new Error('no priest depth');
        canvas = document.createElement('canvas'); canvas.className = 'sk3d'; canvas.setAttribute('aria-hidden', 'true');
        const host = document.getElementById('skullsFront'); if (!host) throw new Error('no host');
        S = newState(canvas);
        const M = materials(), sk = buildSkull(M), ropes = buildRopes(M), F = buildFx(M);
        await new Promise(r => setTimeout(r, 0));
        const pa = await buildPriest(M, fa, 1, -1); await new Promise(r => setTimeout(r, 0));
        const pb = await buildPriest(M, fm, 1, 1);
        canvas.style.opacity = '0'; host.appendChild(canvas);
        X = Object.assign(S, { canvas, host, M, sk, ropes, F, pr: [pa, pb], ready: true, active: false, shadows: [], bodies: null });
        return true;
      } catch (e) {
        console.warn('3D-сценка недоступна:', e && e.message);
        failed = true; try { if (canvas) canvas.remove(); if (S) { S.renderer.dispose(); S.renderer.forceContextLoss(); } } catch (e2) { /* уже освобождено */ }
        X = null; return false;
      } finally { pending = null; }
    })();
    return pending;
  }
  const ready = () => !!(X && X.ready);
  const preparing = () => !!pending;

  /* ---------- сцена: размещение, физика, стадии ---------- */
  const V = () => new m.Vector3();
  function disposeAll() {
    if (!X) return;
    try {
      X.scene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) { const a = Array.isArray(o.material) ? o.material : [o.material]; a.forEach(mt => { if (mt.map && mt.map.dispose) mt.map.dispose(); mt.dispose(); }); } });
      X.pr.forEach(p => p.model.dispose()); X.env.dispose(); X.renderer.dispose(); X.renderer.forceContextLoss();
    } catch (e) { /* уже освобождено */ }
    X.canvas.remove(); X = null;
  }

  function begin(o) {
    if (!X || !X.ready || X.active) return false;
    const W = o.W, H = o.H, S = cl(o.S, 54, 96), floorY = H - o.gy;
    const camD = (H / 2) / Math.tan(12 * PI / 180);
    X.camera.aspect = W / H; X.camera.near = 20; X.camera.far = camD + 900; X.camera.position.set(W / 2, H / 2, camD); X.camera.lookAt(W / 2, H / 2, 0); X.camera.updateProjectionMatrix();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5); X.renderer.setPixelRatio(dpr); X.renderer.setSize(W, H, false);
    X.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:1';
    const sc = X.scene;
    const { core, P } = X.sk;
    core.position.set(o.x, H - o.y, 0); core.scale.setScalar(S);
    core.rotation.set(0, o.face * .6, -(o.rot || 0) * PI / 180);
    sc.add(core);
    X.ropes.forEach(r => { r.segs.forEach(s => sc.add(s)); r.pts.forEach(pt => { pt.p.set(o.x, H - o.y, 0); pt.o.copy(pt.p); }); });
    sc.add(X.F.pts); X.F.smoke.forEach(q => sc.add(q.s)); X.F.flashes.forEach(q => sc.add(q.s));
    // тени-«лужки» под деталями: плоские эллипсы, обращённые к экрану, у линии пола
    const shT = shadowTex(); X.shT = shT; X.shadows = [];
    const mkSh = () => { const s = new m.Mesh(new m.PlaneGeometry(1, 1), new m.MeshBasicMaterial({ map: shT, transparent: true, depthWrite: false, opacity: 0 })); s.position.z = -2; sc.add(s); return s; };
    X.bodies = {};
    X.bodies.core = { name: 'core', obj: core, r: .45 * S, mass: 6, e: .3, roll: .42, fric: 2.4, v: V(), w: V(), free: false, still: 0, rest: null, grace: 0, sh: mkSh(), z0: 0 };
    for (const k of Object.keys(P)) X.bodies[k] = { name: k, obj: P[k].g, r: P[k].r * S, mass: P[k].mass, e: P[k].e, roll: P[k].roll, fric: P[k].fric, v: V(), w: V(), free: false, still: 0, rest: null, grace: 0, sh: mkSh(), z0: 0 };
    Object.assign(X, { W, H, S, floorY, gy: o.gy, camD, t: 0, tm: 0, phase: 'glitch', face: o.face, v0: [o.vx || 0, -(o.vy || 0)], active: true, impacts: 0, brk: 0, done: false, handed: false,
      ev: 0, ev2: 0, ev3: 0, jobs: [], attached: 0, plumeK: .55, eyeK: 1, lensOn: true, priestsOut: 0, joltK: 0, PH: o.PH || 90, rise0: null, risePos: V() });
    X.sk.core.userData.plumeB.visible = true;
    X.pr.forEach(p => { p.st = 'wait'; sc.add(p.root); p.root.visible = false; p.tend.segs.forEach(s => { s.visible = false; sc.add(s); }); p.tend.joints.forEach(j => { j.visible = false; sc.add(j); }); p.tend.tip.visible = false; sc.add(p.tend.tip); });
    X.sh2 = X.pr.map(() => mkSh());
    X.canvas.style.visibility = 'visible';
    return true;
  }

  /* --- детали и тени --- */
  function worldOf(b, v) { return b.obj.localToWorld(v.clone()); }
  function detach(name, impulse, spin) {
    const b = X.bodies[name]; if (!b || b.free) return;
    X.sk.core.updateMatrixWorld(true); X.scene.attach(b.obj);
    b.free = true; b.grace = .45; b.still = 0; b.rest = null;
    const c = X.bodies.core;
    b.v.copy(c.v).add(impulse); b.w.copy(spin);
    b.obj.userData.free = true;
  }
  function restOf(b, side) {                          // как деталь «хочет» лежать на полу
    const e = new m.Euler();
    if (b.name === 'core') e.set(.12, side * .32, side * 1.05);
    else if (b.name === 'jaw') e.set(rr(-.3, .3), rr(0, TAU), PI * .5 * side + rr(-.3, .3));
    else if (b.name === 'eng' || b.name === 'thL' || b.name === 'thR') e.set(0, rr(0, TAU), PI / 2);
    else e.set(rr(0, TAU), rr(0, TAU), rr(0, TAU));
    return new m.Quaternion().setFromEuler(e);
  }

  let dq = null, ax = null;                          // создаются в prepare(): до загрузки бандла Three их строить нельзя
  function integrate(b, h) {
    const o = b.obj;
    b.v.y -= G * h; o.position.addScaledVector(b.v, h);
    b.v.z += (b.z0 - o.position.z) * 7 * h; b.v.z *= 1 - 1.8 * h;
    const wl = b.w.length(); if (wl > 1e-4) { ax.copy(b.w).multiplyScalar(1 / wl); dq.setFromAxisAngle(ax, wl * h); o.quaternion.premultiply(dq).normalize(); }
    b.w.multiplyScalar(1 - .22 * h);
    const p = o.position, r = b.r; b.contact = false;
    const pen = X.floorY - (p.y - r);
    if (pen > 0) {
      p.y += pen; b.contact = true;
      if (b.v.y < 0) {
        const vn = -b.v.y;
        if (vn > 110) { b.v.y = vn * b.e; impact(b, vn); b.w.x += rr(-1, 1) * vn * .004; b.w.z += rr(-1, 1) * vn * .004; } else b.v.y = 0;
      }
      const fr = Math.exp(-b.fric * h); b.v.x *= fr; b.v.z *= fr;
      const tw = new m.Vector3(b.v.z / r, 0, -b.v.x / r); b.w.lerp(tw, Math.min(1, 9 * h) * b.roll); b.w.y *= 1 - 3 * h;
    }
    if (p.x < r) { p.x = r; if (b.v.x < 0) b.v.x *= -.45; } else if (p.x > X.W - r) { p.x = X.W - r; if (b.v.x > 0) b.v.x *= -.45; }
  }
  function impact(b, vn) {
    X.impacts++; b.hit = (b.hit || 0) + 1;
    const p = b.obj.position, at = new m.Vector3(p.x, X.floorY + 2, p.z + 6);
    spark(X.F, at, Math.min(16, 4 + Math.round(vn / 90)), 150 + vn * .25, 1, 1);
    if (vn > 190) puff(X.F, at, 16, 20, .8);
    if (b.name === 'core') X.coreHit = (X.coreHit || 0) + 1;
  }
  function pairs(h) {
    const ks = Object.keys(X.bodies).filter(k => X.bodies[k].free || k === 'core');
    for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) {
      const a = X.bodies[ks[i]], b = X.bodies[ks[j]];
      if (a.kin || b.kin || a.sleep && b.sleep) continue;
      if ((a.name === 'core' && b.grace > 0) || (b.name === 'core' && a.grace > 0)) continue;
      const d = new m.Vector3().subVectors(b.obj.position, a.obj.position); d.z *= .5; const dist = d.length(), min = (a.r + b.r) * .85;
      if (dist >= min || dist < 1e-3) continue;
      d.multiplyScalar(1 / dist); const ov = min - dist, ia = 1 / a.mass, ib = 1 / b.mass, s = ia + ib;
      a.obj.position.addScaledVector(d, -ov * ia / s); b.obj.position.addScaledVector(d, ov * ib / s);
      const vn = new m.Vector3().subVectors(b.v, a.v).dot(d);
      if (vn < 0) { const j2 = -(1 + .32) * vn / s; a.v.addScaledVector(d, -j2 * ia); b.v.addScaledVector(d, j2 * ib); a.sleep = b.sleep = false; if (-vn > 90) spark(X.F, a.obj.position.clone().lerp(b.obj.position, .5), 3, 90, .6, 1); }
    }
  }
  function physics(dt) {
    const sub = 3, h = dt / sub;
    for (let s = 0; s < sub; s++) {
      for (const k in X.bodies) { const b = X.bodies[k]; if (!b.free || b.kin || b.sleep) continue; integrate(b, h); }
      pairs(h);
    }
    // успокоение: на полу, почти без скорости → мягко ложится в «покойное» положение
    for (const k in X.bodies) {
      const b = X.bodies[k]; if (!b.free || b.kin) continue;
      b.grace = Math.max(0, b.grace - dt);
      const sp = Math.hypot(b.v.x, b.v.y), settle = b.contact && sp < 38 && b.w.length() < 1.4;
      b.still = settle ? b.still + dt : 0;
      if (b.still > .28) {
        if (!b.rest) b.rest = restOf(b, X.side);
        b.obj.quaternion.slerp(b.rest, 1 - Math.exp(-dt * 7)); b.v.set(0, 0, 0); b.w.set(0, 0, 0);
        if (b.obj.quaternion.angleTo(b.rest) < .03) { b.sleep = true; b.obj.position.y = X.floorY + b.r; }
      } else b.sleep = false;
    }
  }
  function shadows() {
    for (const k in X.bodies) {
      const b = X.bodies[k], p = b.obj.getWorldPosition(new m.Vector3()), hgt = Math.max(0, p.y - b.r - X.floorY), a = 1 / (1 + hgt / 70);
      const vis = k === 'core' ? b.obj.visible : b.free;
      b.sh.position.set(p.x, X.floorY + 1.5, -2); b.sh.scale.set(b.r * 2.6 * (1 + hgt / 160), b.r * .55, 1); b.sh.material.opacity = vis ? .8 * a : 0;
    }
    X.pr.forEach((p, i) => { const s = X.sh2[i]; s.visible = p.root.visible; s.position.set(p.x, X.floorY + 1.5, -2); s.scale.set(p.w * .95, p.h * .12, 1); s.material.opacity = .85; });
  }

  /* --- кабели --- */
  function ropeStep(R, dt, coreB) {
    const c = coreB.obj; c.updateMatrixWorld(true);
    R.forEach(r => {
      const a = c.localToWorld(r.a.clone()), L = r.L * X.S;
      r.pts[0].p.copy(a); r.pts[0].o.copy(a);
      for (let i = 1; i < r.N; i++) {
        const pt = r.pts[i], vx = (pt.p.x - pt.o.x) * .985, vy = (pt.p.y - pt.o.y) * .985, vz = (pt.p.z - pt.o.z) * .985;
        pt.o.copy(pt.p); pt.p.x += vx; pt.p.y += vy - G * .7 * dt * dt; pt.p.z += vz;
        if (pt.p.y < X.floorY + 1) { pt.p.y = X.floorY + 1; pt.o.x = pt.p.x - (pt.p.x - pt.o.x) * .6; }
      }
      for (let it = 0; it < 4; it++) for (let i = 1; i < r.N; i++) {
        const A = r.pts[i - 1].p, B = r.pts[i].p, d = new m.Vector3().subVectors(B, A), l = d.length() || 1e-4, k = (l - L) / l;
        if (i === 1) B.addScaledVector(d, -k); else { A.addScaledVector(d, k * .5); B.addScaledVector(d, -k * .5); }
        r.pts[0].p.copy(a);
        if (B.y < X.floorY + 1) B.y = X.floorY + 1;
      }
      const up = new m.Vector3(0, 1, 0), q = new m.Quaternion();
      for (let i = 0; i < r.N - 1; i++) {
        const A = r.pts[i].p, B = r.pts[i + 1].p, d = new m.Vector3().subVectors(B, A), l = d.length(), s = r.segs[i];
        s.position.copy(A).add(B).multiplyScalar(.5); q.setFromUnitVectors(up, d.normalize()); s.quaternion.copy(q); s.scale.set(.016 * X.S, l, .016 * X.S);
      }
      const last = r.segs[r.N - 1], A = r.pts[r.N - 2].p, B = r.pts[r.N - 1].p, d = new m.Vector3().subVectors(B, A).normalize();
      last.position.copy(B).addScaledVector(d, .02 * X.S); q.setFromUnitVectors(up, d); last.quaternion.copy(q); last.scale.setScalar(.02 * X.S);
    });
  }

  /* --- механодендрит: цепь из звеньев тянется от плеча жреца к цели (FABRIK) --- */
  function tendrilStep(p, target, ext, dt) {
    const T = p.tend, n = T.N, side = p.side;
    const root = new m.Vector3(p.x - side * p.w * .2, X.floorY + p.h * .66, 22);
    const dist = root.distanceTo(target), L = Math.max(T.L, dist / (n - 1) * 1.04), pts = T.pts;
    T.ext += (ext - T.ext) * (1 - Math.exp(-dt * 7));
    const e = T.ext, tip = new m.Vector3().lerpVectors(root, target, e); tip.y += Math.sin(X.t * 8 + p.rs) * 1.4 * e;
    if (e < .01) { for (let i = 0; i < n; i++) pts[i].copy(root); }
    for (let it = 0; it < 3; it++) {
      pts[n - 1].copy(tip); for (let i = n - 2; i >= 0; i--) { const d = new m.Vector3().subVectors(pts[i], pts[i + 1]).setLength(L * (e < .999 ? Math.max(.1, e) : 1)); pts[i].copy(pts[i + 1]).add(d); }
      pts[0].copy(root); for (let i = 1; i < n; i++) { const d = new m.Vector3().subVectors(pts[i], pts[i - 1]).setLength(L * (e < .999 ? Math.max(.1, e) : 1)); pts[i].copy(pts[i - 1]).add(d); }
    }
    for (let i = 1; i < n - 1; i++) pts[i].y -= Math.sin(i / (n - 1) * PI) * (10 + 22 * (1 - e) + 6 * Math.sin(X.t * 3 + p.rs + i)) * Math.max(.2, e);
    for (let i = 1; i < n; i++) if (pts[i].y < X.floorY + 4) pts[i].y = X.floorY + 4;
    const up = new m.Vector3(0, 1, 0), q = new m.Quaternion(), vis = e > .02;
    for (let i = 0; i < n - 1; i++) {
      const a = pts[i], b = pts[i + 1], d = new m.Vector3().subVectors(b, a), l = d.length(), s = T.segs[i], j = T.joints[i], th = (4.4 - i * .26) * (X.S / 70);
      s.visible = j.visible = vis; s.position.copy(a).add(b).multiplyScalar(.5); q.setFromUnitVectors(up, d.normalize()); s.quaternion.copy(q); s.scale.set(th, l, th);
      j.position.copy(b); j.scale.setScalar(th * 1.35);
    }
    T.tip.visible = vis && e > .5; T.tip.position.copy(pts[n - 1]); T.tip.scale.setScalar(5 + Math.sin(X.t * 40) * .9);
    return pts[n - 1];
  }

  /* --- жрецы --- */
  function priestPaint(p, dt, mov) {
    const root = p.root, mdl = p.model;
    if (mov) p.ph += dt * p.sp / (p.h * 1.1);
    const dir = p.faceDir || 0;
    p.yaw += (dir * (mov ? .24 : .36) - p.yaw) * (1 - Math.exp(-dt * 5));
    const sw = Math.sin(p.ph * PI), bob = mov ? Math.abs(sw) * p.h * .03 : Math.sin(X.t * 1.4 + p.rs) * .6;
    root.position.set(p.x, X.floorY + p.h * .5 - 2 + bob, 22);
    root.rotation.set(0, p.yaw, (mov ? sw * .035 : Math.sin(X.t * 1.1 + p.rs) * .008) + dir * .03);
    const tl = p.lean; root.rotation.x = tl * .12; root.rotation.z += -p.side * tl * .05;
    if (mdl.U) { mdl.U.t.value = X.t; mdl.U.a.value = 1; }
    if (mdl.update) mdl.update(X.t, dt);
  }

  /* --- работа жрецов: подобрать деталь механодендритом и приварить на место --- */
  function planJobs() {
    const c = X.bodies.core, names = Object.keys(X.bodies).filter(k => k !== 'core' && X.bodies[k].free);
    names.sort((a, b) => Math.hypot(X.bodies[a].obj.position.x - c.obj.position.x, 0) - Math.hypot(X.bodies[b].obj.position.x - c.obj.position.x, 0));
    // порядок: крупное и важное первым; каждая деталь — ближайшему к ней жрецу
    const prio = { jaw: 0, lens: 1, eng: 2, thL: 3, thR: 4, ant: 5 };
    names.sort((a, b) => (prio[a] ?? 9) - (prio[b] ?? 9));
    X.jobs = names.map((n, i) => {
      const b = X.bodies[n], pr = X.pr.reduce((best, p) => Math.abs(p.x - b.obj.position.x) < Math.abs(best.x - b.obj.position.x) ? p : best, X.pr[0]);
      return { n, b, pr, t0: .35 + i * .72, st: 'wait', tm: 0, from: new m.Vector3(), fq: new m.Quaternion() };
    });
  }
  function jobStep(j, dt) {
    const b = j.b, o = b.obj, c = X.sk.core, P = X.sk.P[j.n], home = P.g.userData.home;
    if (j.st === 'wait') { if (X.tm >= j.t0) { j.st = 'reach'; j.tm = 0; b.kin = true; j.pr.job = j; } else return null; }
    j.tm += dt;
    const targetHome = c.localToWorld(home.p.clone()), qh = c.quaternion.clone().multiply(home.q);
    if (j.st === 'reach') {                            // цепь тянется к лежащей детали
      const p = o.position.clone(); p.z = 22; const tip = tendrilStep(j.pr, p, ease(j.tm / .42), dt);
      if (j.tm >= .42) { j.st = 'carry'; j.tm = 0; j.from.copy(o.position); j.fq.copy(o.quaternion); flash(X.F, tip, 40, .18, 0xcfeaff); }
      return tip;
    }
    if (j.st === 'carry') {                            // деталь плывёт по дуге к своему месту
      const u = ease(j.tm / .85), mid = new m.Vector3().lerpVectors(j.from, targetHome, .5); mid.y += 70 + Math.abs(targetHome.x - j.from.x) * .18;
      const a = new m.Vector3().lerpVectors(j.from, mid, u), bb = new m.Vector3().lerpVectors(mid, targetHome, u);
      o.position.lerpVectors(a, bb, u); o.position.z = 22 * Math.sin(u * PI) * .7; o.quaternion.slerpQuaternions(j.fq, qh, u);
      const tip = tendrilStep(j.pr, o.position.clone().setZ(22), 1, dt);
      if (Math.random() < .5) spark(X.F, o.position.clone(), 1, 60, .2, 1, true);
      if (j.tm >= .85) { j.st = 'weld'; j.tm = 0; }
      return tip;
    }
    if (j.st === 'weld') {                             // сварка: вспышка, искры, деталь встаёт на место
      o.position.copy(targetHome); o.quaternion.copy(qh);
      const tip = tendrilStep(j.pr, targetHome.clone().setZ(22), 1, dt);
      if (!j.did) {
        j.did = true; const wp = targetHome.clone(); wp.z += 8; flash(X.F, wp, 120, .34, 0xdff3ff); spark(X.F, wp, 18, 230, 1, 1, true); spark(X.F, wp, 10, 150, .8, 1);
        c.attach(o); o.position.copy(home.p); o.quaternion.copy(home.q); o.scale.setScalar(1); b.free = false; b.kin = false; X.attached++; X.joltK = 1;
        if (j.n === 'lens') X.lensOn = true;
      }
      const L = j.pr === X.pr[0] ? X.weldA : X.weldB; L.position.copy(targetHome).setZ(60); L.intensity = 5000 * ease(1 - j.tm / .35) * (.7 + .3 * Math.random());
      if (j.tm >= .35) { j.st = 'retract'; j.tm = 0; L.intensity = 0; }
      return tip;
    }
    if (j.st === 'retract') {
      const tip = tendrilStep(j.pr, targetHome.clone().setZ(22), 1 - ease(j.tm / .32), dt);
      if (j.tm >= .32) { j.st = 'done'; j.pr.job = null; }
      return tip;
    }
    return null;
  }

  /* --- главный шаг --- */
  function step(dt) {
    if (!X || !X.active) return { phase: '', done: true };
    dt = Math.min(dt, .05); X.t += dt; X.tm += dt; X.joltK = Math.max(0, X.joltK - dt * 4);
    const c = X.bodies.core, core = c.obj, F = X.F, P = X.sk.P, ph = X.phase, S = X.S;
    let handoff = null;
    // вращение турбины, факелы, свет глаза
    const eng = P.eng.g, lens = P.lens.g;
    if (eng.userData.fan) eng.userData.fan.rotation.z += dt * (X.plumeK > .2 ? 30 * X.plumeK : 3);
    const setPl = (pl, k) => { if (!pl) return; pl.visible = k > .03; pl.scale.set(1 + .1 * Math.sin(X.t * 41 + pl.id), 1 + .1 * Math.sin(X.t * 37 + pl.id), (.3 + .7 * k) * (1 + .16 * Math.sin(X.t * 53 + pl.id))); };
    const pk = X.plumeK; setPl(eng.userData.plume, P.eng.g.parent === core ? pk : 0); setPl(P.thL.g.userData.plume, P.thL.g.parent === core ? pk : 0); setPl(P.thR.g.userData.plume, P.thR.g.parent === core ? pk : 0); setPl(core.userData.plumeB, pk * .8);
    const eyeFlick = ph === 'glitch' ? (Math.sin(X.t * 47) > .1 ? 1 : .25) : ph === 'fall' || ph === 'lying' || ph === 'in' ? (Math.sin(X.t * 13) > -.3 ? .8 : .15) : ph === 'repair' ? .7 : 1;
    const lensWorld = lens.getWorldPosition(new m.Vector3());
    X.eyeL.position.copy(lensWorld).setZ(lensWorld.z + 30); X.eyeL.intensity = 2200 * eyeFlick * (X.lensOn ? 1 : .35);
    lens.children[1].material = eyeFlick > .5 ? X.M.lens : X.M.lensOff;

    if (ph === 'glitch') {                             // ~1 с: череп дёргается, двигатели чихают, из трубы валит дым, турбина отваливается
      const k = X.tm; X.plumeK = .55 * (Math.sin(X.t * 38) > -.2 ? 1 : .25) * (1 - .3 * ease(k));
      const sl = 1 - .65 * ease(k);
      core.position.x += X.v0[0] * dt * sl; core.position.y += X.v0[1] * dt * sl;
      core.position.y += Math.sin(X.t * 33) * .8 + Math.sin(X.t * 9) * .3; core.rotation.z += 0; core.rotateZ(Math.sin(X.t * 41) * .006); core.rotateY(Math.sin(X.t * 17) * .004);
      physics(dt); X.ev -= dt; X.ev2 -= dt;
      if (X.ev <= 0) { X.ev = .15; puff(F, worldOf(c, new m.Vector3(.31, .62, -.03)), 20, 40); }
      if (X.ev2 <= 0) { X.ev2 = rr(.12, .3); const e = worldOf(c, new m.Vector3(rr(-.4, .4), rr(-.2, .4), rr(.1, .5))); spark(F, e, 5, 170, 1, 1); }
      if (k > .55 && !X.engOff) { X.engOff = true; flash(F, worldOf(c, new m.Vector3(.5, -.08, .1)), 100, .3, 0xffb070); spark(F, worldOf(c, new m.Vector3(.5, -.08, .1)), 22, 260, 1, 1); detach('eng', new m.Vector3(120 * X.face * -1 + rr(-30, 30), 220, 20), new m.Vector3(rr(-6, 6), rr(-6, 6), rr(-9, 9))); X.bodies.eng.rest = null; core.rotateZ(.18); }
      if (k > .86 && !X.antOff) { X.antOff = true; spark(F, worldOf(c, new m.Vector3(-.3, .6, 0)), 10, 170, 1, 1); detach('ant', new m.Vector3(-110, 260, -10), new m.Vector3(rr(-9, 9), rr(-9, 9), rr(-9, 9))); }
      if (k >= 1.05) { X.phase = 'fall'; X.tm = 0; X.plumeK = 0; c.free = true; c.v.set(X.v0[0] * .6, 40, 0); c.w.set(rr(-1, 1), rr(-1, 1), (Math.random() < .5 ? -1 : 1) * rr(2.2, 4.2)); X.side = Math.random() < .5 ? -1 : 1; c.grace = 0; }
    } else if (ph === 'fall') {
      X.ev -= dt; X.ev2 -= dt;
      if (X.ev <= 0) { X.ev = .14; puff(F, worldOf(c, new m.Vector3(.31, .62, -.03)), 18, 36); }
      if (X.ev2 <= 0) { X.ev2 = .12; spark(F, worldOf(c, new m.Vector3(rr(-.3, .3), rr(-.2, .3), .3)), 3, 150, .8, 1); }
      physics(dt);
      // ударные поломки: первый удар отрывает челюсть, второй выбивает линзу, третий сбивает сопла
      if ((X.coreHit || 0) > (X.brk || 0)) {
        X.brk = X.coreHit; const cp = core.position;
        if (X.brk === 1) { detach('jaw', new m.Vector3(rr(-60, 60), 260, 40), new m.Vector3(rr(-6, 6), rr(-4, 4), rr(-7, 7))); flash(F, new m.Vector3(cp.x, X.floorY + 12, 20), 70, .22, 0xffd9a0); }
        else if (X.brk === 2) { detach('lens', new m.Vector3(-90 * (X.side), 300, 40), new m.Vector3(rr(-8, 8), 0, rr(-12, 12))); X.lensOn = true; flash(F, new m.Vector3(cp.x, X.floorY + 12, 20), 70, .22, 0xff6040); }
        else if (X.brk === 3) { detach('thL', new m.Vector3(-120, 220, 0), new m.Vector3(0, rr(-6, 6), rr(-8, 8))); detach('thR', new m.Vector3(120, 240, 0), new m.Vector3(0, rr(-6, 6), rr(-8, 8))); }
      }
      const allStill = Object.values(X.bodies).every(b => !b.free || b.sleep);
      if ((X.tm > 1 && allStill && c.sleep) || X.tm > 4.6) {
        for (const k of ['jaw', 'lens', 'thL', 'thR']) if (!X.bodies[k].free) { X.bodies[k].free = false; detach(k, new m.Vector3(rr(-80, 80), 120, 0), new m.Vector3(rr(-4, 4), 0, rr(-6, 6))); }   // гарантируем: всё отвалилось
        if (X.tm > 4.6) for (const k in X.bodies) { const b = X.bodies[k]; if (b.free) { b.v.set(0, 0, 0); b.w.set(0, 0, 0); b.obj.position.y = Math.max(b.obj.position.y, X.floorY + b.r); b.sleep = true; if (!b.rest) b.rest = restOf(b, X.side); b.obj.quaternion.copy(b.rest); } }
        X.phase = 'lying'; X.tm = 0; X.ev = 0; X.ev2 = 0; X.guard = 0;
      }
    } else if (ph === 'lying') {
      physics(dt);
      X.ev -= dt; X.ev2 -= dt;
      if (X.ev <= 0) { X.ev = .22; puff(F, worldOf(c, new m.Vector3(.31, .62, -.03)), 18, 30); }
      if (X.ev2 <= 0) { X.ev2 = rr(.22, .5); const e = worldOf(c, new m.Vector3(rr(-.4, .4), rr(-.3, .3), .3)); spark(F, e, 5, 160, 1, 1); }
      if (X.tm >= 1.5) {
        X.phase = 'in'; X.tm = 0;
        const bs = X.W - core.position.x >= core.position.x ? 1 : -1;      // старший приходит со стороны, где больше места
        const pa = X.pr[0], pb = X.pr[1], PH = X.PH;
        [[pa, -bs], [pb, bs]].forEach(([p, side]) => {
          p.side = side; p.h = PH * (p === pb ? 1.02 : 1); p.w = p.asp * p.h; p.root.scale.setScalar(p.h); p.root.visible = true; p.st = 'in';
          p.x = side < 0 ? -p.w : X.W + p.w; p.tx = cl(core.position.x + side * (S * .5 + p.w * .5 + 12), p.w * .5, X.W - p.w * .5); p.sp = cl(Math.abs(p.tx - p.x) / 3.2, 50, 100); p.faceDir = -side; p.tend.ext = 0; p.lean = 0;
        });
      }
    } else if (ph === 'in') {
      physics(dt);
      let done = 0;
      X.pr.forEach(p => { if (p.st === 'in') { const d = p.tx - p.x; if (Math.abs(d) <= p.sp * dt) { p.x = p.tx; p.st = 'idle'; } else p.x += Math.sign(d) * p.sp * dt; } if (p.st !== 'in') done++; priestPaint(p, dt, p.st === 'in'); });
      if (done === X.pr.length) { X.phase = 'repair'; X.tm = 0; planJobs(); }
      X.pr.forEach(p => tendrilStep(p, new m.Vector3(p.x, X.floorY + 40, 22), 0, dt));
    } else if (ph === 'repair') {
      physics(dt);
      const cp = core.position;
      X.pr.forEach(p => { p.lean += ((p.job ? 1 : 0) - p.lean) * (1 - Math.exp(-dt * 6)); p.faceDir = -p.side; });
      let alive = 0, wl = 0;
      X.jobs.forEach(j => { if (j.st !== 'done') { alive++; jobStep(j, dt); } });
      X.pr.forEach(p => { priestPaint(p, dt, false); if (!p.job) tendrilStep(p, new m.Vector3(p.x - p.side * 60, X.floorY + 30, 22), 0, dt); });
      X.weldA.intensity *= .9; X.weldB.intensity *= .9;
      if (X.joltK > 0) core.scale.setScalar(S * (1 + .05 * Math.sin(X.joltK * 9) * X.joltK));
      if (X.ev <= 0) { X.ev = .18; if (!X.lensOn) puff(F, worldOf(c, new m.Vector3(.31, .62, -.03)), 16, 28); }
      X.ev -= dt;
      if (X.jobs.every(j => j.st === 'done') && X.tm > .6) {
        X.phase = 'rise'; X.tm = 0; X.plumeK = 0; core.scale.setScalar(S); X.rise0 = { p: core.position.clone(), q: core.quaternion.clone() };
        const e = worldOf(c, new m.Vector3(-.185, -.015, .45)); flash(F, e, 140, .45, 0xff5a3a); spark(F, e, 14, 230, 1, 1);
        X.riseQ = new m.Quaternion().setFromEuler(new m.Euler(0, X.face * .6, 0)); c.free = false; c.kin = true;
      }
    } else if (ph === 'rise') {
      const u = ease(X.tm / 1.5), r = X.rise0;
      core.position.y = r.p.y + (S * .1 + 54) * u + Math.sin(X.tm * 3) * 3 * u;
      core.quaternion.slerpQuaternions(r.q, X.riseQ, u);
      X.plumeK = .9 * ease((X.tm - .35) / .9);
      const sh = X.tm < .55 ? (Math.random() - .5) * 1.4 : 0; core.position.x = r.p.x + sh;
      X.pr.forEach(p => { priestPaint(p, dt, false); tendrilStep(p, new m.Vector3(p.x, X.floorY + 40, 22), 0, dt); p.lean += (0 - p.lean) * .1; });
      if (X.tm > .5 && Math.random() < .5) spark(F, new m.Vector3(core.position.x + rr(-S * .3, S * .3), X.floorY + 2, 10), 1, 90, .6, 1);
      if (X.tm >= 1.5) {
        X.phase = 'leave'; X.tm = 0;
        const hp = { x: core.position.x, y: X.H - core.position.y };
        flash(F, new m.Vector3(core.position.x, core.position.y, 40), S * 2.4, .35, 0xffd9b0);
        core.visible = false; X.ropes.forEach(r2 => r2.segs.forEach(s => { s.visible = false; })); Object.values(X.bodies).forEach(b => { b.sh.visible = false; });
        handoff = hp; X.handed = true;
        X.pr.forEach(p => { p.st = 'leave'; p.sp = 62; p.faceDir = p.side; });
      }
    } else if (ph === 'leave') {
      let gone = 0;
      X.pr.forEach(p => { if (Math.abs(p.yaw - p.side * .24) < .08) p.x += p.side * p.sp * dt; if (p.x < -p.w || p.x > X.W + p.w) { gone++; p.root.visible = false; } priestPaint(p, dt, true); tendrilStep(p, new m.Vector3(p.x, X.floorY + 40, 22), 0, dt); });
      if (gone === X.pr.length || X.tm > 14) { X.phase = 'end'; X.done = true; }
    }
    if (X.phase !== 'rise' && X.phase !== 'leave' && X.phase !== 'end') ropeStep(X.ropes, dt, c);
    else if (X.phase === 'rise') ropeStep(X.ropes, dt, c);
    stepFx(F, dt); shadows();
    X.renderer.render(X.scene, X.camera);
    return { phase: X.phase === 'end' ? '' : X.phase, tm: X.tm, done: X.done, handoff };
  }

  function end() {
    if (!X) return;
    X.active = false; disposeAll();
  }
  function release() { if (X && !X.active) disposeAll(); pending = null; }
  function info() {
    if (!X) return { ready: false, active: false, phase: '', priests: 0, free: [], attached: 0, impacts: 0, tris: 0, calls: 0, failed };
    const b = X.bodies || {}, free = Object.keys(b).filter(k => b[k].free);
    return { ready: !!X.ready, active: !!X.active, phase: X.phase || '', priests: X.active ? X.pr.filter(p => p.root.visible).length : 0, free, attached: X.attached || 0, impacts: X.impacts || 0,
      tris: X.renderer ? X.renderer.info.render.triangles : 0, calls: X.renderer ? X.renderer.info.render.calls : 0, failed };
  }
  return { prepare, ready, preparing, begin, step, end, release, info, supported: ok3d, debug: () => X, hasFailed: () => failed };
})();
