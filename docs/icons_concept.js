// Freewind Legends — концепт иконок способностей (Canvas 2D).
// Формат как у canvasTex(scene, key, w, h, draw) в src/battle/textures.js:
// drawBadge(ctx, size, kind) рисует круглый значок size×size.

export const PAL = {
  ink:   '#3b2a2e',          // общий тёмный контур (тёплая слива-коричневая, не чёрный)
  cream: '#fff3d6',          // общий светлый цвет знаков
  // Семьи цвета: dark / mid / light. Одна светлота и приглушённость у всех — поэтому они дружат.
  copper:    { d: '#6e3b26', m: '#c8784a', l: '#f6cfa4' }, // Haldor · удар щитом
  pistachio: { d: '#4c5d2b', m: '#9db65e', l: '#e3edb4' }, // Aren · лечение
  dusk:      { d: '#36447a', m: '#7c95d0', l: '#d6e0fa' }, // Naia · водный всплеск
  rosewood:  { d: '#66364f', m: '#c77f9e', l: '#f6d3df' }, // ульта «Вольный ветер»
  honey:     { d: '#8a6a2c', m: '#e4c16b', l: '#fff1c4' }, // удача, «готово»
  // Резерв под будущую магию
  mint:      { d: '#2f5e52', m: '#86c7b4', l: '#d7f2ea' }, // ветер
  lavender:  { d: '#4e4380', m: '#a99bd6', l: '#e6e0f7' }, // иней / тайное
};

export const KIND = {
  bash:   { fam: 'copper',    glyph: glyphShield },
  heal:   { fam: 'pistachio', glyph: glyphSprout },
  splash: { fam: 'dusk',      glyph: glyphWave },
  ult:    { fam: 'rosewood',  glyph: glyphFeather },
  luck:   { fam: 'honey',     glyph: glyphClover },
  wind:   { fam: 'mint',      glyph: glyphSwirl },
  frost:  { fam: 'lavender',  glyph: glyphFlake },
};

export function drawBadge(ctx, size, kind) {
  const k = KIND[kind], f = PAL[k.fam], c = size / 2, R = size * 0.44;
  ctx.save();
  // тень
  ctx.fillStyle = 'rgba(59,42,46,0.35)';
  ctx.beginPath(); ctx.arc(c, c + size * 0.03, R + size * 0.02, 0, 7); ctx.fill();
  // контур
  ctx.fillStyle = PAL.ink;
  ctx.beginPath(); ctx.arc(c, c, R + size * 0.035, 0, 7); ctx.fill();
  // диск: свет сверху-слева
  const g = ctx.createRadialGradient(c - R * 0.35, c - R * 0.45, R * 0.1, c, c, R * 1.05);
  g.addColorStop(0, f.l); g.addColorStop(0.45, f.m); g.addColorStop(1, f.d);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(c, c, R, 0, 7); ctx.fill();
  // внутренняя кромка
  ctx.strokeStyle = 'rgba(255,243,214,0.35)'; ctx.lineWidth = size * 0.02;
  ctx.beginPath(); ctx.arc(c, c, R * 0.86, 0, 7); ctx.stroke();
  // знак
  ctx.save();
  ctx.translate(c, c); ctx.scale(size / 128, size / 128);
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  k.glyph(ctx, f);
  ctx.restore();
  // блик-полумесяц
  ctx.save();
  ctx.beginPath(); ctx.arc(c, c, R * 0.92, 0, 7); ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath(); ctx.ellipse(c - R * 0.25, c - R * 0.62, R * 0.7, R * 0.32, -0.35, 0, 7); ctx.fill();
  ctx.restore();
  ctx.restore();
}

// --- знаки в координатах -64..64 ---
function inked(ctx, path, fill, w = 5) {
  ctx.lineWidth = w; ctx.strokeStyle = PAL.ink; path(); ctx.stroke();
  ctx.fillStyle = fill; path(); ctx.fill();
}

