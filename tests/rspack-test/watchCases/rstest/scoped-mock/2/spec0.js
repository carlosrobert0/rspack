import { readA } from './compA.js';
import { lazyReq, readWrappedTop } from './dupBare.js';
import { readDup } from './dupSpec.js';
import { readShared } from './sharedComp.js';

rs.mock('./barrel/mid.js', () => ({ leafA: 'mocked-1' }));

it('step 2: importing surviving sharedComp brings it into Preserve(mid)', () => {
	expect(readA()).toBe('mocked-1:mocked-1');
	expect(readShared()).toBe('mocked-1');
	expect(lazyReq().leafA).toBe('mocked-1');
	expect(readDup()).toBe('1:mocked-1:real-leafB');
	expect(readWrappedTop()).toBe('local');
});
