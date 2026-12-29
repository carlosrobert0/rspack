import './src/scoped-pure-top.js';

it('should not execute mocked factory from unrelated unmocked entry', () => {
	expect(globalThis.__scopedPureTopMockExecuted).toBeUndefined();
});
