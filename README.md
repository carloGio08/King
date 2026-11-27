# KING — Regni di pergamena

Gioco strategico in tempo reale per browser (iPad, telefono, desktop). Guidi una nazione di insediamenti ed eserciti su una mappa con montagne invalicabili. Tre cose da gestire: **territorio**, **popolazione**, **morale**. Non esiste pausa.

## Avvio

```bash
npm install
npm run dev        # http://localhost:5173 (anche da iPad sulla stessa rete: vite --host)
npm run build      # typecheck + build statica in dist/
npm run preview
```

Parametro di debug: `?debugSpeed=4` accelera il tempo (equivale a `balance.time.debugSpeed`). Non c'è nessun pulsante di pausa.

## Test

```bash
npm test           # Vitest, 48 test (~35 s; il test "full game" gioca una partita intera IA contro IA)
npm run typecheck
```

| Test obbligatorio | File |
|---|---|
| I percorsi non attraversano le montagne, l'influenza non le oltrepassa | `tests/map.test.ts` |
| Un accampamento non cambia il confine, un villaggio sì (con crescita animata) | `tests/borders.test.ts` |
| Una città nemica ferma l'espansione del confine | `tests/borders.test.ts` |
| Unire e dividere conservano i soldati | `tests/armies.test.ts` |
| La rotta porta al rifugio giusto (≥ 25 celle, blocco 30 s, +50% velocità) | `tests/combat.test.ts` |
| Battaglia 2:1: vittoria in 30–90 s, perdite < 20%, il perdente rompe la linea senza essere annientato | `tests/combat.test.ts` |
| Durate di assedio (villaggio ~2 min, città ~5, castello ~12; guarnigione di 500 ≈ ×2) | `tests/siege.test.ts` |
| Assimilare e distruggere producono lo stato corretto | `tests/siege.test.ts` |
| Stesso seed + stessi comandi = stesso risultato (anche dopo salvataggio/ripresa e replay del log) | `tests/determinism.test.ts` |
| Partita completa contro 3 IA fino a vittoria o sconfitta, senza errori | `tests/fullgame.test.ts` |

In più: economia, governi da dati, leva, mantenimento, fondazione, città/castello definitivo, posture, cibo, fame, fianchi, inseguimento, accerchiamento, perdita della capitale.

## Architettura

Vedi `docs/ARCHITECTURE.md`. In breve:

- `src/sim/` logica pura senza DOM (gira anche in Node: i test la usano così). RNG con seed nello stato, nessun `Math.random`.
- `src/commands/` comandi serializzabili; lo stato cambia solo tramite comandi + il tick deterministico a 10 Hz. I comandi del giocatore sono registrati in `commandLog` (replay).
- `src/render/` Canvas 2D (mappa pre-renderizzata, confini ricomposti solo quando cambia `influenceVersion`), `src/ui/` DOM sovrapposto. Nessuna logica di gioco.
- `src/data/` tutti i numeri di gioco in JSON: `balance.json`, `biomes.json`, `governments.json`, `settlementTypes.json`, `generals.json`, `ai.json`.
- `src/platform/` loop a tick fisso con recupero del tempo in background (max 10 min) e salvataggio IndexedDB ogni 30 s (stato + log comandi + griglia di proprietà).

