# Architettura

## Runtime

- **Piattaforma**: il codice dell'app (`src/app`) non usa direttamente le API native ma delle
  porte astratte in `core/platform/`, registrate come provider Angular:

  | Porta | Ruolo |
  |---|---|
  | `FileSystemPort` | lettura/scrittura file, percorsi relativi, dialoghi apri/salva, file trascinati |
  | `AudioEnginePort` | probe, decodifica (con velocità/pitch, `AudioProcessing`), encoding dell'export |
  | `SettingsPort` | archivio delle impostazioni |
  | `ShellPort` | titolo e chiusura della finestra, link esterni, mostra file (le domande all'utente no: `AskService`, dialog dell'app) |
  | `PlatformInfo` | capacità della piattaforma (mostra file, configurazione AI, file accanto alle sorgenti, strumenti sviluppatori): la UI nasconde ciò che manca |

  | `DevToolsPort` | strumenti per sviluppatori della finestra (solo desktop) |
  | `AiHostPort` | indirizzo del server MCP e configurazione dei client AI installati |
  | `UpdaterPort` | aggiornamento dell'app dalle release GitHub (solo desktop Windows) |
  | `LinkImportPort` | audio di un video web scaricato dal suo link con yt-dlp (solo desktop Windows) |
  | `KitStore` | kit degli strumenti virtuali: forniti (asset elencati in `instruments/index.json`) e dell'utente (cartella `kits/` accanto all'app, `tools/kits/` dai sorgenti; OPFS nel web); scelta di una cartella da aggiungere come kit. Il catalogo dei kit da scaricare (`KitCatalogService`) usa `fetch` su `raw.githubusercontent.com`, uguale nelle due piattaforme |

  Le implementazioni stanno in `src/platform/<piattaforma>/`; `src/platform/platform.providers.ts`
  sceglie quella della build (`neutralino`) e fornisce `initPlatform()`, chiamata da `main.ts`
  prima dell'avvio. La configurazione `web` di `angular.json` (`npm run dev:web`,
  `npm run build:web` → `dist/web/`) lo sostituisce con `platform.providers.web.ts`
  (`fileReplacements`); il dev server web invia gli header COOP/COEP, necessari a
  `SharedArrayBuffer` per i worker wasm. In `src/app` non c'è nessun import di
  `@neutralinojs/lib`, quindi la build web non contiene Neutralino.
- **File nel browser** (`WebFileSystem`): niente percorsi reali. Ogni file aperto, salvato o
  trascinato riceve un percorso `/<id>/<nome>` nel `WebFileRegistry`. Con la File System
  Access API (Chromium) i file sono handle in lettura/scrittura, salvati in IndexedDB per
  ritrovare le sorgenti nelle sessioni successive (il permesso viene richiesto di nuovo), e la
  rinomina usa `move`. Anche i file trascinati hanno l'handle, chiesto durante l'evento di drop
  (`DataTransferItem.getAsFileSystemHandle`, `DropTargetService`). La ricerca in una cartella
  (`showDirectoryPicker`) registra gli handle trovati senza salvarli: un handle va in IndexedDB
  quando il file viene letto. Senza l'API si apre con il selettore della pagina (solo lettura,
  file validi per la sessione); ogni scrittura su un file senza handle (o su un percorso dato
  dall'AI) diventa un download. Niente cartelle: `relativePath` è sempre assente.
- **File del montaggio** (`SourceFilesService`, `SourceFilesDialogComponent`): dopo l'apertura
  di un montaggio `FileSystemPort.access` dice per ogni sorgente se è `ready`, `permission`
  (handle noto, il browser rivuole il permesso: va chiesto da un clic, `requestAccess`) o
  `missing`. Se qualcosa non è pronto si apre il dialog: consenti l'accesso, seleziona più file,
  cerca in una cartella (`showFolderDialog`, ricorsivo; desktop con Neutralino), trova il file di
  una sorgente. L'abbinamento è per nome (verificando l'impronta, se c'è) e poi per impronta
  (file rinominati, al massimo 400 file esaminati). Le clip delle sorgenti mancanti sono
  disegnate come segnaposto tratteggiati; *Trova i file…* sotto la traccia riapre il dialog.
- **Motore audio web** (`WebAudioEngine`): il probe legge rate e canali dall'header
  (`audio-header.ts`: wav, flac, mp3, ogg vorbis/opus, mp4) e decodifica con `decodeAudioData`
  a quel rate (il buffer è tenuto per la decodifica che segue). Varispeed e downmix con un
  `OfflineAudioContext` (`playbackRate`); stretch e pitch con Rubber Band in wasm
  (`rubberband-wasm`, modalità offline, stesse opzioni del filtro ffmpeg) in un Web Worker
  (`rubberband.worker.ts`). I render processati restano nell'OPFS (`render-cache.ts`, chiave:
  impronta della sorgente e parametri, al massimo 24). Export: WAV in JS (`wav-encoder.ts`),
  MP3 (LAME) e Ogg Vorbis con `wasm-media-encoders`; flac, opus e m4a non ci sono
  (`AudioEnginePort.exportFormats`: il dialogo mostra solo i formati disponibili). I `.wasm`
  sono copiati in `wasm/` dagli asset della configurazione `web`.
