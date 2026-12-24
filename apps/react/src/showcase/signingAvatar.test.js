import { describe, expect, it } from 'vitest';
import {
  availableClassroomGroups,
  classroomParticipants,
  isSigningAvatar,
  planClassroomGroups,
} from './classroomLiveFeatures';

const room = {
  member: 'AdaObi',
  participants: [{ name: 'AdaObi', islevel: '2' }, { name: 'Kofi' }, { name: 'capsign' }, { name: 'Ama' }],
};

describe('the signing avatar in the class', () => {
  it('is recognised by its name', () => {
    expect(isSigningAvatar({ name: 'capsign' })).toBe(true);
    expect(isSigningAvatar('capsign')).toBe(true);
    expect(isSigningAvatar({ name: 'Kofi' })).toBe(false);
    expect(isSigningAvatar(undefined)).toBe(false);
  });

  it('stays in the room, but is never put into a group', () => {
    expect(classroomParticipants(room).map((p) => p.name)).toContain('capsign');
    expect(planClassroomGroups(room).flat().map((p) => p.name).sort()).toEqual(['Ama', 'Kofi']);
  });

  it('does not make room for one more group', () => {
    expect(availableClassroomGroups(room)).toBe(2);
    expect(availableClassroomGroups({ ...room, participants: room.participants.slice(0, 3) })).toBe(1);
  });
});
