import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', '.playwright-cli/**/*', 'src/**/*', 'server.ts', 'server.mjs', 'vite.config.ts'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
