import { cleanName, tidyName } from '../../shared/names';
import { HttpError } from './http';

/** Digits and Cyrillic or Greek letters commonly swapped in for Latin ones. */
const LOOKALIKES: Record<string, string> = {
  0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g',
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', к: 'k', і: 'i', ѕ: 's', т: 't', н: 'h', м: 'm', в: 'b',
  α: 'a', ε: 'e', ο: 'o', ρ: 'p', ι: 'i', κ: 'k', τ: 't', υ: 'u', ν: 'v',
};

/**
 * Slurs and swear words, tested against one word at a time. Words that also turn
 * up inside ordinary names, such as Matsushita or Hancock, must match as a whole.
 */
const RUDE = new RegExp([
  'f+u+c+k+', '^f+u+k+', '(?<!s)c+u+n+t+', 'n+i+g+g+(e+r+|a+|u+h*)', 'f+a+g+g+[oi]+t+', 'w+h+o+r+e+', 'b+i+t+c+h+',
  's+l+u+t+', 'a+s+s+h+o+l+e+', 'a+r+s+e+h+o+l+e+', 'c+o+c+k+s+u+c+k+', 'd+i+c+k+h+e+a+d+', 'p+u+s+s+y+', 'v+a+g+i+n+a+',
  'd+i+l+d+o+', 'j+i+z+z+', 'r+e+t+a+r+d+', 't+r+a+n+n+(y+|i+e+s+)', 'p+o+r+n+', '^h+i+t+l+e+r+',
  '^(bull|dip|horse)?s+h+i+t+(s+|t*y+|heads?|face|ter)?$', '^p+e+n+i+s+(e+s+)?$', '^w+a+n+k+(e+r+s*)?$', '^c+o+c+k+s*$',
  '^t+w+a+t+s*$', '^r+a+p+(e+[sd]?|i+s+t+s*|i+n+g+)$', '^n+a+z+i+s*$', '^k+k+k+$', '^k+i+k+e+s*$', '^c+h+i+n+k+s*$',
  '^s+p+i+c+s*$', '^p+a+k+i+s*$', '^c+o+o+n+s*$', '^g+o+o+k+s*$', '^f+a+g+s*$', '^c+u+m+(s+|m+i+n+g+)?$', '^t+i+t+s+$',
  '^a+n+(a+l+|u+s+)$', '^s+e+x+y*$',
].join('|'));

export function isRude(name: string): boolean {
  const plain = Array.from(
    name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, ''), (c) => LOOKALIKES[c] ?? c,
  ).join('');
  const words = plain.split(/[^\p{L}]+/u).filter(Boolean);
  // Letters spaced out one by one still spell a word.
  const spaced = plain.replace(/(?<=(?:^|[^\p{L}])\p{L})[^\p{L}]+(?=\p{L}(?:[^\p{L}]|$))/gu, '').split(/[^\p{L}]+/u);
  return [...words, ...spaced].some((word) => RUDE.test(word));
}

/** Checks a typed name. Everyone sees names on the leaderboard. */
export function acceptName(raw: unknown): string {
  const name = typeof raw === 'string' ? cleanName(raw) : null;
  if (!name) {
    throw new HttpError(422, 'bad_name', 'Use 2 to 20 letters, numbers, spaces, hyphens or apostrophes.');
  }
  if (isRude(name)) throw new HttpError(422, 'rude_name', 'Please choose a different name.');
  return name;
}

/** Turns the name on an account into one that fits here, or null. */
export function suggestName(raw: string): string | null {
  const name = tidyName(raw);
  return name && !isRude(name) ? name : null;
}
