// Generates 32x32 pixel sprites in the same style as John Rod:
// a 1px outline in one colour, plus a lighter shade on every empty pixel
// directly below an outline pixel. Each sprite has 3 frames
// (Frame1 = step, Frame2 = stand, Frame3 = other step).
//
// Run from the repository root:  node tools/generate-sprites.js
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SIZE = 32;
const assets = path.join(__dirname, '..', 'frontend', 'assets');

/* ---------- PNG reading / writing (no dependencies) ---------- */

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function writePNG(file, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
  for (let y = 0; y < SIZE; y += 1) {
    raw[y * (SIZE * 4 + 1)] = 0; // no filter
    for (let x = 0; x < SIZE; x += 1) {
      const colour = pixels[y][x];
      const offset = y * (SIZE * 4 + 1) + 1 + x * 4;
      if (colour) {
        raw[offset] = colour[0];
        raw[offset + 1] = colour[1];
        raw[offset + 2] = colour[2];
        raw[offset + 3] = 255;
      }
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]));
}

// Reads John Rod's outline (fully opaque pixels of the darker line colour).
function readOutline(file) {
  const buffer = fs.readFileSync(file);
  const idat = [];
  let position = 8;
  while (position < buffer.length) {
    const length = buffer.readUInt32BE(position);
    const type = buffer.toString('ascii', position + 4, position + 8);
    if (type === 'IDAT') {
      idat.push(buffer.slice(position + 8, position + 8 + length));
    }
    position += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = SIZE * 4;
  const out = Buffer.alloc(SIZE * stride);
  for (let y = 0; y < SIZE; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const value = raw[y * (stride + 1) + 1 + x];
      const a = x >= 4 ? out[y * stride + x - 4] : 0;
      const b = y ? out[(y - 1) * stride + x] : 0;
      const c = x >= 4 && y ? out[(y - 1) * stride + x - 4] : 0;
      let result = value;
      if (filter === 1) result = value + a;
      if (filter === 2) result = value + b;
      if (filter === 3) result = value + ((a + b) >> 1);
      if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        result = value + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[y * stride + x] = result & 255;
    }
  }
  const grid = emptyGrid();
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const i = (y * SIZE + x) * 4;
      // The darker line colour is (245, 228, 156); the lighter shade is not part of the outline.
      if (out[i + 3] && out[i + 2] < 170) {
        grid[y][x] = '#';
      }
    }
  }
  return grid;
}

/* ---------- Drawing helpers ---------- */

function emptyGrid() {
  return Array.from({ length: SIZE }, () => Array(SIZE).fill('.'));
}

function set(grid, x, y, value = '#') {
  if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) {
    grid[y][x] = value;
  }
}

function shift(grid, dx, dy) {
  const result = emptyGrid();
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      if (grid[y][x] !== '.') {
        set(result, x + dx, y + dy, grid[y][x]);
      }
    }
  }
  return result;
}

// Paints ASCII art onto the grid. '.' is transparent, ' ' erases.
function overlay(grid, rows, left = 0, top = 0) {
  rows.forEach((row, y) => {
    [...row].forEach((value, x) => {
      if (value === ' ') {
        set(grid, left + x, top + y, '.');
      } else if (value !== '.') {
        set(grid, left + x, top + y, value);
      }
    });
  });
  return grid;
}

function line(grid, x0, y0, x1, y1, value = '#') {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let error = dx + dy;
  for (;;) {
    set(grid, x0, y0, value);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * error;
    if (e2 >= dy) { error += dy; x0 += sx; }
    if (e2 <= dx) { error += dx; y0 += sy; }
  }
}

// Turns a filled mask (true/false) into a 1px outline.
function outlineMask(mask) {
  const grid = emptyGrid();
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      if (!mask[y][x]) continue;
      const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ox, oy]) => {
        const nx = x + ox;
        const ny = y + oy;
        return nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE || !mask[ny][nx];
      });
      if (edge) grid[y][x] = '#';
    }
  }
  return grid;
}

function shapeMask(test) {
  return Array.from({ length: SIZE }, (_, y) =>
    Array.from({ length: SIZE }, (_, x) => test(x + 0.5, y + 0.5)));
}

function merge(target, source) {
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      if (source[y][x] !== '.') target[y][x] = source[y][x];
    }
  }
  return target;
}

/* ---------- Colouring ---------- */

function hex(value) {
  return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
}

// '#' = line colour, 'E' = accent colour, empty pixels under a line pixel = light shade.
function colour(grid, palette) {
  const line = hex(palette.line);
  const light = hex(palette.light);
  const accent = palette.accent ? hex(palette.accent) : line;
  return grid.map((row, y) => row.map((value, x) => {
    if (value === '#') return line;
    if (value === 'E') return accent;
    if (y > 0 && grid[y - 1][x] === '#') return light;
    return null;
  }));
}

