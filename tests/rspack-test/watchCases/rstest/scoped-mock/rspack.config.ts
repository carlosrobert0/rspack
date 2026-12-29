import path from 'node:path';
import { defineConfig, definePlugin } from '@rspack/cli';
import { type Compiler, rspack } from '@rspack/core';

const {
  ConcatenatedModule,
  experiments: { RstestPlugin },
} = rspack;

class MinimalMockRuntimePlugin {
  apply(compiler: Compiler) {
    const { RuntimeModule } = compiler.rspack;
    class MockRuntimeModule extends RuntimeModule {
      constructor() {
        super('rstest mock runtime');
      }
      generate() {
        return `
if (typeof __webpack_require__ !== 'undefined') {
  __webpack_require__.rstest_unmock = function() {};
  __webpack_require__.rstest_mock = function(id, modFactory) {
    if (typeof modFactory === 'function') {
      __webpack_modules__[id] = function(_m, exports, req) {
        req.r(exports);
        const res = modFactory();
        for (const k in res) req.d(exports, { [k]: () => res[k] });
      };
      delete __webpack_module_cache__[id];
    }
  };
}
`;
      }
    }
    compiler.hooks.thisCompilation.tap('MinimalMockRuntimePlugin', (comp) => {
      comp.hooks.additionalTreeRuntimeRequirements.tap(
        'MinimalMockRuntimePlugin',
        (chunk) => {
          comp.addRuntimeModule(chunk, new MockRuntimeModule());
        },
      );
    });
  }
}

const getModuleBlock = (asset: string, id: string) => {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return asset.match(
    new RegExp(`"${escaped}"\\([^\\n]*\\n[\\s\\S]*?\\n\\},`),
  )?.[0];
};

const variants = [
  {
    name: 'advance',
    incremental: 'advance' as const,
    cache: true,
    esm: true,
    concat: false,
  },
  {
    name: 'safe',
    incremental: 'safe' as const,
    cache: true,
    esm: false,
    concat: false,
  },
  {
    name: 'memcache',
    incremental: false as const,
    cache: true,
    esm: true,
    concat: false,
  },
  {
    name: 'concat',
    incremental: 'advance-silent' as const,
    cache: true,
    esm: true,
    concat: true,
  },
] as const;

