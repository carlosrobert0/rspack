import { defineConfig, definePlugin } from '@rspack/cli';
import { type Compiler, type Configuration, rspack } from '@rspack/core';
import path from 'node:path';
import fs from 'node:fs';

const linkedPackage = path.resolve(
  import.meta.dirname,
  'node_modules/linked-manual-mock',
);
if (!fs.existsSync(linkedPackage)) {
  fs.symlinkSync(
    path.resolve(import.meta.dirname, 'packages/package-with-manual-mock'),
    linkedPackage,
    'junction',
  );
}
const {
  experiments: { RstestPlugin },
} = rspack;

class RstestSimpleRuntimePlugin {
  constructor() {}

  apply(compiler: Compiler) {
    const { RuntimeModule } = compiler.rspack;
    class RetestImportRuntimeModule extends RuntimeModule {
      constructor() {
        super('rstest runtime');
      }

      generate() {
        return `
if (typeof __webpack_require__ === 'undefined') {
  return;
}

const originalRequire = __webpack_require__;
__webpack_require__ = function(...args) {
  try {
    return originalRequire(...args);
  } catch (e) {
    const errMsg = e.message ?? e.toString();
    if (errMsg.includes('__webpack_modules__[moduleId] is not a function')) {
      throw new Error(\`Cannot find module '\${args[0]}'\`)
    }
    throw e;
  }
};

Object.keys(originalRequire).forEach(key => {
  __webpack_require__[key] = originalRequire[key];
});

__webpack_require__.rstest_original_modules = {};
__webpack_require__.rstest_original_module_factories = {};

const captureOriginalFactory = (id) => {
  if (!Object.hasOwn(__webpack_require__.rstest_original_module_factories, id)) {
    __webpack_require__.rstest_original_module_factories[id] = __webpack_modules__[id];
  }
};

__webpack_require__.rstest_reset_modules = () => {
  const mockedIds = Object.keys(__webpack_require__.rstest_original_modules)
  Object.keys(__webpack_module_cache__).forEach(id => {
    // Do not reset mocks registry.
    if (!mockedIds.includes(id)) {
      delete __webpack_module_cache__[id];
    }
  });
}

__webpack_require__.rstest_unmock = (id) => {
  const originalFactory = __webpack_require__.rstest_original_module_factories[id];
  if (originalFactory) {
    __webpack_modules__[id] = originalFactory;
  }
  delete __webpack_module_cache__[id]
}

__webpack_require__.rstest_require_actual = __webpack_require__.rstest_import_actual = (id) => {
  if (Object.hasOwn(__webpack_require__.rstest_original_modules, id)) {
    return __webpack_require__.rstest_original_modules[id];
  }
  const originalFactory = __webpack_require__.rstest_original_module_factories[id];
  if (originalFactory) {
    const moduleInstance = { exports: {} };
    // Rstest invokes a native factory directly, using its native third argument.
    originalFactory(moduleInstance, moduleInstance.exports, ${compiler.options.experiments.runtimeMode === 'rspack' ? '__rspack_context' : '__webpack_require__'});
    __webpack_require__.rstest_original_modules[id] = moduleInstance.exports;
    return moduleInstance.exports;
  }
  // Use fallback module if the module is not mocked.
  return __webpack_require__(id);
}

__webpack_require__.rstest_exec = async (id, modFactory) => {
  if (__webpack_module_cache__) {
    let asyncFactory = __webpack_module_cache__[id];
    if (asyncFactory && asyncFactory.constructor.name === 'AsyncFunction') {
      await asyncFactory();
    }
  }
};

__webpack_require__.rstest_mock = (id, modFactory) => {
  // Registering a mock must not eagerly evaluate the real module (and its
  // transitive deps) — only capture what is already evaluated, plus the
  // original factory so rstest_import_actual can run it lazily.
  if (__webpack_module_cache__[id]) {
    __webpack_require__.rstest_original_modules[id] = __webpack_module_cache__[id].exports;
  }
  captureOriginalFactory(id);
  if (modFactory && modFactory.mock === true) {
    return;
  } else if (typeof modFactory === 'string' || typeof modFactory === 'number') {
    __webpack_module_cache__[id] = { exports: __webpack_require__(modFactory) };
  } else if (typeof modFactory === 'function') {
    const finalModFactory = function (
      __unused_webpack_module,
      __webpack_exports__,
      __webpack_require__,
    ) {
      if (globalThis.__RSPACK_TEST_RUNTIME_MODE_RSPACK) {
        __webpack_require__.N(__webpack_exports__);
      } else {
        __webpack_require__.r(__webpack_exports__);
      }
      const res = modFactory();
      for (const key in res) {
        __webpack_require__.d(__webpack_exports__, {
          [key]: () => res[key],
        });
      }
    };

    __webpack_modules__[id] = finalModFactory;
    delete __webpack_module_cache__[id];
  }
};

__webpack_require__.rstest_mock_require = __webpack_require__.rstest_mock;

__webpack_require__.rstest_do_mock = (id, modFactory) => {
  let requiredModule = undefined
  try {
    requiredModule = __webpack_require__(id);
  } catch {
    // TODO: non-resolved module
  } finally {
    __webpack_require__.rstest_original_modules[id] = requiredModule;
  }
  if (typeof modFactory === 'string' || typeof modFactory === 'number') {
    __webpack_module_cache__[id] = { exports: __webpack_require__(modFactory) };
  } else if (typeof modFactory === 'function') {
    const exports = modFactory();
    if (globalThis.__RSPACK_TEST_RUNTIME_MODE_RSPACK) {
      __rspack_context.N(exports);
    } else {
      __webpack_require__.r(exports);
    }
    __webpack_module_cache__[id] = { exports, id, loaded: true };
  }
};

__webpack_require__.rstest_do_mock_require = __webpack_require__.rstest_do_mock;

__webpack_require__.rstest_hoisted = (fn) => {
  return fn();
};
`;
      }
    }

    compiler.hooks.thisCompilation.tap(
      'RstestSimpleRuntimePlugin',
      (compilation) => {
        compilation.hooks.additionalTreeRuntimeRequirements.tap(
          'RstestSimpleRuntimePlugin',
          (chunk) => {
            compilation.addRuntimeModule(
              chunk,
              new RetestImportRuntimeModule(),
            );
          },
        );
      },
    );
  }
}

