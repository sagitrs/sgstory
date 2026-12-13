export const TRAVELER_PERSONA_KEY = 'sgstory.traveler.persona.v1';
export const TRAVELER_PERSONAS = Object.freeze(['male', 'female']);
export const normalizePersona = value => value === 'female' ? 'female' : 'male';

// Battle presenters reachable through older Story views can read the active choice
// without passing a display preference through any gameplay state.
let active = 'male';
export const activeTravelerPersona = () => active;

export function mountTravelerPersona(storage, events, onChange, { signal } = {}) {
  let disposed = !!signal?.aborted;
  const read = () => {
    try { return normalizePersona(storage?.getItem(TRAVELER_PERSONA_KEY)); }
    catch { return 'male'; }
  };
  let persona = active, pageOnly = false;
  if (!disposed) persona = active = read();
  const update = (next, local) => {
    if (disposed || (next === persona && local)) return;
    const previous = persona, wasPageOnly = pageOnly;
    persona = active = next;
    pageOnly = false;
    if (local) {
      try { storage.setItem(TRAVELER_PERSONA_KEY, next); }
      catch { pageOnly = true; }
    }
    if (previous !== persona || wasPageOnly !== pageOnly) onChange();
  };
  function onStorage(event) {
    if ((event.key === TRAVELER_PERSONA_KEY || event.key === null) &&
        (!event.storageArea || event.storageArea === storage)) update(read(), false);
  }
  function onPageShow(event) {
    if (event.persisted) update(read(), false);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    events.removeEventListener('storage', onStorage);
    events.removeEventListener('pageshow', onPageShow);
  }
  if (!disposed) {
    events.addEventListener('storage', onStorage);
    events.addEventListener('pageshow', onPageShow);
    signal?.addEventListener('abort', dispose, { once: true });
  }
  return {
    dispose,
    get persona() { return persona; },
    get pageOnly() { return pageOnly; },
    select(value) { if (TRAVELER_PERSONAS.includes(value)) update(value, true); },
  };
}
