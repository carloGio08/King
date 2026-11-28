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

const COMPASS = `<svg class="compass" viewBox="0 0 100 100" aria-hidden="true">
  <circle cx="50" cy="50" r="44" fill="none" stroke="#3a2a1c" stroke-width="1.2"/>
  <circle cx="50" cy="50" r="38" fill="none" stroke="#3a2a1c" stroke-width="0.6" stroke-dasharray="2 3"/>
  <path d="M50 6 L57 50 L50 94 L43 50 Z" fill="#3a2a1c" opacity=".85"/>
  <path d="M6 50 L50 43 L94 50 L50 57 Z" fill="#3a2a1c" opacity=".45"/>
  <path d="M50 6 L57 50 L50 50 Z" fill="#b8463f"/>
  <text x="50" y="4" text-anchor="middle" font-size="8" fill="#3a2a1c">N</text>
</svg>`;
const RIDGE = `<svg class="ridge" viewBox="0 0 600 40" preserveAspectRatio="none" aria-hidden="true">
  <path d="M0 38 L30 20 L45 30 L70 8 L95 30 L120 18 L150 36 L180 14 L205 28 L230 4 L262 30 L290 16 L320 34 L350 12 L380 30 L410 18 L440 36 L470 10 L500 30 L530 20 L560 34 L600 22" fill="none" stroke="#3a2a1c" stroke-width="1.4"/>
</svg>`;

async function showTitle(fromGame = false) {
  const ov = document.getElementById('overlay')!;
  const loaded = fromGame ? null : await loadGame();
  const save = loaded && loaded.version === STATE_VERSION ? loaded : null;
  const d = loadData();
  const fmtTime = (t: number) => { const s = Math.round(t / d.balance.time.tickHz); return `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ' h ' : ''}${Math.floor((s % 3600) / 60)} min`; };
  let saveCard = '';
  if (save) {
    const st = save.state, p = st.options.playerNation;
    const towns = st.settlements.filter((x) => x.owner === p && x.type !== 'ruin').length;
    const soldiers = Math.round(st.armies.filter((a) => a.nation === p).reduce((x, a) => x + a.soldiers, 0));
    const when = save.savedAt ? new Date(save.savedAt).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
    saveCard = `<div class="card save"><h3>Partita in corso</h3>
      <div class="facts"><span>⏳ ${fmtTime(st.tick)}</span><span>🏰 ${towns} insediamenti</span><span>⚔ ${soldiers} soldati</span></div>
      <div class="sub">Salvata ${when} · seme ${st.seed}</div>
      <button class="big primary" data-t="continue">▶ Continua</button></div>`;
  }
  const seg = (name: string, opts: [string, string][], cur: string) =>
    `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${v === cur ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const diffs = Object.entries(d.ai.difficulty).map(([k, v]) => [k, v.name] as [string, string]);
  ov.innerHTML = `<div class="title">
    <div class="frame">
      ${COMPASS}
      <h1>King</h1>
      <div class="subtitle">Regni di pergamena</div>
      ${RIDGE}
      <div class="cols">
        <div class="col">
          ${saveCard}
          <div class="card"><h3>Nuova partita</h3>
            <label>Difficoltà</label>${seg('diff', diffs, 'normal')}
            <label>Regni rivali</label>${seg('ai', [['2', '2'], ['3', '3'], ['4', '4']], String(d.balance.scenario.aiNations))}
            <label>Seme della mappa</label>
            <div class="seedrow"><input data-t="seed" inputmode="numeric" placeholder="casuale" /><button type="button" data-t="dice" title="Seme casuale">🎲</button></div>
            <button class="big ${save ? '' : 'primary'}" data-t="new">✦ Inizia la conquista</button>
          </div>
        </div>
        <div class="col how">
          <h3>Come si gioca</h3>
          <p><b>Territorio.</b> Parti con dieci insediamenti. Fonda accampamenti nelle terre libere e potenziali: il regno si allarga come un'unica regione.</p>
          <p><b>Popolazione.</b> È il carburante degli eserciti: reclutare toglie braccia alla produzione.</p>
          <p><b>Morale.</b> Decide battaglie e assedi: chi lo perde rompe la linea e fugge.</p>
          <p class="sub">Trascina un esercito verso la meta per muovere, attaccare o assediare. Il tempo non si ferma mai.</p>
        </div>
      </div>
    </div>
  </div>`;
  ov.classList.add('titlemode');
  ov.classList.remove('hidden');
  ov.querySelectorAll<HTMLElement>('.seg').forEach((g) => g.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button'); if (!b) return;
    g.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  }));
  const segVal = (name: string) => (ov.querySelector(`[data-seg="${name}"] button.on`) as HTMLElement).dataset.v!;
  ov.querySelector('[data-t=dice]')!.addEventListener('click', () => { (ov.querySelector('[data-t=seed]') as HTMLInputElement).value = String(Math.floor(Math.random() * 1e6)); });
  ov.querySelector('[data-t=continue]')?.addEventListener('click', () => {
    ov.classList.add('hidden');
    try { launch(fromSave(save!, dataWithOverrides())); } catch { void clearSave(); showTitle(); }
  });
  ov.querySelector('[data-t=new]')!.addEventListener('click', async () => {
    const seedRaw = (ov.querySelector('[data-t=seed]') as HTMLInputElement).value.trim();
    const seed = seedRaw ? Number(seedRaw.replace(/\D/g, '')) || 1 : Math.floor(Math.random() * 1e9);
    const difficulty = segVal('diff') as Difficulty;
    const aiNations = Number(segVal('ai'));
    ov.innerHTML = `<div class="title"><div class="frame loading">${COMPASS}<h1>King</h1><div class="subtitle">I cartografi disegnano la mappa…</div>${RIDGE}</div></div>`;
    await new Promise((r) => setTimeout(r, 40));
    await clearSave();
    const world = createWorld({ seed, data: dataWithOverrides(), difficulty, aiNations });
    launch(world);
    ov.classList.add('hidden');
  });
}

showTitle();