const rstestEntry = (
  entry: string,
  rstestPluginOptions: Partial<
    ConstructorParameters<typeof RstestPlugin>[0]
  > = {},
): Configuration => {
  return {
    entry,
    target: 'node',
    node: {
      __filename: false,
      __dirname: false,
    },
    optimization: {
      // TODO: should only mark mocked modules as used.
      usedExports: false,
      mangleExports: false,
      concatenateModules: false,
      moduleIds: 'named',
    },
    module: {
      rules: [
        {
          test: /\.js$/,
          loader: path.resolve(import.meta.dirname, './importActualLoader.mjs'),
          with: {
            rstest: 'importActual',
          },
        },
      ],
    },
    plugins: [
      new RstestSimpleRuntimePlugin(),
      new RstestPlugin({
        injectModulePathName: true,
        hoistMockModule: true,
        importMetaPathName: true,
        manualMockRoot: path.resolve(import.meta.dirname, '__mocks__'),
        ...rstestPluginOptions,
      }),
    ],
  };
};

const getEntryModules = (
  compilation: Parameters<
    Parameters<Compiler['hooks']['done']['tap']>[1]
  >[0]['compilation'],
  name: string,
) => {
  const ep = compilation.entrypoints.get(name);
  if (!ep) throw new Error(`Expected entrypoint ${name}`);
  return new Set(
    ep.chunks.flatMap((chunk) =>
      compilation.chunkGraph
        .getChunkModules(chunk)
        .map((m) => m.nameForCondition()),
    ),
  );
};

const getSpecifierTargets = (
  compilation: Parameters<
    Parameters<Compiler['hooks']['done']['tap']>[1]
  >[0]['compilation'],
  resourcePath: string,
) => {
  const mod = [...compilation.modules].find(
    (m) => m.nameForCondition() === resourcePath,
  );
  if (!mod) throw new Error(`Expected module ${resourcePath}`);
  return new Set(
    compilation.moduleGraph
      .getOutgoingConnections(mod)
      .filter((c) => c.dependency?.type === 'esm import specifier')
      .map((c) => c.module?.nameForCondition()),
  );
};

