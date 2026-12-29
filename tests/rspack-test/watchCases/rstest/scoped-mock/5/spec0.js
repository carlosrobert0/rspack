import { readA } from './compA.js';
import { lazyReq, readWrappedTop } from './dupBare.js';
import { readDup } from './dupSpec.js';

rs.mock('./barrel/mid.js', () => ({ leafA: 'mocked-5' }));

it('step 5: switching unmock back to mock reverts unmodified modules again', () => {
	expect(readA()).toBe('mocked-5:mocked-5');
	expect(lazyReq().leafA).toBe('mocked-5');
	expect(readDup()).toBe('1:mocked-5:real-leafB');
	expect(readWrappedTop()).toBe('local');
});
