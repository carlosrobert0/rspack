import path from 'node:path';
import { defineConfig } from '@rspack/cli';
import { type Configuration, rspack } from '@rspack/core';

const {
  experiments: { RstestPlugin },
} = rspack;

function createConfig(subpath: string, withRstest: boolean): Configuration {
  const suffix = withRstest ? 'rstest' : 'plain';
  return {
    mode: 'production',
    target: 'node',
    context: path.resolve(import.meta.dirname, subpath),
    entry: './index.js',
    output: {
      path: path.resolve(import.meta.dirname, `dist/${suffix}-${subpath}`),
      filename: '[name].[chunkhash].[fullhash].js',
      library: { type: 'commonjs2' },
    },
    optimization: {
      concatenateModules: true,
      inlineExports: false,
      minimize: false,
    },
    plugins: withRstest
      ? [
          new RstestPlugin({
            injectModulePathName: true,
            hoistMockModule: true,
            importMetaPathName: true,
            manualMockRoot: '__mocks__',
            scopedMockSideEffects: true,
          }),
        ]
      : [],
  };
}

export default defineConfig([
  createConfig('dir-a', false),
  createConfig('dir-b', false),
  createConfig('dir-a', true),
  createConfig('dir-b', true),
]);
