/** @type {import('@rspack/test-tools').THashCaseConfig} */
export default {
	validate(stats) {
		const jsons = stats.stats.map((s) =>
			s.toJson({
				assets: true,
				hash: true,
				modules: true,
				nestedModules: true,
			}),
		);
		const [plainA, plainB, rstestA, rstestB] = jsons;

		for (const json of jsons) {
			const concatenated = (json.modules || []).filter(
				(m) => Array.isArray(m.modules) && m.modules.length > 0,
			);
			expect(concatenated).toHaveLength(1);
			expect(concatenated[0].modules).toHaveLength(2);
			expect(concatenated[0].modules.every((m) => m.id == null)).toBe(true);
		}

		expect(plainA.hash).toBe(plainB.hash);
		expect(plainA.assetsByChunkName.main).toEqual(
			plainB.assetsByChunkName.main,
		);

		expect(rstestA.hash).toBe(rstestB.hash);
		expect(rstestA.assetsByChunkName.main).toEqual(
			rstestB.assetsByChunkName.main,
		);
	},
};
