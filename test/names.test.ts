import { describe, expect, it } from 'vitest';
import { cleanName, createName, tidyName } from '../shared/names';

describe('names', () => {
  it('accepts names in many scripts', () => {
    for (const name of ['Al', 'Amber Otter 42', "O'Neil", 'محمد علي', 'प्रिया', '小明', 'Łukasz_7', 'Jean-Luc']) {
      expect(cleanName(name)).toBe(name.normalize('NFKC'));
    }
  });
  it('tidies spacing and look-alike characters', () => {
    expect(cleanName('  a \n b ')).toBe('a b');
    expect(cleanName('Ａｎａ')).toBe('Ana');
  });
  it('refuses what does not belong on a leaderboard', () => {
    for (const name of ['', ' ', 'a', '1234', '+971 50', 'a.co', 'a/b', 'a@b', 'x\u200By', 'z\u0335\u0336\u0337\u0338a', "'x", 'n'.repeat(21), 'tel 1234567']) {
      expect(cleanName(name), JSON.stringify(name)).toBeNull();
    }
  });
  it('fits names from other services', () => {
    expect(tidyName('J.R. Smith')).toBe('J R Smith');
    expect(tidyName('A'.repeat(30))).toBe('A'.repeat(20));
    expect(tidyName('...')).toBeNull();
  });
  it('always accepts its own random names', () => {
    for (let i = 0; i < 200; i++) expect(cleanName(createName())).not.toBeNull();
  });
});
