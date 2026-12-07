import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'public/**', 'data-sources/**', 'scripts/**'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