const scopedMultiEntry = (
  name: string,
  entry: Configuration['entry'],
  rstestPluginOptions: Partial<ConstructorParameters<typeof RstestPlugin>[0]>,
  assert: (
    compilation: Parameters<
      Parameters<Compiler['hooks']['done']['tap']>[1]
    >[0]['compilation'],
    context: string,
  ) => void,
  extra: Partial<Configuration> = {},
): Configuration => {
  const config = rstestEntry(
    './lazyBarrelImportActualMocked.js',
    rstestPluginOptions,
  );
  return {
    ...config,
    ...extra,
    entry,
    output: { filename: '[name].js', ...extra.output },
    optimization: {
      ...config.optimization,
      sideEffects: true,
      providedExports: true,
      minimize: false,
      ...extra.optimization,
    },
    plugins: [
      ...(config.plugins ?? []),
      definePlugin((compiler) => {
        compiler.hooks.done.tap(name, (stats) => {
          assert(stats.compilation, compiler.context);
        });
      }),
    ],
  };
};

const lazyBarrelEntry = (
  entry: string,
  {
    expectIconB,
    assertAsset,
  }: { expectIconB: boolean; assertAsset?: (source: string) => void },
): Configuration => {
  const config = rstestEntry(entry);
  return {
    ...config,
    optimization: {
      ...config.optimization,
      sideEffects: true,
      providedExports: true,
      minimize: false,
    },
    plugins: [
      ...(config.plugins ?? []),
      definePlugin((compiler) => {
        compiler.hooks.done.tap('AssertLazyBarrel', (stats) => {
          const resources = new Set(
            [...stats.compilation.modules].map((m) => m.nameForCondition()),
          );
          expect(
            resources.has(
              path.resolve(compiler.context, 'src/lazy-barrel/iconA.js'),
            ),
          ).toBe(true);
          expect(
            resources.has(
              path.resolve(compiler.context, 'src/lazy-barrel/iconB.js'),
            ),
          ).toBe(expectIconB);
          if (assertAsset) {
            const jsAsset = Object.keys(stats.compilation.assets).find((name) =>
              name.endsWith('.js'),
            );
            if (!jsAsset) {
              throw new Error(`Expected emitted JS asset for ${entry}`);
            }
            assertAsset(stats.compilation.assets[jsAsset].source().toString());
          }
        });
      }),
    ],
  };
};

