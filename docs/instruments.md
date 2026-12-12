# Tracce MIDI e strumenti

Obiettivo: generare tracce suonate da strumenti virtuali, a partire dalla batteria, componendole
soprattutto a parole tramite un'AI collegata con MCP. Basso e altri strumenti verranno dopo,
sullo stesso modello.

Stato: fase 2 fatta (modello, kit, riproduzione ed export, clip sulla timeline); da fare gli
strumenti MCP (fase 3) e l'interfaccia per comporre (fase 4).

## Principi

- **Note, non audio.** Il montaggio salva le note e l'app le suona. Tutto resta modificabile, a
  mano e dall'AI, e non si crea nessun file audio. Il modello resta non distruttivo.
- **Contenuto MIDI, formato JSON.** Gli eventi sono quelli del MIDI (nota, velocity, durata),
  scritti nel `.edimus` come JSON leggibile. I file `.mid` serviranno solo per import ed export.
- **Lo strumento è una proprietà della traccia.** Una traccia `midi` con strumento `drums` è la
  batteria; il basso userà la stessa traccia con un altro strumento.
- **Tempo musicale.** Le note sono in battiti e non in secondi, così un cambio di tempo le sposta
  tutte insieme.
- **Solo Web Audio.** Il suono si ottiene programmando i campioni nel grafo audio, senza ffmpeg.
  Funziona uguale su desktop e web e non serve una porta nuova (i kit sono asset in `public/`).

## Modello

Tipi in `core/montage/montage.model.ts`, operazioni pure in `core/montage/midi.ts`.

```ts
Track {
  ...;                       // campi attuali: volume, pan, effetti, mute/solo valgono uguali
  kind?: 'audio' | 'midi';   // assente = 'audio' (montaggi esistenti)
  instrument?: Instrument;   // solo tracce midi
  clips: TrackClip[];        // TrackClip = Clip | MidiClip; tracce midi: solo MidiClip
}

Instrument { type: 'drums'; kit: string /* id del kit, es. 'virtuosity' */ }

MidiClip {
  kind: 'midi';           // distingue le clip MIDI da quelle audio (isMidiClip)
  id: string;
  start: number;          // s timeline, come le clip audio
  bpm: number;            // tempo della clip (20..400)
  beatsPerBar: number;    // metro (default 4)
  bars: number;           // lunghezza in battute, intera (≥ 1)
  notes: MidiNote[];
  swing?: number;         // 0..1, ritarda le semicrome pari (0 = dritto)
  humanize?: number;      // 0..1, piccole variazioni di tempo e velocity (deterministiche)
  locked?: boolean;
}

MidiNote {
  beat: number;      // posizione dall'inizio della clip, in battiti (0.25 = una semicroma in 4/4)
  note: number;      // numero di nota MIDI; per la batteria la mappa General MIDI
  vel: number;       // velocity 1..127
  len?: number;      // durata in battiti; la batteria la ignora (i colpi suonano per intero)
}
```

- Lunghezza sulla timeline di una clip MIDI: `bars · beatsPerBar · 60 / bpm` (`midiClipLength`,
  `TimelineService.clipLength`).
- Una clip MIDI si sposta, si divide e si accorcia come una clip audio, ma sempre **a battute
  intere**: divisione, trascinamento dei bordi, crop e delete range tagliano sulla linea di
  battuta più vicina (così `start` resta un 1). Le note vanno con la loro battuta; quelle che
  restano fuori si perdono (allungando di nuovo la clip non tornano). Spostare l'inizio indietro
  aggiunge battute vuote. Non ci sono `rate`, `pitch` né inviluppo.
- Una clip MIDI sta solo su una traccia MIDI e una clip audio solo su una traccia audio (il
  trascinamento tra tracce e `move_clip` lo rispettano); trascinata sotto l'ultima traccia ne crea
  una MIDI con lo stesso strumento.
- Clip bloccata: non si sposta e non cambiano tempo, metro e battute; le note restano
  modificabili, come l'inviluppo di una clip audio bloccata.
