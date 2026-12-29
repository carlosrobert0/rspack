import { readA } from './compA.js';
import { lazyReq, readWrappedTop } from './dupBare.js';
import { readDup } from './dupSpec.js';

rs.mock('./barrel/mid.js', () => ({ leafA: 'mocked-1' }));

it('step 1: adding mock reverts unmodified consumers without touching spec1 sharedComp', () => {
	expect(readA()).toBe('mocked-1:mocked-1');
	expect(lazyReq().leafA).toBe('mocked-1');
	expect(readDup()).toBe('1:mocked-1:real-leafB');
	expect(readWrappedTop()).toBe('local');
});