export default defineConfig([
  rstestEntry('./doMock.js'),
  rstestEntry('./mockFactory.js'),
  rstestEntry('./manualMock.js'),
  rstestEntry('./autoMockFallback.js'),
  {
    ...rstestEntry('./packageManualMock.js'),
    resolve: {
      alias: {
        '@/package': path.resolve(
          import.meta.dirname,
          'packages/package-with-manual-mock',
        ),
      },
    },
  },
  rstestEntry('./packageManualMockExtensions.js'),
  {
    ...rstestEntry('./packageManualMockExtensionsRequire.js'),
    resolve: {
      byDependency: {
        // Mock target dependencies currently use the ESM category even for mockRequire.
        esm: { conditionNames: ['require'] },
      },
    },
  },
  rstestEntry('./packageManualMockRoot.js'),
  rstestEntry('./packageManualMockAdjacent.js', {
    manualMockRoot: path.resolve(import.meta.dirname, 'missing-manual-mocks'),
  }),
  rstestEntry('./builtinManualMock.js'),
  rstestEntry('./nodeModulesManualMock.js'),
  rstestEntry('./directoryManualMock.js'),
  rstestEntry('./importActual.js'),
  rstestEntry('./importActualHoisted.js'),
  rstestEntry('./importActualTransitive.js'),
  rstestEntry('./importActualSpreadTransitive.js'),
  rstestEntry('./importActualCjsDefault.js'),
  rstestEntry('./requireActual.js'),
  ...[false, true].map((globals) => ({
    ...rstestEntry('./requireActualCommonJs.cjs', { globals }),
    resolve: {
      alias: {
        'rstack/test$': path.resolve(
          import.meta.dirname,
          'node_modules/@rstest/core',
        ),
      },
    },
  })),
  rstestEntry('./doMockRequire.js'),
  rstestEntry('./unmockRequire.js'),
  {
    entry: './test.js',
    target: 'node',
    node: {
      __filename: false,
      __dirname: false,
    },
    optimization: {
      mangleExports: false,
    },
  },
  rstestEntry('./mockFirstArgIsImport.js'),
  rstestEntry('./reExportMockedModule.js'),
  rstestEntry('./reExportDoMockedModule.js'),
  rstestEntry('./reExportTripleMockedModule.js'),
  rstestEntry('./reExportTripleDoMockedModule.js'),
  rstestEntry('./globals/importActual.js'),
  rstestEntry('./globals-false/importActual.js', { globals: false }),
  {
    ...rstestEntry('./mainFilesManualMock.js'),
    resolve: {
      mainFiles: ['main'],
    },
  },
  rstestEntry('./filePrecedenceManualMock.js'),
  {
    ...rstestEntry('./hoisted.js'),
    externals: {
      '@rstest/core': 'global @rstest/core',
    },
  },
  {
    ...rstestEntry('./hoisted-rstack.js'),
    externals: {
      'rstack/test': 'commonjs rstack/test',
    },
  },
  {
    ...rstestEntry('./hoisted-rstack-reexport.js'),
    externals: {
      'rstack/test': 'commonjs rstack/test',
    },
  },
  rstestEntry('./hoisted-cjs-default.js'),
  {
    ...rstestEntry('./doMockExpression.js'),
    externals: {
      '@rstest/core': 'global @rstest/core',
    },
  },
  rstestEntry('./sameSpanHoistCollision.js'),
  rstestEntry('./multiDeclaratorHoisted.js'),
  rstestEntry('./hoistedWithDoMock.js'),
  rstestEntry('./topLevelAwaitImportMock.js'),
  rstestEntry('./unrelatedEsmImport.js'),
  lazyBarrelEntry('./lazyBarrelInlineFactory.js', { expectIconB: false }),
  lazyBarrelEntry('./lazyBarrelUnmock.js', {
    expectIconB: false,
    assertAsset: (source) => {
      expect(source).toMatch(
        /lazy_barrel__rspack_import_0 = [^;]+\("\.\/src\/lazy-barrel\/iconA\.js"\)/,
      );
    },
  }),
  lazyBarrelEntry('./lazyBarrelMockFull.js', { expectIconB: true }),
  (() => {
    const config = rstestEntry('./lazyBarrelImportActualMocked.js');
    return {
      ...config,
      entry: {
        lazyBarrelImportActualMocked: './lazyBarrelImportActualMocked.js',
        lazyBarrelImportActualUnmocked: './lazyBarrelImportActualUnmocked.js',
      },
      output: {
        filename: '[name].js',
      },
      optimization: {
        ...config.optimization,
        sideEffects: true,
        providedExports: true,
        minimize: false,
      },
      plugins: [
        ...(config.plugins ?? []),
        definePlugin((compiler) => {
          compiler.hooks.done.tap('AssertImportActualLazyBarrel', (stats) => {
            const iconA = path.resolve(
              compiler.context,
              'src/lazy-barrel/iconA.js',
            );
            const iconB = path.resolve(
              compiler.context,
              'src/lazy-barrel/iconB.js',
            );
            const chunkModules = (name: string) => {
              const chunk = [...stats.compilation.chunks].find(
                (c) => c.name === name,
              );
              if (!chunk) {
                throw new Error(`Expected chunk ${name}`);
              }
              return new Set(
                stats.compilation.chunkGraph
                  .getChunkModules(chunk)
                  .map((m) => m.nameForCondition()),
              );
            };
            const mockedModules = chunkModules('lazyBarrelImportActualMocked');
            const unmockedModules = chunkModules(
              'lazyBarrelImportActualUnmocked',
            );
            expect(mockedModules.has(iconA)).toBe(true);
            expect(mockedModules.has(iconB)).toBe(true);
            expect(unmockedModules.has(iconA)).toBe(true);
            expect(unmockedModules.has(iconB)).toBe(false);
          });
        }),
      ],
    };
  })(),
  // Scoped mock side effects: multi-entry mock-actual / { mock: true } vs unmocked
  scopedMultiEntry(
    'AssertScopedMockLazyBarrel',
    {
      scopedMockActual: './lazyBarrelImportActualMocked.js',
      scopedMockFull: './lazyBarrelMockFull.js',
      scopedUnmocked: './lazyBarrelImportActualUnmocked.js',
    },
    { scopedMockSideEffects: true },
    (compilation, context) => {
      const barrelIndex = path.resolve(context, 'src/lazy-barrel/index.js');
      const iconA = path.resolve(context, 'src/lazy-barrel/iconA.js');
      const iconB = path.resolve(context, 'src/lazy-barrel/iconB.js');
      expect(
        getEntryModules(compilation, 'scopedMockActual').has(barrelIndex),
      ).toBe(true);
      expect(
        getEntryModules(compilation, 'scopedMockFull').has(barrelIndex),
      ).toBe(true);
      const unmocked = getEntryModules(compilation, 'scopedUnmocked');
      expect(unmocked.has(iconA)).toBe(true);
      expect(unmocked.has(barrelIndex)).toBe(false);
      expect(unmocked.has(iconB)).toBe(false);
    },
  ),
  // Scoped mock side effects: multi-hop, export *, export * as NS, indirect helper, circular barrel
  scopedMultiEntry(
    'AssertScopedMultiHop',
    {
      scopedMultiHopMocked: './scopedMultiHopMocked.js',
      scopedMultiHopUnmocked: './scopedMultiHopUnmocked.js',
    },
    { scopedMockSideEffects: true },
    (compilation, context) => {
      const top = path.resolve(context, 'src/scoped-mock/top.js');
      const mid = path.resolve(context, 'src/scoped-mock/mid.js');
      const leaf = path.resolve(context, 'src/scoped-mock/leaf.js');
      expect(
        getEntryModules(compilation, 'scopedMultiHopMocked').has(mid),
      ).toBe(true);
      const unmocked = getEntryModules(compilation, 'scopedMultiHopUnmocked');
      expect(unmocked.has(leaf)).toBe(true);
      expect(unmocked.has(top)).toBe(false);
      expect(unmocked.has(mid)).toBe(false);
    },
  ),
  // globalEntries (setup mock + setup dynamic import) & omitted backward-compat
  ...[
    {
      prefix: 'scopedGlobalEntries',
      pluginOpts: {
        scopedMockSideEffects: { globalEntries: ['scopedGlobalEntriesSetup'] },
      },
      checkSetupDynamicComp: true,
    },
    {
      prefix: 'scopedLegacyDefault',
      pluginOpts: {},
      checkSetupDynamicComp: false,
    },
  ].map(({ prefix, pluginOpts, checkSetupDynamicComp }) =>
    scopedMultiEntry(
      `Assert_${prefix}`,
      {
        [`${prefix}Setup`]: './scopedSetupGlobal.js',
        [`${prefix}MockMid`]: './scopedSetupMockMid.js',
        [`${prefix}Unmocked`]: './scopedSetupUnmocked.js',
      },
      pluginOpts,
      (compilation, context) => {
        const barrelIndex = path.resolve(context, 'src/lazy-barrel/index.js');
        const mid = path.resolve(context, 'src/scoped-mock/mid.js');
        const setupComp = path.resolve(context, 'src/scoped-mock/setupComp.js');
        expect(
          getEntryModules(compilation, `${prefix}Unmocked`).has(barrelIndex),
        ).toBe(true);
        if (checkSetupDynamicComp) {
          expect(getSpecifierTargets(compilation, setupComp).has(mid)).toBe(
            true,
          );
        }
      },
    ),
  ),
  // dependOn conservative Global fallback
  scopedMultiEntry(
    'AssertScopedDependOnFallback',
    {
      scopedDependOnBase: './scopedSetupGlobal.js',
      scopedDependOnApp: {
        import: './scopedDependOnApp.js',
        dependOn: 'scopedDependOnBase',
      },
    },
    { scopedMockSideEffects: true },
    (compilation, context) => {
      const barrelIndex = path.resolve(context, 'src/lazy-barrel/index.js');
      const appEntry = path.resolve(context, 'scopedDependOnApp.js');
      expect(getSpecifierTargets(compilation, appEntry).has(barrelIndex)).toBe(
        true,
      );
    },
  ),
  // optimization.sideEffects: true with experiments.pureFunctions: false (Global vs Scoped)
  ...[
    { prefix: 'scopedPureGlobal', scoped: false },
    { prefix: 'scopedPureScoped', scoped: true },
  ].map(({ prefix, scoped }) =>
    scopedMultiEntry(
      `Assert_${prefix}`,
      {
        [`${prefix}Mocked`]: './scopedPureTopMocked.js',
        [`${prefix}Unmocked`]: './scopedPureTopUnmocked.js',
      },
      { scopedMockSideEffects: scoped },
      (compilation, context) => {
        const pureTop = path.resolve(context, 'src/scoped-pure-top.js');
        const barrelIndex = path.resolve(context, 'src/lazy-barrel/index.js');
        const mocked = getEntryModules(compilation, `${prefix}Mocked`);
        const unmocked = getEntryModules(compilation, `${prefix}Unmocked`);
        expect(mocked.has(pureTop)).toBe(true);
        expect(mocked.has(barrelIndex)).toBe(true);
        expect(unmocked.has(pureTop)).toBe(!scoped);
        expect(unmocked.has(barrelIndex)).toBe(!scoped);
      },
      { experiments: { pureFunctions: false } },
    ),
  ),
]);
