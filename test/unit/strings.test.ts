import { describe, expect, it } from 'vitest';
import { STRINGS, findBannedWord, applyStringsOverride } from '../../src/ui/strings';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

describe('findBannedWord', () => {
  it.each(['This seat is safe', 'Safe to drive', 'installed safely', 'UNSAFE', 'safer now'])(
    'flags "%s"',
    (s) => {
      expect(findBannedWord(s)).not.toBeNull();
    },
  );

  it.each(['Child safety section', 'The photo shows the hook', 'safeguard'])('does not flag "%s"', (s) => {
    // "safety" is the manual's own section name; only the verdict-like words are banned.
    expect(findBannedWord(s)).toBeNull();
  });
});

describe('UI strings', () => {
  it('no built-in UI string contains the word "safe"', () => {
    for (const [key, value] of Object.entries(STRINGS)) {
      expect(findBannedWord(value), `STRINGS.${key} = "${value}"`).toBeNull();
    }
  });

  it('no string literal in the source tree tells the user "safe"', () => {
    // Guards against a UI text hard-coded outside strings.ts. Code identifiers like safety_tag are allowed.
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|html)$/.test(name)) {
          // Comments are not UI: drop block comments, HTML comments and line comments first.
          const text = readFileSync(p, 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/(^|\s)\/\/.*$/gm, '$1');
          const literals = text.match(/(['"`])(?:\\.|(?!\1).)*\1/g) ?? [];
          for (const lit of literals) if (findBannedWord(lit)) offenders.push(`${p}: ${lit}`);
        }
      }
    };
    walk(join(__dirname, '../../src'));
    walk(join(__dirname, '../../stand'));
    expect(offenders).toEqual([]);
  });

  it('a remote override replaces known keys', () => {
    const s = applyStringsOverride(JSON.stringify({ lockedHint: 'Take the photo first.' }));
    expect(s.lockedHint).toBe('Take the photo first.');
    expect(s.verdictShown).toBe(STRINGS.verdictShown);
  });

  it('a remote override with a banned word is ignored for that key', () => {
    const s = applyStringsOverride(JSON.stringify({ verdictShown: 'Looks safe!' }));
    expect(s.verdictShown).toBe(STRINGS.verdictShown);
  });

  it('a malformed override falls back to built-in strings', () => {
    expect(applyStringsOverride('{not json')).toEqual(STRINGS);
    expect(applyStringsOverride('')).toEqual(STRINGS);
  });

  it('unknown keys and non-string values in an override are ignored', () => {
    const s = applyStringsOverride(JSON.stringify({ nope: 'x', lockedHint: 42 }));
    expect(s).toEqual(STRINGS);
  });
});
