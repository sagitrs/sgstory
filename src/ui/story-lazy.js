// Literal edges only. Importing this registry must not start a host or pull
// journal/serializer dependencies into the entry shell.
const imports = Object.freeze({
  quick: () => import('./arc-panels.js'),
  arc: () => import('./arc-link.js'),
  legacy: () => import('./traveler-storage.js'),
  returns: () => import('./custom-storage.js'),
  table: async () => {
    const [view, art, audio, fx] = await Promise.all([
      import('./pantheon-cup-view.js'), import('./pantheon-art.js'),
      import('./pantheon-audio.js'), import('./pantheon-fx.js'),
    ]);
    return { view, art, audio, fx };
  },
  laterPresentation: async () => {
    const [tower, art] = await Promise.all([import('./tower-view.js'), import('./arc-art.js')]);
    return { tower, art };
  },
});

export function createStoryLoader(overrides = {}) {
  const pending = new Map();
  function load(key) {
    if (typeof key !== 'string' || !Object.hasOwn(imports, key)) {
      return Promise.reject(new TypeError('unknown story dependency'));
    }
    if (!pending.has(key)) {
      const start = overrides[key] ?? imports[key];
      pending.set(key, Promise.resolve().then(start).catch(error => {
        pending.delete(key);
        throw error;
      }));
    }
    return pending.get(key);
  }

  // Call after admission, including on refresh. Retire the old writer before
  // yielding. The host checks its turn/route again before creating the new
  // store with { decodeLegacy, signal } and calling inspect(raw) once.
  async function prepare(raw, previousStore) {
    previousStore?.invalidate();
    if (raw === null) return { hint: 'empty' };
    if (typeof raw !== 'string') throw new TypeError('unreadable story root');
    const { peekStoryEnvelope } = await import('./story-envelope.js');
    const hint = peekStoryEnvelope(raw);
    if (hint === 'arc') return { hint };
    const { worldsTravelerCodec } = await load('legacy');
    if (typeof worldsTravelerCodec !== 'function') throw new TypeError('legacy adapter unavailable');
    return { hint, decodeLegacy: (bytes, getItem) => worldsTravelerCodec({ getItem }).decode(bytes) };
  }

  return Object.freeze({ load, prepare });
}

export const { load: loadStory, prepare: prepareStory } = createStoryLoader();
