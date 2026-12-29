import { readA } from './compA.js';
import { lazyReq, readWrappedTop } from './dupBare.js';
import { readDup } from './dupSpec.js';

it('step 6: removing mock restores barrel bypass and pure annotations cleanly', () => {
	expect(readA()).toBe('real-leafA:real-leafA');
	expect(lazyReq().leafA).toBe('real-leafA');
	expect(readDup()).toBe('2:real-leafA:real-leafB');
	expect(readWrappedTop()).toBe('local');
});
