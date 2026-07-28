import './styles.css';
import { mountApp } from './ui/app';

const root = document.getElementById('root');
if (!root) throw new Error('#root não encontrado');

mountApp(root).catch((err: unknown) => {
  console.error(err);
  root.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'fatal';
  box.innerHTML =
    '<h1>Não foi possível iniciar</h1>' +
    `<pre>${String(err instanceof Error ? err.message : err)}</pre>` +
    '<p>Este app precisa de WebGL2. No iPad, use Safari 15 ou mais recente.</p>';
  root.append(box);
});

// Evita o zoom por duplo toque, que atrapalha o disparo rápido de clipes.
document.addEventListener(
  'gesturestart',
  (ev) => ev.preventDefault(),
  { passive: false },
);
