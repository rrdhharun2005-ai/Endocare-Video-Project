import { describe, expect, it } from 'vitest';

import { guessChannels } from './channels.ts';

const channels = ['Endoscopy', 'Ultrasound', 'Vitals', 'Room'].map((name) => ({ id: name, name }));

describe('guessChannels', () => {
  it('matches the words of the channel names, whatever the order', () => {
    expect(guessChannels(['04-room.mp4', 'VITALS monitor.avi', '01-endoscopy.mp4'], channels)).toStrictEqual(['Room', 'Vitals', 'Endoscopy']);
  });

  it('lets a split recording put several files on one channel', () => {
    expect(guessChannels(['ultrasound_001.mp4', 'ultrasound_002.mp4'], channels)).toStrictEqual(['Ultrasound', 'Ultrasound']);
  });

  it('accepts a long enough start of a name', () => {
    expect(guessChannels(['ultra-2.mp4'], channels)).toStrictEqual(['Ultrasound']);
  });

  it('gives unnamed files the unclaimed channels in order', () => {
    expect(guessChannels(['REC0001.mp4', 'endoscopy.mp4', 'REC0002.mp4'], channels)).toStrictEqual(['Ultrasound', 'Endoscopy', 'Vitals']);
  });

  it('prefers channels without recordings', () => {
    expect(guessChannels(['a1.mp4'], channels, new Set(['Endoscopy']))).toStrictEqual(['Ultrasound']);
  });

  it('goes round again when there are more files than channels', () => {
    expect(guessChannels(['1.mp4', '2.mp4', '3.mp4'], channels.slice(0, 2))).toStrictEqual(['Endoscopy', 'Ultrasound', 'Endoscopy']);
  });

  it('falls back to order when a name fits two channels equally', () => {
    const scopes = [{ id: 'a', name: 'Scope left' }, { id: 'b', name: 'Scope right' }];
    expect(guessChannels(['scope.mp4', 'scope right.mp4'], scopes)).toStrictEqual(['a', 'b']);
  });
});
