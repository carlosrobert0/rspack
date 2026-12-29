import { readA } from './compA.js';
import { lazyReq, readWrappedTop } from './dupBare.js';
import { readDup } from './dupSpec.js';

rs.mock('./barrel/mid.js', () => ({ leafA: 'mocked-3' }));

it('step 3: dropping sharedComp while keeping mock re-optimizes sharedComp back to leaf', () => {
	expect(readA()).toBe('mocked-3:mocked-3');
	expect(lazyReq().leafA).toBe('mocked-3');
	expect(readDup()).toBe('1:mocked-3:real-leafB');
	expect(readWrappedTop()).toBe('local');
});