export default defineConfig(
  variants.map(({ name, incremental, cache, esm, concat }) => {
    let step = 0;
    const ext = esm ? 'mjs' : 'js';
    return {
      mode: 'development',
      target: 'node',
      cache,
      incremental,
      entry: {
        [`${name}-spec0`]: './spec0.js',
        [`${name}-spec1`]: './spec1.js',
        ...(esm && !concat ? { [`${name}-other`]: './other.js' } : {}),
      },
      output: {
        module: esm,
        filename: `[name].${ext}`,
      },
      experiments: {
        pureFunctions: false,
      },
      optimization: {
        sideEffects: true,
        providedExports: true,
        usedExports: concat,
        concatenateModules: concat,
        moduleIds: 'named',
      },
      plugins: [
        new MinimalMockRuntimePlugin(),
        new RstestPlugin({
          injectModulePathName: true,
          hoistMockModule: true,
          importMetaPathName: true,
          manualMockRoot: '__mocks__',
          scopedMockSideEffects: true,
        }),
        definePlugin((compiler) => {
          compiler.hooks.done.tap(`AssertScopedWatch_${name}`, (stats) => {
            const currentStep = step++;
            const expectMocked =
              currentStep === 1 ||
              currentStep === 2 ||
              currentStep === 3 ||
              currentStep === 5;
            const expectSharedInScope = currentStep === 2;

            const mid = path.resolve(compiler.context, 'barrel/mid.js');
            const top = path.resolve(compiler.context, 'barrel/top.js');
            const leaf = path.resolve(compiler.context, 'barrel/leaf.js');
            const pureConsumer = path.resolve(
              compiler.context,
              'pureConsumer.js',
            );

            const entryResources = (entryName: string) => {
              const ep = stats.compilation.entrypoints.get(entryName);
              if (!ep) throw new Error(`Expected entrypoint ${entryName}`);
              const out = new Set<string>();
              for (const chunk of ep.chunks) {
                for (const mod of stats.compilation.chunkGraph.getChunkModules(
                  chunk,
                )) {
                  const res = mod.nameForCondition();
                  if (res) out.add(res);
                  if (mod instanceof ConcatenatedModule) {
                    for (const inner of mod.modules) {
                      const innerRes = inner.nameForCondition();
                      if (innerRes) out.add(innerRes);
                    }
                  }
                }
              }
              return out;
            };

            // Unmocked spec1 includes mid ONLY at step 2 when surviving sharedComp enters Preserve(mid),
            // and drops mid again at step 3 when spec0 stops importing sharedComp while keeping rs.mock.
            const spec1Mods = entryResources(`${name}-spec1`);
            expect(spec1Mods.has(leaf)).toBe(true);
            expect(spec1Mods.has(top)).toBe(false);
            expect(spec1Mods.has(mid)).toBe(expectSharedInScope);

            // FactoryMetaStore is never poisoned across mock/unmock transitions.
            const midMod = [...stats.compilation.modules].find(
              (m) => m.nameForCondition() === mid,
            );
            if (midMod) {
              expect(midMod.factoryMeta?.sideEffectFree).toBe(true);
            }

            const spec0Asset = stats.compilation.assets[`${name}-spec0.${ext}`]
              ?.source()
              .toString();
            const spec1Asset = stats.compilation.assets[`${name}-spec1.${ext}`]
              ?.source()
              .toString();
            if (!spec0Asset || !spec1Asset) {
              throw new Error(`Missing emitted assets for ${name}`);
            }

            if (concat) {
              const spec0Path = path.resolve(compiler.context, 'spec0.js');
              const pureWrapPath = path.resolve(
                compiler.context,
                'pureWrap.js',
              );
              const concatPureMod = [...stats.compilation.modules].find(
                (m) =>
                  m instanceof ConcatenatedModule &&
                  m.modules.some(
                    (inner) => inner.nameForCondition() === pureWrapPath,
                  ) &&
                  m.modules.some(
                    (inner) => inner.nameForCondition() === pureConsumer,
                  ) &&
                  !m.modules.some(
                    (inner) => inner.nameForCondition() === spec0Path,
                  ),
              );
              expect(concatPureMod).toBeDefined();
              const pureWrapBlock = getModuleBlock(spec0Asset, './pureWrap.js');
              if (!pureWrapBlock) {
                throw new Error('Expected standalone ./pureWrap.js block');
              }
              expect(
                pureWrapBlock.includes(
                  '/*#__PURE__*/ __webpack_require__("./topPure.js")',
                ),
              ).toBe(!expectMocked);
              return;
            }

            const compABlock = getModuleBlock(spec0Asset, './compA.js');
            if (!compABlock) throw new Error('Expected ./compA.js block');
            expect(compABlock.includes('./barrel/mid.js')).toBe(expectMocked);
            expect(compABlock.includes('./barrel/leaf.js')).toBe(!expectMocked);

            const sharedBlock = getModuleBlock(spec1Asset, './sharedComp.js');
            if (!sharedBlock) throw new Error('Expected ./sharedComp.js block');
            expect(sharedBlock.includes('./barrel/mid.js')).toBe(
              expectSharedInScope,
            );
            expect(sharedBlock.includes('./barrel/leaf.js')).toBe(
              !expectSharedInScope,
            );

            // Counterexample A: duplicate active target [topPure] flips bare import active state.
            const dupBareBlock = getModuleBlock(spec0Asset, './dupBare.js');
            if (!dupBareBlock) throw new Error('Expected ./dupBare.js block');
            const topPureRequires =
              dupBareBlock.match(/__webpack_require__\("\.\/topPure\.js"\)/g)
                ?.length ?? 0;
            expect(topPureRequires).toBe(expectMocked ? 2 : 1);

            // Transitive /*#__PURE__*/ annotation flips in pureConsumer while unmocked other keeps it.
            if (esm) {
              const pureConsumerBlock = getModuleBlock(
                spec0Asset,
                './pureConsumer.js',
              );
              if (!pureConsumerBlock) {
                throw new Error('Expected ./pureConsumer.js block');
              }
              expect(
                pureConsumerBlock.includes(
                  '/*#__PURE__*/ __webpack_require__("./topPure.js")',
                ),
              ).toBe(!expectMocked);
              const otherAsset = stats.compilation.assets[
                `${name}-other.${ext}`
              ]
                ?.source()
                .toString();
              if (!otherAsset) {
                throw new Error(`Missing emitted other asset for ${name}`);
              }
              expect(
                otherAsset.includes(
                  '/*#__PURE__*/ __webpack_require__("./topPure.js")',
                ),
              ).toBe(true);
            }
          });
        }),
      ],
    };
  }),
);
