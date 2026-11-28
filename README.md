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
npm test           # Vitest, 61 test (~35 s; il test "full game" gioca una partita intera IA contro IA)
npm run typecheck
```

| Test obbligatorio | File |
|---|---|
| I percorsi non attraversano le montagne, l'influenza non le oltrepassa | `tests/map.test.ts` |
| Un accampamento non cambia il confine, un villaggio sì (con crescita animata) | `tests/borders.test.ts` |
| Una città nemica ferma l'espansione del confine | `tests/borders.test.ts` |
| Unire e dividere conservano i soldati | `tests/armies.test.ts` |
| La rotta porta al rifugio giusto (≥ 25 celle, blocco 30 s, +50% velocità) | `tests/combat.test.ts` |
| Battaglia 2:1: vittoria in 10–40 s (richiesta successiva; in origine 30–90 s), perdite < 20%, il perdente rompe la linea senza essere annientato | `tests/combat.test.ts` |
| Durate di assedio (villaggio ~13 s, città ~33 s, castello ~80 s con 1000 soldati; guarnigione di 500 ≈ ×3), perdite degli assedianti | `tests/siege.test.ts` |
| Assimilare e distruggere producono lo stato corretto | `tests/siege.test.ts` |
| Stesso seed + stessi comandi = stesso risultato (anche dopo salvataggio/ripresa e replay del log) | `tests/determinism.test.ts` |
| Partita completa contro 3 IA fino a vittoria o sconfitta, senza errori | `tests/fullgame.test.ts` |

In più: economia, governi da dati, leva, mantenimento, fondazione, città/castello definitivo, posture, cibo, fame, fianchi, inseguimento, accerchiamento, perdita della capitale.

## Architettura

Vedi `docs/ARCHITECTURE.md`. In breve:

- `src/sim/` logica pura senza DOM (gira anche in Node: i test la usano così). RNG con seed nello stato, nessun `Math.random`.
- `src/commands/` comandi serializzabili; lo stato cambia solo tramite comandi + il tick deterministico a 10 Hz. I comandi del giocatore sono registrati in `commandLog` (replay).
- `src/render/` Canvas 2D (mappa a tasselli in stile inchiostro e acquerello, simboli disegnati nello stesso stile, confini aggiornati solo quando cambia `influenceVersion`), `src/ui/` DOM sovrapposto. Nessuna logica di gioco.
- `src/data/` tutti i numeri di gioco in JSON: `balance.json`, `biomes.json`, `governments.json`, `settlementTypes.json`, `generals.json`, `ai.json`.
- `src/platform/` loop a tick fisso con recupero del tempo in background (max 10 min) e salvataggio IndexedDB ogni 30 s (stato + log comandi + griglia di proprietà).

Prestazioni: la mappa è dipinta a tasselli (512 unità, 1,25 px/unità, cache LRU di 48 tasselli) più una panoramica a bassa risoluzione per lo zoom lontano e la minimappa; i confini sono cotti nei tasselli e ridisegnati a poco a poco quando cambia l'influenza. Nessun canvas supera il limite di area di iOS. Misurato in Chromium headless (rendering software, viewport iPad Pro 11"): nuova partita ~1 s, frame mediano durante lo scorrimento 16,8 ms (60 fps).

## Scelte prese sui punti ambigui

Tutte modificabili nei file in `src/data/`.

**Mappa e confini**
1. Mappa 6000×4000 (molto più grande dei 2400×1600 originali, su richiesta), celle da 8 (750×500). Catene principali 3 verticali + 2 orizzontali; il disegno è a tasselli (vedi Prestazioni). I biomi usano rumore con *domain warping* per forme organiche; il disegno sfuma i colori fra un bioma e l'altro (`map.biomeBlend`). Catene principali (2 verticali + 1 orizzontale) che dividono la mappa in zone; le capitali sono messe in zone diverse *prima* di scavare i valichi (quindi separate da montagne), poi ogni catena riceve valichi stretti (~3 celle) ogni 300–480 unità. Una flood fill finale riempie le sacche minuscole e scava un corridoio verso le sacche grandi: tutta la mappa è connessa (verificato nei test).
2. Raggi d'influenza ampliati: villaggio 22 celle, città 36, castello 26 (in origine 10/18/12). **Il regno cresce come un'unica regione**: dopo il calcolo dell'influenza ogni territorio viene «chiuso» (dilatazione e poi erosione di 16 celle, `influence.closingCells`), così le terre libere fra i propri insediamenti diventano proprie; il riempimento si ferma ai confini altrui e non passa le montagne. Influenza = forza del tipo × (1 − distanza di cammino / raggio). Forze: villaggio 1,0, città 1,6, castello 1,3. Per nazione si prende il **massimo** fra i suoi insediamenti (`influence.combine`, alternativa `"sum"`). Soglia minima 0,05; a parità resta il proprietario precedente.
3. La crescita animata (10 s, ricalcolo a passi di 1 s) si applica a ogni aumento di raggio: accampamento → villaggio, villaggio → città/castello. Il ricalcolo avviene solo su eventi (cambio proprietario/tipo/livello e passi dell'animazione).
4. Un accampamento si può fondare ovunque sia percorribile, nel proprio territorio o in zona senza proprietario, ad almeno 24 celle da altri insediamenti. Il costo si paga all'inizio dei 20 s. Fondare entro quella distanza da una rovina spenta la riprende.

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
16. Battaglie rapide (richiesta successiva): un round al secondo, perdite 2,5% × quota nemica. Morale per round: −(1,0 × % perdite + 8 × svantaggio di quota oltre 0,5 + 0,6) + 2 × vantaggio oltre 0,5. Risultato: 2:1 → ~15 s (il vincitore perde ~10%), forze pari → ~33 s, 3:1 → ~13 s. La rotta blocca gli ordini per 15 s.
17. Se entrambi scendono a 20 nello stesso round, rompe chi ha meno morale; a parità rompono entrambi.
18. Rinforzi: gli eserciti alleati fermi, in marcia o che fondano entro 20 celle si dirigono alla battaglia; chi assedia o è in guarnigione no.
19. Inseguimento: le perdite (3–8%, dimezzate dal Maestro della ritirata) sono applicate alla rotta; il vincitore segue per 6 s.
20. "Circondato": nemici entro 6 celle con varco angolare massimo ≤ 120°. Il rifugio di rotta esclude gli insediamenti sotto assedio (poi fallback al più vicino, poi fuga di 30 celle).
21. Generale perso in rotta: 20%, metà catturato e metà ucciso. Livelli a 0/2/5/9/14 punti (1 per vittoria o assedio riuscito).

**Assedio**
22. Assedi rapidi (richiesta successiva): `k = 0,02`, quindi 1000 soldati Q=1 → villaggio ~10 s, città ~25 s, castello ~60 s (il rapporto fra i tipi resta quello della formula D). La forza della guarnigione in D non include il ×1,25.
23. Con la soglia `50 × D`, 1000 soldati Q=1 **non possono** assediare un castello difeso da 500 (D = 24, serve forza ≥ 1200): il test del raddoppio sul castello usa 1250 soldati (il rapporto ×2 non dipende dalla forza).
24. Assalto: barra ×2; il round d'assedio dura 1 s, con 1% di perdite a round.
25. Ogni insediamento ha scorte d'assedio in secondi (accampamento 8, villaggio 15, città 25, castello 40): sotto assedio calano di 1/s; a zero la difesa scende fino al 30% e il morale della guarnigione −1,5/s. A morale 20 la guarnigione rompe e fugge. L'assediante si avvicina a 5 celle; un solo paese per volta può assediare un insediamento; senza forza sufficiente la barra scende di 3/s.
26. Durante la scelta (30 s) l'insediamento non produce e non accetta rifugi. Anche l'assimilazione dà un bottino (base del tipo × scorte); distruggere dà 2,5×. Gli accampamenti conquistati spariscono, senza bottino.

**IA, scenario, vittoria**
27. Si parte con **10 insediamenti**: capitale + 3 città + 6 villaggi, distanziati di almeno 240 unità fra 230 e 760 unità dalla capitale (le IA con 8–10). 25–40 insediamenti tribali in gruppi di 2–4. Ogni nazione maggiore parte con 600 soldati e 400 di ogni risorsa; il mantenimento cresce solo oltre il decimo insediamento; le tribù con 120 soldati in guarnigione per insediamento e governo tribale. Capitale di una tribù = il suo primo villaggio.
28. **Una nazione che perde tutti i villaggi, le città e i castelli scompare insieme ai suoi eserciti** (su richiesta; il documento originale aspettava anche la fine degli eserciti). Per il giocatore questo è la sconfitta. Vittoria per capitali: ogni altra nazione maggiore è eliminata oppure la sua capitale *originale* è tua (assimilata) o è stata distrutta da te. Le tribù non contano per questa condizione, ma la loro popolazione conta per il 60%. Se una nazione IA vince, il giocatore perde.
29. Difficoltà: intervallo decisionale (facile 4–5 s, normale 3–4 s, difficile 2–3 s) e aggressività (soglia di vittoria minima mai sotto il 45%). L'IA usa gli stessi comandi del giocatore (`issue` + `validateCommand`), senza bonus.
30. Durata: con battaglie e assedi rapidi una partita IA contro IA dura ~1–2 ore di gioco. L'IA recluta a blocchi (quando il pool supera il 60% del tetto) e riunisce gli eserciti fermi prima di attaccare. Velocità degli eserciti 18 u/s: la mappa (6000 unità) si attraversa in ~5,5 min.

**Aggiornamento: regno, percorsi, laghi**
31. Forma del regno: la «chiusura» usa distanze quasi circolari (ottili per la dilatazione attraverso le terre libere, chamfer per l'erosione), quindi niente più bordi rettangolari. In più, ogni sacca di terra libera che confina solo con te (laghi, montagne e bordo mappa sono neutri), è grande al massimo `influence.holeMaxCells` celle e ha almeno il 60% del perimetro sul tuo territorio diventa tua.
32. Il regno cresce col tempo: il raggio d'influenza di ogni insediamento va dal 70% al 100% del raggio del tipo in base alla popolazione, a scatti del 10% (`influence.populationRadiusMin`, `populationSteps`); il ricalcolo avviene solo quando un insediamento supera uno scatto.
33. Percorsi: l'A* penalizza le celle entro 6 celle da qualsiasi insediamento che non sia la partenza o la meta (`army.avoidSettlementCells`, `avoidPenaltyPerCell`), e il raddrizzamento del percorso non taglia attraverso quelle zone: gli eserciti girano attorno alle città invece di attraversarle.
34. Laghi: 8 laghi organici (forma ellittica deformata dal rumore, contorni smussati), invalicabili per eserciti e influenza, lontani dai valichi; alcuni fiumi nascono dalle loro rive.
36. Collegamenti del regno: due insediamenti della stessa nazione entro (raggio A + raggio B + 50 celle) sono uniti da una fascia di terra che si assottiglia dall'uno all'altro (70% dei raggi), e tre insediamenti collegati fra loro riempiono il triangolo in mezzo; i bordi ondulano col rumore. Un collegamento salta se la linea fra i due attraversa terra altrui o è bloccata per più del 25% da montagne o laghi (`influence.linkGapCells`, `linkWidth`, `linkMaxBlocked`, `linkWobble`).
37. Scontri: due eserciti nemici che arrivano a contatto combattono **sempre**, qualunque sia la postura o la meta (attacca chi andava verso l'altro, poi l'aggressivo, poi chi era in marcia). La postura «Evita» resta utile perché si ritira prima del contatto.
38. Leva: si recluta nella capitale **e in ogni città o castello** (`army.recruitTypes`); ogni insediamento ha la sua coda di leva e l'esercito compare lì. Un insediamento assediato non recluta; se cade, la leva in corso è persa.
39. Assedi più duri: `k = 0,015` (vuoti: villaggio ~13 s, città ~33 s, castello ~80 s con 1000 soldati); la guarnigione pesa il doppio (`garrisonForceDivisor = 250`, 500 difensori ≈ tempo ×3). Ogni round gli assedianti perdono `blockadeLossPerRound` (0,15%) o `assaultLossPerRound` (0,6%) × (1 + 2 × forza guarnigione / forza assediante, max ×5) × √(difesa del tipo / 5).
40. Quando un insediamento cade, **tutti i soldati della guarnigione muoiono**. In un insediamento assediato **non si entra** (rifugio, rotta e unione sono rifiutati): l'unico aiuto è attaccare gli assedianti — trascinando un esercito sulla propria città assediata parte l'attacco all'assediante più vicino. Le sortite dalla guarnigione restano possibili.
41. Mappa 7800×5200 (celle 975×650); raggi villaggio 28 / città 46 / castello 32 celle, distanza minima 30 celle, collegamenti fino a raggi + 62 celle; 35–55 insediamenti tribali; velocità 24 u/s (traversata ~5,4 min).
42. Territorio: nel proprio regno gli eserciti vanno ×1,25 e il morale sale lentamente (+0,06/s fino a 90); in un regno altrui vanno ×0,85 e il morale cala (−0,05/s fino a 35). Conviene attaccare le città di confine (`army.ownTerritory*`, `foreignTerritory*`).
43. IA: preferisce bersagli vicini al proprio confine, penalizza le marce in terra altrui, scarta gli assedi con perdite previste oltre il 45%, manda eserciti a rompere gli assedi delle proprie città (`ai.heuristics`).
44. Ogni battaglia lascia un segno sulla mappa (terra calpestata, spade incrociate, croci per le battaglie grandi), salvato con la partita (ultimi 160). Attorno agli insediamenti ci sono campi coltivati e strade tratteggiate collegano le città vicine della stessa nazione; simboli e scritte si ridimensionano con lo zoom come il resto della mappa; rosa dei venti e scala disegnate sulla pergamena.
45. Prestazioni: percorso diretto senza A* quando la meta è vicina e in vista, ricalcolo dei percorsi verso bersagli in movimento al massimo ogni 1,5 s, euristica A* pesata 1,2; tick normale ~1,4 ms, tick con ricalcolo dei confini ~50 ms.
46. Perdite d'assedio secondo la sproporzione: per round gli assedianti perdono base × √(difesa/5) × (0,3 + 3 × forza guarnigione / forza assediante), max ×6 — un attacco schiacciante contro pochi difensori perde pochissimo, uno debole contro una guarnigione forte si dissangua. Anche la guarnigione perde uomini: 0,1% × (forza assediante / forza guarnigione), max ×4, ×3 in assalto.
47. I campi di battaglia restano segnati col sangue: macchie rosso scuro irregolari e schizzi, più numerose e larghe quanti più soldati sono caduti.
35. Fluidità: pulsante ⚑ «prossimo esercito» (prima quelli fermi), voli di camera morbidi (corona, notifiche, prossimo esercito), indicatore «Dominio» con la quota di popolazione verso il 60% e le capitali rivali conquistate, nomi dei regni sulla mappa quando si allontana lo zoom.

## Guida al bilanciamento

| Vuoi cambiare… | Parametri | Test che lo controlla |
|---|---|---|
| Durata delle battaglie | `combat.moraleLossPerLossPct`, `moraleLossPerDisadvantage`, `moraleLossPerRound`, `lossRate` | `combat.test.ts` (2:1 in 30–90 s, perdite < 20%) |
| Durata degli assedi | `siege.k`, `garrisonForceDivisor`, `minForcePerDefense`, `assaultMultiplier` | `siege.test.ts` |
| Ritmo dell'economia | `biomes.levels`, `settlementTypes.*.productionFactor`, `economy.popProductionMin` | `economy.test.ts` |
| Dimensione degli eserciti | `governments.*.recruitFraction`, `economy.poolCapMultiplier`, `poolRefillPerMinute`, crescita in `biomes.growthPerMinute` | `economy.test.ts` |
| Freno all'espansione | `economy.upkeepPerExtraSettlement`, `upkeepFreeSettlements`, `settlement.foundCost`, `minSpacingCells` | `fullgame.test.ts` |
| Logistica | `army.supplyMaxSeconds`, `supplyRefillPerSecond`, `supplyFoodCostPerSoldierSecond` | `armies.test.ts` |
| Velocità della partita | `army.speed` (traversata ≈ 6000 / 18 ≈ 5,5 min), `time.debugSpeed` | `armies.test.ts` |
| Aggressività dell'IA | `ai.personalities.*`, `ai.difficulty.*`, `capitalTargetMult` | `fullgame.test.ts` |

Per aggiungere un governo basta una voce in `governments.json` (verificato da un test che ne aggiunge uno al volo). Lo stesso vale per i tratti dei generali in `generals.json`.

## Comandi di gioco

- **Trascina** un tuo esercito verso la meta (oppure toccalo e poi tocca la meta): la freccia dice cosa succederà — muovere, attaccare un esercito, assediare un insediamento nemico, rifugiarsi in un tuo insediamento, unirsi a un tuo esercito — e il tempo di arrivo.
- **Trascina** per spostare la mappa, **pizzica** o **rotella** per lo zoom, tocca la **minimappa** per saltare.
- Pannello dell'esercito: Fonda (qui o alla meta del movimento in corso), Rifugio, Ritirati, Postura (tocca per cambiare). In «Altro»: Dividi, Unisci a…, Coda ordini (su desktop anche Maiusc+clic), modo d'assedio, Generale.
- Tocca la capitale per reclutare e cambiare governo.
