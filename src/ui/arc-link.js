import * as rawApi from '../engine/arc-run.js'
import { createArcStore } from './arc-store-core.js'
import { presentArc, readArcAction } from './arc-presenter.js'
import { readKeepsakes, withArcMemory } from './arc-memory.js'
import * as storyCup from './story-cup.js'
import * as panels from './arc-panels.js'

// The journal must step the original witnessed state, including the first
// arc/2 departure from an arc/1 camp. Only decorate drafts before quote.
const api = withArcMemory(rawApi)
const keepsakeMarkup = (...args) => panels.keepsakeMarkup?.(...args) ?? ''
export const arc = Object.freeze({ api, createArcStore, presentArc, readArcAction, readKeepsakes, keepsakeMarkup,
  ...storyCup, embarkCupPanel: panels.embarkCupPanel })
