import { readA } from './compA.js';
import { lazyReq, readWrappedTop } from './dupBare.js';
import { readDup } from './dupSpec.js';

rs.unmock('./barrel/mid.js');

it('step 4: switching mock to unmock bypasses barrel without poisoning factoryMeta', () => {
	expect(readA()).toBe('real-leafA:real-leafA');
	expect(lazyReq().leafA).toBe('real-leafA');
	expect(readDup()).toBe('2:real-leafA:real-leafB');
	expect(readWrappedTop()).toBe('local');
});
