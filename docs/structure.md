# Struttura del pezzo

Una traccia che non suona: le **sezioni** del pezzo (Intro, A, B…) con gli accordi e le annotazioni
di ogni battuta. Serve a chi suona, per seguire la forma, e all'assistente AI, che la legge prima di
comporre batteria, basso, pianoforte e tromba. Non entra nel mix, nell'export né nella durata del montaggio.

Codice: modello in `core/montage/montage.model.ts`, operazioni pure in `core/montage/chart.ts`, testo
in `core/montage/chart-text.ts`, `core/chart.service.ts` (sezioni nuove e griglia), pannello in
`features/chart-editor/`, disegno in `TrackLaneComponent.drawSection`.

## Modello

Traccia con `kind: 'chart'` (`isChartTrack`): una sola per montaggio (nasce come prima, poi si sposta come le altre), senza volume,
pan, effetti, mute, solo né ingresso. Le sue clip sono `ChartClip`, una per sezione:

| Campo | Significato |
|---|---|
| `kind` | `'chart'` |
| `name` | nome della sezione (può essere vuoto) |
| `start` | s timeline: l'inizio della prima battuta |
| `bpm`, `beatsPerBar`, `beatUnit?` | tempo e metro, come nelle clip MIDI (`beatUnit` 8: i battiti sono crome) |
| `bars` | numero intero di battute |
| `barStarts?` | tempo variabile: inizio di ogni battuta in secondi dall'inizio della sezione (il primo è 0); può proseguire oltre `bars`, così allungando la sezione, o aggiungendone una dopo, le battute seguono ancora l'audio. Con questo campo `bpm` è il tempo medio |
| `chords` | `{ beat, symbol }`: battito intero dall'inizio della sezione, in ordine |
| `notes?` | `{ bar, text }`: annotazione di una battuta |
| `key?` | tonalità della sezione per lo spartito, se non è quella del pezzo (`Bb`, `F#m`); non cambia gli accordi |
| `locked?` | come le altre clip |

Invarianti (`sanitizeChartClip`, anche alla lettura del file): una battuta è vuota o ha un accordo sul
suo primo battito, quindi ogni battuta basta a sé stessa e dividere o accorciare non perde accordi; un
cambio di metro è una sezione nuova; la lunghezza è `chartLength` (dalle battute, non salvata).

### Griglia

La griglia di una sezione è una **copia**, presa quando la sezione nasce e poi indipendente:

- prima sezione: dalla prima clip selezionata con tempo noto, altrimenti dalla prima del montaggio
  (`referenceGrid`; senza tempi noti 120 BPM, 4/4). Con una clip audio a tempo variabile si copiano
  gli inizi delle sue battute (`gridFromClip`);
- le altre: continuano quella della sezione che le precede (`gridAfter`).

Se poi il tempo o le battute della clip cambiano, o la sezione viene spostata lungo un tempo variabile,
*Prendi le battute da* nel pannello (o `gridFrom` in `set_chart`) la copia di nuovo, dalla battuta della
clip più vicina all'inizio della sezione.

## Testo degli accordi

`parseChart` / `formatChart`. Il testo decide il numero di battute.

| Scrittura | Significato |
|---|---|
| `\|` | separa le battute; anche la fine di una riga; `\|\|` vale una stanghetta, `\| \|` è una battuta vuota |
| `%` | ripete la battuta precedente (da solo nella battuta) |
| `Dm7 G7` | gli accordi si dividono la battuta in parti uguali (in 6/8: 3+3 crome) |
| `Dm7 / / G7` | per altre divisioni, un accordo o una `/` (prolunga) per ogni battito |
| `N.C.` | nessun accordo |
| `"testo"` | annotazione della battuta |

Una battuta i cui conti non tornano, un `%` senza niente prima o virgolette aperte sono segnalati e il testo
non si applica finché non sono corretti. Una sigla non riconosciuta (`isKnownChord`) è solo evidenziata.

## Interfaccia

