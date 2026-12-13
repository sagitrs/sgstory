import { mountGameAudio } from './audio-bus.js';

export const PANTHEON_SOUND_KEY = 'sgstory.pantheon.sound.v1';

export function mountPantheonAudio(options) {
  return mountGameAudio(options);
}
