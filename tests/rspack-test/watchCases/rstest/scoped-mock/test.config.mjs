const bundles = ['advance-spec0.mjs', 'safe-spec0.js', 'memcache-spec0.mjs'];

export default {
	findBundle(index) {
		return bundles[index] ?? [];
	},
};
