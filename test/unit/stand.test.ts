import { describe, expect, it } from 'vitest';
import { parsePack } from '../../src/schema';
import { SAMPLE_PACK } from '../../stand/samplePack';

describe('test stand sample pack', () => {
  it('is a valid pack', () => {
    expect(() => parsePack(SAMPLE_PACK)).not.toThrow();
  });
});