- **Zoom della web view** disattivato sul desktop (`initNeutralino`): il pizzico del touchpad
  (Ctrl+rotella) e Ctrl +/−/0 non ingrandiscono la pagina; gli eventi arrivano comunque alla
  timeline. Nel web lo zoom del browser resta (accessibilità).
- **Neutralino 6** ospita il frontend in una web view e fornisce le API native
  (`filesystem`, `os.execCommand`/processi, `window`, `storage`, `events`).
  `tokenSecurity: none`, server locale su porta casuale; in sviluppo la finestra carica
  `ng serve` su `http://localhost:47815` (vedi `neutralino.config.json`).
- **Strumenti per sviluppatori**: spenti in `neutralino.config.json` (`enableInspector`,
  `openInspectorOnStartup` false); `npm run dev` li abilita da riga di comando
  (`--window-enable-inspector=true`). L'impostazione "Apri gli strumenti per sviluppatori
  all'avvio" fa riavviare il processo una volta con `--window-enable-inspector=true
  --window-open-inspector-on-startup=true` (`NeutralinoDevTools`): la finestra li prende solo
  dalla riga di comando, quindi cambiarli richiede un riavvio ("Riavvia ora").
- **Una istanza = un montaggio.** Il file da aprire all'avvio arriva da riga di comando
  (`ShellPort.startupFiles`, su desktop da `NL_ARGS`). Più montaggi = più finestre/processi.
- **Cartella dell'app** (`appPath()` in `platform/neutralino/app-paths.ts`, da `NL_PATH`): contiene `.cache/` per i file PCM
  temporanei; le impostazioni (tema, lingua, volume d’ascolto, uscita e ingresso audio, latenza di registrazione, passo di aggancio, modo del solo, salvataggio automatico delle battute)
  si cambiano dal dialog Impostazioni (`features/settings`, Ctrl+,; il volume dalla toolbar) e stanno nello storage di
  Neutralino (`SettingsService` tramite `SettingsPort`).
- **Montaggi recenti** (`RecentFilesService`, mostrati dal dialog di Apri `RecentFilesDialogComponent`): file `.edimus`/`.edimuspack` aperti o salvati, nella
  stessa archiviazione delle impostazioni (chiave `recentFiles`), condivisa dalle istanze: ogni modifica
  rilegge l'elenco salvato prima di scriverlo. Al massimo 20 file non bloccati; quelli bloccati non
  contano. Nella versione web i percorsi sono gli identificativi del registro dei file.
- **ffmpeg/ffprobe** sono cercati accanto all'exe, in `ffmpeg/` o in `tools/ffmpeg/bin/`
  (`platform/neutralino/ffmpeg.service.ts`) e lanciati come processi figli; lo scambio di audio avviene tramite file
  PCM `f32le` in `.cache/`.

## Flusso audio

```
file originale ──ffprobe──▶ AudioInfo
               ──ffmpeg (f32le)──▶ AudioBuffer ──▶ AudioLibraryService (per sourceId)
                                               ├─▶ peaks.ts (piramide min/max per il disegno)
                                               └─▶ TempoService (rilevamento BPM, caratteristiche ritmiche)
