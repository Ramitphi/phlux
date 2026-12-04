// Minimal flat config: JS + TypeScript recommended rules; Prettier owns formatting.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/dist/**', '**/.next/**', 'contracts/**', 'spikes/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
);
