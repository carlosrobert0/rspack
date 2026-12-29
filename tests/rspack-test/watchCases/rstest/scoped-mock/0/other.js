import { localPure } from './topPure.js';
globalThis.__readOther = () => localPure;