clip con rate/pitch ≠ neutri ──ffmpeg rubberband / asetrate──▶ ProcessedAudioService (buffer renderizzato)
clip ──▶ catena di effetti della traccia ──▶ volume della traccia ──▶ pan ──▶ bus (e misuratore in ascolto)
bus ──▶ MasterStrip: effetti del master ──▶ volume del master ──▶ volume d'ascolto ──▶ uscita (e misuratore del mix)
MixService.schedule(ctx) ──▶ AudioContext (PlaybackService)  |  OfflineAudioContext (ExportService, scheduleMastered)
ExportService: render offline ─▶ f32le ─▶ ffmpeg encoder (wav/mp3/flac/ogg/opus/m4a)
```

- **Decodifica** (`AudioEnginePort`, su desktop `NeutralinoAudioEngine`): ffprobe per formato/canali/durata, ffmpeg decodifica
  in float al sample rate nativo, mono o stereo (oltre 2 canali → downmix a 2).
- **Libreria** (`AudioLibraryService`): stato per sorgente (`loading`/`ready`/`error`), buffer
  e picchi; segue le sorgenti del montaggio corrente.
- **Tempo** (`TempoService`, `tempo.ts`): BPM e fase stimati dopo la decodifica (flusso
  spettrale → autocorrelazione con preferenza ~120 BPM → pettine per la fase), tenuti in
  memoria e ricalcolati a ogni apertura. Un tempo impostato a mano viene salvato sulla
  sorgente nel montaggio e ha la precedenza (`sourceTempo()`). Su richiesta, le
  caratteristiche ritmiche dell'intera sorgente (`rhythm.ts`: attacchi per banda e chroma)
  servono all'aggancio agli attacchi e al tracciamento delle battute (`trackRhythm`, vedi
  [timeline.md](timeline.md#tracciamento-delle-battute)), il cui resoconto resta in
  `TempoService.reports`.
- **Audio processato** (`ProcessedAudioService`): una clip con velocità o pitch diversi da
  1/0 suona un render dell'**intera sorgente** per quella coppia rate/pitch, chiesto al motore
  audio come `AudioProcessing` (su desktop, filtri ffmpeg: stretch:
  `rubberband=tempo:pitch`; varispeed: `asetrate`+`aresample`, più rubberband per il pitch
  aggiuntivo). Il render è riusato da trim, split, undo/redo e clip con le stesse impostazioni.
  Il buffer renderizzato è in tempo *timeline*: offset nel buffer = `clip.offset / rate`.
- **Mix** (`MixService`): per traccia udibile un `AudioBufferSourceNode` per clip, la catena degli
  effetti (`EffectChain`), un `GainNode` con il volume della traccia (per quello del suo gruppo, `mixVolume`) e il pan come bilanciamento
  (`Balance`: ingresso forzato a due canali, una traccia mono viene prima aperta sui due lati; al
  centro il suono non cambia, spostandosi si abbassa solo il lato opposto, −3 dB a metà corsa, e
  nessun lato viene mai alzato: uno `StereoPannerNode` sposterebbe un lato nell'altro, fino a +6 dB). In ascolto l'uscita di ogni traccia va anche al suo misuratore
  (`PlaybackService.tap`: divisore dei canali e un `AnalyserNode` per lato); una clip con inviluppo passa da
  un suo `GainNode` automatizzato (`automate` con i punti convertiti in tempo di timeline,
  `clipEnvelopeOnTimeline`). Lo stesso grafo serve riproduzione ed export, quindi suonano uguali.
  Le tracce vanno nel **canale master** (`MasterStrip`: la catena `EffectChain` del master, poi un `GainNode` con
  il suo volume). In ascolto la striscia è di `PlaybackService` e resta tra un mix e l'altro (i passaggi del loop
  attraversano gli stessi effetti); valori, bypass e volume cambiano dal vivo, una catena diversa la ricostruisce
  alla ripartenza (`prepareMaster`). Offline (export, base della registrazione, `analyze_levels`) la costruisce
  `MixService.scheduleMastered`. Il misuratore del mix legge l'uscita del master, prima del volume d'ascolto.
- **Strumenti virtuali** (`core/instruments/`, [instruments.md](instruments.md)): le tracce MIDI
  suonano i campioni di un kit (`InstrumentService`, caricato alla prima traccia che lo usa, file letti da
  `KitStore`; i kit disponibili sono in `KitRegistryService`, un kit non installato suona con il predefinito del tipo). Nel
  mix ogni colpo è un `AudioBufferSourceNode` con un `GainNode` per la velocity, nella catena della
  traccia come le clip audio; in ascolto i colpi si programmano in anticipo a blocchi
  (`MixService.pump`, chiamato da `PlaybackService` ogni 250 ms), offline tutti subito.
- **Struttura del pezzo** ([structure.md](structure.md)): la traccia delle sezioni e degli accordi non arriva
  al mix (`audibleTracks`) e non conta nella durata (`TimelineService.duration`; per vista e zoom si usa `contentEnd`).
- **Effetti** (`core/effects/`): ogni effetto è costruito con i nodi nativi di Web Audio (EQ:
  `BiquadFilter`; compressore: `DynamicsCompressor`; eco: `Delay` con ritorno filtrato; riverbero:
  `Convolver` con risposta d'ambiente generata con rumore a seme fisso, uguale in ascolto ed export;
  saturazione: `WaveShaper` con curva tanh), con un percorso di bypass a dissolvenza. Durante
  l'ascolto, se il montaggio cambia solo in volumi e valori o bypass degli effetti
  (`differsOnlyLive`), `PlaybackService` li applica al mix in corso (`MixService.update`, rampe
  brevi) senza riprogrammarlo; aggiungere, togliere o riordinare effetti riprogramma il mix.
  `PlaybackService.reduction` dà la riduzione del compressore per l'indicatore del pannello;
  `CompressorGraphComponent` disegna curva di trasferimento e risposta attacco/rilascio dai valori
  (scelto con `EffectDescriptor.graph`). L'equalizzatore parametrico è una fila fissa di otto `BiquadFilter` descritta da
  `eqSections` (`parametric-eq.ts`), la stessa da cui `eqResponse` calcola la curva disegnata da `ParametricEqComponent`;
  `PlaybackService.spectrum` dà lo spettro all'uscita di un effetto (`AnalyserNode` creato alla prima richiesta).
  `audibleRange` dà il tratto udibile del mix (dal primo all'ultimo blocco di 10 ms sopra −60 dBFS
  delle tracce udibili, inviluppi e volumi compresi): barra di stato e `get_state`.
- **Export** (`ExportService`): render offline da 0 alla fine dell'ultima clip, più la coda degli
  effetti attivi (`MixService.tail`: ripetizioni dell'eco fino a −60 dB, decadimento del riverbero; max
  15 s) e il silenzio finale opzionale (`trailingSilence`), normalizzazione opzionale; l'encoding è del
  motore audio (su desktop: scrittura PCM a blocchi, ffmpeg con progresso letto da `-progress pipe:1`).
- **Registrazione** (`RecordingService`, solo desktop: `PlatformInfo.canRecord`, nel web pulsante e
  impostazioni nascosti): si registra su una traccia messa in registrazione
  (`armedTrackId`, una alla volta; il `+` sotto le tracce ne aggiunge una vuota). La base è il montaggio dal cursore alla fine (più le code
  degli effetti), senza le clip della traccia in registrazione (una take nuova si suona senza sentire quella di prima),
  renderizzato offline da `MixService.render` (lo stesso render dell'export) e suonato
  come un solo buffer su un `AudioContext` dedicato, inviato all'uscita scelta: ascolto stabile e
  ritardo costante. L'ingresso (`getUserMedia` con cancellazione dell'eco, riduzione del rumore e
  guadagno automatico spenti) passa da un AudioWorklet inline (`input-capture.ts`) che etichetta ogni
  blocco di campioni con il frame del contesto in cui è stato elaborato: la ripresa si allinea alla
  base scartando i campioni fino a `quando la base parte + latenza`. La latenza (andata e ritorno,
  uscita + ingresso) si misura con `RecordingService.calibrate` (`latency.ts`: sei clic, primo
  campione ben sopra il rumore di fondo, mediana dei ritardi concordi entro 2 ms) ed è salvata per la
  coppia ingresso/uscita; senza misura si stima da `outputLatency + baseLatency` e dalla `latency`
  della traccia d'ingresso. Ogni traccia può avere un ingresso suo (`Track.input`: dispositivo e
  canali, `TrackInputService` lo ritrova per id o, se l'id è cambiato, per nome; senza, quello delle
  Impostazioni; se il dispositivo non è collegato si usa il predefinito con un avviso). Il dispositivo
  si apre chiedendo almeno i canali che servono (`channelCount`); la cattura tiene tutti i canali e la
  ripresa prende quelli della traccia (uno: mono, due: stereo; senza scelta i primi due). La latenza
  si misura e si salva per il dispositivo della traccia. Nel pannello Info `InputMonitor.channelsOf` legge i canali del
  dispositivo aprendolo e chiudendolo subito (una volta per dispositivo), mentre `InputMonitor.open`
  tiene aperto l'ingresso senza registrare solo con *Prova l'ingresso* acceso (picchi per il
  misuratore), chiuso durante ripresa e misura. Con *senti l'ingresso* acceso (`Settings.monitorInput`, di serie)
  l'ingresso si ascolta durante la ripresa attraverso la traccia: i suoi canali, i suoi effetti, volume e pan
  (`MixService.monitor`), al volume d'ascolto. Con il *conteggio* acceso (`Settings.countIn`, di serie) la base parte
  dopo una battuta di metronomo (`metronome.ts`, il primo battito più acuto): i battiti della griglia che precedono
  il primo battito dal cursore in poi (`CountInService`, `countInBeats`: la griglia della sezione della struttura, altrimenti della clip
  MIDI, altrimenti della clip audio con tempo noto, sotto il cursore o la prima dopo; prima dell'inizio della clip la
  pulsazione continua uguale), quanti ne ha quella battuta; senza tempo 4 battiti a 120 BPM. I clic stanno prima
  della base, quindi fuori dalla ripresa. Lo stesso conteggio può precedere l'ascolto ([timeline.md](timeline.md)). Durante la ripresa la clip in corso (`TimelineService.recordingClip`, fuori
  dal montaggio) si disegna sulla lane e cresce fino al playhead, che la vista segue come nell'ascolto.
  Allo stop si chiede dove e con che nome salvare (`FileSystemPort.recordingPath`: dialog di
  salvataggio); la ripresa diventa un WAV a
  24 bit (`AudioEnginePort.encode`) e una clip della traccia al punto di partenza, in un solo passo di
  annulla (`MontageService.addRecording`): registrata sopra una clip della traccia, ne diventa la take successiva e
  quella che suona (docs/data-model.md, *Take*). Annullando il dialog la ripresa è scartata. Con una sequenza in ascolto non si registra: va prima srotolata
  nel montaggio (docs/structure.md).

## Stato e servizi

| Servizio | Ruolo |
|---|---|
| `MontageService` | montaggio corrente (immutabile), undo/redo (max 200 passi), `dirty`, percorso, apertura/salvataggio |
| `TimelineService` | zoom (`pxPerSec`), scroll, larghezza vista, selezione clip/intervallo, modalità inviluppo, griglia battute, marcatura degli 1; conversioni `timeToX`/`xToTime`, `clipLength` |
| `EditService` | comandi di editing usati da UI e AI: split, delete, crop, dissolvenza incrociata, velocità/pitch, dialoghi tempo e allineamento, marcatura degli 1 (gli 1 segnati, rilevamento, dubbi del tracciamento e scelte per battuta) |
| `DocumentService` | nuovo/apri/salva/salva con nome/rinomina/esporta/chiudi, con conferma per le modifiche non salvate; titolo della finestra |
| `RouteService` | modo di ascolto (normale, loop, sequenza) e sequenze distese nel tempo ([structure.md](structure.md)) |
| `PlaybackService` | play/stop/seek nel modo di ascolto scelto, punto iniziale, posizione del playhead, `AudioContext` condiviso aperto sull'uscita scelta (`sinkId` alla creazione; se il dispositivo manca, la predefinita). Il contesto non viene mai spostato con `setSinkId`: uno inviato a un dispositivo assente può restare muto anche dopo lo spostamento su uno funzionante, senza che i controlli lo vedano; perciò l'elenco dei dispositivi presenti (`AudioDevicesService.usableOutput`) decide l'uscita prima di aprirlo, e cambiare l'uscita nelle Impostazioni apre un contesto nuovo. Finché la web view nasconde gli id dei dispositivi (senza il permesso del microfono, che le Impostazioni chiedono per leggerne i nomi) si usa la predefinita: un contesto creato su un id che non può verificare resta sospeso senza errori. Un dispositivo su cui il contesto non parte o dà errore viene lasciato per la predefinita finché i dispositivi o la scelta non cambiano. Quando i dispositivi audio cambiano o l'uscita dà errore il contesto viene riaperto, e la riproduzione riprende da dove era. All'avvio del play e ogni 2 s durante la riproduzione un controllo dell'uscita riapre il contesto se non parte o se il suo audio non arriva al dispositivo (statistiche `playoutStats`, dove la web view le ha), e lo riapre anche se usa un'uscita diversa da quella dovuta (il dispositivo scelto è tornato o è sparito); al massimo una riparazione ogni 10 s. A riproduzione ferma il contesto si chiude dopo 15 s senza suono (`IDLE_CLOSE`) e il play successivo ne apre uno nuovo: un flusso in silenzio può essere sospeso dalla web view (circa 30 s) o dal dispositivo e tornare muto con il contesto che risulta attivo |
| `AudioDevicesService` | elenco delle uscite e degli ingressi audio (`enumerateDevices`). WebView2 dà i nomi solo a una pagina con permesso microfono: all'apertura delle Impostazioni, la prima volta, si apre e chiude subito un flusso dal microfono. Le scelte (id e nome) sono nelle impostazioni |
| `RecordingService` | traccia in registrazione, ripresa dall'ingresso con la base pre-mixata, misura della latenza (vedi sopra) |
| `DropTargetService` + `FileSystemPort.resolveDropped` (desktop: `platform/neutralino/dropped-files.ts`) | drop di file sulla finestra o su una traccia; la web view non dà i percorsi: si ricavano dalla selezione di Esplora risorse (PowerShell) o, in mancanza, il contenuto viene copiato |
| `ThemeColorsService` | token Material risolti in colori concreti per il canvas |
| `I18nService` + pipe `t` | traduzioni it/en a runtime |

Le regole di modifica del montaggio (immutabilità, `update` vs `preview`/`commit`) sono in
[data-model.md](data-model.md).

## Bridge AI (MCP)

```
AI ──stdio──▶ edimus-mcp.exe | node mcp/server.mjs ──WebSocket 127.0.0.1:47816 (token)──▶ AiBridgeService ──▶ AiCommandsService
```

- Il server è `mcp/server.mjs`; per la cartella portabile diventa `edimus-mcp.exe` (Node SEA,
  `mcp/build-exe.mjs`, `npm run mcp:build`), quindi chi lo usa non deve installare Node.
  Niente top-level await nel server: viene impacchettato come CommonJS.

- Ogni sessione AI avvia il proprio server. Il server ascolta sulla 47816 (`EDIMUS_MCP_PORT`)
  se è libera, altrimenti su una porta libera qualsiasi, e scrive porta e token in
  `%USERPROFILE%/.edimus/mcp-<pid>.json` (lo cancella all'uscita; all'avvio rimuove quelli di
  server non più vivi). Non `%APPDATA%`: un client AI impacchettato MSIX (Claude Desktop) vi
  reindirizza le scritture dei processi figli nella cartella del pacchetto, invisibile all'app. L'app li ottiene da `AiHostPort.bridgeConfigs()` e si collega a **tutti**,
  ricontrollando ogni 3 secondi i server nuovi: così ogni sessione vede la finestra. Sul desktop
  `NeutralinoAiHost` legge i file; nel web la pagina non può leggerli: porta e token si
  inseriscono nella scheda *Assistente AI* (`AiWebSetupComponent`) e restano nelle impostazioni
  (`aiBridge`). Una pagina https può aprire `ws://127.0.0.1` (localhost è un'origine sicura), ma
  il browser può chiedere il permesso di accesso alla rete locale.