- Le note sono ordinate per `beat` (poi per nota) e stanno dentro la clip. Due note uguali sullo
  stesso `beat` sono un errore e la lettura le riduce a una (vince l'ultima).
- Formato del file: **versione 6** (aggiunge solo tracce e clip MIDI, nulla da convertire). La
  lettura (`sanitizeMidiClip`) riporta i valori negli intervalli, scarta le clip inutilizzabili e
  dà alle tracce MIDI senza strumento il kit predefinito.

### Batteria: note General MIDI

Note del kit Virtuosity (il nome breve è quello usato dall'MCP e nella griglia):

| Nota | Strumento | Nome |
|---|---|---|
| 36 (35) | cassa | `kick` |
| 38 | rullante | `snare` |
| 40 | rimshot | `rimshot` |
| 37 | colpo sul cerchio (cross-stick) | `rim` |
| 43 (41, 45) / 48 (47, 50) | tom basso / alto | `tomlo` / `tomhi` |
| 42 / 44 / 46 | charleston chiuso / col pedale / aperto | `hh` / `hhpedal` / `hhopen` |
| 51 / 53 / 59 | ride / campana del ride / ride piatto | `ride` / `bell` / `flatride` |
| 49 / 57 / 55 | crash / sizzle / splash | `crash` / `sizzle` / `splash` |
| 54, 56, 60–64, 69, 70, 75, 80–82 | tamburello, campanaccio, bongo, conga, cabasa, shaker, claves, triangolo | `tambourine`, `cowbell`, `bongohi`, `bongolo`, `congamute`, `conga`, `tumba`, `cabasa`, `shakerup`, `shaker`, `claves`, `trianglemute`, `triangle` |

Tra parentesi le note General MIDI che suonano lo stesso pezzo (`aliases`: il kit ha due tom).
Il kit dichiara quali note ha; le altre non suonano. Il charleston chiuso e quello col pedale
**tagliano** quello aperto (gruppi di choke), come su una batteria vera; lo stesso fanno conga e
triangolo smorzati.

## Kit di campioni

```
public/instruments/drums/<kit>/
  kit.json   { id, name, description, source, url, license, mix, sampleRate,
               notes: { "36": { name: 'kick', group?, chokes?, layers: [{ lo, hi, db, samples: [...] }] } },
               aliases: { "35": 36, ... } }
  *.ogg      Ogg Opus stereo 48 kHz, un file per colpo
  LICENSE
```

- `layers`: strati di velocity (`lo`..`hi`, 1–127) dal più piano al più forte; `samples` sono
  le varianti, alternate a ogni colpo per evitare l'effetto "mitragliatrice".
- `db`: volume dell'attacco dello strato (RMS dei primi 100 ms). Con pochi strati la velocity
  dentro uno strato regola il volume interpolando in dB tra lo strato sotto e il suo (sotto il
  primo, fino a −12 dB a velocity 1).
- `group` / `chokes`: un colpo di una nota con `chokes: ['hh']` spegne in fretta (~0,1 s) le voci
  che suonano di note con `group: 'hh'`.
- Licenza CC0 o comunque compatibile: `npm run licenses` legge i `kit.json` e mette ogni kit in
  `THIRD_PARTY_LICENSES.md` e in Info e licenze.
- I campioni si caricano una volta per sessione, alla prima traccia che usa il kit
  (`InstrumentService`: `fetch` di `instruments/drums/<kit>/` e `decodeAudioData` a 48 kHz, 8 file
  alla volta, ~1 s per il kit Virtuosity). I kit disponibili sono in `DRUM_KITS` (`core/instruments/kit.ts`).

### Kit Virtuosity

Ricavato da [Virtuosity Drums](https://versilian-studios.com/?p=694) 0.925 (CC0, Versilian
Studios / Karoryfer Samples), kit jazz contemporaneo suonato con le bacchette, con lo script
`scripts/build-drumkit.mjs`:

```
node scripts/build-drumkit.mjs <cartella Virtuosity_Drums> [--room 0.3] [--bitrate 128]
```

- La libreria originale (1,1 GB) non è nel repository: si scarica dal sito e si estrae dove si vuole.
- Lo script legge le mappe SFZ del programma "full kit" e mescola i microfoni di cassa, rullante e
  overhead come nel suo mix predefinito (`--room` aggiunge l'ambiente). Tiene 1–7 strati e 1–3
  varianti per pezzo, taglia le code a −60 dB (al massimo 1,5–6 s secondo il pezzo) e applica
  un solo guadagno a tutto il kit, così l'equilibrio tra i pezzi resta quello registrato.
- Risultato: 28 pezzi, 171 file, ~6,3 MB.

## Riproduzione ed export

- `MixService` programma un `AudioBufferSourceNode` per ogni colpo nell'intervallo da suonare,
  con un `GainNode` per la velocity, poi passa per la stessa catena delle tracce audio (effetti,
  volume, pan, mute/solo). Vale sia per la riproduzione sia per il render offline dell'export.
- Strato e guadagno dalla velocity: `velocityLayer` (vedi *Kit di campioni*). Variante: l'ordine
  del colpo tra quelli della stessa nota nella clip, modulo il numero di varianti (lo stesso colpo
  usa sempre lo stesso campione, anche partendo a metà).
- Choke: quando suona un pezzo con `chokes`, le voci ancora in corso del gruppo sfumano
  (`setTargetAtTime`, costante 20 ms).
- Swing (`midiHits`): le semicrome in levare (0,25 e 0,75 di ogni ottavo) si spostano fino a
  1/12 di battito a swing 1 (terzina). Humanize: fino a ±12 ms e ±12 di velocity a humanize 1,
  con un generatore pseudocasuale il cui seme è l'id della clip, quindi due ascolti suonano
  identici e l'export coincide con quello che si è sentito.
- I colpi battuti poco prima del punto di partenza (entro la durata del campione più lungo)
  suonano dalla loro coda, come una clip audio presa a metà; nel loop tutto si ferma alla fine
  dell'intervallo.
- Nella riproduzione i colpi si programmano in anticipo a blocchi: 1,5 s all'avvio, poi
  `PlaybackService` chiama `MixService.pump` ogni 250 ms (un timer, che continua anche con la
  finestra nascosta). Il render offline (export, base della registrazione) li programma tutti
  subito.
- Export: la coda dei colpi vicini alla fine entra in `MixService.tail`; `isComplete` aspetta il
  caricamento dei kit usati; il sample rate naturale tiene conto di quello dei kit.

## Notazione a griglia (MCP)

L'AI legge e scrive gli schemi in una griglia testuale: una riga per strumento, un carattere per
suddivisione, gruppi separati da spazi per movimento.

```
clip c1 · 96 BPM · 4/4 · battute 1-2 · risoluzione 16
kick:   x... ..x. x... .x.. | x... ..x. x.x. ....
snare:  .... X..g .g.. X... | .... X..g .g.. X.gg
hh:     x>x> x>x> x>x> x>x> | x>x> x>x> x>x> x>o.
```

- Simboli: `.` niente, `x` colpo normale (vel 96), `X` accento (vel 120), `>` colpo leggero
  (vel 64), `g` ghost note (vel 40), `o` sulla riga `hh` = charleston aperto.
- `|` separa le battute; le battute sono numerate da 1, come le dice un musicista.
- Risoluzione 16 di default; 12 e 24 per le terzine. Un colpo fuori griglia viene segnalato e
  mostrato con la sua posizione esatta in un elenco a parte.
- Per i dettagli fini (velocity precise, durate) resta disponibile l'elenco degli eventi JSON.

## Strumenti MCP

| Strumento | Uso |
|---|---|
| `list_instruments` | kit disponibili, con note, nomi brevi e simboli della griglia |
| `add_midi_track` | nuova traccia MIDI con strumento e kit |
| `set_midi_clip` | crea o modifica una clip: inizio, tempo, metro, battute, swing, humanize |
| `get_pattern` | schema di una clip in griglia (tutte le battute o un intervallo; risoluzione a scelta) |
| `set_pattern` | scrive uno schema in griglia o in eventi: tutta la clip, alcune battute o alcuni strumenti; `replace` o `merge` |
| `get_state` | come oggi, con tipo della traccia, strumento e clip MIDI (inizio e fine in secondi e battute) |
| `play` | già esiste; l'AI fa ascoltare un passaggio all'utente, che giudica e corregge |

Le operazioni su clip (`move_clip`, `split`, `delete_clip`, `lock_clip`, `set_track`, effetti)
valgono anche per le clip MIDI. La guida `mcp/guide.mjs` spiega la griglia e come tradurre
richieste musicali (sincopi, ghost note, fill, swing) in modifiche.

## Interfaccia (dopo l'MCP)

1. **Traccia MIDI sulla timeline**: clip con i colpi disegnati come piccoli segni per strumento;
   `+` sotto le tracce con il menu Audio / MIDI.
2. **Editor a griglia**: righe per strumento, celle per suddivisione, clic per mettere o togliere
   un colpo, rotella o trascinamento per la velocity.

## Fasi

1. Questa specifica. ✔
2. Modello (v6), kit di campioni, riproduzione ed export; clip MIDI visibili sulla timeline
   come blocchi (con un segno per nota: più in alto le note più alte, più marcati i colpi più
   forti; griglia delle battute della clip). ✔
3. Strumenti MCP e guida: da qui si compone a parole.
4. Disegno dei colpi e editor a griglia.
5. Import/export `.mid`, basso e altri strumenti (`Instrument.type` nuovi, note con `len`).

## Tempo e allineamento

- Ogni clip MIDI ha un **tempo costante suo** (`bpm`, `beatsPerBar`) e la sua griglia parte da
  `start`, che è sempre un 1.
- **Allinea il tempo** (`alignTempo`, `align_tempo`, dialogo esistente) accetta anche le clip MIDI,
  sia come riferimento sia come destinazione (internamente una clip MIDI è vista come una clip
  audio con tempo costante che parte dal suo `start`: `midiTempo`, `asGridClip`; lo stesso vale per
  l'aggancio ai battiti durante il trascinamento e per la griglia disegnata):
  - **MIDI come riferimento**: le clip audio raggiungono il `bpm` della clip MIDI (stretch o
    varispeed, come oggi). Con "allinea le battute" i loro 1 si spostano su quelli della griglia
    MIDI.
  - **MIDI come destinazione**: cambia solo `bpm` (le note restano in battiti, nessun render).
    Con "allinea le battute" `start` si sposta sull'1 più vicino del riferimento audio, anche
    se la sua griglia ha una mappa delle battute (vale il tempo medio).
  - Con "in mezzo" le clip MIDI contano come le altre nella media.
- Seguire battuta per battuta un brano dal tempo variabile (clip MIDI agganciata alla mappa di
  una sorgente) è rimandato a dopo.
