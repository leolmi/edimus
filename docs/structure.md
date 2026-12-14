# Struttura del pezzo

Una traccia che non suona: le **sezioni** del pezzo (Intro, A, B…) con gli accordi e le annotazioni
di ogni battuta. Serve a chi suona, per seguire la forma, e all'assistente AI, che la legge prima di
comporre batteria, basso, pianoforte e tromba. Non entra nel mix, nell'export né nella durata del montaggio.

Codice: modello in `core/montage/montage.model.ts`, operazioni pure in `core/montage/chart.ts`, testo
in `core/montage/chart-text.ts`, `core/chart.service.ts` (sezioni nuove e griglia), pannello in
`features/chart-editor/`, disegno in `TrackLaneComponent.drawSection`.

## Modello

Traccia con `kind: 'chart'` (`isChartTrack`): una sola per montaggio, sempre la prima, senza volume,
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
- **Sulla timeline**: nome in alto, stanghette, accordi al loro battito, `%` al centro delle battute
  ripetute, annotazioni sotto. Lungo il bordo basso, sotto le scritte, una tacca per ogni battito (nei metri
  composti, come 6/8, più alta all'inizio di ogni gruppo di tre crome); rimpicciolendo restano solo i gruppi,
  poi solo le stanghette. Con poco spazio una sigla si stringe, poi rimpicciolisce, poi è abbreviata con `…`:
  non sparisce mai senza un segno. La traccia ha altezza fissa, più bassa delle altre.
- **Gesti**: come le clip MIDI; divisione, trim, crop e intervalli eliminati tagliano sulle battute. Il
  trascinamento va sempre da battuta a battuta della clip sottostante, o della più vicina oltre la
  sua fine (`ChartService.snapStart`), anche senza griglia visibile; Alt per lo spostamento libero.
- **Pannello** (`ChartEditorComponent`, doppio clic o *Scrivi gli accordi…*): al posto dell'editor delle
  note (uno chiude l'altro), segue la sezione selezionata. Il testo valido va sulla timeline a ogni pausa;
  una sessione di scrittura è un solo passo di annulla. Da lì anche nome, tempo e metro (dialogo delle
  clip MIDI) e griglia.

## Strumenti MCP

| Strumento | Uso |
|---|---|
| `get_chart` | le sezioni: testo e, per ogni accordo, battuta e battito (da 1), durata in battiti e secondi sulla timeline; sigle non riconosciute e sovrapposizioni |
| `set_chart` | crea (senza `clipId`) o cambia sezioni in un solo passo di annulla: `name`, `text`, `bars`, `start`, `gridFrom`, tempo e metro; `replace` riscrive tutta la struttura |

Spostare, dividere, duplicare, bloccare ed eliminare: gli strumenti delle clip. Di `set_track` vale solo
`name`. Collaudo: `npm run mcp:test:chart -- --instance <id>` (apre un montaggio nuovo e **scarta** quello
aperto in quell'istanza; `--instance web` per la versione web collegata).