function glyphShield(ctx, f) {
  const p = () => {
    ctx.beginPath();
    ctx.moveTo(-26, -28); ctx.quadraticCurveTo(-8, -36, 6, -30);
    ctx.lineTo(18, -26); ctx.quadraticCurveTo(22, 6, -4, 34);
    ctx.quadraticCurveTo(-30, 10, -26, -28); ctx.closePath();
  };
  inked(ctx, p, PAL.cream, 6);
  ctx.fillStyle = f.d; ctx.beginPath(); ctx.arc(-5, -3, 7, 0, 7); ctx.fill();
  ctx.strokeStyle = f.m; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-5, -24); ctx.lineTo(-5, 22); ctx.stroke();
  // удар: три дуги справа
  ctx.strokeStyle = PAL.cream; ctx.lineWidth = 5;
  [[30, -18, 40, -24], [34, -2, 46, -2], [30, 14, 40, 20]].forEach(([a, b, x, y]) => {
    ctx.beginPath(); ctx.moveTo(a, b); ctx.lineTo(x, y); ctx.stroke();
  });
}

function glyphSprout(ctx, f) {
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(-2, 34); ctx.quadraticCurveTo(-4, 6, 4, -10); ctx.stroke();
  ctx.strokeStyle = PAL.cream; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(-2, 34); ctx.quadraticCurveTo(-4, 6, 4, -10); ctx.stroke();
  const leaf = (rot, s, x, y) => () => {
    ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(14, -22, 0, -44); ctx.quadraticCurveTo(-14, -22, 0, 0);
    ctx.closePath(); ctx.restore();
  };
  inked(ctx, leaf(0.9, 0.95, 2, -2), PAL.cream, 6);
  inked(ctx, leaf(-0.95, 0.75, -3, 10), f.l, 6);
  ctx.strokeStyle = f.d; ctx.lineWidth = 2.5;
  ctx.save(); ctx.translate(2, -2); ctx.rotate(0.9); ctx.scale(0.95, 0.95);
  ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(0, -38); ctx.stroke(); ctx.restore();
  sparkle(ctx, -26, -24, 9);
}

function glyphWave(ctx, f) {
  const p = () => {
    ctx.beginPath();
    ctx.moveTo(-38, 26);
    ctx.bezierCurveTo(-36, -10, -10, -36, 18, -30);
    ctx.bezierCurveTo(36, -26, 38, -6, 24, 0);
    ctx.bezierCurveTo(14, 4, 6, -8, 14, -14);
    ctx.bezierCurveTo(0, -14, -12, 4, -4, 18);
    ctx.lineTo(36, 26); ctx.closePath();
  };
  inked(ctx, p, PAL.cream, 6);
  ctx.strokeStyle = f.m; ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.moveTo(-28, 18); ctx.bezierCurveTo(-26, -6, -8, -22, 10, -22); ctx.stroke();
  drop(ctx, 32, -30, 6, f); drop(ctx, 40, -12, 4, f);
}

function glyphFeather(ctx, f) {
  ctx.save(); ctx.rotate(-0.7);
  const p = () => {
    ctx.beginPath(); ctx.moveTo(0, 40);
    ctx.bezierCurveTo(-20, 10, -18, -24, 0, -44);
    ctx.bezierCurveTo(18, -24, 20, 10, 0, 40); ctx.closePath();
  };
  inked(ctx, p, PAL.cream, 6);
  ctx.strokeStyle = f.d; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, 48); ctx.lineTo(0, -36); ctx.stroke();
  ctx.strokeStyle = f.m; ctx.lineWidth = 2.5;
  for (let i = 0; i < 4; i++) {
    const y = 16 - i * 13;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(-11, y - 8); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, y + 4); ctx.lineTo(11, y - 4); ctx.stroke();
  }
  ctx.restore();
  // ветер
  ctx.strokeStyle = PAL.cream; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(-44, 22); ctx.bezierCurveTo(-24, 30, -6, 26, 6, 16); ctx.stroke();
  ctx.beginPath(); ctx.arc(10, 6, 9, 2.4, -0.3, false); ctx.stroke();
}

function glyphClover(ctx, f) {
  ctx.strokeStyle = PAL.ink; ctx.lineWidth = 9;
  ctx.beginPath(); ctx.moveTo(0, 6); ctx.quadraticCurveTo(6, 26, 18, 38); ctx.stroke();
  ctx.strokeStyle = f.d; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(0, 6); ctx.quadraticCurveTo(6, 26, 18, 38); ctx.stroke();
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    const p = () => {
      ctx.save(); ctx.rotate(a);
      ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-18, -8, -22, -30, -8, -32);
      ctx.bezierCurveTo(-2, -32, 0, -26, 0, -24);
      ctx.bezierCurveTo(0, -26, 2, -32, 8, -32);
      ctx.bezierCurveTo(22, -30, 18, -8, 0, 0); ctx.closePath(); ctx.restore();
    };
    inked(ctx, p, i % 2 ? PAL.cream : f.l, 5);
  }
}

