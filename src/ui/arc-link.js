import * as api from '../engine/arc-run.js'
import { createArcStore } from './arc-storage.js'
import { presentArc, readArcAction } from './arc-presenter.js'
export const arc = Object.freeze({ api, createArcStore, presentArc, readArcAction })
