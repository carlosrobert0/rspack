import './src/scoped-pure-top.js';

rs.mock('./src/lazy-barrel', () => {
	globalThis.__scopedPureTopMockExecuted = true;
	return { iconA: 'mocked' };
});

const executed = globalThis.__scopedPureTopMockExecuted;
delete globalThis.__scopedPureTopMockExecuted;

it('should execute mocked barrel through transitive pure bare import', () => {
	expect(executed).toBe(true);
});
