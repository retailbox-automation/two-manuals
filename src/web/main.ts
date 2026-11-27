/** Entry of the web app: Firebase start-up, the demo pack, the device model, then the screens. */
import './styles.css';
import { initFirebase } from '../firebase/init';
import { createTwoManuals } from '../app';
import { loadDemoPack } from './packLoader';
import { loadSamples, pairById, type Direction } from './demo';
import { TwoManualsApp } from './app';

function fitZoom() {
  const w = document.documentElement.clientWidth || window.innerWidth;
  const hgt = window.innerHeight || 880;
  // Fit the width, and the height of the check screen (strip to buttons ≈ 880 px at zoom 1).
  const z = Math.max(0.6, Math.min(1.5, w / 1440, hgt / 880));
  document.documentElement.style.setProperty('--zoom', z.toFixed(4));
}

async function main() {
  fitZoom();
  window.addEventListener('resize', fitZoom);
  const root = document.getElementById('app')!;
  try {
    const services = await initFirebase();
    const tm = createTwoManuals(services);
    const q = new URLSearchParams(location.search);
    const pair = pairById(q.get('pair'));
    const direction = (pair.directions.includes(q.get('dir') as Direction) ? q.get('dir') : pair.directions[0]) as Direction;
    const loadPack = (p: typeof pair, d: Direction) => loadDemoPack(services.db, services.uid !== null, p, d);
    const [pack, samples, device] = await Promise.all([loadPack(pair, direction), loadSamples(), tm.deviceModel()]);
    new TwoManualsApp(root, { services, tm, pack, samples, device, loadPack, pairId: pair.id, direction });
  } catch (e) {
    root.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'err';
    p.textContent = `Two Manuals could not start: ${e instanceof Error ? e.message : String(e)}`;
    root.append(p);
  }
}

void main();
