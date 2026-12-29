import { readA } from './compA.js';
import { lazyReq, readWrappedTop } from './dupBare.js';
import { readDup } from './dupSpec.js';

it('step 0: unmocked baseline', () => {
	expect(readA()).toBe('real-leafA:real-leafA');
	expect(lazyReq().leafA).toBe('real-leafA');
	expect(readDup()).toBe('2:real-leafA:real-leafB');
	expect(readWrappedTop()).toBe('local');
});
