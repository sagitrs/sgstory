import * as rawApi from '../engine/arc-run.js'
import { createArcStore } from './arc-store-core.js'
import { presentArc, readArcAction } from './arc-presenter.js'
import { readKeepsakes, withArcMemory } from './arc-memory.js'
import * as panels from './arc-panels.js'

const api = withArcMemory(rawApi)
const keepsakeMarkup = (...args) => panels.keepsakeMarkup?.(...args) ?? ''
export const arc = Object.freeze({ api, createArcStore, presentArc, readArcAction, readKeepsakes, keepsakeMarkup })
