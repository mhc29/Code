import { defineConfig } from 'vite';

export default defineConfig({
  // Em GitHub Pages o app fica sob /<repo>/, não na raiz. O workflow de deploy
  // define BASE_PATH; localmente a raiz é o padrão.
  base: process.env.BASE_PATH ?? '/',
  server: {
    // `--host` já expõe na rede; isto só evita o aviso de host bloqueado ao
    // abrir pelo IP do notebook a partir do iPad.
    host: true,
  },
  build: {
    target: 'es2020',
    sourcemap: true,
  },
});
