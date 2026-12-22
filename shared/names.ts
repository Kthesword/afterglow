/**
 * Public names are picked from these lists instead of typed in, so the
 * leaderboard needs no moderation and nobody posts personal details.
 */
const FIRST = [
  'Amber', 'Brisk', 'Calm', 'Clever', 'Copper', 'Coral', 'Cosmic', 'Dapper',
  'Dusky', 'Eager', 'Gentle', 'Golden', 'Happy', 'Hazel', 'Indigo', 'Ivory',
  'Jolly', 'Lively', 'Lucky', 'Lunar', 'Mellow', 'Misty', 'Nimble', 'Polar',
  'Quick', 'Quiet', 'Rosy', 'Silver', 'Solar', 'Sunny', 'Velvet', 'Vivid',
] as const;
const SECOND = [
  'Badger', 'Beacon', 'Comet', 'Cricket', 'Dolphin', 'Ember', 'Falcon', 'Fern',
  'Finch', 'Firefly', 'Fox', 'Gecko', 'Heron', 'Kestrel', 'Lantern', 'Lark',
  'Lynx', 'Maple', 'Marten', 'Moth', 'Orchid', 'Otter', 'Panda', 'Petal',
  'Puffin', 'Quail', 'Raven', 'Robin', 'Seal', 'Sparrow', 'Tiger', 'Wren',
] as const;

/** Builds a name such as "Amber Otter 42" from three random 32-bit numbers. */
export function nameFrom(random: ArrayLike<number>): string {
  const first = FIRST[random[0]! % FIRST.length]!;
  const second = SECOND[random[1]! % SECOND.length]!;
  return `${first} ${second} ${10 + (random[2]! % 90)}`;
}

export function createName(): string {
  return nameFrom(crypto.getRandomValues(new Uint32Array(3)));
}
