import { helperFlag } from './src/scoped-mock/helper.js';
import { leafA, ns } from './src/scoped-mock/top.js';
import { a } from './src/scoped-mock/circ-index.js';

rs.mock('./src/scoped-mock/circ-index.js', () => ({
	...rs.requireActual('./src/scoped-mock/circ-index.js'),
	b: 'mocked-b',
}));

it('should preserve multi-hop, namespace, helper mock, and circular barrel', () => {
	expect(helperFlag).toBe(true);
	expect(leafA).toBe('mocked-leafA');
	expect(ns.leafA).toBe('mocked-leafA');
	expect(a()).toBe('mocked-b');
});
