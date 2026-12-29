(() => {
  'use strict';

  const W = 480;
  const TAU = Math.PI * 2;
  const PLAYER_SPEED = 440;
  const DRAG_SPEED = 900;
  const HIT_HALF = 54;
  const PLAYER_MARGIN = 76;
  const STORE_BEST = 'totoro-catch-best';
  const STORE_MUTED = 'totoro-catch-muted';
  const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif';
  const OUTLINE = '#44554e';
  const KINDS = [
    { type: 'apple', radius: 20, color: '#e65a4d' },
    { type: 'orange', radius: 20, color: '#f09a3c' },
    { type: 'pear', radius: 20, color: '#c6d35a' },
    { type: 'strawberry', radius: 19, color: '#df4c62' },
  ];

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('best');
  const hearts = [...document.querySelectorAll('.heart')];
  const screens = [...document.querySelectorAll('[data-screen]')];
  const muteBtn = document.getElementById('mute-btn');
  const pauseBtn = document.getElementById('pause-btn');
  const liveEl = document.getElementById('live');
  const finalScoreEl = document.getElementById('final-score');
  const finalCaughtEl = document.getElementById('final-caught');
  const finalBestEl = document.getElementById('final-best');
  const recordBadge = document.getElementById('record-badge');

  const keys = new Set();
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const rand = (min, max) => min + Math.random() * (max - min);
  const storeGet = (key) => {
    try { return localStorage.getItem(key); } catch { return null; }
  };
  const storeSet = (key, value) => {
    try { localStorage.setItem(key, String(value)); } catch { /* 存储不可用时只保留本局状态 */ }
  };

  let H = 0;
  let dpr = 0;
  let phase = 'ready';
  let time = 0;
  let lastFrame = performance.now();
  let elapsed = 0;
  let spawnTimer = 0;
  let spawnCount = 0;
  let score = 0;
  let lives = 3;
  let caught = 0;
  let fruits = [];
  let particles = [];
  let rings = [];
  let texts = [];
  let flash = 0;
  let overTimer = 0;
  let dragId = null;
  let audioCtx = null;
  let best = Math.max(0, Math.floor(Number(storeGet(STORE_BEST)) || 0));
  let muted = storeGet(STORE_MUTED) === '1';
  const player = { x: W / 2, vx: 0, lean: 0, bounce: 0 };
  const input = { pointer: false, targetX: W / 2 };

  // 画面与状态
  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    const nextH = W * rect.height / rect.width;
    const nextDpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    if (H && Math.abs(nextH - H) < 0.5 && nextDpr === dpr) return;
    if (H > 0) {
      const k = nextH / H;
      for (const fruit of fruits) { fruit.y *= k; fruit.speed *= k; }
      for (const particle of particles) particle.y *= k;
      for (const ring of rings) ring.y *= k;
      for (const text of texts) text.y *= k;
    }
    H = nextH;
    dpr = nextDpr;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineJoin = 'round';
  }

  function setScreen(name) {
    for (const screen of screens) screen.hidden = screen.dataset.screen !== name;
  }

  function hideScreens() {
    for (const screen of screens) screen.hidden = true;
  }

  function blurActive() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  function retrigger(el, className) {
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
  }

  function renderLives(popped = -1) {
    hearts.forEach((heart, index) => {
      heart.classList.toggle('lost', index >= lives);
      if (index === popped) {
        heart.classList.remove('pop');
        void heart.getBoundingClientRect();
        heart.classList.add('pop');
      } else {
        heart.classList.remove('pop');
      }
    });
  }

  function toggleMute() {
    muted = !muted;
    storeSet(STORE_MUTED, muted ? '1' : '0');
    muteBtn.classList.toggle('is-muted', muted);
    const label = muted ? '开启声音' : '关闭声音';
    muteBtn.setAttribute('aria-label', label);
    muteBtn.title = muted ? '开启声音' : '关闭声音';
    if (!muted) {
      unlockAudio();
      tone(660, 0, .09, 'sine', .04);
    }
  }

  // 声音
  function unlockAudio() {
    if (!audioCtx) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try { audioCtx = new Audio(); } catch { return; }
    }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  }

  function tone(freq, delay, duration, type = 'sine', volume = .05) {
    if (muted || !audioCtx) return;
    try {
      const at = audioCtx.currentTime + delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, at);
      gain.gain.setValueAtTime(.0001, at);
      gain.gain.exponentialRampToValueAtTime(volume, at + .015);
      gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(at);
      osc.stop(at + duration + .02);
    } catch { /* 音频失败不影响游戏 */ }
  }

  function soundStart() {
    tone(392, 0, .1, 'triangle', .045);
    tone(523, .08, .1, 'triangle', .045);
    tone(659, .16, .14, 'triangle', .05);
  }

  function soundCatch(golden) {
    tone(620, 0, .09, 'triangle', .05);
    tone(820, .055, .12, 'triangle', .045);
    if (golden) {
      tone(1100, .1, .14, 'sine', .045);
      tone(1480, .17, .2, 'sine', .04);
    }
  }

  function soundMiss() {
    tone(196, 0, .16, 'sawtooth', .03);
    tone(130, .08, .24, 'triangle', .05);
  }

  // 游戏状态
  function startGame() {
    clearTimeout(overTimer);
    elapsed = 0;
    spawnTimer = .28;
    spawnCount = 0;
    score = 0;
    lives = 3;
    caught = 0;
    fruits = [];
    particles = [];
    rings = [];
    texts = [];
    flash = 0;
    player.x = W / 2;
    player.vx = 0;
    player.lean = 0;
    player.bounce = 0;
    input.pointer = false;
    input.targetX = player.x;
    dragId = null;
    keys.clear();
    phase = 'playing';
    hideScreens();
    setPauseEnabled(true);
    scoreEl.textContent = '0';
    bestEl.textContent = String(best);
    renderLives();
    finalBestEl.textContent = String(best);
    blurActive();
    unlockAudio();
    soundStart();
    liveEl.textContent = '游戏开始';
  }

  function endGame() {
    phase = 'over';
    input.pointer = false;
    dragId = null;
    keys.clear();
    setPauseEnabled(false);
    const isRecord = score > best;
    if (isRecord) {
      best = score;
      storeSet(STORE_BEST, best);
    }
    finalScoreEl.textContent = String(score);
    finalCaughtEl.textContent = String(caught);
    finalBestEl.textContent = String(best);
    recordBadge.hidden = !isRecord;
    bestEl.textContent = String(best);
    liveEl.textContent = `游戏结束，本局得分 ${score}`;
    clearTimeout(overTimer);
    overTimer = setTimeout(() => {
      if (phase === 'over') {
        setScreen('over');
        blurActive();
      }
    }, 650);
  }

  function setPauseEnabled(enabled) {
    pauseBtn.disabled = !enabled;
  }

  function pauseGame() {
    if (phase !== 'playing') return;
    phase = 'paused';
    input.pointer = false;
    dragId = null;
    keys.clear();
    setPauseEnabled(false);
    setScreen('pause');
    blurActive();
  }

  function resumeGame() {
    if (phase !== 'paused') return;
    phase = 'playing';
    setPauseEnabled(true);
    hideScreens();
    blurActive();
    liveEl.textContent = '继续游戏';
  }

  function spawnFruit() {
    spawnCount += 1;
    const golden = spawnCount % 8 === 0;
    const kind = golden ? { type: 'gold', radius: 19, color: '#f2be3e' } : KINDS[Math.floor(Math.random() * KINDS.length)];
    const margin = kind.radius + 26;
    const speed = (144 + Math.min(elapsed * 1.9, 124) + Math.random() * 44) * (H / 720);
    fruits.push({
      type: kind.type,
      radius: kind.radius,
      color: kind.color,
      golden,
      x: rand(margin, W - margin),
      y: -kind.radius - 16,
      speed,
      rot: rand(-.55, .55),
      spin: rand(-2.2, 2.2),
    });
  }

  function updatePlayer(dt) {
    const left = keys.has('arrowleft') || keys.has('a');
    const right = keys.has('arrowright') || keys.has('d');
    const dir = (right ? 1 : 0) - (left ? 1 : 0);
    if (dir !== 0) {
      input.pointer = false;
      player.x = clamp(player.x + dir * PLAYER_SPEED * dt, PLAYER_MARGIN, W - PLAYER_MARGIN);
      player.vx = dir * PLAYER_SPEED;
    } else if (input.pointer) {
      const delta = input.targetX - player.x;
      const step = Math.sign(delta) * Math.min(Math.abs(delta), DRAG_SPEED * dt);
      player.x = clamp(player.x + step, PLAYER_MARGIN, W - PLAYER_MARGIN);
      player.vx = Math.abs(delta) > 1.5 ? Math.sign(delta) * DRAG_SPEED : 0;
    } else {
      player.vx = 0;
    }

    player.lean += ((player.vx / PLAYER_SPEED) * .085 - player.lean) * Math.min(1, dt * 12);
  }

  function update(dt) {
    elapsed += dt;
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnFruit();
      spawnTimer = Math.max(.5, .92 - elapsed * .006);
    }

    updatePlayer(dt);
    const catchY = H - 112;
    const lowLimit = H - 38;

    for (let i = fruits.length - 1; i >= 0; i -= 1) {
      if (phase !== 'playing') break;
      const fruit = fruits[i];
      fruit.y += fruit.speed * dt;
      fruit.rot += fruit.spin * dt;

      if (fruit.y >= catchY && fruit.y <= lowLimit && Math.abs(fruit.x - player.x) < HIT_HALF + fruit.radius * .35) {
        fruits.splice(i, 1);
        catchFruit(fruit);
      } else if (fruit.y - fruit.radius > H - 2) {
        fruits.splice(i, 1);
        missFruit(fruit);
      }
    }
  }

  function updateEffects(dt) {
    for (const particle of particles) {
      particle.life += dt;
      particle.vy += particle.gravity * dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      if (particle.spin) particle.rot += particle.spin * dt;
    }
    particles = particles.filter((particle) => particle.life < particle.ttl);

    for (const ring of rings) ring.life += dt;
    rings = rings.filter((ring) => ring.life < ring.ttl);

    for (const text of texts) {
      text.life += dt;
      text.y -= 38 * dt;
    }
    texts = texts.filter((text) => text.life < text.ttl);

    flash = Math.max(0, flash - dt * 2.6);
    player.bounce = Math.max(0, player.bounce - dt * 4.8);
    if (phase === 'over') player.lean *= Math.max(0, 1 - dt * 10);
  }

  function catchFruit(fruit) {
    const points = fruit.golden ? 5 : 1;
    score += points;
    caught += 1;
    scoreEl.textContent = String(score);
    bestEl.textContent = String(Math.max(best, score));
    retrigger(scoreEl, 'bump');
    player.bounce = 1;
    burst(fruit.x, fruit.y, fruit.color, fruit.golden);
    rings.push({ x: fruit.x, y: fruit.y, life: 0, ttl: .36, color: fruit.golden ? '#ffd463' : fruit.color });
    texts.push({
      x: clamp(fruit.x, 34, W - 34),
      y: fruit.y - 8,
      life: 0,
      ttl: .85,
      text: `+${points}`,
      color: fruit.golden ? '#996216' : '#2f5c48',
      size: fruit.golden ? 25 : 21,
    });
    soundCatch(fruit.golden);
  }

  function missFruit(fruit) {
    lives -= 1;
    renderLives(lives);
    flash = .95;
    splash(fruit.x, fruit.color);
    soundMiss();
    if (lives <= 0) {
      endGame();
    } else {
      liveEl.textContent = `漏接，还剩 ${lives} 次机会`;
    }
  }

  function burst(x, y, color, golden) {
    const count = golden ? 18 : 9;
    for (let i = 0; i < count; i += 1) {
      const angle = rand(0, TAU);
      const speed = rand(golden ? 90 : 60, golden ? 270 : 195);
      const palette = golden ? ['#ffd463', '#fff3bd', '#f0b235', '#ffffff'] : [color, color, '#ffb29a', '#fff2dd'];
      particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 70,
        gravity: 480,
        life: 0,
        ttl: rand(.38, .72),
        size: rand(1.8, golden ? 4.4 : 3.8),
        color: palette[Math.floor(Math.random() * palette.length)],
        shape: 'dot',
      });
    }
    const leaves = golden ? 4 : 3;
    for (let i = 0; i < leaves; i += 1) {
      particles.push({
        x, y,
        vx: rand(-150, 150),
        vy: rand(-220, -80),
        gravity: 350,
        life: 0,
        ttl: rand(.55, .9),
        size: rand(4, 7),
        color: ['#7fae66', '#a9c977', '#609259'][i % 3],
        shape: 'leaf',
        rot: rand(0, TAU),
        spin: rand(-7, 7),
      });
    }
  }

  function splash(x, color) {
    for (let i = 0; i < 10; i += 1) {
      particles.push({
        x: x + rand(-8, 8),
        y: H - 28,
        vx: rand(-95, 95),
        vy: rand(-170, -55),
        gravity: 640,
        life: 0,
        ttl: rand(.34, .58),
        size: rand(2, 4.2),
        color: i % 3 === 0 ? '#7cab72' : color,
        shape: 'dot',
      });
    }
  }

  function frame(now) {
    const dt = Math.min(.033, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    time += dt;

    if (phase === 'playing') update(dt);
    if (phase === 'playing' || phase === 'over') updateEffects(dt);

    render();
    requestAnimationFrame(frame);
  }

  // 背景
  function drawCloud(x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.fillStyle = 'rgba(255, 252, 242, .72)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 46, 16, 0, 0, TAU);
    ctx.ellipse(-30, -8, 24, 19, 0, 0, TAU);
    ctx.ellipse(4, -17, 30, 22, 0, 0, TAU);
    ctx.ellipse(37, -4, 25, 14, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawTree(x, baseY, scale, canopy, trunk, highlight) {
    ctx.save();
    ctx.translate(x, baseY);
    ctx.scale(scale, scale);
    ctx.fillStyle = trunk;
    ctx.beginPath();
    ctx.moveTo(-7, 0);
    ctx.lineTo(-5, -58);
    ctx.lineTo(5, -58);
    ctx.lineTo(7, 0);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = canopy;
    ctx.beginPath();
    ctx.ellipse(0, -82, 38, 34, 0, 0, TAU);
    ctx.ellipse(-27, -65, 27, 25, 0, 0, TAU);
    ctx.ellipse(27, -65, 27, 25, 0, 0, TAU);
    ctx.ellipse(0, -54, 34, 27, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = highlight;
    ctx.beginPath();
    ctx.ellipse(-10, -96, 17, 11, -.35, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawGrass(x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.strokeStyle = 'rgba(76, 124, 80, .58)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(-2, -5, -5, -10);
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(0, -7, 1, -13);
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(3, -5, 6, -9);
    ctx.stroke();
    ctx.restore();
  }

  function drawFlower(x, y, size) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(255, 250, 236, .9)';
    for (let i = 0; i < 5; i += 1) {
      ctx.save();
      ctx.rotate(i * TAU / 5);
      ctx.beginPath();
      ctx.ellipse(0, -size * .75, size * .34, size * .52, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#f0bd50';
    ctx.beginPath();
    ctx.arc(0, 0, size * .32, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawBackground() {
    const groundTop = H - 128;

    const sky = ctx.createLinearGradient(0, 0, 0, groundTop);
    sky.addColorStop(0, '#f8d9a8');
    sky.addColorStop(.45, '#f8ebc8');
    sky.addColorStop(1, '#d2e5c2');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, groundTop + 2);

    const sunX = 382;
    const sunY = 122;
    const halo = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 112);
    halo.addColorStop(0, 'rgba(255, 232, 164, .82)');
    halo.addColorStop(.4, 'rgba(255, 231, 164, .28)');
    halo.addColorStop(1, 'rgba(255, 231, 164, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(sunX, sunY, 112, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffe7a8';
    ctx.beginPath();
    ctx.arc(sunX, sunY, 35, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, .34)';
    ctx.beginPath();
    ctx.arc(sunX - 10, sunY - 11, 12, 0, TAU);
    ctx.fill();

    const span = W + 200;
    drawCloud(((time * 5.5 + 45) % span) - 100, 146, .95);
    drawCloud(((time * 3.4 + 330) % span) - 100, 218, .7);

    ctx.fillStyle = '#b7d9ac';
    ctx.beginPath();
    ctx.moveTo(0, groundTop + 30);
    ctx.bezierCurveTo(70, groundTop - 55, 150, groundTop - 62, 230, groundTop - 12);
    ctx.bezierCurveTo(300, groundTop - 62, 390, groundTop - 58, W, groundTop - 18);
    ctx.lineTo(W, groundTop + 30);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#96c396';
    ctx.beginPath();
    ctx.moveTo(0, groundTop + 28);
    ctx.bezierCurveTo(70, groundTop - 18, 130, groundTop - 26, 210, groundTop + 4);
    ctx.bezierCurveTo(300, groundTop - 26, 390, groundTop - 22, W, groundTop + 8);
    ctx.lineTo(W, groundTop + 28);
    ctx.closePath();
    ctx.fill();

    drawTree(178, groundTop + 10, .45, '#7aa982', '#8d6b4a', 'rgba(255, 255, 255, .09)');
    drawTree(312, groundTop + 10, .38, '#7aa982', '#8d6b4a', 'rgba(255, 255, 255, .09)');
    drawTree(38, groundTop + 16, .98, '#6fa278', '#8d6b4a', 'rgba(255, 255, 255, .12)');
    drawTree(446, groundTop + 18, 1.05, '#5f9670', '#866443', 'rgba(255, 255, 255, .1)');

    const grass = ctx.createLinearGradient(0, groundTop, 0, H);
    grass.addColorStop(0, '#a8d293');
    grass.addColorStop(1, '#78ab76');
    ctx.fillStyle = grass;
    ctx.fillRect(0, groundTop, W, H - groundTop);
    ctx.fillStyle = 'rgba(255, 250, 230, .22)';
    ctx.fillRect(0, groundTop, W, 3);

    for (let i = 0; i < 18; i += 1) {
      const nx = Math.abs(Math.sin(i * 12.9898 + 4.1414) * 43758.5453) % 1;
      const ny = Math.abs(Math.sin(i * 78.233 + 1.618) * 24634.6345) % 1;
      drawGrass(12 + nx * (W - 24), groundTop + 22 + ny * (H - groundTop - 36), .75 + ny * .35);
    }
    for (let i = 0; i < 7; i += 1) {
      const nx = Math.abs(Math.sin(i * 21.31 + 7.7) * 17431.22) % 1;
      const ny = Math.abs(Math.sin(i * 43.27 + 2.9) * 9431.53) % 1;
      drawFlower(18 + nx * (W - 36), groundTop + 18 + ny * (H - groundTop - 42), 3.5 + ny * 1.5);
    }
  }

  // 水果
  function sparkle(x, y, size, alpha) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha *= alpha;
    ctx.fillStyle = '#fffbe4';
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.quadraticCurveTo(size * .16, -size * .16, size, 0);
    ctx.quadraticCurveTo(size * .16, size * .16, 0, size);
    ctx.quadraticCurveTo(-size * .16, size * .16, -size, 0);
    ctx.quadraticCurveTo(-size * .16, -size * .16, 0, -size);
    ctx.fill();
    ctx.restore();
  }

  function drawApple(r, golden) {
    if (golden) {
      const glow = ctx.createRadialGradient(0, 0, r * .4, 0, 0, r * 2.3);
      glow.addColorStop(0, 'rgba(255, 217, 110, .58)');
      glow.addColorStop(1, 'rgba(255, 217, 110, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, r * 2.3, 0, TAU);
      ctx.fill();
    }

    const fill = ctx.createRadialGradient(-r * .38, -r * .4, r * .1, 0, 0, r * 1.2);
    if (golden) {
      fill.addColorStop(0, '#fff5b2');
      fill.addColorStop(.6, '#f2bd3b');
      fill.addColorStop(1, '#cb8b1d');
    } else {
      fill.addColorStop(0, '#ff9a80');
      fill.addColorStop(.65, '#e65a4d');
      fill.addColorStop(1, '#ba3d3b');
    }
    ctx.fillStyle = fill;
    ctx.strokeStyle = golden ? '#9d671d' : '#8d2e30';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -r * .55);
    ctx.bezierCurveTo(-r * .22, -r * .92, -r * .95, -r * .83, -r * .96, -r * .12);
    ctx.bezierCurveTo(-r * 1.1, r * .5, -r * .55, r * 1.05, 0, r * .97);
    ctx.bezierCurveTo(r * .55, r * 1.05, r * 1.1, r * .5, r * .96, -r * .12);
    ctx.bezierCurveTo(r * .95, -r * .83, r * .22, -r * .92, 0, -r * .55);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.save();
    ctx.rotate(-.55);
    ctx.fillStyle = 'rgba(255, 255, 255, .34)';
    ctx.beginPath();
    ctx.ellipse(-r * .45, -r * .38, r * .24, r * .11, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#6c4a2f';
    ctx.lineWidth = Math.max(2, r * .13);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r * .62);
    ctx.quadraticCurveTo(r * .08, -r, r * .25, -r * 1.18);
    ctx.stroke();

    ctx.save();
    ctx.translate(r * .42, -r * 1.02);
    ctx.rotate(-.45);
    ctx.fillStyle = golden ? '#a9b960' : '#75a35e';
    ctx.strokeStyle = golden ? '#6f7f35' : '#47774a';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * .42, r * .2, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    if (golden) {
      const twinkle = .6 + .4 * Math.sin(time * 8);
      sparkle(-r * .95, -r * .85, r * .35, twinkle);
      sparkle(r * .98, r * .18, r * .24, .7);
      sparkle(-r * .55, r * .95, r * .17, .5);
    }
  }

  function drawOrange(r) {
    const fill = ctx.createRadialGradient(-r * .38, -r * .4, r * .1, 0, 0, r * 1.15);
    fill.addColorStop(0, '#ffd17f');
    fill.addColorStop(.6, '#f29a38');
    fill.addColorStop(1, '#cf7222');
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#a45f22';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, r * .94, 0, TAU);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(164, 87, 24, .3)';
    for (let i = 0; i < 7; i += 1) {
      const angle = i * 2.35;
      const distance = r * (.25 + (i % 3) * .22);
      ctx.beginPath();
      ctx.arc(Math.cos(angle) * distance, Math.sin(angle) * distance, r * .055, 0, TAU);
      ctx.fill();
    }

    ctx.save();
    ctx.rotate(-.55);
    ctx.fillStyle = 'rgba(255, 255, 255, .34)';
    ctx.beginPath();
    ctx.ellipse(-r * .44, -r * .42, r * .22, r * .1, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#6c4a2f';
    ctx.lineWidth = Math.max(2, r * .13);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r * .85);
    ctx.lineTo(r * .08, -r * 1.15);
    ctx.stroke();
    ctx.save();
    ctx.translate(r * .27, -r * 1.02);
    ctx.rotate(-.4);
    ctx.fillStyle = '#75a35e';
    ctx.strokeStyle = '#47774a';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * .38, r * .18, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawPear(r) {
    const fill = ctx.createRadialGradient(-r * .35, -r * .45, r * .05, 0, 0, r * 1.2);
    fill.addColorStop(0, '#f5f3a5');
    fill.addColorStop(.55, '#c9da63');
    fill.addColorStop(1, '#9fb841');
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#6e8b36';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.02);
    ctx.bezierCurveTo(-r * .55, -r * .95, -r * .38, -r * .28, -r * .62, r * .1);
    ctx.bezierCurveTo(-r * 1, r * .55, -r * .65, r * 1.08, 0, r * 1.05);
    ctx.bezierCurveTo(r * .65, r * 1.08, r * 1, r * .55, r * .62, r * .1);
    ctx.bezierCurveTo(r * .38, -r * .28, r * .55, -r * .95, 0, -r * 1.02);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(130, 150, 48, .3)';
    for (let i = 0; i < 8; i += 1) {
      const a = i * 2.1 + .4;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * .42, Math.sin(a) * r * .5 + r * .14, r * .05, 0, TAU);
      ctx.fill();
    }

    ctx.save();
    ctx.rotate(-.5);
    ctx.fillStyle = 'rgba(255, 255, 255, .36)';
    ctx.beginPath();
    ctx.ellipse(-r * .35, -r * .2, r * .13, r * .22, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#6c4a2f';
    ctx.lineWidth = Math.max(2, r * .13);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r * 1);
    ctx.lineTo(r * .1, -r * 1.28);
    ctx.stroke();
    ctx.save();
    ctx.translate(r * .3, -r * 1.12);
    ctx.rotate(-.45);
    ctx.fillStyle = '#75a35e';
    ctx.strokeStyle = '#47774a';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * .38, r * .18, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawStrawberry(r) {
    const fill = ctx.createRadialGradient(-r * .35, -r * .3, r * .05, 0, 0, r * 1.2);
    fill.addColorStop(0, '#ff8a97');
    fill.addColorStop(.55, '#e3445c');
    fill.addColorStop(1, '#b62c45');
    ctx.fillStyle = fill;
    ctx.strokeStyle = '#8c2540';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, r * 1.08);
    ctx.bezierCurveTo(-r * 1.08, r * .25, -r * 1.02, -r * .62, -r * .3, -r * .62);
    ctx.bezierCurveTo(-r * .12, -r * .62, 0, -r * .48, 0, -r * .44);
    ctx.bezierCurveTo(0, -r * .48, r * .12, -r * .62, r * .3, -r * .62);
    ctx.bezierCurveTo(r * 1.02, -r * .62, r * 1.08, r * .25, 0, r * 1.08);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffe9a6';
    const seeds = [[-.36, -.22], [.24, -.34], [.42, .06], [-.05, .15], [-.5, .18], [.18, .46], [0, .66], [-.27, .52], [.48, .5]];
    for (const [sx, sy] of seeds) {
      ctx.beginPath();
      ctx.ellipse(sx * r, sy * r, r * .055, r * .09, sx * .8, 0, TAU);
      ctx.fill();
    }

    ctx.save();
    ctx.rotate(-.5);
    ctx.fillStyle = 'rgba(255, 255, 255, .28)';
    ctx.beginPath();
    ctx.ellipse(-r * .42, -r * .15, r * .18, r * .09, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(0, -r * .58);
    ctx.fillStyle = '#4f8752';
    ctx.strokeStyle = '#3a693e';
    ctx.lineWidth = 1.2;
    for (let i = -2; i <= 2; i += 1) {
      ctx.save();
      ctx.rotate(i * .48);
      ctx.beginPath();
      ctx.ellipse(0, -r * .17, r * .25, r * .1, 0, 0, TAU);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(0, 0, r * .14, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawFruit(fruit) {
    ctx.save();
    ctx.translate(fruit.x, fruit.y);
    ctx.rotate(fruit.rot);
    switch (fruit.type) {
      case 'orange': drawOrange(fruit.radius); break;
      case 'pear': drawPear(fruit.radius); break;
      case 'strawberry': drawStrawberry(fruit.radius); break;
      case 'gold': drawApple(fruit.radius, true); break;
      default: drawApple(fruit.radius, false);
    }
    ctx.restore();
  }

  function drawFruitShadows() {
    for (const fruit of fruits) {
      const k = clamp((fruit.y + fruit.radius) / (H - 100), 0, 1);
      ctx.fillStyle = `rgba(42, 83, 51, ${.06 + .1 * k})`;
      ctx.beginPath();
      ctx.ellipse(fruit.x, H - 22, fruit.radius * (.55 + .55 * k), fruit.radius * (.18 + .18 * k), 0, 0, TAU);
      ctx.fill();
    }
  }

  // 龙猫
  function drawTotoro() {
    const feet = H - 22;
    const moving = Math.abs(player.vx) > 20;
    const bob = phase === 'playing'
      ? Math.sin(time * (moving ? 11 : 2.2)) * (moving ? 2.1 : 1.1)
      : Math.sin(time * 2.2) * 1.1;
    const squash = phase === 'playing' || phase === 'over' ? player.bounce : 0;
    const happy = squash > .3;
    const blinking = ((time + .8) % 4.8) < .13;

    ctx.save();
    ctx.translate(player.x, feet);
    ctx.fillStyle = 'rgba(37, 79, 49, .2)';
    ctx.beginPath();
    ctx.ellipse(0, 4, 61, 13, 0, 0, TAU);
    ctx.fill();

    ctx.translate(0, bob);
    ctx.rotate(player.lean);
    ctx.scale(1 + squash * .045, 1 - squash * .07);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    const grey = ctx.createLinearGradient(0, -160, 0, -8);
    grey.addColorStop(0, '#b7c4bd');
    grey.addColorStop(.55, '#99a9a2');
    grey.addColorStop(1, '#82938c');

    ctx.fillStyle = grey;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 3.2;

    ctx.beginPath();
    ctx.ellipse(-49, -57, 20, 18, -.2, 0, TAU);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-40, -134);
    ctx.bezierCurveTo(-52, -150, -54, -174, -50, -186);
    ctx.bezierCurveTo(-49, -191, -43, -191, -40, -187);
    ctx.bezierCurveTo(-33, -171, -24, -153, -16, -139);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(39, -136);
    ctx.bezierCurveTo(50, -150, 53, -176, 52, -188);
    ctx.bezierCurveTo(52, -193, 46, -194, 43, -190);
    ctx.bezierCurveTo(34, -174, 24, -156, 16, -142);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(-29, -5, 23, 13, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(29, -5, 23, 13, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();

    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * 48, -81);
      ctx.rotate(side * .55);
      ctx.beginPath();
      ctx.ellipse(0, 0, 15, 24, 0, 0, TAU);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    ctx.beginPath();
    ctx.ellipse(0, -82, 57, 72, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 255, 255, .11)';
    ctx.beginPath();
    ctx.ellipse(-25, -126, 25, 33, -.3, 0, TAU);
    ctx.fill();

    const belly = ctx.createRadialGradient(-8, -84, 3, 0, -62, 44);
    belly.addColorStop(0, '#fffaf0');
    belly.addColorStop(1, '#f0e4c8');
    ctx.fillStyle = belly;
    ctx.strokeStyle = '#62716a';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(0, -63, 35, 43, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#7c8882';
    ctx.lineWidth = 3;
    for (const y of [-82, -68, -54]) {
      ctx.beginPath();
      ctx.moveTo(-10, y);
      ctx.lineTo(0, y + 6.5);
      ctx.lineTo(10, y);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(231, 132, 121, .32)';
    ctx.beginPath();
    ctx.ellipse(-29, -108, 5.6, 3.3, 0, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(29, -108, 5.6, 3.3, 0, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#2c3833';
    ctx.strokeStyle = '#2c3833';
    ctx.lineWidth = 2.6;
    for (const eyeX of [-19, 19]) {
      if (happy) {
        ctx.beginPath();
        ctx.arc(eyeX, -117, 5, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
      } else if (blinking) {
        ctx.beginPath();
        ctx.moveTo(eyeX - 4, -120);
        ctx.lineTo(eyeX + 4, -120);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(eyeX, -120, 4.8, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, .75)';
        ctx.beginPath();
        ctx.arc(eyeX - 1.5, -121.7, 1.35, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#2c3833';
      }
    }

    ctx.fillStyle = '#394640';
    ctx.beginPath();
    ctx.moveTo(-4.4, -108.3);
    ctx.quadraticCurveTo(0, -111, 4.4, -108.3);
    ctx.quadraticCurveTo(2.8, -103.6, 0, -103.2);
    ctx.quadraticCurveTo(-2.8, -103.6, -4.4, -108.3);
    ctx.fill();
    ctx.strokeStyle = '#394640';
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.moveTo(-8, -101);
    ctx.quadraticCurveTo(-4, -96.5, 0, -100.5);
    ctx.quadraticCurveTo(4, -96.5, 8, -101);
    ctx.stroke();

    ctx.strokeStyle = '#52615b';
    ctx.lineWidth = 2.1;
    for (const [x1, y1, x2, y2] of [
      [-35, -121, -65, -128], [-36, -114, -67, -114], [-35, -107, -65, -100],
      [35, -121, 65, -128], [36, -114, 67, -114], [35, -107, 65, -100],
    ]) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    ctx.strokeStyle = '#4f7c48';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(6, -151);
    ctx.quadraticCurveTo(10, -164, 16, -170);
    ctx.stroke();
    ctx.save();
    ctx.translate(26, -173);
    ctx.rotate(-.55);
    ctx.fillStyle = '#82aa68';
    ctx.strokeStyle = '#4d7648';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(0, 0, 12, 5.4, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(78, 124, 72, .7)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-8, 0);
    ctx.quadraticCurveTo(0, -1.2, 8, 0);
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  // 粒子与文字
  function drawParticles() {
    for (const particle of particles) {
      const alpha = clamp(1 - particle.life / particle.ttl, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(particle.x, particle.y);
      ctx.fillStyle = particle.color;
      if (particle.shape === 'leaf') {
        ctx.rotate(particle.rot);
        ctx.beginPath();
        ctx.ellipse(0, 0, particle.size, particle.size * .45, 0, 0, TAU);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, particle.size, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function drawRings() {
    for (const ring of rings) {
      const progress = ring.life / ring.ttl;
      ctx.save();
      ctx.globalAlpha = (1 - progress) * .75;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, 12 + progress * 42, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawTexts() {
    for (const text of texts) {
      const alpha = clamp((1 - text.life / text.ttl) * 2.2, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `800 ${text.size}px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(255, 252, 242, .96)';
      ctx.strokeText(text.text, text.x, text.y);
      ctx.fillStyle = text.color;
      ctx.fillText(text.text, text.x, text.y);
      ctx.restore();
    }
  }

  function render() {
    if (!H) return;
    ctx.clearRect(0, 0, W, H);
    drawBackground();
    drawFruitShadows();
    drawTotoro();
    for (const fruit of fruits) drawFruit(fruit);
    drawParticles();
    drawRings();
    drawTexts();
    if (flash > 0) {
      ctx.fillStyle = `rgba(205, 74, 57, ${flash * .16})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // 输入
  function pointerX(event) {
    const rect = canvas.getBoundingClientRect();
    return clamp(((event.clientX - rect.left) / rect.width) * W, PLAYER_MARGIN, W - PLAYER_MARGIN);
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (phase !== 'playing' || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    dragId = event.pointerId;
    input.pointer = true;
    input.targetX = pointerX(event);
    try { canvas.setPointerCapture(event.pointerId); } catch { /* 捕获失败时仍可拖动 */ }
  });

  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerId !== dragId) return;
    input.targetX = pointerX(event);
  });

  const releasePointer = (event) => {
    if (event.pointerId === dragId) dragId = null;
  };
  canvas.addEventListener('pointerup', releasePointer);
  canvas.addEventListener('pointercancel', releasePointer);
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  window.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();
    const active = document.activeElement;
    const onButton = active instanceof HTMLButtonElement && !active.disabled;

    if (key === 'arrowleft' || key === 'a' || key === 'arrowright' || key === 'd') {
      keys.add(key);
      input.pointer = false;
      input.targetX = player.x;
      if (phase === 'playing' || phase === 'paused') event.preventDefault();
      return;
    }

    if (key === 'p' || key === 'escape' || key === 'esc') {
      if (phase === 'playing') {
        event.preventDefault();
        pauseGame();
      } else if (phase === 'paused') {
        event.preventDefault();
        resumeGame();
      }
      return;
    }

    if (key === 'enter' || key === ' ') {
      if (onButton) return;
      if (phase === 'ready' || phase === 'over') {
        event.preventDefault();
        startGame();
      } else if (phase === 'paused') {
        event.preventDefault();
        resumeGame();
      } else if (phase === 'playing' && key === ' ') {
        event.preventDefault();
      }
    }
  });

  window.addEventListener('keyup', (event) => {
    keys.delete(event.key.toLowerCase());
  });

  window.addEventListener('blur', () => {
    keys.clear();
    if (phase === 'playing') pauseGame();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      keys.clear();
      if (phase === 'playing') pauseGame();
    }
  });

  muteBtn.classList.toggle('is-muted', muted);
  muteBtn.setAttribute('aria-label', muted ? '开启声音' : '关闭声音');
  muteBtn.title = muted ? '开启声音' : '关闭声音';
  muteBtn.addEventListener('click', toggleMute);
  pauseBtn.addEventListener('click', () => {
    if (phase === 'playing') pauseGame();
  });

  for (const button of document.querySelectorAll('[data-action]')) {
    button.addEventListener('click', () => {
      const action = button.dataset.action;
      if (action === 'start' || action === 'restart') startGame();
      else if (action === 'resume') resumeGame();
    });
  }

  bestEl.textContent = String(best);
  finalBestEl.textContent = String(best);
  scoreEl.textContent = '0';
  renderLives();
  setPauseEnabled(false);
  resize();

  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
  window.addEventListener('resize', resize);

  requestAnimationFrame(frame);
})();
