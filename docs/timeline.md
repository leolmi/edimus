# Timeline

Componenti in `src/app/features/timeline/`; stato di vista in `TimelineService`.

## Struttura

- `TimelineComponent`: righello, intestazioni delle tracce (nome → dettagli e × per eliminarla;
  mute, solo, effetti, info, registrazione; pan, misuratore, volume; mute e solo si escludono, e
  il solo è esclusivo o additivo secondo l'impostazione `soloMode`, esclusivo per default: acceso
  spegne il solo delle altre tracce), una `TrackLaneComponent`
  per traccia, scrollbar nativa, area di drop.
  Gestisce tutti i gesti del puntatore sulle lane (`onLaneDown/Move/Up`).
  Caricamento dei file trascinati: dal rilascio (`DocumentService.pendingDrop`, che copre la
  risoluzione dei percorsi e il probe) alla fine della decodifica delle sorgenti della traccia,
  sopra la lane compare un indicatore (indeterminato, poi con la percentuale di decodifica);
  per i file destinati a tracce nuove compare nell'area vuota finché la traccia non esiste.
- `TrackLaneComponent`: disegna una traccia su `<canvas>` e offre gli hit test
  (`clipAt`, `pointAt`, `curveHandleAt`, `markAt`, `markingBarAt`) usati dai gesti. Sopra il canvas, in DOM,
  il nome del file di ogni clip in basso a sinistra, con le caratteristiche del file in un tooltip
  (`SourceSummaryService`: formato, frequenza, canali, bitrate, durata, tempo): sta in un
  contenitore largo quanto la clip (`overflow: clip`) con `position: sticky`, così quando la clip
  esce a sinistra dalla vista il nome scorre verso destra restando dentro la clip.
- `RulerComponent`: righello dei tempi.
- `ClipBarComponent`: barra della clip selezionata (BPM → dialogo tempo, velocità/pitch);
  durante la marcatura degli 1 mostra quanti ne sono segnati e Ricomincia/Fine/Rileva le battute.
- `BarMarkingPanelComponent`: pannello laterale della marcatura degli 1 (al posto del pannello
  della traccia): istruzioni ed elenco dei dubbi del rilevamento (vedi "Segna gli 1").

Il disegno è un `effect()` che rilegge i signal usati: ogni cambio di zoom, scroll, montaggio,
tema o modalità ridisegna. Il canvas va preparato con `prepareCanvas()` (device pixel ratio)
e i colori presi da `ThemeColorsService` / `sourceColors()` (un colore per sorgente).

## Disegno di una lane

Nell'ordine:

1. per la clip selezionata, l'estensione dell'intera sorgente (grigio tratteggiato);
2. corpo della clip e forma d'onda per canale, **scalata dall'inviluppo della clip e dal volume
   della traccia** (si vede il livello ascoltato); oltre lo zoom dei campioni diventa una
   polilinea; le clip in render mostrano l'avanzamento; le clip senza audio (file mancante o in
   caricamento) sono un riquadro tratteggiato con il nome del file, rosso se il file manca;
3. griglia delle battute (se attiva);
4. linee verticali tratteggiate sui punti d'inviluppo di tutte le clip del montaggio, su tutte le
   tracce (`envelopeAnchors`): sono punti di aggancio per le clip spostate;
5. gli 1 in marcatura e la battuta mostrata dall'elenco dei dubbi (vedi sotto);
6. inviluppo di volume di ogni clip, dentro i suoi bordi (sempre se ha punti; in modalità
   inviluppo anche senza, con punti e maniglie; i punti nascosti da un trim non si vedono).

Le **take** mute (vedi [data-model.md](data-model.md), *Take*) non sono disegnate tra le clip: stanno in righe basse
(`TAKE_ROW`, 18 px) sotto la traccia, che si allunga di una riga per ognuna (`takeRows`: le take mute di un gruppo in
ordine di numero; i gruppi non si sovrappongono, quindi condividono le righe). Ogni riga è grigia, con la forma d'onda
del primo canale e il numero ("Take 2") tenuto in vista. La take attiva si disegna come le altre clip, con il numero
davanti al nome del file. Un clic su una riga rende attiva quella take (un passo di annulla, `EditService.chooseTake`);
il tasto destro apre il suo menu (*Ascolta questa take*, *Elimina questa take*). Nel menu della take attiva *Tieni solo
la take n* elimina le altre del gruppo (con la domanda sui file rimasti senza clip, come *Elimina*). Selezione,
spostamento, taglio e inviluppo agiscono sulla take attiva; spostando o tagliando si portano dietro tutte le take del
gruppo.

