import * as midNs from './barrel/mid.js';
import { leafA } from './barrel/mid.js';
import { leafB } from './barrel/leaf.js';
export const readDup = () => `${Object.keys(midNs).length}:${leafA}:${leafB}`;
