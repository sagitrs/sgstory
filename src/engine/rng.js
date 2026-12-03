const RANGE = 0x1_0000_0000;
const STEP = 0x6d2b79f5;

export function validateSeed(seed) {
  if (typeof seed !== 'string' && !Number.isSafeInteger(seed)) {
    throw new TypeError('Seed must be a string or a safe integer');
  }
  return seed;
}

function splitmix32(value) {
  let z = (value + 0x9e3779b9) | 0;
  z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
  z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
  return (z ^ (z >>> 15)) >>> 0;
}

function seedWord(seed) {
  // Hash UTF-16 code units for strings, including the high word of large integer seeds.
  if (typeof seed === 'number') {
    return (seed | 0) ^ Math.imul(Math.floor(seed / RANGE), 0x9e3779b9);
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    hash = Math.imul(hash ^ seed.charCodeAt(i), 0x01000193);
  }
  return hash;
}

export function validateRngState(serialized) {
  if (!serialized || Object.keys(serialized).length !== 1 ||
      !Object.hasOwn(serialized, 'state') || !Number.isInteger(serialized.state) ||
      serialized.state < 0 || serialized.state >= RANGE) {
    throw new TypeError('Invalid RNG snapshot: expected a uint32 state');
  }
  return serialized;
}

export function createRng(seed) {
  return restoreRng({ state: splitmix32(seedWord(validateSeed(seed))) });
}

export function restoreRng(serialized) {
  let { state } = validateRngState(serialized);
  function nextUint32() {
    state = (state + STEP) >>> 0;
    let z = Math.imul(state ^ (state >>> 15), state | 1);
    z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
    return (z ^ (z >>> 14)) >>> 0;
  }

  function nextFloat() {
    return nextUint32() / RANGE;
  }

  function nextInt(min, maxInclusive) {
    const span = maxInclusive - min + 1;
    if (!Number.isSafeInteger(min) || !Number.isSafeInteger(maxInclusive) || span < 1 || span > RANGE) {
      throw new RangeError('Expected an ordered safe integer range of at most 2^32 values');
    }
    // Rejection avoids bias when the range does not divide 2^32.
    const limit = RANGE - (RANGE % span);
    let value = nextUint32();
    while (value >= limit) value = nextUint32();
    return min + (value % span);
  }

  function pick(items) {
    if (!Array.isArray(items) || !items.length) throw new RangeError('Cannot pick from an empty pool');
    return items[nextInt(0, items.length - 1)];
  }

  function pickWeighted(items) {
    if (!Array.isArray(items) || items.some(entry => !entry || !Number.isFinite(entry.weight) || entry.weight < 0)) {
      throw new TypeError('Expected weighted entries of the form { item, weight }');
    }
    const total = items.reduce((sum, { weight }) => sum + weight, 0);
    if (!Number.isFinite(total) || total <= 0) throw new RangeError('Expected a finite positive total weight');
    let remaining = nextFloat() * total;
    for (const { item, weight } of items) {
      if (remaining < weight) return item;
      remaining -= weight;
    }
    // Guard against rounding at the upper endpoint.
    return items.findLast(({ weight }) => weight > 0).item;
  }

  function shuffle(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = nextInt(0, i);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  return Object.freeze({ nextFloat, nextInt, pick, pickWeighted, shuffle, serialize: () => ({ state }) });
}

export function serializeRng(rng) {
  return rng.serialize();
}