function glyphSwirl(ctx, f) {
  ctx.lineWidth = 11; ctx.strokeStyle = PAL.ink;
  const s = () => { ctx.beginPath(); ctx.moveTo(-40, 12); ctx.bezierCurveTo(-10, 14, 26, 8, 26, -10); ctx.bezierCurveTo(26, -26, 4, -28, 2, -14); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-34, 28); ctx.lineTo(18, 28); ctx.stroke(); };
  s(); ctx.lineWidth = 5; ctx.strokeStyle = PAL.cream; s();
}

function glyphFlake(ctx, f) {
  for (let i = 0; i < 3; i++) {
    ctx.save(); ctx.rotate(i * Math.PI / 3);
    ctx.lineWidth = 11; ctx.strokeStyle = PAL.ink; ctx.beginPath(); ctx.moveTo(0, -36); ctx.lineTo(0, 36); ctx.stroke();
    ctx.lineWidth = 5; ctx.strokeStyle = PAL.cream; ctx.beginPath(); ctx.moveTo(0, -36); ctx.lineTo(0, 36); ctx.stroke();
    ctx.restore();
  }
  ctx.fillStyle = f.d; ctx.beginPath(); ctx.arc(0, 0, 7, 0, 7); ctx.fill();
}

function sparkle(ctx, x, y, r) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = PAL.cream; ctx.strokeStyle = PAL.ink; ctx.lineWidth = 3;
  ctx.beginPath();
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); const b = a + Math.PI / 4; ctx.lineTo(Math.cos(b) * r * 0.35, Math.sin(b) * r * 0.35); }
  ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.restore();
}

function drop(ctx, x, y, r, f) {
  ctx.save(); ctx.translate(x, y);
  ctx.fillStyle = PAL.cream; ctx.strokeStyle = PAL.ink; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(0, -r * 1.7); ctx.quadraticCurveTo(r * 1.3, 0, 0, r); ctx.quadraticCurveTo(-r * 1.3, 0, 0, -r * 1.7);
  ctx.closePath(); ctx.stroke(); ctx.fill(); ctx.restore();
}

// Старые заглушки (для сравнения): кремовый диск + плоская фигура
export function drawOld(ctx, size, kind) {
  const c = size / 2, k = size / 44;
  ctx.save(); ctx.translate(c, c); ctx.scale(k, k);
  ctx.fillStyle = '#5e563c'; ctx.beginPath(); ctx.arc(0, 0, 22, 0, 7); ctx.fill();
  ctx.fillStyle = '#efe2bf'; ctx.beginPath(); ctx.arc(0, 0, 19, 0, 7); ctx.fill();
  if (kind === 'heal') { ctx.rotate(0.6); ctx.fillStyle = '#7f9a3c'; ctx.beginPath(); ctx.ellipse(0, 0, 6, 13, 0, 0, 7); ctx.fill(); }
  else if (kind === 'bash') { ctx.fillStyle = '#9a6b45'; ctx.fillRect(-11, -12, 22, 16); ctx.beginPath(); ctx.moveTo(-11, 4); ctx.lineTo(11, 4); ctx.lineTo(0, 14); ctx.fill(); ctx.fillStyle = '#e4c16b'; ctx.beginPath(); ctx.arc(0, -2, 4, 0, 7); ctx.fill(); }
  else if (kind === 'splash') { ctx.fillStyle = '#5aa6c8'; ctx.beginPath(); ctx.arc(0, 4, 10, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(9, 0); ctx.lineTo(0, -14); ctx.fill(); }
  else if (kind === 'ult') { ctx.fillStyle = '#d9744a'; ctx.beginPath(); ctx.arc(0, 5, 10, 0, 7); ctx.fill(); ctx.beginPath(); ctx.moveTo(-10, 4); ctx.lineTo(10, 4); ctx.lineTo(2, -15); ctx.fill(); }
  ctx.restore();
}
