# edimus — guida per l'AI

Editor audio multitraccia **non distruttivo** per Windows: app desktop Neutralino con
frontend Angular. Un montaggio (`.edimus`, JSON) richiama i file audio originali, che non
vengono mai modificati, e descrive come comporli; l'export produce il mix finale.

Panoramica per l'utente: [README.md](README.md). Le specifiche di dettaglio sono in `docs/`
e vanno lette prima di toccare l'area corrispondente:

| Documento | Contenuto |
|---|---|
| [docs/architecture.md](docs/architecture.md) | runtime Neutralino, servizi, flusso audio (decodifica, render, mix, export), bridge MCP |
| [docs/data-model.md](docs/data-model.md) | montaggio, sorgenti, clip, tracce, inviluppo, tempo: campi, unità, invarianti, formato file |
| [docs/timeline.md](docs/timeline.md) | vista multitraccia: disegno su canvas, gesti, scorciatoie, griglia delle battute e marcatura |
| [docs/effects.md](docs/effects.md) | effetti di traccia: pannello, controlli, elenco degli effetti con parametri e preset (va aggiornato con `EFFECTS`) |
| [docs/instruments.md](docs/instruments.md) | tracce MIDI e strumenti virtuali (batteria, basso, pianoforte, tromba, trombone e sax tenore: modello, kit, riproduzione, strumenti MCP, editor delle note, import/export `.mid`; mancano altri strumenti): modello, kit di campioni, griglia, strumenti MCP, interfaccia; kit registrabili: cartella dei kit utente, catalogo GitHub con download, finestra Strumenti |
| [docs/structure.md](docs/structure.md) | struttura del pezzo (traccia delle sezioni con accordi e annotazioni, non suona): modello, griglia copiata, testo degli accordi, pannello, strumenti MCP; sequenze (l'ordine in cui suonare le sezioni) |
| [docs/leadsheet.md](docs/leadsheet.md) | spartito in stile Real Book per ogni musicista (uno per traccia: forma, accordi, note, trasporti Do/Si♭/Mi♭/basso/batteria, pianoforte su due righi, PDF) e strumenti MCP |
| [mcp/README.md](mcp/README.md) | server MCP che permette a un'AI di pilotare l'app aperta |
| [WISHLIST.md](WISHLIST.md) | idee valutate e rimandate (non implementarle senza richiesta) |

## Stack

- Angular 22 (standalone, signals, `OnPush`, zoneless), Angular Material M3, Material Symbols.
- Neutralino 6 (`@neutralinojs/lib`): filesystem, processi, finestra, storage. Usato solo
  dietro le porte di `core/platform/` (implementazioni in `src/platform/neutralino/`).
- Web Audio API per riproduzione e render offline; **ffmpeg/ffprobe** esterni (build GPL con
  Rubber Band e libmp3lame) per decodifica, stretch/pitch ed encoding.
- TypeScript 6, Prettier. Nessun framework di test: la verifica è `tsc` + prova nell'app.

## Comandi

| Comando | Uso |
|---|---|
| `npm run dev` | finestra Neutralino collegata a `ng serve` sulla porta 47815 |
| `npm run dev:web` | versione web nel browser (`ng serve`, porta 47817, header COOP/COEP; la 47816 è del bridge MCP) |
| `npm run build:web` | build web in `dist/web/` |
| `npm run typecheck` | `tsc --noEmit` dell'app: il controllo da lanciare dopo ogni insieme di modifiche |
| `npm run package` | build release + `mcp:build` + cartella portabile `release/edimus/` + pacchetto di aggiornamento (zip + `manifest.json`) |
| `npm run release` | pubblica il pacchetto di aggiornamento come release GitHub `v<versione>` (GitHub CLI) |
| `npm run mcp:build` | `mcp/dist/edimus-mcp.exe`: server MCP come eseguibile autonomo (Node SEA) |
| `npm run kits` | controlla i kit del repository e rigenera `public/instruments/index.json` (forniti) e `kits/catalog.json` (catalogo da cui l'app scarica; dopo aver aggiunto o rifatto un kit) |
| `npm run previews` | anteprime audio dei kit del repository (`_preview.ogg` nella cartella di ognuno), da lanciare prima di `npm run kits` per un kit nuovo o rifatto (`-- <id>`) |
| `npm run licenses` | rigenera `public/licenses.json` e `THIRD_PARTY_LICENSES.md` |
| `npm run mcp:test` | collaudo del server MCP (con l'app aperta) |
| `npm run mcp:test:midi` | collaudo degli strumenti MIDI (traccia, clip, pattern di batteria, di basso, di pianoforte, di tromba, di trombone e di sax, export) con l'app aperta |
| `npm run mcp:test:chart` | collaudo della struttura del pezzo, delle sequenze e dello spartito (`-- --instance <id>`: scarta il montaggio aperto lì) |

ffmpeg non è nel repository: va messo in `tools/ffmpeg/bin/` (vedi README). yt-dlp (import da
link) lo scarica l'app su richiesta in `tools/yt-dlp/` (dai sorgenti) o nella sua cartella.

## Mappa del codice

```
src/app/
  app.ts/.html          shell: toolbar, scorciatoie da tastiera, drop dei file
  core/
    montage/            modello e logica pura del montaggio (Angular solo nel service)
      montage.model.ts    tipi Montage/AudioSource/Track/Clip/MidiClip/ChartClip
      midi.ts             clip MIDI: lettura, taglio a battute, colpi con swing e humanize
      pedal.ts            pedale del pianoforte: pressioni in battiti, cambio, note tenute
      chart.ts            struttura del pezzo: sezioni, griglia copiata, taglio a battute
      route.ts            sequenze: percorso tra le sezioni disteso nel tempo, montaggio srotolato, testo
      keys.ts             tonalità: scrittura, armatura, ricavata dagli accordi
      chart-text.ts       accordi come testo: lettura con segnalazioni, scrittura
      midi-file.ts        file .mid: lettura, divisione in clip per tempo e metro, scrittura
      montage.service.ts  stato corrente immutabile + undo/redo, dirty, path
      edits.ts            operazioni pure: move/trim/split/crop/deleteRange/setClipTiming
      envelope.ts         inviluppo di volume delle clip (punti in tempo sorgente, curve, fade)
      groups.ts           gruppi di clip gestite come una sola: raggruppa, separa, divisione al taglio
      track-groups.ts     gruppi di tracce: contigue, muto/solo/volume in comune, spostamento di tracce e gruppi
      takes.ts            take: registrazioni ripetute dello stesso passaggio, scelta di quella che suona
      crossfade.ts        dissolvenza incrociata tra due clip
      tempo-align.ts      allineamento del tempo tra clip
      montage-file.ts     lettura/scrittura .edimus (percorsi relativi)
    audio/              libreria buffer, picchi, tempo e ritmo (rhythm.ts: tracciamento delle battute; bar-doubts.ts: dubbi da decidere), render processato, mix, playback, conteggio prima di ascolto e registrazione (CountInService), export
    leadsheet.service.ts spartito: impostazioni salvate nel montaggio, uno per traccia, PDF
    leadsheet/          spartito: dal montaggio a battute e note (leadsheet.ts), ritornelli, volte, D.S. e coda dal percorso (roadmap.ts), mani e voci del pianoforte (piano.ts), posti e teste della batteria (drums.ts), trasporto (transpose.ts), grafia delle alterazioni (spelling.ts), testo ABC (abc.ts), disegno con abcjs (engraver.ts), PDF (score-pdf.ts)
    instruments/        strumenti virtuali: kit di campioni (kit.ts: tipi, strati di velocity, validateKit, DEFAULT_KITS), kit disponibili (KitRegistryService, dalla porta KitStore: forniti e utente in kits/), catalogo e download (KitCatalogService), anteprime (kit-preview.ts: frase e sintesi, KitPreviewService), suono della traccia (sound.ts: attacco, rilascio, dinamica), adattamento di una parte a un altro strumento (adapt.ts), caricamento (InstrumentService) e griglia testuale per l'MCP (drum-grid.ts; righe di note con `=` per basso, pianoforte e tromba)
    effects/            effetti di traccia: schede descrittive e operazioni pure (effects.ts), bande e risposta dell'equalizzatore parametrico (parametric-eq.ts), nodi Web Audio (effect-nodes.ts)
    platform/           porte verso la piattaforma: file system, motore audio, impostazioni, shell, kit degli strumenti, capacità
    timeline/           TimelineService: zoom, scroll, selezione, modalità (inviluppo, griglia, marcatura)
    edit.service.ts     comandi di editing per UI e AI (selezione, playhead, dialoghi tempo/velocità)
    document.service.ts nuovo/apri/salva/esporta/chiudi con controllo modifiche non salvate
    route.service.ts    modo di ascolto e sequenze
    gesture.service.ts  trascinamento in corso: le modifiche dell'AI ne aspettano la fine
    chart.service.ts    sezioni nuove e loro griglia, aggancio alle battute
    midi-files.service.ts import/export dei file .mid (MCP import_midi, export_midi)
    ai/                 bridge WebSocket verso mcp/server.mjs ed esecuzione dei comandi; proposta di collegamento al primo avvio (AiOfferService)
    i18n/               it.ts / en.ts + pipe `t`
    settings, theme-colors, instance, drop-target, ...
  features/             componenti UI: timeline (lane, ruler, clip-bar, dialoghi, pannello "Segna gli 1"), track-panel (pannello laterale della traccia: schede Info ed Effetti), effects (scheda degli effetti), midi-editor (editor delle note della batteria e del basso, sotto le tracce), kits (finestra Strumenti: kit installati, catalogo, download), chart-editor (editor degli accordi della struttura, stesso posto), route (sequenze: binario e dialogo del percorso), leadsheet (dialogo Spartito con l'anteprima, disegnata da abcjs), export, rename, settings,
                        help (Aiuto: guida, come fare, assistente AI, info e licenze)
  shared/               componenti riusabili (scale-slider; controls/: manopola, fader, interruttore, selettore, indicatore)
src/platform/           implementazioni delle porte: neutralino/ (ffmpeg, dialoghi, drop, reveal);
                        web/ (File System Access API, Rubber Band e encoder wasm); platform.providers.ts sceglie la piattaforma della build,
                        sostituito da platform.providers.web.ts nella configurazione `web`
mcp/                    server MCP (Node, stdio), guida per l'AI (guide.mjs), build dell'exe (build-exe.mjs)
scripts/                licenses.mjs, package.mjs, kits.mjs, kit-previews.mjs (anteprime dei kit), build-drumkit.mjs (kit di batteria da Virtuosity Drums), build-basskit.mjs (basso da Growlybass), build-uprightkit.mjs (contrabbassi da Meatbass e Sneakybass, bassi elettrici da Swagbass, Pastabass e fretless), extract-fretless.mjs (note dei fretless dai SoundFont), build-pianokit.mjs (pianoforte Steinway B da VCSL), build-keyskits.mjs (tastiere: piani elettrici, organi e synth da SFZ liberi), build-trumpetkit.mjs (tromba dai campioni dell'Università dell'Iowa), build-vscotrumpet.mjs (tromba senza vibrato da VSCO 2 CE), build-hornkit.mjs (trombone da VSCO 2 CE e sax tenore da VCSL)
public/instruments/     kit di campioni forniti con l'app, uno per tipo (drums/, bass/, piano/, trumpet/, trombone/, sax/; kit.json + Ogg Opus)
public/fonts/           DejaVu Sans, per le scritte dello spartito (♭ e ♯ anche nel PDF)
kits/                   kit solo scaricabili (stessa struttura) e catalog.json di tutti i kit, letto dall'app da GitHub
```

## Regole del progetto

- **Piattaforma**: in `src/app` niente `@neutralinojs/lib` né API del browser legate a una
  sola piattaforma: le capacità native passano dalle porte di `core/platform/`, implementate in
  `src/platform/neutralino/` e `src/platform/web/` (una capacità nuova va in entrambe).
- **Non distruttivo**: mai scrivere sui file sorgente; tutto passa dal montaggio. Unica eccezione:
  eliminando clip audio l'utente può scegliere di cancellare dal disco i file rimasti senza clip
  (`EditService.delete`, risposta predefinita no).
- **Montaggio immutabile**: ogni modifica produce un nuovo `Montage` tramite
  `MontageService.update()` (un passo di annulla) o `preview()` + `commit(from)` per i gesti
  trascinati (un solo passo per tutto il gesto). Le operazioni sul modello stanno in funzioni
  pure (`edits.ts`, `envelope.ts`, `tempo-align.ts`).
- **Tempi in secondi**: timeline seconds salvo dove il nome/commento dice *source*.
  Conversione: `timeline = clip.start + (source - clip.offset) / rate`. Volumi in gain lineare
  nel modello, dB solo in UI/MCP.
- **Una finestra = un montaggio**: niente multi-documento; più montaggi = più istanze.
- **UI**: solo Angular Material e token del tema (`--mat-sys-*`), nessun colore fisso;
  per il canvas usare `ThemeColorsService`. Icone nei pulsanti mai ridimensionate a mano
  (usare i token Material); quelle che Material Symbols non ha stanno in `app-icons.ts` (SVG sulla
  sua griglia 960, `svgIcon`). Ogni testo visibile va in `i18n/it.ts` **e** `i18n/en.ts`. Niente finestre
  di sistema o del browser (`alert`, `confirm`, `prompt`, message box di Neutralino): le domande passano da
  `AskService` (dialog dell'app, pulsanti che dicono cosa fanno), il resto da dialog Material propri.
- **Codice e commenti in inglese**, documentazione in italiano. Commenti brevi che dicono
  il *perché*, come quelli esistenti.
- **Funzioni esposte all'AI**: una nuova capacità di editing va aggiunta anche a
  `core/ai/ai-commands.service.ts`, `mcp/server.mjs` (strumento) e, se cambia il modello o
  l'uso, `mcp/guide.mjs`.
- **Licenze**: edimus è MIT (`LICENSE`). Nell'app desktop niente componenti GPL inclusi (ffmpeg
  e yt-dlp si scaricano a parte); la build web include `rubberband-wasm` (GPLv2) e si distribuisce
  sotto GPL (vedi README). Un componente GPL nuovo va solo nella build web o scaricato a parte, e
  chiedendo prima. Ogni componente di terze parti deve comparire in `THIRD_PARTY_LICENSES.md` /
  scheda Info e licenze (`npm run licenses`).
- **Aiuto in linea**: ogni funzione nuova o cambiata va descritta anche in
  `features/help/help-content.ts` (Guida e, se è un'operazione comune, Come fare), it ed en.
- **Documentazione**: quando cambia un comportamento descritto in `docs/` o qui, aggiornare
  il documento nello stesso intervento.
