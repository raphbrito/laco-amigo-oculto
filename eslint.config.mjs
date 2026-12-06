import { FlatCompat } from '@eslint/eslintrc';

const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

const config = [
  { ignores: ['.next/**', 'out/**', 'dist/**', 'next-env.d.ts', 'check.js', 'public/prototipo-original.js'] },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
];

export default config;