- La scheda *Assistente AI* dell'Aiuto (`AiSetupComponent`) mostra lo stato del collegamento.
  `NeutralinoAiHost` individua il comando del server (`edimus-mcp.exe` accanto all'app, quello
  in `mcp/dist`, oppure `node mcp/server.mjs` in sviluppo) e i client AI installati, e
  registra il server in quelli scelti dall'utente: Claude Code tramite la sua CLI, gli altri
  aggiungendo una voce al loro file di configurazione, dopo averne fatto un backup
  (elenco in [mcp/README.md](../mcp/README.md)). Il dialog offre anche i comandi per la
  configurazione manuale.
- Al primo avvio (per chi ha già l'app, il primo dopo l'aggiornamento) `AiOfferService` propone la stessa registrazione (`AiOfferDialogComponent`), una
  volta sola (chiave `aiOffered` dello storage, scritta prima di chiedere) e solo se trova dei
  client e nessuno avvia già questo server; mai dai sorgenti né nel web. Le domande dell'avvio
  vanno in fila (`App.startup`): ffmpeg mancante, assistente AI, controllo aggiornamenti.
- `AiCommandsService` esegue ogni comando con gli stessi servizi della UI: ogni modifica è un
  passo di annulla visibile nella finestra.
- Un comando che modifica o scrive il montaggio aspetta la fine del gesto dell'utente (`GestureService.ended`: nessun
  pulsante del puntatore premuto nella finestra), anche dopo un'attesa sua (analisi, download). Un trascinamento
  ricalcola infatti ogni passo dal montaggio su cui è cominciato, e cancellerebbe la modifica. Dopo 60 secondi
  il comando risponde con un errore, senza cambiare nulla. I comandi di sola lettura e di ascolto non aspettano.
