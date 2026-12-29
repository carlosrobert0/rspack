import { leafA, ns } from './src/scoped-mock/top.js';

it('should bypass multi-hop and namespace barrels in unmocked entry', () => {
	expect(leafA).toBe('real-leafA');
	expect(ns.leafA).toBe('real-leafA');
});
