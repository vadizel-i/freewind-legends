import { CONFIG } from './config.js';

// Сценарий походов (config.script, SPEC §14): запись по номеру похода, дальше — script.after.
export const scriptFor = (run) => CONFIG.script[run] ?? CONFIG.script.after;
export const partyFor = (run) => [...scriptFor(run).party];
export const routeFor = (type) => CONFIG.routes[type] ?? CONFIG.routes.normal;
