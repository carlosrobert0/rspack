import { leafA } from './src/scoped-mock/mid.js';

rs.mock('./src/scoped-mock/mid.js', () => ({ leafA: 'mocked-mid' }));

it('should mock mid barrel in spec entry', () => {
	expect(leafA).toBe('mocked-mid');
});
