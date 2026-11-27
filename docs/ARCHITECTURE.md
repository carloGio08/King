# Piano di architettura (≤ 1 pagina)

## Moduli
- **src/data/** — JSON: `balance.json` (tutti i numeri), `biomes.json`, `governments.json`, `settlementTypes.json`, `generals.json`, `ai.json`. Caricati e tipizzati da `sim/data.ts`. Nessun numero di gioco nel codice.
- **src/sim/** — logica pura, senza DOM, eseguibile in Node/server.
  - `rng.ts` (mulberry32, stato numerico nel GameState), `noise.ts` (value noise con seed)
  - `grid.ts` (griglia 300×200 celle da 8 u: passabile, bioma, vicinanza fiume), `mapgen.ts` (biomi, catene con valichi, flood fill di connettività, fiumi, siti, scenario)
  - `pathfinding.ts` (A* octile + string-pulling con line-of-sight), `influence.ts` (Dijkstra limitato per insediamento → proprietà celle, animazione crescita), `contours.ts` (marching squares + Chaikin: geometria pura, usata dal render)
  - `economy.ts`, `settlements.ts`, `quality.ts`, `armies.ts`, `combat.ts`, `siege.ts`, `ai.ts`, `victory.ts`
  - `world.ts`: `createWorld(options)`, `step(world)` a tick fisso 10 Hz; `hashState()`.
- **src/commands/** — unione discriminata `Command` serializzabile + `applyCommand(world, cmd)` (validazione). Giocatore e IA usano solo `issue(world, cmd)`; i comandi del giocatore sono registrati in `commandLog` per replay.
- **src/render/** — Canvas 2D: mappa pre-renderizzata su canvas offscreen (pergamena, schizzi), confini come `Path2D` ricalcolati solo a cambio di `influenceVersion`, icone, eserciti, battaglie, assedi, minimappa. Solo lettura dello stato.
- **src/ui/** — DOM sovrapposto: barra risorse, pannello selezione, finestre (esito assedio, governo), notifiche, tutorial, input touch/mouse (pan, pinch, rotella, tap). Produce solo comandi.
- **src/platform/** — loop (accumulatore a tick fisso, recupero tempo in background), salvataggio IndexedDB.
- **tests/** — Vitest.

## Strutture dati
- `World = { data, map (statico, rigenerabile dal seed), state (serializzabile), cache (derivato: proprietà celle, campi d'influenza, contorni), events (transitori, per le notifiche) }`.
- `GameState = { seed, tick, rng, nextId, nations[], settlements[], armies[], battles[], sieges[], commandQueue[], influenceVersion, outcome, options }`. Tutto JSON puro, ordinato per id → determinismo.
- `Army = { id, nation, x, y, soldiers, morale, supplies (unità cibo = soldato·secondo), victories, defeats, sieges, general, posture, orders[] (coda waypoint), path, status, … }`.
- `Settlement = { id, x, y, biome, nearRiver, type, owner, population, foodStore, upgrade, assimilation, burningUntil, influenceAnim, pendingOutcome, … }`.

## Ordine di lavoro (milestone)
1. Mondo + camera → 2. Insediamenti/confini + test → 3. Economia/governi/leva → 4. Eserciti → 5. Combattimento/generali → 6. Rifugio/assedio → 7. IA, vittoria, salvataggio → 8. Tutorial, notifiche, bilanciamento, README.
Ogni milestone: `npm test`, `tsc`, prova nel browser headless (Playwright) con screenshot, commit.

## Ordine di un tick (0,1 s)
comandi in coda → IA (pianifica comandi, applicati al tick seguente) → timer (fondazioni, potenziamenti, leva, governo, capitale, rovine) → economia → movimento → posture/ingaggi → battaglie (round ogni 2 s) e rinforzi → assedi → cibo/morale → influenza se sporca → vittoria.