- **Nuova**: `+` sotto le tracce > *Struttura*, oppure doppio clic in un punto vuoto della traccia: una
  sezione di 8 battute (meno se ne segue un'altra), con la prima lettera libera come nome, aperta nel pannello.
- **Sulla timeline**: nome in alto, stanghette con il numero della battuta in piccolo (contato nella sezione;
  se non c'è spazio uno ogni 2, 4, 8… battute: 1, 5, 9…), accordi al loro battito, `%` al centro delle battute
  ripetute, annotazioni sotto. Lungo il bordo basso, sotto le scritte, una tacca per ogni battito (nei metri
  composti, come 6/8, più alta all'inizio di ogni gruppo di tre crome); rimpicciolendo restano solo i gruppi,
  poi solo le stanghette. Con poco spazio una sigla si stringe, poi rimpicciolisce, poi è abbreviata con `…`:
  non sparisce mai senza un segno. La traccia ha altezza fissa, più bassa delle altre.
- **Gesti**: come le clip MIDI; divisione, trim, crop e intervalli eliminati tagliano sulle battute. Nel
  trascinamento l'inizio e la fine si agganciano ai bordi delle altre sezioni (entro 10 px), così una parte
  si attacca alla precedente; altrimenti si va da battuta a battuta della clip sottostante, o della più vicina
  oltre la sua fine (`ChartService.snapStart`), anche senza griglia visibile. L'audio silenziato non conta
  (`gridClips`). Alt per lo spostamento libero.
  Se la griglia non ha una stanghetta sullo 0 (la timeline comincia a metà di una sua battuta), anche
  lo 0 è un punto d'aggancio: altrimenti una sezione non potrebbe mai arrivare all'inizio.
- **Pannello** (`ChartEditorComponent`, doppio clic o *Scrivi gli accordi…*): al posto dell'editor delle
  note (uno chiude l'altro), segue la sezione selezionata. Il testo valido va sulla timeline a ogni pausa;
  una sessione di scrittura è un solo passo di annulla. Da lì anche nome, tonalità (vuota: quella del pezzo;
  si applica quando è riconosciuta), tempo e metro (dialogo delle clip MIDI) e griglia.

## Strumenti MCP

| Strumento | Uso |
|---|---|
| `get_chart` | le sezioni: testo e, per ogni accordo, battuta e battito (da 1), durata in battiti e secondi sulla timeline; sigle non riconosciute e sovrapposizioni |
| `set_chart` | crea (senza `clipId`) o cambia sezioni in un solo passo di annulla: `name`, `text`, `bars`, `start`, `gridFrom`, `key`, tempo e metro; `replace` riscrive tutta la struttura |

Spostare, dividere, duplicare, bloccare ed eliminare: gli strumenti delle clip. Di `set_track` vale solo
`name`. Collaudo: `npm run mcp:test:chart -- --instance <id>` (apre un montaggio nuovo e **scarta** quello
aperto in quell'istanza; `--instance web` per la versione web collegata).

## Sequenze

Una **sequenza** dice in che ordine suonare le sezioni, così ogni parte si scrive una volta sola. È una traccia
con `kind: 'route'` (`isRouteTrack`), senza clip né suono suo, in numero libero; `route` è l'elenco degli `id` delle
sezioni da suonare. Una sezione che non c'è più viene saltata.

Codice: `core/montage/route.ts` (funzioni pure), `core/route.service.ts` (modo di ascolto, sequenze distese nel
tempo), `features/route/` (binario e dialogo del percorso).

### Percorso nel tempo

`planRoute` distende il percorso in **passi** (una sezione suonata) e **tratti** (`RouteSpan`: pezzi di montaggio suonati
senza salti), con il tempo del percorso (`at`) e il **giro** (`row`): un giro nuovo comincia ogni volta che si torna
indietro, un salto in avanti resta sullo stesso.

- Due sezioni consecutive nel montaggio si suonano di seguito come nel montaggio, spazio tra loro compreso;
  prima di un salto vale la fine della sezione.
- Quello che precede la prima sezione (il quattro) suona una volta, all'inizio; quello che segue l'ultima
  suona se il percorso finisce con lei.

`unroll` ne fa un montaggio lineare virtuale, mai salvato né modificato, che passa dallo stesso mix di ogni altro
(`MixService.schedule` e `render` con `montage`): ascolto ed export coincidono e ai salti piatti, eco e riverberi
finiscono sopra quello che segue. Una clip MIDI attraversata da un salto tiene tutte le note e ha `played`, i battiti
da suonare (così humanize e campioni alternati non cambiano; un salto a meno di 0,1 battiti dal battito vale il
battito); una nota tenuta finisce al salto. Una clip audio è tagliata con una dissolvenza di 10 ms.

### Testo

`parseRoute` / `routeText`: `AAPB | AAPBC | AAPB`. Valgono i nomi delle sezioni (maiuscole indifferenti) o le iniziali,
quando bastano a distinguerli, anche attaccati. Un nome ripetuto prende le sue sezioni in ordine di tempo dopo
quella scritta prima, poi ricomincia dalla prima; `A2` è la seconda A, `#3` la terza sezione. `|` o l'a capo
ricominciano il giro.

### Interfaccia

- **Nuova**: `+` sotto le tracce > *Sequenza*: ogni sezione una volta, ed è subito il modo di ascolto.
- **Binario** (`RouteLaneComponent`): una linea per giro allineata alla timeline, fermate all'inizio delle sezioni,
  ritorni e salti tratteggiati, sempre dritti (accesi da un secondo prima a uno dopo il salto), tratto percorso
  colorato. Il binario di una sequenza che non è il modo di ascolto è attenuato (resta modificabile); quella seguita
  ha l'intestazione segnata dal colore primario. L'altezza della traccia segue i giri (`routeLaneHeight`). Clic su una fermata o sulla linea: si parte da
  lì, in quel giro, che diventa anche il punto iniziale. Il cerchio in fondo si trascina sulla sezione che segue (o clic: elenco);
  clic destro su una fermata: ripeti, aggiungi dopo, togli. Doppio clic altrove o matita: il percorso come testo.
- **Modo di ascolto** (`RouteService.mode`, menu nel trasporto): normale, intervallo (o clip selezionate) ripetuto o una sequenza.
  Nel file c'è l'ultimo tra normale e sequenza (`Montage.playedRoute`, scritto al primo salvataggio: cambiarlo da solo non
  chiede di salvare), ripreso all'apertura; il loop no, perché dipende dalla selezione. `PlaybackService.position` resta il punto del montaggio;
  `routeTime` è il punto del percorso. Spostando il playhead si resta nel giro in cui si è, se passa di lì,
  altrimenti nel primo che ci passa; da un punto fuori dal percorso l'ascolto parte dall'inizio.
- **Export**: il dialogo propone la sequenza in ascolto (`ExportOptions.route`).
- **Registrazione**: con una sequenza in ascolto non si registra (`RecordingService.refusesSequence`: né entrando in
  registrazione né avviando la ripresa), perché una ripresa ha un solo posto nel montaggio mentre una sezione suona più
  volte. Per suonare sopra tutto il pezzo la si **srotola** prima.
- **Srotola** (pulsante con etichetta sotto il percorso, nell'intestazione; `EditService.confirmUnrollRoute` chiede conferma
  spiegando cosa succede, salva il montaggio com'è, con le sequenze, in una copia accanto al suo file
  (`DocumentService.copyPath`/`saveCopy`: «nome (con sequenza).edimus», numerata se c'è già; senza file, o nel
  browser, chiede dove; annullando non srotola), poi `unrollRoute`, un passo di annulla; l'MCP non chiede né salva copie): `flattenRoute` fa davvero
  del percorso il montaggio, come `unroll` ma salvato: ogni giro è una copia delle clip e delle sezioni (la prima tiene
  l'id), in fila; le clip audio tagliate ai salti con la stessa dissolvenza, le clip MIDI e le sezioni alla battuta più
  vicina; quello che il percorso non suona sparisce, i marker vanno al primo giro che li attraversa (gli altri
  spariscono), tutte le sequenze sono tolte (sul montaggio in fila le altre suonerebbero solo le prime copie delle
  sezioni; la conferma lo dice). Si torna all'ascolto normale, nel punto del pezzo in
  cui si era. Rifiutato se sposterebbe una clip bloccata.

### Strumenti MCP

`set_route` crea o cambia una sequenza (testo del percorso, nome), `unroll_route` la srotola nel montaggio; `play` con `mode` (e `pass`) e `export` con `route` la
seguono; `get_state` dà giri, durata e passi. `set_chart` con `replace` riporta le sequenze sulle sezioni con lo stesso nome.