L'intestazione della traccia ha sul lato destro il misuratore di picco (`TrackMeterComponent`:
una barra per canale, due se la traccia ha audio stereo; verde, arancio sopra −6 dB, rosso
sopra 0 dB, da −48 a +6 dBFS, con il picco più alto segnato per un secondo; letto a ogni frame
durante l'ascolto da `PlaybackService.trackPeaks`, dopo volume e pan, prima del volume d'ascolto)
e il fader verticale del volume della traccia (`FaderComponent` in versione `slim`, alto quanto
la traccia; −30…+6 dB, passo 0,5; un passo di annulla per trascinamento). Sotto i pulsanti, il pan
(`KnobComponent` `inline`, da S 100 a D 100, doppio clic al centro) e la catena degli effetti.
Le caratteristiche del file non sono più nell'intestazione: stanno nel tooltip del nome sulla
clip e nel popup dei file della traccia. A destra si apre il pannello della traccia
(`TrackPanelComponent`, `TimelineService.selectedTrackId`; a pannello aperto segue la traccia
dell'ultima clip selezionata; Esc o la × lo chiudono), con l'intestazione evidenziata e due schede
(`TimelineService.panelTab`):

- **Info** (`TrackInfoPanelComponent`; il pulsante *i* o il clic sul nome della traccia): nome
  (si conferma con Invio o uscendo dal campo, Esc annulla), ingresso audio della traccia (solo app
  desktop: dispositivo, canali se il dispositivo ne ha più di uno, livello dal vivo dei canali scelti,
  latenza e sua misura per quel dispositivo; il livello si accende con *Prova l'ingresso*, così il
  microfono non resta aperto per il solo fatto di guardare la scheda), contenuto (clip, estensione, stato, punti di volume,
  effetti) e il pulsante *File della traccia…* (`TrackFilesDialogComponent`: per ogni file formato,
  audio, durata, dimensione, tempo e *Mostra il file*).
- **Effetti** (`EffectsPanelComponent`; il pulsante FX o la catena degli effetti): vedi
  [effects.md](effects.md). Con il montaggio bloccato la scheda è spenta e il blocco chiude il
  pannello solo se mostrava gli effetti.

Il pulsante FX è colorato se la traccia ha
effetti attivi. Accanto al pan `EffectChainComponent` mostra la catena
degli effetti (colore e sigla per tipo, `effectColor`; un clic apre il pannello). Vedi
[effects.md](effects.md).

## Gesti

| Contesto | Gesto | Effetto |
|---|---|---|
| fuori dalle clip | clic | sposta il playhead, deseleziona |
| fuori dalle clip, o da una clip non selezionata | trascina | seleziona un intervallo di tempo (la clip non viene selezionata: un gesto `press` diventa `range` oltre 3 px) |
| dentro l'intervallo selezionato (non su una clip selezionata né su un bordo) | trascina | sposta l'intervallo (solo la selezione, non l'audio; il playhead segue il suo inizio); un clic senza trascinare vale come fuori dall'intervallo |
| traccia vuota, area vuota sotto le tracce | trascina | sposta la vista (pan); sulla traccia vuota un clic senza trascinare sposta il playhead |
| corpo clip | clic (pressione e rilascio nello stesso punto) | seleziona solo quella clip (anche se era in una selezione multipla), con le altre del suo gruppo |
| clip | Ctrl+clic | aggiunge la clip alla selezione o la toglie (`TimelineService.toggleClip`), con le altre del suo gruppo |
| corpo di una clip selezionata | trascina | sposta la clip, o insieme tutte le clip selezionate con i loro gruppi (`moveClips`): stesse distanze; una clip sola cambia anche traccia (oltre l'ultima crea una traccia nuova), un gruppo solo se restano tutte su tracce esistenti; si ferma quando la prima arriva a 0. Inizio, fine e punti d'inviluppo si agganciano a bordi e punti d'inviluppo delle altre clip (escluse quelle del gruppo), con la griglia visibile a passi di battito, Alt per lo spostamento libero |
| area delle tracce | clic destro | menu delle tracce; su una clip, preceduto dal menu della clip, e la clip viene selezionata se non lo è già (sotto) |
| righello | clic destro | menu del righello: nuovo marker; su un marker (6 px) anche avvia da qui, rinomina, elimina |
| bordo inferiore dell'intestazione di traccia | trascina / doppio clic | altezza di tutte le tracce (`SettingsService.trackHeight`, da 120 a 360 px, salvata nelle impostazioni; il bordo trascinato resta sotto il puntatore) / torna a 120 px |
| bordo clip (6 px) | trascina | trim dell'inizio o della fine |
| linea di battuta, con la griglia | Maiusc+trascina / Maiusc+clic destro | fissa la battuta lì (stretch della mappa) / la libera |
| marcatura degli 1, sulla clip | clic / trascina un 1 | nuovo 1 (agganciato all'attacco più vicino, ±70 ms) / lo sposta (agganciato al rilascio) |
| marcatura degli 1, sulla clip | clic destro | menu della battuta sotto il puntatore (vedi "Segna gli 1") |
| corpo clip | doppio clic | dialogo velocità/pitch; su una clip MIDI apre l'editor delle note ([instruments.md](instruments.md#interfaccia)), su una sezione quello degli accordi ([structure.md](structure.md#interfaccia)) |
| traccia MIDI, punto vuoto | doppio clic | nuova clip MIDI di 4 battute lì, aperta nell'editor delle note |
| struttura, punto vuoto | doppio clic | nuova sezione lì, aperta nell'editor degli accordi |
| sezione della struttura | trascina | inizio e fine si agganciano ai bordi delle altre sezioni (10 px); altrimenti da battuta a battuta, anche senza griglia visibile e oltre la fine delle altre clip (`ChartService.snapStart`); Alt libero |
| `+` sotto le tracce | clic | menu: traccia audio vuota o batteria (traccia MIDI con una clip di 4 battute), struttura del pezzo, sequenza |
| nome di una traccia | trascina | sposta la traccia tra le altre (CDK drag & drop, `moveTrack`: un passo di annulla; non a montaggio bloccato); il clic apre il pannello |
| modalità inviluppo | clic / trascina su una clip | aggiunge un punto all'inviluppo della clip più in alto sotto il puntatore e lo sposta; su un punto lo sposta. Il punto resta dentro la clip e si aggancia (10 px) ai bordi di tutte le clip e ai punti degli inviluppi delle altre clip, in verticale a 0 dB (6 px); Alt per lo spostamento libero |
| modalità inviluppo | trascina maniglia | piega il segmento (doppio clic: lo raddrizza) |
| modalità inviluppo | clic destro su un punto | lo elimina |
| righello | clic / trascina | sposta il playhead e fissa il punto iniziale (vedi sotto) |
| righello | Maiusc+trascina | seleziona un intervallo di tempo (anche sopra le clip) |
| righello | Maiusc+clic | estende l'intervallo fino al punto (il bordo più lontano resta fermo); senza intervallo, seleziona dal playhead al punto |
| lane o righello | rotella | zoom attorno al puntatore |
| intestazioni tracce | rotella | scorre le tracce in verticale |
| ovunque | Ctrl+rotella | zoom attorno al puntatore |
| barra in alto | pulsanti zoom +/− | zoom attorno al playhead, che resta al suo posto sullo schermo (fuori vista: vista centrata su di esso) |
| ovunque | Shift+rotella / rotella orizzontale | scorre il tempo |

I gesti trascinati usano `preview` + `commit` (un passo di annulla per gesto). Durante un gesto
l'estensione della timeline resta quella di partenza (`holdExtent`): accorciando o spostando
l'ultima clip la vista non scorre sotto il puntatore; si adegua al rilascio.
Durante la riproduzione, quando il playhead arriva a metà della vista si ferma lì e le tracce
scorrono sotto (alla fine del montaggio la vista si ferma e il playhead prosegue; se il playhead
finisce fuori a sinistra, per esempio col ciclo, la vista si centra su di lui). Lo stesso durante
una registrazione; da fermo, un playhead spostato fuori dalla vista (stop, Home, End, fine di una
registrazione) riporta la vista su di lui. Il playhead si posiziona ovunque, anche oltre la fine del
montaggio o su tracce vuote (da lì parte una registrazione): la vista tiene raggiungibile anche lui
(`TimelineService.playhead` nell'`extent`); Play da oltre la fine riparte da 0. All'apertura di un
montaggio la vista si adatta all'intero contenuto quando tutte le sorgenti sono decodificate, anche se ha solo
clip MIDI o sezioni della struttura; un montaggio vuoto si adatta al primo contenuto che riceve. Il pulsante
"Adatta alla finestra" (`TimelineService.fit`) adatta la vista all'intervallo selezionato, se c'è (con un 2%
di margine per lato), altrimenti all'intero montaggio.

## Scorciatoie (`app.ts`)

| Tasto | Azione |
|---|---|
| Ctrl+N / O / S / Shift+S / E | nuovo, apri, salva, salva con nome, esporta |
| Ctrl+, / F1 | Impostazioni / Aiuto |
| Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y | annulla / ripeti |
| Spazio, Home, End | play/pausa, inizio, fine |
| Maiusc+Spazio | loop dell'intervallo o, senza, delle clip selezionate, dal loro inizio (vedi Loop) |
| Spazio o R / Esc | con una traccia in registrazione (pallino rosso dell'intestazione): avvia/ferma la ripresa al posto dell'ascolto / esce dalla registrazione; entrando si ferma l'ascolto; play e stop restano usabili con i pulsanti (spenti solo durante la ripresa); durante la ripresa gli altri tasti sono ignorati |
| S | divide al playhead (le clip selezionate, o tutte se nessuna) |
| Canc / Backspace | elimina la selezione (intervallo, altrimenti le clip selezionate; le tracce restano anche vuote). Se dei file audio restano senza clip, un dialogo chiede se eliminarli anche dal disco: la scelta evidenziata è *Solo la clip*; l'eliminazione del file non si annulla |
| ← / → | sposta le clip selezionate di un pixel allo zoom corrente; tasto tenuto o pressioni a meno di 0,8 s l'una dall'altra = un passo di annulla (`EditService.nudge` / `endNudge`) |
| Shift+← / → | sposta le clip selezionate al punto di aggancio successivo: bordi e punti d'inviluppo delle altre clip, playhead, raggiunti da bordi o punti d'inviluppo delle clip spostate (`nextAnchorShift`) |
| E | modalità inviluppo |
| B | griglia delle battute |
| Ctrl+A | seleziona tutte le clip |
| Ctrl+C / Ctrl+X / Ctrl+V | copia / taglia le clip selezionate / incolla (vedi *Copia e incolla*); solo con clip selezionate o copiate, altrimenti il tasto resta al sistema |
| Ctrl+L | blocca / sblocca il montaggio (sotto) |
| Ctrl+G / Ctrl+Shift+G | raggruppa le clip selezionate / separa i loro gruppi (vedi *Gruppi di clip*); solo quando si può, altrimenti il tasto resta al sistema |
| Esc | toglie la selezione |

## Copia e incolla

Appunti interni alla finestra (`EditService.copiedClips`, non gli appunti di sistema). Operazioni
pure in `edits.ts`:

- `copyClips`: le clip selezionate con inizio relativo alla prima, riga relativa alla traccia più
  in alto, nome/tipo/strumento della traccia d'origine e le sorgenti usate (così un taglio, che
  può far sparire una sorgente, si incolla lo stesso); le copie non sono bloccate.
- **Taglia** (`cut`): copia e toglie le clip con `removeClips`, che lascia le tracce anche vuote.
  Non sulle clip bloccate.
- `pasteClips`: nuove clip (id nuovi) da `at`, la riga più alta sulla traccia indicata; una clip
  la cui riga non ha una traccia del suo tipo (audio/MIDI) va su una traccia nuova come quella
  d'origine (`copyName`); le sezioni vanno sempre sulla struttura, che nasce se manca. Le sorgenti mancanti tornano nel montaggio. Un passo di annulla.
- **Incolla** (`EditService.paste`): Ctrl+V incolla al playhead, sulla traccia più alta delle clip
  selezionate o, senza selezione, su quella d'origine; dal menu delle tracce *Incolla qui* nel
  punto e sulla traccia del clic destro, *Incolla alla testina* come Ctrl+V. Le clip incollate
  restano selezionate e il playhead va alla loro fine: un altro Ctrl+V le ripete in sequenza.
- Un gruppo si copia intero (la selezione lo comprende sempre) e la copia è un gruppo nuovo.
- MCP: `duplicate_clips` (clip, inizio, traccia, ripetizioni) usa le stesse funzioni, con i gruppi delle clip indicate.

## Gruppi di clip

Clip audio e MIDI, anche su tracce diverse, gestite come una sola (modello in [data-model.md](data-model.md#gruppi)).
*Raggruppa* (Ctrl+G o menu della clip, `EditService.group`; acceso con almeno due clip selezionate che non siano
sezioni e non già tutte di un gruppo) e *Separa* (Ctrl+Shift+G o menu, `EditService.ungroup`) sono un passo di annulla.

- **Selezione**: `selectClip` e `toggleClip` prendono tutto il gruppo (le take mute no: stanno nelle loro righe).
  `selectedClipId` vale anche per la clip cliccata quando la selezione è solo il suo gruppo: barra della clip e
  dialoghi (tempo, velocità) sono di quella clip.
- **Spostamento**, frecce, copia, taglio, incolla, Canc, muto e lucchetto agiscono sulla selezione, quindi su tutto
  il gruppo; una clip bloccata ferma il gruppo, come ogni selezione con una clip bloccata.
- **Trim**, inviluppo, dissolvenze, velocità/pitch, tempo e note valgono per la clip sotto il puntatore.
- **S** divide il gruppo in due: le parti prima e dopo il cursore (vedi `splitGroups`).
- **Disegno**: sulle clip del gruppo, nell'angolo in alto a sinistra tenuto in vista, una catena (`link`, tooltip con
  il numero di clip); passando sopra una clip (`TimelineService.hoveredGroup`) le clip del suo gruppo, su tutte le
  tracce, hanno un contorno tratteggiato interno (`drawGroup`).
- MCP: `group_clips`, `ungroup_clips`; `move_clip` su una clip di un gruppo sposta tutto il gruppo, `get_state`
  riporta `group`.

## Gruppi di tracce

Tracce tenute insieme e chiudibili in una riga (modello in [data-model.md](data-model.md#gruppi-di-tracce)).
*Raggruppa tracce…* (menu delle tracce e + sotto le tracce; `EditService.askTrackGroup`, `TrackGroupDialogComponent`) chiede
nome e tracce, con già spuntate quelle delle clip selezionate e quella sotto il puntatore.

- **Righe** (`TimelineComponent.rows`): le tracce, più un'intestazione prima di quelle di un gruppo; le tracce di un gruppo
  chiuso non hanno riga (tranne se una è pronta a registrare: il gruppo si mostra aperto). Una riga quindi **non** è l'indice
  di una traccia: i gesti lo ricavano con `trackIndexAt`, nullo su un'intestazione (resta valida l'ultima traccia).
- **Intestazione**: freccia (apre e chiude), nome (clic: dialogo, anche per sciogliere; trascinamento: sposta tutto il
  gruppo), muto, solo, volume. Una striscia del colore del gruppo (`groupColor`) unisce le sue tracce.
- **Chiuso** (`TrackGroupLaneComponent`): le clip di tutte le tracce sovrapposte, ognuna nel suo colore; gli strumenti intonati
  condividono la scala delle altezze, la batteria ha la sua. Solo da guardare: clic e trascinamento muovono la testina e
  l'intervallo, il doppio clic riapre. Chiudendo, le clip del gruppo non sono più selezionate; *Seleziona tutto* e gli
  intervalli valgono anche per loro, ma con una selezione che ne comprende il trascinamento non cambia traccia. Incollare su
  una sua traccia lo riapre.
- **Trascinare una traccia** (`onRowDropped`): tra le tracce di un gruppo aperto, o subito sotto l'intestazione, ci entra; in
  fondo al gruppo restano solo le sue; altrove, o sotto l'ultima riga, ne esce.
- MCP: `set_track_group`, `ungroup_tracks`; `get_state` riporta `trackGroups` e `group` sulle tracce.

## Menu contestuali

Un solo `mat-menu` aperto nel punto del puntatore (ancora `.menu-anchor` a posizione fissa), con
il contenuto scelto da `TimelineComponent.menu`:

- **righello** (`onRulerContextMenu`): nuovo marker nel punto; sul marker più vicino entro 6 px
  anche avvia da qui (play dal marker), rinomina, elimina;
- **tracce** (`onLaneContextMenu`, `onSlotsContextMenu`: ovunque nell'area delle tracce, anche
  sulle clip e sulle strisce vuote): con clip copiate *Incolla qui* (solo su una traccia) e
  *Incolla alla testina*; vai al marker (sottomenu con i marker in ordine di tempo:
  playhead sul marker e vista centrata), raggruppa tracce, elimina tutti i marker (con conferma); spenti senza marker;
- **clip** (sulle clip, prima del menu delle tracce): tempo e battute, velocità e intonazione,
  allinea il tempo, modalità inviluppo, dividi al cursore (attivo solo se il playhead è dentro la
  clip), effetti della traccia, dettagli della traccia, file della clip (il popup dei file con
  il solo file della clip), raggruppa e separa (non sulle sezioni), copia e taglia le clip selezionate, elimina le clip selezionate (toglie prima
  l'intervallo, che Canc eliminerebbe al loro posto).

Durante la marcatura degli 1 il clic destro apre solo il menu della battuta (vedi "Segna gli 1").
Niente menu su un punto d'inviluppo in modalità inviluppo e su una linea di battuta con Maiusc:
lì il tasto destro ha già un significato.

## Marker

Punti con nome della timeline (`Montage.markers`, operazioni pure in `markers.ts`, comandi in
`EditService`): una linea continua sulle tracce con il nome in un'etichetta sul righello. Il nome
si sceglie alla creazione ("Marker n" proposto) in `MarkerDialogComponent`. Sono un aiuto
all'ascolto: si modificano anche con il montaggio bloccato (`update(…, true)`), ma ogni modifica è
un passo di annulla e finisce nel file. Il punto iniziale degli stop (`PlaybackService.cue`) resta
il marker primario, non salvato.

I pulsanti del trasporto *marker precedente* (⏮, Backspace, `EditService.previousMarker`) e *marker successivo*
(⏭, dopo il play, `nextMarker`) portano il cursore al marker più vicino a sinistra o a destra (contano anche gli
estremi dell'intervallo selezionato e i marker del loop di clip); senza marker vanno all'inizio o alla fine. Servono
anche a mettere il cursore dove partire con una registrazione.

## Muto di una clip

`Clip.muted` / `MidiClip.muted` (le sezioni non suonano: `canMute`). Sulla clip sotto il puntatore e su quelle
silenziate compare, a sinistra del lucchetto, l'altoparlante (`volume_up` / `volume_off`, se la clip in vista ha
spazio per entrambi); stessa voce nel menu della clip. `EditService.toggleClipMute` (`withClipMuted`) vale per tutte le
clip selezionate se la cliccata è tra queste; è una modifica d'ascolto (`update(…, true)`), quindi anche a montaggio
bloccato e su clip bloccate. La clip silenziata è disegnata sbiadita e il mix (ascolto, export, durata udibile) la
salta. MCP: `mute_clip`, `muted` in `get_state`.

## Blocco del montaggio

`MontageService.locked`, pulsante lucchetto accanto al titolo (grigio aperto, rosso chiuso) o
Ctrl+L: il montaggio si ascolta ma non si modifica. `update`, `preview`, `commit`, `undo`, `redo`
non fanno nulla da bloccato; passano solo le modifiche d'ascolto (`update(…, true)`: muto, solo,
sorgente ritrovata, marker). Bloccando si esce da inviluppo, marcatura e registrazione e si chiude il
pannello effetti. Nella UI: pulsanti di modifica spenti (toolbar, barra della clip, intestazioni,
menu della clip), fader della traccia fermo, lane che sui clic e trascinamenti si comportano come
fuori dalle clip (playhead e intervallo), file trascinati rifiutati con un messaggio, tasti di
modifica ignorati (restano Spazio, Home, End, B, Esc). I comandi MCP di modifica falliscono con un
messaggio; `get_state` riporta `locked`. Un montaggio nuovo o aperto parte sbloccato.

## Striscia del master

`features/master/MasterStripComponent`, a sinistra delle tracce (56 px, alta quanto l'area di lavoro, solo con un
montaggio non vuoto): in alto **FX** (come quello delle tracce: colorato con effetti attivi, apre il pannello laterale
sul master, `EditService.toggleEffectsPanel(MASTER_ID)`), sotto la catena degli effetti in verticale
(`EffectChainComponent` `vertical`), poi il misuratore del mix (`TrackMeterComponent` senza traccia,
`PlaybackService.mixPeaks`: dopo il master, prima del volume d'ascolto) e il fader del volume del master (−30…+6 dB,
passo 0,5, un passo di annulla per gesto, fermo a montaggio bloccato). Il pannello laterale sul master mostra solo la
scheda Effetti e non segue la selezione delle clip. Il misuratore del mix non è più nella toolbar.

## Toolbar nelle finestre strette

`App.compact` (larghezza della finestra) sposta gruppi di comandi nel menu Altri comandi (…):
sotto 1440 px lo zoom, sotto 1300 i comandi di modifica (l'export resta con la sola icona),
sotto 900 nuovo e salva con nome, sotto 720 annulla, ripeti e il logo. I pulsanti non si restringono; il titolo sì, con i puntini.

## Selezione

`TimelineService.selectedClipIds` è l'elenco delle clip selezionate (nell'ordine in cui sono
state scelte); `selectedClipId` vale solo quando ce n'è una (barra della clip, dialoghi),
`selectedClips` è lo stesso elenco come insieme. Le clip che spariscono dal montaggio (annulla,
elimina, crop) escono dalla selezione. Con più clip la barra della clip mostra quante sono.
L'intervallo di tempo (`range`) è indipendente dalla selezione delle clip; la dissolvenza
incrociata usa le clip selezionate se sono almeno due, la fascia altrimenti.

Trasporto (barra di stato, a destra): centra la vista sul playhead (`TimelineService.centerOn`,
che vicino agli estremi si ferma all'inizio o alla fine), modo di ascolto, conteggio, stop, play/pausa, tempo
corrente/durata.

**Modo di ascolto** (`RouteService.mode`, menu): normale, loop o una delle sequenze
([structure.md](structure.md)); con una sequenza l'orologio grande segna il tempo del
percorso (un trattino dove non passa mai), al posto delle durate si leggono il giro, il tempo
e la durata della sequenza, e *marker precedente* / *successivo* vanno alla fermata precedente / successiva.

**Conteggio** (`Settings.playCountIn`, spento di serie; quello della registrazione è a parte, `countIn`, acceso di
serie): l'ascolto chiesto dall'utente (`PlaybackService.start`: play, Spazio, loop, *Avvia da qui* di un marker) parte
dopo una battuta di metronomo nel tempo del punto di partenza (`CountInService`, [architecture.md](architecture.md)),
con il playhead fermo; pausa e stop lo interrompono. In loop si conta solo prima del primo giro. Una modifica o un
cambio di modo durante il conteggio non lo interrompono; spostare il playhead durante l'ascolto non lo ripete.

**Loop** (ha effetto solo con un intervallo, con l'editor delle note aperto o con clip selezionati): la riproduzione
ripete l'intervallo; senza intervallo, la clip aperta nell'editor delle note; altrimenti il tratto delle clip selezionate,
dal primo inizio all'ultima fine (`TimelineService.loopSpan`). Aprire l'editor delle note accende il loop
(`RouteService`), chiuderlo rimette il modo di prima se nel frattempo è rimasto in loop; con l'editor aperto un
playhead prima del tratto ripetuto parte dal suo inizio, senza rincorsa. Altrimenti, se il playhead è prima dell'intervallo o dentro, parte da lì e al primo giro
arriva alla fine, poi resta nel loop (così si può ascoltare la rincorsa); se è oltre la fine, parte
dall'inizio dell'intervallo. Ogni giro è un mix schedulato fino alla fine
dell'intervallo (`MixService.schedule(…, until)`), con il giro successivo già accodato per
non avere pause; cambiare modo o tratto ripetuto durante l'ascolto rischedula (una selezione cambiata
fuori dal loop no). Per ripetere una clip in un gesto solo, il suo menu ha *Ripeti la clip*
(`EditService.loopClips`: toglie l'intervallo, accende il loop e suona dall'inizio della clip o delle clip
selezionate) e **Maiusc+Spazio** (`EditService.toggleLoop`) ripete l'intervallo o, senza, le clip
selezionate, dal loro inizio (durante l'ascolto mette in pausa; senza selezione è come Spazio). *Seleziona
l'intervallo della clip* (`EditService.selectClipRange`) fa dell'intervallo il tratto della clip o delle clip
selezionate, con il playhead al suo inizio. Funzionano anche a montaggio bloccato.
Finché il loop prende le clip, i loro estremi sono marker temporanei (`EditService.loopMarkers`: né nel
montaggio né nell'annulla), linee tratteggiate con *Inizio del loop* / *Fine del loop*: li vedono *marker
precedente* e *Vai al marker*. In loop (di intervallo o di clip) lo stop riporta il playhead all'inizio del
tratto ripetuto; da lì, uno stop successivo fa come sempre (punto iniziale, poi inizio del montaggio).

**Punto iniziale** (`PlaybackService.cue`): un clic (o trascinamento) sul righello fissa il
punto iniziale dove viene rilasciato, segnato da una bandierina e una linea tratteggiata.
Da lì ogni **stop** (non la pausa) riporta il playhead a quel punto; uno stop quando il
playhead è già sul punto iniziale lo annulla e riporta il playhead a zero. Senza punto
iniziale lo stop porta a zero. I clic sulle lane spostano il playhead ma non il punto iniziale.

Durante la marcatura degli 1: Invio rileva le battute, Canc o Backspace elimina l'1 selezionato,
Esc chiude la marcatura. Con un menu contestuale aperto i tasti vanno al menu (Esc chiude solo
quello).

## Griglia delle battute

Disegnata da `drawBarGrid()` in `track-lane.component.ts` a partire dal `Tempo` della sorgente
della clip. La lettura è **prima per battute, poi per movimenti**:

- fasce alternate, una per battuta (le battute dispari, 1, 3, …, ombreggiate);
- linea marcata e numero di battuta sull'1 (numero solo se la battuta è larga ≥ 28 px e non
  precede l'inizio della sorgente);
- linee dei movimenti più leggere e corte, solo se distanti ≥ 6 px;
- sotto 6 px per battuta (in media nella vista) la griglia non si disegna;
- le battute seguono la mappa della sorgente (`barTime`), quindi possono avere durate diverse;
  le battute fissate a mano hanno un triangolino in alto, quelle del tracciamento automatico un
  quadratino in basso;
- i movimenti stanno dove il tracciamento li ha trovati (`BarAnchor.beats`), altrimenti
  equidistanti; dove il metro cambia (`barMeter`) accanto al numero c'è il nuovo metro, se ci sta;
- le battute incerte (affidabilità sotto `UNCERTAIN_BAR`, 0,45) hanno la linea tratteggiata nel
  colore d'errore del tema, e così il quadratino;
- nelle regioni libere (`Tempo.regions`) non c'è griglia: una fascia tratteggiata leggera con la
  scritta "tempo libero" (`drawFree`).

### Stretch della mappa delle battute

Con la griglia visibile, **Maiusc+trascina** una linea di battuta (entro 6 px; cursore
`col-resize`) la sposta e la fissa (`pinBar`): le battute tra lei e l'ancora precedente (o la
successiva) si allargano o stringono in modo uniforme, oltre l'ultima ancora prendono la nuova
durata. Su una griglia senza ancore resta ferma la battuta 0 (`offset`). La linea si aggancia
all'attacco più vicino (±50 ms, `snapToOnsets`), Alt la muove liberamente; nessuna battuta può
scendere sotto un battito di 150 ms (400 BPM). Un gesto = un passo di annulla.
**Maiusc+clic destro** su una battuta fissata la libera (`unpinBar`).

### Tracciamento delle battute

`trackRhythm()` (`core/audio/rhythm.ts`), dal dialogo Tempo ("Rileva le battute"), dalla
marcatura degli 1 o da `set_bar_map` / `analyze_rhythm`. La battuta si determina **progressivamente su tutto il brano**,
battito per battito, non su un tratto poi ripetuto: la musica suonata non è regolare, nemmeno
dentro la battuta.

1. **Caratteristiche** (`analyzeRhythm`, una volta per sorgente, in `TempoService.onsetCurve`):
   flusso spettrale per banda (bassi < 200 Hz: cassa; medi fino a 2,5 kHz: rullante e voce;
   acuti: charleston) e profilo delle 12 classi di altezza (chroma, finestre di 4096 campioni
   ogni 8 passi), i cui cambi segnano gli 1.
2. **Curva del pulso**: le tre bande portate alla stessa scala (gli acuti hanno molti più bin),
   gli acuti a un quarto del peso, perché marcano le suddivisioni più del battito.
3. **Tempo locale**: autocorrelazione su finestre di 8 s ogni secondo, pesata con una
   log-normale attorno al tempo di riferimento, e Viterbi sulle finestre (il tempo cambia
   piano, non salta d'ottava). Tempo di riferimento: i BPM cambiati nel dialogo o `bpm` di
   `set_bar_map` (vincolo stretto), il tempo segnato a mano (`confidence` 1), altrimenti 110
   BPM con un'ottava di tolleranza (il rilevamento iniziale scambia spesso le crome per il
   battito). Le finestre ai bordi del file prendono il periodo della prima finestra intera.
4. **Battiti**: programmazione dinamica su tutto il file (Ellis 2007): la catena di battiti sugli
   attacchi in cui ognuno cade circa un periodo locale dopo il precedente. La scelta è globale:
   ogni battito dipende dalla musica dopo quanto da quella prima, quindi una intro debole prende
   il tempo dalla parte che segue (a ritroso). Le ancore a mano dicono solo "qui c'è un 1, più o
   meno": l'utente lo legge dalla forma d'onda, quindi ognuna è una **finestra di ±0,1 s**
   (`MARK_REACH`, mai più larga di un quarto di battito, così contiene un battito solo) in cui un
   battito c'è per forza; dove, lo decidono gli attacchi e la regolarità della catena, con una
   leggera preferenza per il centro (`MARK_PULL`). Due ancore a meno di 0,2 s sono una sola.
5. **Regioni**: finestre con chiarezza del pulso sotto 0,4 × il 75° percentile (minimo 0,05)
   sono libere; buchi sotto 4 s riempiti, isole sotto 6 s tolte; le finestre delle ancore a mano
   hanno sempre un pulso. I bordi si spostano poi sui battiti: un battito è dentro se il disegno
   degli attacchi attorno (due battiti per parte) somiglia a quello tipico della regione, cosa che
   le note irregolari di un passo libero non fanno. Infine ogni regione si allarga fino a
   contenere gli 1 segnati vicini (`withMarkedBeats`): dove l'utente ha segnato un 1 c'è un pulso,
   anche in una intro che da sola sembrerebbe libera.
6. **Battute**: per ogni regione l'accento di ogni battito (bassi, cambio d'accordo, attacco;
   i medi, dove il rullante batte il 2 e il 4, in negativo) e un secondo Viterbi che divide i
   battiti in battute di 3 o 4 (o del metro fisso), con un costo per cambiare metro: gli 1 cadono
   sugli accenti. I battiti prima del primo 1 sono un'anacrusi. I battiti degli 1 segnati sono
   1 per forza; se i battiti tra due di essi non fanno battute intere si ammette una battuta con
   un battito in più o in meno (`MARK_ODD_BAR`), che tiene i battiti trovati (è la musica, per
   esempio un 3/4 in un 4/4 imposto); se nemmeno così, in quella regione gli 1 segnati si
   ignorano.
   **Livello del battito**: con il metro automatico, se gli 1 segnati obbligano a battute da 2 o
   da 5 il battito scelto è probabilmente la metà o il doppio di quello vero; il tracciamento si
   ripete con il tempo raddoppiato e dimezzato e vince la lettura che tiene più 1 segnati, poi
   quella con meno battute storte, poi la più affidabile.
7. **Numerazione e ancore**: battuta 0 al primo 1 trovato; attraverso un passo libero tante
   battute quante ne starebbero al tempo di prima. Un'ancora `auto` per ogni 1 con i suoi
   battiti e l'affidabilità, una che chiude ogni regione; ogni 1 segnato diventa un'ancora a mano
   sul battito trovato (non dove era stato messo) e prende il numero contato; quelli che il
   tracciamento non raggiunge restano dove erano, se ci stanno tra le altre ancore.

Il resoconto (`RhythmReport`, tenuto in memoria da `TempoService.reports`, non salvato): regioni
libere e con pulso (battute, BPM tra il 10° e il 90° percentile, metri, `meterAlternative` se
l'altro metro va quasi altrettanto bene o meglio di quello imposto, `downbeatUncertain` se
l'1 non si distingue dagli altri movimenti, affidabilità), `bpmAlternatives` (il battito doppio
o dimezzato con un pulso quasi altrettanto forte), battute incerte, tempo locale ogni secondo con
la chiarezza del pulso.

### Aggancio ai bordi delle clip

Sempre attivo durante lo spostamento: `snapToEdges()` (`core/timeline/edge-snap.ts`, funzione
pura) porta l'inizio, la fine o un punto visibile dell'inviluppo della clip trascinata (o di
una delle clip del gruppo) sul punto di aggancio più vicino delle altre clip (`snapAnchors`:
inizio, fine e punti visibili del loro inviluppo), su qualsiasi traccia, se distano meno di 10 px. Ha la precedenza sull'aggancio ai
battiti; Alt li disattiva entrambi.

### Aggancio ai battiti

Con la griglia visibile, lo spostamento di una clip passa da `snapToBeats()`
(`core/timeline/beat-snap.ts`, funzione pura) con il passo scelto nelle Impostazioni
(`SettingsService.snapStep`): **battuta** (`beatsPerBar` battiti, fase sull'1), **semiminima**
(un battito, default) o **croma** (mezzo battito). Il punto della griglia della clip trascinata
più vicino al puntatore viene portato sul punto più vicino delle altre clip con tempo noto
(entro ±4 s, ±16 s per le battute), quindi la clip si muove di passo in passo. Una clip senza
tempo aggancia il suo inizio; senza altre griglie vicine lo spostamento procede a passi interi
della clip stessa. L'audio silenziato (traccia o clip) non offre la sua griglia (`gridClips`): le sue battute,
spesso solo stimate, tirerebbero le altre clip verso qualcosa che non si sente; i suoi bordi restano punti di
aggancio. Alt disattiva l'aggancio.

## Tempo di una sorgente (dialogo Tempo)

`TempoDialogComponent`, aperto dalla clip-bar: tempo rilevato e affidabilità, metro
(2/4, 3/4, 4/4, 6/8), BPM (digitati, ÷2, ×2, tap, anche col tasto T), posizione del primo
battito (±1 battito, "al playhead"), ritorno al tempo rilevato. Il risultato è salvato sulla
sorgente (`MontageService.setSourceTempo`) e accende la griglia.

### Segna gli 1

Dal dialogo, "Segna gli 1" chiude il dialogo e avvia la marcatura
(`TimelineService.beatMarking: BarMarking`, metodi in `EditService`). L'utente segna **solo gli 1
fondamentali** (dove inizia il brano, in un'intro o un passaggio dove il tempo si sente poco, dove
cambia il tempo o il metro), il resto lo trova il tracciamento. Si parte dalle ancore a mano già
presenti sulla sorgente.

- **Gesti** sulla clip: un clic aggiunge un 1, agganciato all'attacco più vicino (`snapToOnsets`,
  ±70 ms; un clic su un 1 già presente lo seleziona); trascinando un 1 (la linea o il riquadro
  "1" alla sua sinistra) lo si sposta, con l'aggancio al rilascio; Canc o Backspace eliminano
  l'1 selezionato. Disegno: linea piena con il riquadro "1", pieno se selezionato; la griglia
  della sorgente resta visibile.
- **Rileva le battute** (pulsante o Invio, `detectBars`): gli 1 diventano le ancore a mano (numeri
  della griglia corrente, solo per l'ordine) e il tracciamento riparte con le scelte del dialogo
  (metro automatico o fisso, BPM se cambiati); la marcatura resta aperta con gli 1 dove il
  tracciamento li ha trovati.
- **Pannello laterale** (`BarMarkingPanelComponent`): istruzioni ed elenco "Da decidere" con i
  dubbi del tracciamento ancora aperti (`barDoubts()`, `core/audio/bar-doubts.ts`): battute di un
  metro diverso da quello della loro regione ("Va bene così" segna il loro 1 e il successivo;
  "È in 4/4" ne cambia la lunghezza), battute incerte ("L'1 è giusto" segna il loro 1), regioni
  dove l'1 non si distingue dagli altri movimenti, regioni con un metro alternativo ("Riprova
  in …"). Una battuta con l'1 e il successivo segnati è decisa e non compare più. Un clic su un
  dubbio porta la vista sulla battuta (con una prima e una dopo, `showSpan`) e la evidenzia
  sulla forma d'onda (`BarMarking.focus`). Il battito doppio o dimezzato ("Riprova a … BPM") è
  nascosto per ora (`SHOW_BPM_ALTERNATIVES`): gli 1 segnati decidono già il livello del battito.
- **Menu della battuta** (clic destro sulla clip): per i dubbi che il tracciamento non ha visto.
  "Di 2…6 movimenti" segna l'1 della battuta e quello dopo n battiti (`setBarMeter`); "L'1 è un
  movimento prima / dopo" sposta l'1 sul battito vicino (`shiftDownbeat`); "La battuta è giusta"
  segna il suo 1 e il successivo (`keepBar`); su un 1, "Elimina questo 1". Ogni scelta rilancia
  il rilevamento.
- **Fine** (o Esc) chiude la marcatura; gli 1 aggiunti dopo l'ultimo rilevamento non vengono
  salvati. Ricomincia toglie tutti gli 1 (la mappa cambia solo al rilevamento successivo).

Il dialogo mostra anche lo stato della mappa e "Rileva le battute", con
l'interruttore "Metro automatico" (acceso: 3/4 o 4/4 battuta per battuta; spento: il metro
scelto sopra) e i BPM passati come riferimento solo se cambiati nel dialogo. Finito il
tracciamento si apre la marcatura degli 1 con l'elenco dei dubbi; riaprendo il dialogo c'è il
resoconto: una riga per regione (intervallo, battute, metri, BPM, affidabilità, dubbi), il numero
di battute incerte e i pulsanti "Riprova in …" per il metro alternativo. Con almeno
un'ancora, "Rimuovi ancore" (`clearAnchors`: torna alla griglia costante di partenza, `bpm` e
`offset`, che la mappa non modifica), "Rimuovi ancore automatiche" (con ancore di entrambi i
tipi: tiene quelle a mano) e, con la mappa variabile, "Tempo costante" (`steadyTempo`: toglie
la mappa e lascia il tempo medio). Applicare il dialogo senza
cambiare BPM, primo battito o metro conserva la mappa; cambiandoli il tempo torna costante.
"Salva le battute" e "Carica le battute" scrivono e leggono il file delle battute dell'audio
(vedi [data-model.md](data-model.md#file-delle-battute-edimusbars)); con il tempo letto da quel
file il dialogo e l'intestazione della traccia lo indicano.

## Allineamento del tempo

`AlignTempoDialogComponent` + `tempo-align.ts`: scelta della clip di riferimento e delle clip
da adattare, tempo obiettivo (quello del riferimento, una media geometrica comune, o digitato),
stretch o varispeed, e opzionalmente spostamento delle clip perché il loro primo 1 cada
sull'1 più vicino del riferimento.