function save(folder, frames, palette) {
  frames.forEach((grid, index) => {
    writePNG(path.join(assets, folder, `Frame${index + 1}.png`), colour(grid, palette));
  });
  console.log(`wrote ${folder}`);
}

/* ---------- Characters (John Rod's body with their own gear) ---------- */

const johnRod = [1, 2, 3].map((frame) =>
  readOutline(path.join(assets, 'characters', 'Johnrod', `Frame${frame}.png`)));
// Move the body down 2px so there is room for hats and horns.
const body = () => johnRod.map((grid) => shift(grid, 0, 2));

// Kate: fringe and a ponytail.
save('characters/Kate', body().map((grid) => overlay(grid, [
  '#######.##',
  '.........##',
  '..........#',
  '.........##',
  '.........#'
], 12, 7)), { line: '#9cd8f5', light: '#d0f0ff' });

// Bruno: a horned helmet.
save('characters/Bruno', body().map((grid) => overlay(grid, [
  '#..........#',
  '#..........#',
  '.#.######.#',
  '.##......##',
  '..#......#',
  '..########'
], 10, 3)), { line: '#f59c9c', light: '#ffd0d0' });

// Zip: a pointy wizard hat with a bent tip.
save('characters/Zip', body().map((grid) => overlay(grid, [
  '.........##',
  '.......##',
  '......#..#',
  '.....#...#',
  '....#.....#',
  '.###########'
], 10, 0)), { line: '#c9a6f5', light: '#e8d6ff' });

/* ---------- Enemies ---------- */

// Slime: a bouncing blob with eyes. Frames squash, rest and stretch.
function slime(width, height) {
  const bottom = 27;
  const cx = 16;
  const top = bottom - height;
  const mask = shapeMask((x, y) => {
    if (y > bottom || y < top) return false;
    const nx = (x - cx) / (width / 2);
    // Round on top, flat bottom.
    const ny = y < bottom - height * 0.35 ? (y - (bottom - height * 0.35)) / (height * 0.65) : 0;
    return nx * nx + ny * ny <= 1;
  });
  const grid = outlineMask(mask);
  const eyeY = Math.round(bottom - height * 0.55);
  overlay(grid, ['##', '##'], 12, eyeY);
  overlay(grid, ['##', '##'], 18, eyeY);
  // Shine
  set(grid, cx - Math.round(width / 4), top + 3);
  return grid;
}
save('enemies/slime', [slime(18, 10), slime(16, 12), slime(14, 14)],
  { line: '#8ee68e', light: '#c8ffc8' });

// Skeleton: John Rod's body with a skull face and ribs.
save('enemies/skeleton', body().map((grid) => overlay(grid, [
  '.EE..EE.',
  '........',
  '..#..#..',
  '..####..',
  '........',
  '........',
  '........',
  '..####..',
  '........',
  '..####..',
  '........',
  '..####..'
], 12, 8)), { line: '#e6e6e6', light: '#ffffff', accent: '#ff5a5a' });

// Forest Guardian: a walking tree with a leafy crown and glowing eyes.
function guardian(armOffset, stepOffset) {
  const circles = [[16, 8, 7], [10, 10, 5], [22, 10, 5], [12, 5, 4], [20, 5, 4]];
  const crown = outlineMask(shapeMask((x, y) =>
    y < 15 && circles.some(([cx, cy, r]) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r)));
  const trunk = outlineMask(shapeMask((x, y) => x >= 11 && x < 21 && y >= 13 && y < 26));
  const grid = merge(crown, trunk);
  // Clear the crown line inside the trunk so the trunk joins the leaves.
  for (let x = 12; x < 20; x += 1) set(grid, x, 13, '.');
  // Eyes and mouth
  overlay(grid, ['EE..EE', '', '.####.'], 13, 16);
  // Bark lines
  set(grid, 13, 21); set(grid, 13, 22); set(grid, 18, 22); set(grid, 18, 23);
  // Branch arms
  line(grid, 11, 17, 6, 15 + armOffset);
  line(grid, 6, 15 + armOffset, 4, 13 + armOffset);
  line(grid, 6, 15 + armOffset, 4, 17 + armOffset);
  line(grid, 20, 17, 25, 15 - armOffset);
  line(grid, 25, 15 - armOffset, 27, 13 - armOffset);
  line(grid, 25, 15 - armOffset, 27, 17 - armOffset);
  // Root feet
  line(grid, 12, 26, 9 - stepOffset, 28);
  line(grid, 19, 26, 22 + stepOffset, 28);
  line(grid, 15, 26, 15, 28);
  line(grid, 16, 26, 16, 28);
  return grid;
}
save('enemies/forest-guardian', [guardian(-2, 1), guardian(0, 0), guardian(2, 1)],
  { line: '#b5d67a', light: '#e2f5b8', accent: '#f7d038' });
