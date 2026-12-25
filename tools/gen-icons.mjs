import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n >>> 0);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([u32(data.length), input, u32(crc32(input))]);
}

function roundedRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function rot(px, py, cx, cy, deg) {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  const x = px - cx, y = py - cy;
  return [cx + x * c - y * s, cy + x * s + y * c];
}

function inHeart(x, y) {
  const sx = Math.abs(x);
  const hy = -y + 0.08;
  const lobe = Math.hypot(sx - 0.21, hy - 0.14) < 0.24;
  const body = hy > -0.44 && hy < 0.16 && sx < (hy + 0.44) * 0.80;
  return lobe || body;
}

function inClub(x, y) {
  const c1 = Math.hypot(x, y + 0.20) < 0.20;
  const c2 = Math.hypot(x + 0.19, y - 0.04) < 0.19;
  const c3 = Math.hypot(x - 0.19, y - 0.04) < 0.19;
  const stem = y > 0.04 && y < 0.36 && Math.abs(x) < 0.08 + (y - 0.04) * 0.28;
  return c1 || c2 || c3 || stem;
}

function renderPNG(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const bg = [0x2b, 0x4b, 0x3e];       // Deep pine felt
  const bgDark = [0x1b, 0x33, 0x29];
  const wood = [0xdc, 0xc3, 0x9c];     // Warm oak cribbage board
  const woodEdge = [0x9f, 0x80, 0x55];
  const holeCol = [0x4c, 0x3d, 0x2a];
  const pegGreen = [0x2a, 0x7a, 0x51];
  const pegRed = [0xb8, 0x3b, 0x2e];
  const cardFront = [0xfb, 0xf9, 0xf4];
  const border = [0xc9, 0xc0, 0xae];
  const gold = [0xd4, 0xa2, 0x38];
  const ink = [0x24, 0x22, 0x1f];

  const ss = 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let rAcc = 0, gAcc = 0, bAcc = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const rad = Math.hypot(u - 0.5, v - 0.5);
          const t = Math.min(1, rad / 0.72);
          let col = [
            bg[0] + (bgDark[0] - bg[0]) * t * 0.65,
            bg[1] + (bgDark[1] - bg[1]) * t * 0.65,
            bg[2] + (bgDark[2] - bg[2]) * t * 0.65
          ];

          // Horizontal wooden cribbage board strip across lower area
          const dBoard = roundedRect(u, v, 0.5, 0.76, 0.37, 0.115, 0.045);
          if (dBoard < 0) {
            col = dBoard > -0.015 ? woodEdge : wood;
            for (let i = 0; i < 6; i++) {
              const hx = 0.24 + i * 0.104;
              const dTop = Math.hypot(u - hx, v - 0.725);
              const dBot = Math.hypot(u - hx, v - 0.795);
              if (dTop < 0.022) col = holeCol;
              if (dBot < 0.022) col = holeCol;
              if (i === 4 && dTop < 0.036) col = pegGreen;
              if (i === 4 && dTop < 0.017) col = [0x90, 0xd4, 0xaa];
              if (i === 3 && dBot < 0.036) col = pegRed;
              if (i === 3 && dBot < 0.017) col = [0xf2, 0x99, 0x8d];
            }
          }

          // Left tilted 5 of Clubs card
          const [lx, ly] = rot(u, v, 0.37, 0.40, -12);
          const dLeft = roundedRect(lx, ly, 0.37, 0.40, 0.17, 0.23, 0.03);
          if (dLeft < 0) {
            col = dLeft > -0.011 ? border : cardFront;
            if (inClub((lx - 0.37) / 0.22, (ly - 0.42) / 0.22)) col = ink;
          }

          // Right tilted Jack of Hearts card (classic 29-hand motif!)
          const [rx, ry] = rot(u, v, 0.61, 0.37, 10);
          const dShadow = roundedRect(rx - 0.014, ry - 0.016, 0.61, 0.37, 0.17, 0.23, 0.03);
          if (dShadow < 0 && roundedRect(rx, ry, 0.61, 0.37, 0.17, 0.23, 0.03) >= 0) {
            col = [col[0] * 0.55, col[1] * 0.55, col[2] * 0.55];
          }
          const dRight = roundedRect(rx, ry, 0.61, 0.37, 0.17, 0.23, 0.03);
          if (dRight < 0) {
            col = dRight > -0.014 ? gold : cardFront;
            if (inHeart((rx - 0.61) / 0.22, (ry - 0.39) / 0.22)) col = pegRed;
          }

          rAcc += col[0]; gAcc += col[1]; bAcc += col[2];
        }
      }
      const off = y * (size * 3 + 1) + 1 + x * 3;
      raw[off] = Math.round(rAcc / (ss * ss));
      raw[off + 1] = Math.round(gAcc / (ss * ss));
      raw[off + 2] = Math.round(bAcc / (ss * ss));
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([u32(size), u32(size), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  writeFileSync(`icons/app-${n}.png`, renderPNG(n));
}
console.log('Generated cribbage icons: 180, 192, 512');