- Aggiungere una funzione per l'AI significa toccare: `ai-commands.service.ts` (esecuzione),
  `mcp/server.mjs` (strumento e schema), `mcp/guide.mjs` (se cambia il modello o l'uso),
  `mcp/README.md` (tabella strumenti).

Dettagli d'uso: [mcp/README.md](../mcp/README.md).

## Build e distribuzione

- `npm run build` → `neu build --release --embed-resources` (prima esegue `licenses.mjs` e
  `ng build` in `build/web/`).
- `npm run package` → build, `npm run mcp:build`, poi `scripts/package.mjs` assembla
  `release/edimus/`: `edimus.exe`, `edimus-mcp.exe`, ffmpeg, ffprobe, licenze. Cartella
  portabile, nessuna installazione (serve solo il WebView2 Runtime di Windows). Produce anche il
  pacchetto di aggiornamento (vedi *Aggiornamento automatico*); `npm run release` lo pubblica.
- `scripts/licenses.mjs` raccoglie le licenze di pacchetti npm (frontend e server MCP),
  runtime Neutralino, Node.js incluso in `edimus-mcp.exe` e ffmpeg in `public/licenses.json`
  (scheda *Info e licenze* dell'Aiuto) e `THIRD_PARTY_LICENSES.md`.

## Aggiornamento automatico

Solo app desktop su Windows (`PlatformInfo.canUpdate`); in sviluppo (`isDevMode`) il controllo
funziona ma l'installazione è bloccata.

- **Pubblicazione**: `npm run package` produce anche `release/edimus-<versione>-win-x64.zip`
  (`edimus.exe`, `edimus-mcp.exe`, licenze; **senza ffmpeg**, vedi sotto) e
  `release/manifest.json` (`version`, `minFfmpeg` e `ffmpeg` da `config` di `package.json`,
  nome, dimensione e SHA-256 dello zip). `npm run release` (GitHub CLI, `gh auth login`) li
  pubblica come release `v<versione>` del repository. Le release stanno fuori dalla storia git.
- **Controllo** (`UpdateService`): all'avvio, 3 s dopo le altre domande e con l'impostazione attiva, o con
  *Verifica ora* nelle Impostazioni. `NeutralinoUpdater.latest` legge
  `api.github.com/repos/<repo>/releases/latest` (repository nelle impostazioni, predefinito
  `leolmi/edimus`) e il manifest con `curl.exe` (i download di GitHub non ammettono CORS). Una
  versione saltata non viene riproposta all'avvio. Blocchi (`UpdateBlocker`): avvio dai
  sorgenti, cartella dell'app non scrivibile, ffmpeg installato più vecchio di `minFfmpeg`.
- **Installazione**: dopo la conferma e il controllo delle modifiche non salvate l'app scarica
  lo zip in `%TEMP%\edimus-update`, vi scrive `update.ps1` (`update-script.ts`) e `update.json`
  (percorsi, PID, hash, testi tradotti), avvia PowerShell nascosto ed esce. Lo script verifica
  lo SHA-256, aspetta l'uscita del processo e delle altre finestre dell'app (chiede se
  riprovare, chiuderle a forza o rinunciare), rinomina i file da sostituire in `*.<data>.old`
  (un exe in uso si può rinominare: il server MCP può essere ancora aperto da un client AI),
  copia i nuovi, scrive il marcatore `edimus-update.json` e avvia la nuova versione.
- **Conferma e ripristino**: all'avvio `UpdaterPort.finish` toglie il marcatore (per lo script è
  il segnale di avvio riuscito), cancella i `.old` (quelli ancora in uso al prossimo avvio) e
  mostra la versione installata. Se la nuova versione esce senza togliere il marcatore, o un
  passo fallisce, lo script rimette i file precedenti e riavvia la versione di prima. Log in
  `%TEMP%\edimus-update\update.log`.
- **ffmpeg**: non è nelle release. `config.ffmpeg` di `package.json` fissa la build che va con
  ogni versione dell'app (versione, dimensione, SHA-256 della build “essentials” di gyan.dev),
  scaricata dal mirror GitHub di gyan.dev (`GyanD/codexffmpeg`, che tiene tutte le versioni;
  gyan.dev solo l'ultima). All'avvio, se ffmpeg manca nella cartella dell'app, `UpdateService`
  chiede se scaricarlo: `installFfmpeg` lo scarica con `curl.exe` (avanzamento dalla dimensione
  del file parziale), verifica lo SHA-256, estrae con `tar.exe` e copia `ffmpeg.exe`,
  `ffprobe.exe`, `LICENSE` e `README.txt` (questi due in `licenses/`), rinominando in `.old` i
  file presenti. `config.minFfmpeg` è la versione minima: se l'ffmpeg installato è più vecchio, il
  dialogo di aggiornamento offre prima la build di ffmpeg della release (dal suo manifest), poi
  ripete il controllo. `package.mjs` verifica che la build fissata non sia sotto il minimo.
- La prima versione con l'aggiornamento va installata a mano.

## Importazione da link

Solo app desktop su Windows (`PlatformInfo.canImportLinks`): nel web i siti non permettono a
un'altra pagina di leggere i loro video.

- **Comando**: *Da link…* nel dialog di Apri (`RecentFilesDialogComponent`, scelta `link`) apre
  `LinkImportDialogComponent`; il flusso è in `LinkImportService`. Con `LinkImportPort.info` legge
  titolo e durata, chiede dove salvare (dialog di salvataggio, accanto al montaggio come una
  registrazione, nome dal titolo), scarica con `download` mostrando l'avanzamento nella barra di
  stato e aggiunge il file come una nuova traccia (`DocumentService.open`). Con il montaggio
  bloccato il comando è rifiutato.
- **yt-dlp** (`platform/neutralino/neutralino-link-import.ts`): `yt-dlp.exe` cercato nella
  cartella dell'app o in `tools/yt-dlp/` (dai sorgenti, fuori da git) e lanciato come processo
  figlio tramite `FfmpegService.execute`. Non è nelle release né fissato a una versione: i siti
  cambiano spesso, quindi si prende sempre l'ultima release di `yt-dlp/yt-dlp` (API GitHub), con
  `curl.exe`, verificata con lo SHA-256 di `SHA2-256SUMS` della stessa release. La prima volta
  l'app chiede se scaricarlo; *Aggiorna yt-dlp* nel dialogo lo riscarica.
- **Audio**: `-f bestaudio[ext=m4a]/bestaudio -x` con l'ffmpeg dell'app (`--ffmpeg-location`):
  la traccia audio del video com'è, senza ricodifica (m4a, altrimenti opus). Il percorso scelto
  perde l'estensione e yt-dlp aggiunge quella del formato; il file finale arriva da
  `--print after_move:filepath`. Avanzamento dalle righe di `--progress-template`.
- **AI**: strumento MCP `import_link` (timeout di 15 minuti); rifiutato se yt-dlp non è ancora
  installato: l'installazione la decide l'utente dalla finestra.

## Aiuto

`features/help/`: il pulsante **?** della toolbar (o F1) apre `HelpDialogComponent` con le
schede *Guida* (ogni funzione), *Come fare* (le operazioni più comuni passo per passo),
*Assistente AI* (`AiSetupComponent`) e *Info e licenze* (autore, repository, `LicensesComponent`).
I testi di Guida e Come fare sono dati strutturati in `help-content.ts`, uno per lingua:
**quando si aggiunge o cambia una funzione, va aggiornato anche lì**, in italiano e inglese.
