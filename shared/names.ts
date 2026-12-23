/** New players get a name from these lists, so nobody has to type one to play. */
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

export const NAME_MAX = 20;

/**
 * Checks a name someone typed and returns it tidied, or null if it cannot be used.
 * Letters of every script are welcome. Links, addresses, phone numbers, invisible
 * characters and stacks of accents are not.
 */
export function cleanName(raw: string): string | null {
  const name = raw.normalize('NFKC').replace(/\s+/gu, ' ').trim().replaceAll('’', "'");
  const length = [...name].length;
  if (length < 2 || length > NAME_MAX) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} '_-]*$/u.test(name)) return null;
  if (!/\p{L}/u.test(name) || /\p{M}{3}/u.test(name) || (name.match(/\p{N}/gu)?.length ?? 0) > 6) return null;
  return name;
}

/** Makes a name from elsewhere fit the rules where possible, such as "Dr. Ana Lima 🌸". */
export function tidyName(raw: string): string | null {
  const plain = raw.normalize('NFKC').replaceAll('’', "'").replace(/[^\p{L}\p{M}\p{N} '_-]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  let name = plain;
  while ([...name].length > NAME_MAX) {
    const cut = name.lastIndexOf(' ');
    name = cut > 0 ? name.slice(0, cut) : [...name].slice(0, NAME_MAX).join('');
  }
  return cleanName(name);
}
