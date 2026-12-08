/** Minimal QR Code (Model 2) encoder: numeric, alphanumeric & UTF-8 byte modes, versions 1-40, zero dependencies. */

export type ECLevel = 'L' | 'M' | 'Q' | 'H';

/** matrix[y][x] === true means a dark module. No quiet zone included. */
export type QRMatrix = boolean[][];

// Error-correction codewords per block, indexed by version - 1 (ISO/IEC 18004 table 9).
const ECC_PER_BLOCK: Record<ECLevel, number[]> = {
  L: [7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28,28,28,30,30,26,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
  M: [10,16,26,18,24,16,18,22,22,26,30,22,22,24,24,28,28,26,26,26,26,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28],
  Q: [13,22,18,26,18,24,18,22,20,24,28,26,24,20,30,24,28,28,26,30,28,30,30,30,30,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
  H: [17,28,22,16,22,28,26,26,24,28,24,28,22,24,24,30,28,28,26,28,30,24,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
};

const BLOCKS: Record<ECLevel, number[]> = {
  L: [1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25],
  M: [1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16,17,17,18,20,21,23,25,26,28,29,31,33,35,37,38,40,43,45,47,49],
  Q: [1,1,2,2,4,4,6,6,8,8,8,10,12,16,12,17,16,18,21,20,23,23,25,27,29,34,34,35,38,40,43,45,48,51,53,56,59,62,65,68],
  H: [1,1,2,4,4,4,5,6,8,8,11,11,16,16,18,16,19,21,25,25,25,34,30,32,35,37,40,42,45,48,51,54,57,60,63,66,70,74,77,81],
};

const EC_FORMAT_BITS: Record<ECLevel, number> = { L: 1, M: 0, Q: 3, H: 2 };

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Number of modules available for data and error correction. */
function rawModules(version: number): number {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}

const dataCodewords = (version: number, ec: ECLevel) =>
  Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[ec][version - 1] * BLOCKS[ec][version - 1];

// GF(256) multiplication with the QR polynomial 0x11D.
function gfMul(a: number, b: number): number {
  let result = 0;
  for (let i = 7; i >= 0; i--) {
    result = (result << 1) ^ ((result >>> 7) * 0x11d);
    result ^= ((b >>> i) & 1) * a;
  }
  return result;
}

function rsDivisor(degree: number): number[] {
  const poly = new Array<number>(degree).fill(0);
  poly[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      poly[j] = gfMul(poly[j], root);
      if (j + 1 < degree) poly[j] ^= poly[j + 1];
    }
    root = gfMul(root, 2);
  }
  return poly;
}

function rsRemainder(data: number[], divisor: number[]): number[] {
  const rem = new Array<number>(divisor.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ (rem.shift() as number);
    rem.push(0);
    divisor.forEach((coef, i) => (rem[i] ^= gfMul(coef, factor)));
  }
  return rem;
}

const ALNUM_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
const ALNUM_TABLE = new Int8Array(128).fill(-1);
for (let i = 0; i < ALNUM_CHARS.length; i++) ALNUM_TABLE[ALNUM_CHARS.charCodeAt(i)] = i;

type Mode = 0 | 1 | 2; // 0: byte, 1: alnum, 2: num
interface Segment {
  mode: Mode;
  start: number;
  end: number;
}
interface SegmentPlan {
  segments: Segment[];
  totalBits: number;
}

const CCI_BITS: Record<Mode, [number, number, number]> = {
  0: [8, 16, 16], // byte
  1: [9, 11, 13], // alphanumeric
  2: [10, 12, 14], // numeric
};

const versionTier = (version: number): 0 | 1 | 2 => (version < 10 ? 0 : version < 27 ? 1 : 2);

/** Dynamic-programming optimal mode segmentation (O(n)) for a version tier. */
function planSegments(bytes: Uint8Array, tier: 0 | 1 | 2): SegmentPlan {
  const n = bytes.length;
  if (n === 0) {
    return { segments: [{ mode: 0, start: 0, end: 0 }], totalBits: 4 + CCI_BITS[0][tier] };
  }

  const cciByte = CCI_BITS[0][tier];
  const cciAlnum = CCI_BITS[1][tier];
  const cciNum = CCI_BITS[2][tier];

  // States: 0=byte, 1=alnum0, 2=alnum1, 3=num0, 4=num1, 5=num2
  const STATE_MODE: Mode[] = [0, 1, 1, 2, 2, 2];
  let cur = [Infinity, Infinity, Infinity, Infinity, Infinity, Infinity];
  const prev = new Uint8Array(n * 6);
  let bestCost = 0;
  let bestState = 0x0f;

  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    const isNum = b >= 0x30 && b <= 0x39;
    const isAlnum = b < 128 && ALNUM_TABLE[b] !== -1;
    const next = [Infinity, Infinity, Infinity, Infinity, Infinity, Infinity];
    const row = i * 6;

    // Byte mode (always valid)
    const byteCont = cur[0] + 8;
    const byteNew = bestCost + 4 + cciByte + 8;
    if (byteCont <= byteNew) {
      next[0] = byteCont;
      prev[row] = 0;
    } else {
      next[0] = byteNew;
      prev[row] = 0x10 | bestState;
    }

    // Alphanumeric mode
    if (isAlnum) {
      const alnumCont = cur[1] + 6;
      const alnumNew = bestCost + 4 + cciAlnum + 6;
      if (alnumCont <= alnumNew) {
        next[2] = alnumCont;
        prev[row + 2] = 1;
      } else {
        next[2] = alnumNew;
        prev[row + 2] = 0x10 | bestState;
      }
      if (cur[2] < Infinity) {
        next[1] = cur[2] + 5;
        prev[row + 1] = 2;
      }
    }

    // Numeric mode
    if (isNum) {
      const numCont = cur[3] + 4;
      const numNew = bestCost + 4 + cciNum + 4;
      if (numCont <= numNew) {
        next[4] = numCont;
        prev[row + 4] = 3;
      } else {
        next[4] = numNew;
        prev[row + 4] = 0x10 | bestState;
      }
      if (cur[4] < Infinity) {
        next[5] = cur[4] + 3;
        prev[row + 5] = 4;
      }
      if (cur[5] < Infinity) {
        next[3] = cur[5] + 3;
        prev[row + 3] = 5;
      }
    }

    cur = next;
    bestCost = Infinity;
    bestState = 0;
    for (let s = 0; s < 6; s++) {
      if (cur[s] < bestCost) {
        bestCost = cur[s];
        bestState = s;
      }
    }
  }

  const segments: Segment[] = [];
  let end = n;
  let s = bestState;
  for (let i = n - 1; i >= 0; i--) {
    const code = prev[i * 6 + s];
    if ((code & 0x10) !== 0) {
      segments.push({ mode: STATE_MODE[s], start: i, end });
      end = i;
    }
    s = code & 0x0f;
  }
  segments.reverse();

  return { segments, totalBits: bestCost };
}

function buildCodewords(bytes: Uint8Array, segments: Segment[], version: number, ec: ECLevel): number[] {
  const capacity = dataCodewords(version, ec);
  const tier = versionTier(version);
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };

  for (const seg of segments) {
    const len = seg.end - seg.start;
    const cci = CCI_BITS[seg.mode][tier];
    if (seg.mode === 0) {
      push(0b0100, 4);
      push(len, cci);
      for (let i = seg.start; i < seg.end; i++) push(bytes[i], 8);
    } else if (seg.mode === 1) {
      push(0b0010, 4);
      push(len, cci);
      for (let i = seg.start; i + 1 < seg.end; i += 2) {
        push(ALNUM_TABLE[bytes[i]] * 45 + ALNUM_TABLE[bytes[i + 1]], 11);
      }
      if (len % 2 === 1) push(ALNUM_TABLE[bytes[seg.end - 1]], 6);
    } else {
      push(0b0001, 4);
      push(len, cci);
      for (let i = seg.start; i + 2 < seg.end; i += 3) {
        push((bytes[i] - 48) * 100 + (bytes[i + 1] - 48) * 10 + (bytes[i + 2] - 48), 10);
      }
      const rem = len % 3;
      if (rem === 2) {
        push((bytes[seg.end - 2] - 48) * 10 + (bytes[seg.end - 1] - 48), 7);
      } else if (rem === 1) {
        push(bytes[seg.end - 1] - 48, 4);
      }
    }
  }

  push(0, Math.min(4, capacity * 8 - bits.length)); // terminator
  push(0, (8 - (bits.length % 8)) % 8);

  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  // Split into blocks, append error correction, then interleave.
  const numBlocks = BLOCKS[ec][version - 1];
  const eccLen = ECC_PER_BLOCK[ec][version - 1];
  const total = Math.floor(rawModules(version) / 8);
  const shortBlocks = numBlocks - (total % numBlocks);
  const shortDataLen = Math.floor(total / numBlocks) - eccLen;
  const divisor = rsDivisor(eccLen);

  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];
  for (let i = 0, offset = 0; i < numBlocks; i++) {
    const length = shortDataLen + (i < shortBlocks ? 0 : 1);
    const block = data.slice(offset, offset + length);
    offset += length;
    dataBlocks.push(block);
    eccBlocks.push(rsRemainder(block, divisor));
  }

  const out: number[] = [];
  for (let i = 0; i <= shortDataLen; i++)
    for (const block of dataBlocks) if (i < block.length) out.push(block[i]);
  for (let i = 0; i < eccLen; i++) for (const block of eccBlocks) out.push(block[i]);
  return out;
}

