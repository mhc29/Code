/**
 * Localiza um Chromium utilizável.
 *
 * Em ambientes com browsers pré-instalados, a revisão disponível nem sempre é a
 * que a versão do pacote `playwright` baixaria; nesse caso apontamos o
 * executável na mão em vez de tentar instalar outro.
 */

import { existsSync, readdirSync } from 'node:fs';

const SWIFTSHADER_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--no-sandbox',
];

export function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;

  const base = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!base || !existsSync(base)) return undefined;

  const dirs = readdirSync(base)
    .filter((d) => d.startsWith('chromium-'))
    .sort()
    .reverse();
  for (const d of dirs) {
    const exe = `${base}/${d}/chrome-linux/chrome`;
    if (existsSync(exe)) return exe;
  }
  return undefined;
}

export function launchOptions(extra = {}) {
  const executablePath = findChromium();
  return {
    args: SWIFTSHADER_ARGS,
    ...(executablePath ? { executablePath } : {}),
    ...extra,
  };
}
