import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

const crossApp = (other) => ({
  patterns: [
    {
      group: [`@tahub/${other}`, `@tahub/${other}/*`],
      message: `NFR-001: apps must not import each other (${other}).`,
    },
    {
      group: [`**/apps/${other}`, `**/apps/${other}/**`],
      message: `NFR-001: apps must not import each other (${other}).`,
    },
  ],
});

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/.next/**',
      '**/out/**',
      '**/coverage/**',
      '**/node_modules/**',
      'contracts/generated/**',
      'apps/backend/src/generated/**',
      '**/next-env.d.ts',
      '**/.wrangler/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    files: ['apps/backend/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', crossApp('frontend')] },
  },
  {
    files: ['apps/frontend/**/*.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', crossApp('backend')] },
  },
  {
    files: ['**/*.mjs', '**/*.js', '**/*.cjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        module: 'readonly',
        require: 'readonly',
      },
    },
  },
);
