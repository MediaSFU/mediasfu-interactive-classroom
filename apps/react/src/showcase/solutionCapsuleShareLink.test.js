import { describe, expect, it } from 'vitest';
import {
  buildSolutionCapsuleParticipantLink,
  parseSolutionCapsuleParticipantLink,
  parseSolutionCapsuleParticipantSearch,
} from './solutionCapsuleShareLink';

const reference = 'a'.repeat(32);

describe('standalone classroom learner links', () => {
  it('uses the standalone root while preserving the classroom mode', () => {
    const link = buildSolutionCapsuleParticipantLink({
      pack: 'interactive-classroom',
      reference,
      mode: 'bridge',
      origin: 'https://classroom.example',
    });

    expect(link).toBe(
      `https://classroom.example/?pack=interactive-classroom&reference=${reference}&mode=bridge`,
    );
    expect(parseSolutionCapsuleParticipantLink(link)).toEqual({
      pack: 'interactive-classroom',
      reference,
      as: 'guest',
      mode: 'bridge',
    });
  });

  it('rejects sensitive or unknown query fields', () => {
    expect(() => parseSolutionCapsuleParticipantSearch(
      `?pack=interactive-classroom&reference=${reference}&token=secret`,
    )).toThrow('invalid');
  });
});