Prestazioni misurate (Chromium headless, rendering software, viewport iPad Pro 11" a DPR 2, 80 insediamenti e 44 eserciti): frame mediano 16,7 ms (60 fps), disegno 4,9 ms, tick di simulazione 1,4 ms.

## Scelte prese sui punti ambigui

Tutte modificabili nei file in `src/data/`.

**Mappa e confini**
1. Mappa 2400×1600, celle da 8 (300×200). Catene principali (2 verticali + 1 orizzontale) che dividono la mappa in zone; le capitali sono messe in zone diverse *prima* di scavare i valichi (quindi separate da montagne), poi ogni catena riceve valichi stretti (~3 celle) ogni 220–360 unità. Una flood fill finale riempie le sacche minuscole e scava un corridoio verso le sacche grandi: tutta la mappa è connessa (verificato nei test).
2. Influenza = forza del tipo × (1 − distanza di cammino / raggio). Forze: villaggio 1,0, città 1,6, castello 1,3. Per nazione si prende il **massimo** fra i suoi insediamenti (`influence.combine`, alternativa `"sum"`). Soglia minima 0,05; a parità resta il proprietario precedente.
3. La crescita animata (10 s, ricalcolo a passi di 1 s) si applica a ogni aumento di raggio: accampamento → villaggio, villaggio → città/castello. Il ricalcolo avviene solo su eventi (cambio proprietario/tipo/livello e passi dell'animazione).
4. Un accampamento si può fondare ovunque sia percorribile, nel proprio territorio o in zona senza proprietario, ad almeno 10 celle da altri insediamenti. Il costo si paga all'inizio dei 20 s. Fondare entro quella distanza da una rovina spenta la riprende.

**Economia e popolazione**
5. "Reclutare toglie popolazione alla produzione": la produzione è moltiplicata per `0,5 + 0,5 × pop/popMax` (`economy.popProductionMin`).
6. Pool reclutabile: è una scorta con tetto = Σ popolazione × frazione del governo; si ricarica del 25% del tetto al minuto. Reclutare N soldati toglie N persone dagli insediamenti (in proporzione), che poi ricrescono in modo logistico.
7. Crescita logistica: tassi alta/media/bassa = 0,15/0,10/0,06 al minuto, con un "seme" di 10 abitanti per ripartire da zero; ×0,2 se il cibo nazionale è a zero.
8. Mantenimento: 0,03 oro e 0,04 cibo per soldato al minuto × governo × (1 + 3% per ogni insediamento oltre il terzo). Le risorse non scendono sotto zero.
9. Il tempo di leva per governo non è nella tabella: aggiunto `levyTime` (monarchia 1, militare 0,75, mercantile 1,25, teocrazia 1, tribale 0,9). "Leva dimezzata" dopo la perdita della capitale = frazione reclutabile ×0,5 per 3 minuti. Se non c'è una città, diventa capitale il villaggio o castello più popoloso.
10. "Morale base" del governo e il tratto Stratega moltiplicano il fattore morale nella qualità Q.

**Eserciti**
11. Le scorte sono unità di cibo (soldato·secondo): così unire somma le scorte e dividere ne dà una quota proporzionale. Autonomia massima 600 s (10 min, per coprire marce di 4–5 min e assedi). Nel proprio territorio e nei rifugi si ricaricano a 6 s/s al costo di 0,0005 cibo nazionale per soldato·secondo. A zero: −0,3 morale/s e diserzione 0,2%/s.
12. Dividere: il nuovo esercito eredita gli stessi contatori di esperienza (la quota proporzionale è implicita: l'esperienza è per soldato). Unire oltre 5000 soldati è rifiutato; un rinforzo che supererebbe 5000 si unisce solo in parte.
13. Postura aggressiva: intercetta i nemici nel raggio d'azione quando è ferma o con un semplice ordine di movimento (riprende gli altri ordini dopo). Evita: se nel raggio c'è un nemico più forte si ritira verso il rifugio più vicino.
14. Il comando **Ritirati** fuori battaglia porta al rifugio più vicino; in battaglia è un ritiro volontario: conta come sconfitta e il nemico aggressivo può inseguire.

**Combattimento**
15. Il bonus difesa ×1,25 va a chi viene attaccato (non a chi inizia) se è entro 3 celle da un proprio insediamento, e alla guarnigione che fa una sortita.
16. Morale per round: −(0,9 × % perdite + 6 × svantaggio di quota oltre 0,5 + 0,3) + 2 × vantaggio di quota oltre 0,5. Con questi valori: 2:1 → ~42 s, il vincitore perde ~11%; forze pari → ~100 s.
17. Se entrambi scendono a 20 nello stesso round, rompe chi ha meno morale; a parità rompono entrambi.
18. Rinforzi: gli eserciti alleati fermi, in marcia o che fondano entro 20 celle si dirigono alla battaglia; chi assedia o è in guarnigione no.
19. Inseguimento: le perdite (3–8%, dimezzate dal Maestro della ritirata) sono applicate alla rotta; il vincitore segue per 6 s.
20. "Circondato": nemici entro 6 celle con varco angolare massimo ≤ 120°. Il rifugio di rotta esclude gli insediamenti sotto assedio (poi fallback al più vicino, poi fuga di 30 celle).
21. Generale perso in rotta: 20%, metà catturato e metà ucciso. Livelli a 0/2/5/9/14 punti (1 per vittoria o assedio riuscito).

**Assedio**
22. La forza della guarnigione in D non include il ×1,25 (la difesa è già nel valore base). `k = 1/600`: 1000 soldati Q=1 → villaggio 120 s, città 300 s, castello 720 s.
23. Con la soglia `50 × D`, 1000 soldati Q=1 **non possono** assediare un castello difeso da 500 (D = 24, serve forza ≥ 1200): il test del raddoppio sul castello usa 1250 soldati (il rapporto ×2 non dipende dalla forza).
24. Assalto: barra ×2; il "round" d'assedio dura 5 s (`siege.roundSeconds`), con 1% di perdite a round.
25. Ogni insediamento ha scorte d'assedio in secondi (accampamento 60, villaggio 180, città 300, castello 480): sotto assedio calano di 1/s; a zero la difesa scende fino al 30% e il morale della guarnigione −0,15/s. A morale 20 la guarnigione rompe e fugge. L'assediante si avvicina a 5 celle; un solo paese per volta può assediare un insediamento; senza forza sufficiente la barra scende di 0,25/s.
26. Durante la scelta (30 s) l'insediamento non produce e non accetta rifugi. Anche l'assimilazione dà un bottino (base del tipo × scorte); distruggere dà 2,5×. Gli accampamenti conquistati spariscono, senza bottino.

**IA, scenario, vittoria**
27. Ogni nazione maggiore parte con 400 soldati, 300 di ogni risorsa; le tribù con 120 soldati in guarnigione per insediamento e governo tribale. Capitale di una tribù = il suo primo villaggio.
28. Vittoria per capitali: ogni altra nazione maggiore è eliminata oppure la sua capitale *originale* è tua (assimilata) o è stata distrutta da te. Le tribù non contano per questa condizione, ma la loro popolazione conta per il 60%. Se una nazione IA vince, il giocatore perde.
29. Difficoltà: intervallo decisionale (facile 4–5 s, normale 3–4 s, difficile 2–3 s) e aggressività (soglia di vittoria minima mai sotto il 45%). L'IA usa gli stessi comandi del giocatore (`issue` + `validateCommand`), senza bonus.
30. Durata: con i ritmi di produzione fissati dal documento (12/8/4 al minuto) una partita IA contro IA dura ~3–4 ore di gioco.

## Guida al bilanciamento

| Vuoi cambiare… | Parametri | Test che lo controlla |
|---|---|---|
| Durata delle battaglie | `combat.moraleLossPerLossPct`, `moraleLossPerDisadvantage`, `moraleLossPerRound`, `lossRate` | `combat.test.ts` (2:1 in 30–90 s, perdite < 20%) |
| Durata degli assedi | `siege.k`, `garrisonForceDivisor`, `minForcePerDefense`, `assaultMultiplier` | `siege.test.ts` |
| Ritmo dell'economia | `biomes.levels`, `settlementTypes.*.productionFactor`, `economy.popProductionMin` | `economy.test.ts` |
| Dimensione degli eserciti | `governments.*.recruitFraction`, `economy.poolCapMultiplier`, `poolRefillPerMinute`, crescita in `biomes.growthPerMinute` | `economy.test.ts` |
| Freno all'espansione | `economy.upkeepPerExtraSettlement`, `upkeepFreeSettlements`, `settlement.foundCost`, `minSpacingCells` | `fullgame.test.ts` |
| Logistica | `army.supplyMaxSeconds`, `supplyRefillPerSecond`, `supplyFoodCostPerSoldierSecond` | `armies.test.ts` |
| Velocità della partita | `army.speed` (traversata ≈ 2400 / 9 ≈ 4,5 min), `time.debugSpeed` | `armies.test.ts` |
| Aggressività dell'IA | `ai.personalities.*`, `ai.difficulty.*`, `capitalTargetMult` | `fullgame.test.ts` |

Per aggiungere un governo basta una voce in `governments.json` (verificato da un test che ne aggiunge uno al volo). Lo stesso vale per i tratti dei generali in `generals.json`.

## Comandi di gioco

- **Tocca** un esercito per selezionarlo, poi tocca la mappa per muoverlo; un nemico per attaccarlo; un insediamento nemico per assediarlo; un tuo insediamento per rifugiarti. La linea tratteggiata mostra percorso e tempo di arrivo.
- **Trascina** per spostare la mappa, **pizzica** o **rotella** per lo zoom, tocca la **minimappa** per saltare.
- Pulsanti del pannello: Muovi, Fonda, Rifugiati, Assedia (Blocco/Assalto), Ritirati, Unisci, Dividi (cursore), Postura, Coda ordini (waypoint; su desktop anche Maiusc+clic), Nomina generale (nella capitale).
- Tocca la capitale per reclutare e cambiare governo.
