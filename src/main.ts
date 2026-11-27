import { createWorld, fromSave, STATE_VERSION } from './sim/world';
import { loadData } from './sim/data';
import { App } from './ui/app';
import { clearSave, loadGame } from './platform/save';
import type { Difficulty, World } from './sim/types';

let app: App | null = null;

function dataWithOverrides() {
  const params = new URLSearchParams(location.search);
  return loadData((d) => {
    const speed = Number(params.get('debugSpeed'));
    if (speed > 0) d.balance.time.debugSpeed = speed;
  });
}

function launch(world: World) {
  app?.destroy();
  app = new App(world, () => showTitle(true));
  app.start();
  (window as unknown as { __king: unknown }).__king = { world, app };
}

async function showTitle(fromGame = false) {
  const ov = document.getElementById('overlay')!;
  const loaded = fromGame ? null : await loadGame();
  const save = loaded && loaded.version === STATE_VERSION ? loaded : null;
  const d = loadData();
  ov.innerHTML = `<div class="box parch">
    <h1>KING</h1><p><i>Regni di pergamena</i> — strategia in tempo reale. Territorio, popolazione, morale.</p>
    ${save ? `<button class="big primary" data-t="continue">▶ Continua la partita</button>` : ''}
    <div class="opts">
      <label>Difficoltà <select data-t="diff">${Object.entries(d.ai.difficulty).map(([k, v]) => `<option value="${k}" ${k === 'normal' ? 'selected' : ''}>${v.name}</option>`).join('')}</select></label>
      <label>Nazioni IA <select data-t="ai"><option value="3" selected>3</option><option value="4">4</option></select></label>
      <label>Seme della mappa <input data-t="seed" inputmode="numeric" placeholder="casuale" size="10" /></label>
    </div>
    <button class="big ${save ? '' : 'primary'}" data-t="new">✦ Nuova partita</button>
    <p class="sub">Il gioco non ha pausa: il mondo continua a vivere anche con i menu aperti.</p>
  </div>`;
  ov.classList.remove('hidden');
  ov.querySelector('[data-t=continue]')?.addEventListener('click', () => {
    ov.classList.add('hidden');
    try { launch(fromSave(save!, dataWithOverrides())); } catch { void clearSave(); showTitle(); }
  });
  ov.querySelector('[data-t=new]')!.addEventListener('click', async () => {
    const seedRaw = (ov.querySelector('[data-t=seed]') as HTMLInputElement).value.trim();
    const seed = seedRaw ? Number(seedRaw.replace(/\D/g, '')) || 1 : Math.floor(Math.random() * 1e9);
    const difficulty = (ov.querySelector('[data-t=diff]') as HTMLSelectElement).value as Difficulty;
    const aiNations = Number((ov.querySelector('[data-t=ai]') as HTMLSelectElement).value);
    ov.innerHTML = `<div class="box parch"><h1>KING</h1><p>Disegno la mappa…</p></div>`;
    await new Promise((r) => setTimeout(r, 30));
    await clearSave();
    const world = createWorld({ seed, data: dataWithOverrides(), difficulty, aiNations });
    ov.classList.add('hidden');
    launch(world);
  });
}

showTitle();
