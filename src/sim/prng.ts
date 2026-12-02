/**
 * Lightweight, deterministic-capable Mulberry32 PRNG and organic name generator.
 * Storing rngState inside WorldState makes simulation ticks reproducible and saveable.
 */
export class Rng {
  constructor(public state: number) {
    if (this.state === 0) this.state = 0x6d2b79f5;
  }

  /** Returns float in [0, 1) */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(minInclusive: number, maxInclusive: number): number {
    return Math.floor(this.range(minInclusive, maxInclusive + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  /** Approximate Gaussian centered at 0 with standard deviation ~1 */
  gaussian(): number {
    const u1 = Math.max(1e-7, this.next());
    const u2 = this.next();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
}

const SYLLABLES_START = [
  "Lu", "Ko", "Mi", "Ve", "Ta", "So", "Na", "Ri", "El", "Oa",
  "Fa", "Ki", "Se", "Al", "Yu", "Or", "Pa", "Li", "Ae", "No",
  "Ti", "Va", "Me", "Ca", "Ze", "Io", "Ha", "Ro",
];

const SYLLABLES_MID = [
  "la", "ro", "mi", "ne", "va", "li", "so", "ka", "ri", "te",
  "no", "ya", "lo", "vi", "sa", "mo", "ra", "le",
];

const SYLLABLES_END = [
  "a", "i", "o", "u", "n", "l", "ra", "ma", "ko", "ri",
  "en", "ia", "ea", "is", "on", "us", "el",
];

export function generateCreatureName(rng: Rng): string {
  const start = rng.pick(SYLLABLES_START);
  const useMid = rng.next() < 0.35;
  const mid = useMid ? rng.pick(SYLLABLES_MID) : "";
  const end = rng.pick(SYLLABLES_END);
  const raw = start + mid + end;
  // Avoid awkward double identical vowels or overly long names
  return raw.slice(0, 7);
}

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}