function alignmentPositions(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const positions = [6];
  for (let pos = version * 4 + 10; positions.length < count; pos -= step) positions.splice(1, 0, pos);
  return positions;
}

function penalty(m: QRMatrix): number {
  const size = m.length;
  let score = 0;
  let dark = 0;

  for (const vertical of [false, true]) {
    for (let a = 0; a < size; a++) {
      let line = '';
      for (let b = 0; b < size; b++) line += (vertical ? m[b][a] : m[a][b]) ? '1' : '0';
      // Runs of 5 or more same-colored modules.
      for (const run of line.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
      // Finder-like patterns.
      const padded = `0000${line}0000`;
      for (let i = 0; i + 11 <= padded.length; i++) {
        const part = padded.slice(i, i + 11);
        if (part === '10111010000' || part === '00001011101') score += 40;
      }
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (m[y][x]) dark++;
      if (y < size - 1 && x < size - 1) {
        const c = m[y][x];
        if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) score += 3;
      }
    }
  }

  return score + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
}

export function encodeQR(text: string, ec: ECLevel = 'L'): QRMatrix {
  const bytes = new TextEncoder().encode(text);
  const plans: Partial<Record<0 | 1 | 2, SegmentPlan>> = {};

  let version = 1;
  let chosenPlan: SegmentPlan | null = null;
  for (; version <= 40; version++) {
    const tier = versionTier(version);
    const plan = (plans[tier] ??= planSegments(bytes, tier));
    if (plan.totalBits <= dataCodewords(version, ec) * 8) {
      chosenPlan = plan;
      break;
    }
  }
  if (version > 40 || !chosenPlan) {
    throw new RangeError('Text is too long for a QR code at this error-correction level.');
  }

  const size = version * 4 + 17;
  const modules: QRMatrix = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const reserved: QRMatrix = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    modules[y][x] = dark;
    reserved[y][x] = true;
  };

  // Timing patterns.
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }

  // Finder patterns with separators.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
      }
    }
  }

  // Alignment patterns (skipping the three finder corners).
  const positions = alignmentPositions(version);
  const last = positions.length - 1;
  positions.forEach((cx, i) =>
    positions.forEach((cy, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );

  const drawFormat = (mask: number) => {
    const data = (EC_FORMAT_BITS[ec] << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;

    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0); // reserve the area before placing data

  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }

  // Place codewords in the two-column zigzag.
  const codewords = buildCodewords(bytes, chosenPlan.segments, version, ec);
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - step : step;
        if (!reserved[y][x] && index < codewords.length * 8) {
          modules[y][x] = ((codewords[index >>> 3] >>> (7 - (index & 7))) & 1) === 1;
          index++;
        }
      }
    }
  }

  // Pick the mask with the lowest penalty.
  const applyMask = (mask: number) => {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) if (!reserved[y][x] && MASKS[mask](x, y)) modules[y][x] = !modules[y][x];
  };
  let best = 0;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(mask);
    drawFormat(mask);
    const score = penalty(modules);
    if (score < bestScore) {
      best = mask;
      bestScore = score;
    }
    applyMask(mask); // XOR again to undo
  }
  applyMask(best);
  drawFormat(best);

  return modules;
}
