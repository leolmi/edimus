# Tracce MIDI e strumenti

Obiettivo: generare tracce suonate da strumenti virtuali (batteria, basso, pianoforte e fiati: tromba, trombone e sax tenore),
componendole soprattutto a parole tramite un'AI collegata con MCP. Altri strumenti verranno dopo,
sullo stesso modello.

Stato: fasi 2–4 fatte (modello, kit, riproduzione ed export, clip sulla timeline, strumenti
MCP e guida, traccia di batteria dal "+" ed editor delle note); della fase 5 sono fatti
il basso, il pianoforte con il suo pedale, la tromba, il trombone e il sax tenore e l'import/export `.mid` di tutti; da fare altri strumenti
e i kit registrabili (vedi *Kit registrabili*, fatte le fasi 1 e 2).

## Principi

- **Note, non audio.** Il montaggio salva le note e l'app le suona. Tutto resta modificabile, a
  mano e dall'AI, e non si crea nessun file audio. Il modello resta non distruttivo.
- **Contenuto MIDI, formato JSON.** Gli eventi sono quelli del MIDI (nota, velocity, durata),
  scritti nel `.edimus` come JSON. I file `.mid` serviranno solo per import ed export.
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

Instrument { type: 'drums' | 'bass' | 'piano' | 'trumpet' | 'trombone' | 'sax'; kit: string /* id del kit, es. 'virtuosity', 'growly', 'steinway', 'vsco', 'iowa', 'olds', 'vcsl-tenor' */ }

MidiClip {
  kind: 'midi';           // distingue le clip MIDI da quelle audio (isMidiClip)
  id: string;
  start: number;          // s timeline, come le clip audio
  bpm: number;            // tempo della clip (20..400)
  beatsPerBar: number;    // metro: battiti per battuta (default 4)
  beatUnit?: 8;           // nota del battito: 8 nei metri in ottavi (6/8, 9/8, 12/8...); assente = 4
  bars: number;           // lunghezza in battute, intera (≥ 1)
  notes: MidiNote[];
  pedal?: PedalSpan[];    // pedale di risonanza del pianoforte (gli altri strumenti lo ignorano)
  swing?: number;         // 0..1, ritarda le semicrome pari (0 = dritto)
  humanize?: number;      // 0..1, piccole variazioni di tempo e velocity (deterministiche)
  locked?: boolean;
  muted?: boolean;        // silenziata: le sue note non suonano
}

MidiNote {
  beat: number;      // posizione dall'inizio della clip, in battiti (0.25 = una semicroma in 4/4)
  note: number;      // numero di nota MIDI; per la batteria la mappa General MIDI
  vel: number;       // velocity 1..127
  len?: number;      // durata in battiti; la batteria la ignora (i colpi suonano per intero)
  tie?: boolean;     // legata alla clip successiva (solo con `len`, vedi *Legature tra clip*)
}

PedalSpan { beat: number; len: number }   // pedale giù, in battiti dall'inizio della clip
```

- Note di basso, pianoforte e fiati: altezza reale (C4 = 60, il Mi a vuoto del basso è E1 = 28), sempre con `len`.
  Un accordo sono più note con lo stesso `beat`.
- **Pedale** (`core/montage/pedal.ts`): pressioni in ordine, dentro la clip e mai sovrapposte; due pressioni
  attaccate sono un cambio di pedale. È in battiti come le note, quindi segue tempo, tagli, trim e copie della
  clip (un taglio dentro una pressione la divide in due). `withPedal` lo normalizza e toglie il campo quando è vuoto.

- Lunghezza sulla timeline di una clip MIDI: `bars · beatsPerBar · 60 / bpm` (`midiClipLength`,
  `TimelineService.clipLength`).
- **Metri in ottavi** (`beatUnit: 8`): il battito è la croma, quindi `bpm` conta le crome (6/8 a
  60 semiminime puntate = 180) e `beat` delle note è in crome. Lunghezze, griglia delle battute,
  allineamento e aggancio restano gli stessi; cambiano l'etichetta (`meterLabel`: `6/8`), le
  risoluzioni della griglia (solo quelle con passi interi per croma: 8, 16, 24, 32, 48), lo swing
  (sempre sulle semicrome in levare) e il tempo degli effetti a tempo (`trackBpm` lo riporta in
  quarti). Nei metri composti (6/8, 9/8, 12/8) l'editor schiarisce le crome interne ai gruppi di tre.
- Tempo, metro e battute di una clip si cambiano con *Tempo e metro…* (menu della clip o
  intestazione dell'editor; `EditService.editMidiClip`, `retimeMidiClip` in `midi.ts`) o con
  `set_midi_clip`: le note restano sui loro battiti, con meno battute quelle fuori si perdono.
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
- Formato del file: **versione 6** (aggiunge solo tracce e clip MIDI, nulla da convertire); la **versione 8**
  aggiunge il tipo `piano` e il pedale, perché le versioni precedenti dell'app rifiutino il file invece di leggere il
  pianoforte come una batteria, la **versione 9** il tipo `trumpet` e la **versione 14** i tipi `trombone` e `sax`, per lo stesso motivo. La
  lettura (`sanitizeMidiClip`) riporta i valori negli intervalli, scarta le clip inutilizzabili e
  dà alle tracce MIDI senza strumento (o con un tipo o un kit sconosciuti) il kit predefinito del tipo.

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
public/instruments/<tipo>/<kit>/        (tipo: drums, bass, piano, trumpet, trombone, sax; kit forniti con l'app)
kits/<tipo>/<kit>/                      (kit solo scaricabili dal catalogo, kits/catalog.json)
  index.json { format, kits: [{ instrument, id }] }   // generato da `npm run kits` (vedi *Kit registrabili*)
  kit.json   { format, id, version, instrument?, name, label, summary, description, source, url, license, mix, sampleRate,
               notes: { "36": { name: 'kick', group?, chokes?, layers: [{ lo, hi, db, samples: [...], loop? }] } },
               aliases: { "35": 36, ... },
               pitched?, polyphonic?, range?: { lo, hi }, release? }      // strumenti intonati (basso, pianoforte, fiati)
  *.ogg      Ogg Opus 48 kHz, un file per colpo
  LICENSE
```

- La cartella del kit dipende dal suo tipo (`instrument`: `virtuosity` → `drums`, `meatbass`, `growly`, `sneakybass`, `swagbass`, `pastabass`, `fretless` e `fretless-soft` →
  `bass`, `steinway` e le tastiere → `piano`, `vsco` e `iowa` → `trumpet`, `olds` → `trombone`, `vcsl-tenor` → `sax`). Gli id sono unici tra tutti i tipi. I kit disponibili li trova a runtime `KitRegistryService`
  (vedi *Kit registrabili*); il predefinito di ogni tipo è in `DEFAULT_KITS` (`core/instruments/kit.ts`) ed è l'unico fornito
  con l'app: gli altri bassi, Iowa e le tastiere stanno in `kits/` nel repository e si scaricano dal catalogo (gli script `build-*` li scrivono lì).
  Il nome mostrato nell'interfaccia è `label` del `kit.json` nella lingua dell'app (assente: `name`), con `summary` come suggerimento.
- **Kit intonati** (`pitched: true`): `notes` contiene solo le note campionate; ogni nota di `range`
  suona la campionata più vicina (a pari distanza quella sopra) a velocità `2^(semitoni/12)`
  (`kitVoice`). Le note durano `len` e si spengono con una dissolvenza di `release` secondi. Con
  `polyphonic: true` (pianoforte) suonano insieme, senza una nota alla volta (vedi *Riproduzione ed export*).

- `layers`: strati di velocity (`lo`..`hi`, 1–127) dal più piano al più forte; `samples` sono
  le varianti, alternate a ogni colpo per evitare l'effetto "mitragliatrice".
- `db`: volume dell'attacco dello strato (RMS dei primi 100 ms; dei primi 0,4 s per il pianoforte, tra 0,1 e 1,1 s per tromba, trombone e sax, che hanno un attacco più lento). Con pochi strati la velocity
  dentro uno strato regola il volume interpolando in dB tra lo strato sotto e il suo (sotto il
  primo, fino a −12 dB a velocity 1).
- `loop` (facoltativo, solo kit intonati): `{ start, end }` in secondi del campione, il tratto ripetuto finché la nota è tenuta
  (organi, synth). Il file contiene già la dissolvenza tra fine e inizio del tratto e prosegue un poco oltre; dopo la decodifica
  `joinLoop` ricongiunge gli ultimi 10 ms, perché le piccole differenze della codifica Opus si sentirebbero come un tic a ogni giro.
  Una versione dell'app che non conosce il campo suona il campione una volta sola: `KIT_FORMAT` non cambia.
- `group` / `chokes`: un colpo di una nota con `chokes: ['hh']` spegne in fretta (~0,1 s) le voci
  che suonano di note con `group: 'hh'`.
- Licenza CC0 o comunque compatibile: `npm run licenses` legge i `kit.json` e mette ogni kit in
  `THIRD_PARTY_LICENSES.md` e in Info e licenze.
- I campioni si caricano una volta per sessione, alla prima traccia che usa il kit
  (`InstrumentService`: file letti da `KitStore.read` e `decodeAudioData` alla frequenza del kit, 8 file
  alla volta, ~1 s per il kit Virtuosity). Un file che manca o non si decodifica fa tacere solo il suo strato (avviso in console).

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

### Basso Growly

Ricavato da [Growlybass](https://github.com/sfzinstruments/karoryfer.growlybass) 1.002 (CC0,
Karoryfer Samples), uno Squier Jazz Bass suonato con le dita e registrato in diretta, con lo
script `scripts/build-basskit.mjs`:

```
node scripts/build-basskit.mjs <cartella Growlybass> [--layers 4] [--rr 2] [--max 5] [--bitrate 64]
```

- La libreria originale (160 MB) non è nel repository: si scarica dalle release del repository e si
  estrae dove si vuole.
- Usa le note tenute della mappa "clean": 14 note campionate ogni 3 semitoni da C#1 (25) a D#4 (63).
  La mappa SFZ le mette un'ottava sopra (come si scrive il basso): lo script le riporta all'altezza
  reale. Tiene 4 strati di velocity e 2 varianti, toglie il silenzio prima dell'attacco, taglia a
  −60 dB (al massimo 5 s) e applica un solo guadagno a tutto lo strumento.
- Estensione suonata (`range`): A0 (21)–G4 (67); `release` 0,06 s. Risultato: 112 file mono, ~4,5 MB.

### Contrabbassi Meatbass e Sneakybass

Ricavati da [Meatbass](https://github.com/sfzinstruments/karoryfer.meatbass) 1.001 e
[Sneakybass](https://github.com/sfzinstruments/karoryfer.sneakybass) 1.000 (CC0, Karoryfer Samples):
lo stesso contrabbasso Otto Rubner del 1958, pizzicato, con lo script `scripts/build-uprightkit.mjs`:

```
node scripts/build-uprightkit.mjs meatbass|sneakybass <cartella della libreria> [--max 5] [--bitrate 64]
```

| | Suono | Note campionate | Strati × varianti | File |
|---|---|---|---|---|
| `meatbass` | caldo, attacco definito | 14, ogni 3 semitoni da A0 a C4 | 4 × 2 | 112, ~2,8 MB |
| `sneakybass` | scuro e morbido, suonato pianissimo, attacco più lento (~25 ms) | 37, ogni semitono da C1 a C4 | 1 × 4 | 148, ~3,4 MB |

- Delle librerie originali (non nel repository) servono solo la cartella dei pizzicati
  (`Samples/pizz`, `Samples/pluck`) e `LICENSE`. I nomi dei file di Sneakybass sono un'ottava sopra.
- Lo script misura l'intonazione di ogni nota e la corregge (fino a ~60 cent sulle corde gravi), compensa
  il 70% delle differenze di volume tra le note (Sneakybass cala molto salendo), toglie il rumore
  delle dita prima dell'attacco, taglia a −55 dB (al massimo 5 s) e applica un solo guadagno a tutto lo
  strumento, scelto perché i tre bassi suonino ugualmente forti.
- Con un solo strato la velocity di Sneakybass cambia solo il volume (fino a −12 dB), non il timbro.
- Estensione suonata come quella di Growly (A0–G4): cambiando basso nessuna nota si perde. `release` 0,08 s.

### Bassi elettrici Swagbass, Pastabass e fretless

Stesso script dei contrabbassi (`build-uprightkit.mjs <id> <cartella>`), solo scaricabili, con lo stesso volume percepito di Meatbass
sulle stesse linee. I picchi d'attacco oltre −1 dBFS sono limitati.

| | Suono | Note campionate | Strati × varianti | Fonte |
|---|---|---|---|---|
| `swagbass` | pieno, corde lisce consumate, attacco che cresce molto con la velocity | 19, da A0 ad A4 | 3 × 2 | [Swagbass](https://github.com/sfzinstruments/karoryfer.swagbass), CC0 |
| `pastabass` | morbido e uniforme, suonato con le dita | 16, ogni 3 semitoni da E1 a C#5 | 4 × 2 | [Pastabass](https://github.com/sfzinstruments/karoryfer.pastabass) (`fetuccine`), CC0 |
| `fretless` | senza tasti, cantabile | 9, da E1 a C4 | 3 × 1 | [Otto's Fretlessbass](https://musical-artifacts.com/artifacts/361), pubblico dominio |
| `fretless-soft` | senza tasti, più semplice | 5, da B0 a G2 | 1 × 1 | [LightCool](https://musical-artifacts.com/artifacts/5323), pubblico dominio |

- I due fretless sono SoundFont con campioni di 0,4–2 s: `scripts/extract-fretless.mjs otto|forfs <file.sf2> <cartella>` li prolunga a 5 s
  con il loro loop, facendoli calare e scurire come una corda; la cartella è quella da dare a `build-uprightkit.mjs`. Il file si scarica
  a mano dal sito.
- Le varianti ottenibili con l'equalizzatore (es. più scure) non sono kit a parte.

### Pianoforte Steinway B

Ricavato dallo Steinway B di [VCSL](https://github.com/sgossner/VCSL) (CC0, Versilian Community Sample
Library), microfoni vicini, note senza pedale, con lo script `scripts/build-pianokit.mjs`:

```
node scripts/build-pianokit.mjs <cartella> [--max 10] [--bitrate 96]
```

- La libreria non è nel repository: `<cartella>` è una copia di VCSL o una cartella con il suo `LICENSE` e i
  file di `Chordophones/Zithers/Grand Piano, Steinway B/NoSus` (515 MB; nei nomi `#` può essere `s`).
- 42 note campionate a toni interi da A#0 (22) a G#7 (104) × 3 strati di velocity (fino a 58, 90, 127), una
  sola variante.
- Gli strati sono registrati quasi allo stesso volume: lo script dà a ognuno quello della sua velocity (curva
  di potenza 1,6: −4,8 dB a 90, −10,9 dB a 58), così il volume cresce senza salti, e dimezza le differenze di
  volume tra le note. Taglia a −55 dB, al massimo a 10 s con 2 s di dissolvenza.
- Estensione suonata: gli 88 tasti, A0 (21)–C8 (108); `release` 0,25 s. Risultato: 126 file stereo, ~14 MB;
  decodificati occupano ~400 MB di memoria (il motivo del limite a 10 s), solo se un montaggio lo usa.

### Tastiere

Kit del tipo `piano` (nell'interfaccia *Pianoforte e tastiere*): stesso comportamento del pianoforte, compresi pedale e due righi.
Li costruisce `scripts/build-keyskits.mjs` da strumenti SFZ liberi (fonti, licenze e parametri in `KITS`, in testa allo script):

```
node scripts/build-keyskits.mjs <cartella> [--only rhodes,organ] [--out kits/piano]
```

- Dodici kit, tutti solo scaricabili (`kits/piano/`, ~34 MB): `rhodes` (jRhodes3d, CC-BY 4.0), `wurlitzer`, `pianet` e
  `cp80` (Greg Sullivan, CC-BY 3.0), `dx7`, `organ`, `organ-perc`, `organ-rock`, `synth-strings`, `synth-strings-2`,
  `synth-brass` e `synth-choir` (FreePats, CC0).
- Lo script legge dall'SFZ campione, intonazione e loop di ogni tasto e velocity; se uno strato è campionato su altre note le porta
  all'altezza della nota del kit. I suoni che si spengono sono scritti per intero (al massimo 10 s), quelli tenuti con il loro `loop`.
- Organi e synth hanno un solo strato: la velocity ne cambia solo il volume.

### Tromba Iowa

Ricavata dalla [tromba in Si♭](https://theremin.music.uiowa.edu/MISBbtrumpet.html) degli University of Iowa
Musical Instrument Samples: una Bach Stradivarius suonata con vibrato in camera anecoica (Aren Van Houzen,
2003), con lo script `scripts/build-trumpetkit.mjs`:

```
node scripts/build-trumpetkit.mjs <cartella> [--bitrate 80]
```

- Licenza: uso libero "for any projects, without restrictions" (pagina della raccolta; non c'è un file di licenza,
  quello del kit lo scrive lo script).
- `<cartella>` contiene i 12 file `Trumpet.vib.{pp,mf,ff}.{E3B3,C4B4,C5B5,C6D6}.aiff` (83 MB), ognuno una scala
  cromatica: lo script la divide nelle sue note e controlla che siano quelle attese, con la loro altezza.
- 35 note, ogni semitono da E3 (52) a D6 (86), × 3 strati: *pp* fino a velocity 50, *mf* fino a 80, *ff* sopra.
- Le note gravi e medie hanno la fondamentale debole (−20 dB sul *ff* di D4): un equalizzatore scelto a orecchio
  (+9 dB sotto i 520 Hz, −3 dB sopra i 3 kHz) dà il corpo. Lo script corregge l'intonazione (fino a 28 cent), dà a ogni
  strato il volume della sua velocity (come per il pianoforte) e compensa il 70% delle differenze tra le note, che salendo
  crescono di oltre 10 dB.
- Suona una nota alla volta, come il basso. Non c'è il legato (ogni nota riparte con il suo attacco) e un campione dura
  4–5 s, senza loop. Senza ambiente: il riverbero va messo sulla traccia.
- Estensione suonata: quella campionata; `release` 0,07 s. Risultato: 105 file mono, ~7 MB.
- Alternative ascoltate: la Iowa senza equalizzatore. Ascoltata nei pezzi, il vibrato registrato nei campioni la rende poco
  adatta alle melodie tenute: per queste c'è la tromba VSCO, il kit predefinito.

### Tromba VSCO

Ricavata dalla tromba di [VSCO 2 CE](https://github.com/sgossner/VSCO-2-CE) (CC0, Versilian Studios Chamber Orchestra,
Community Edition): suono aperto e fermo, **senza vibrato**, ripreso in una sala, con lo script `scripts/build-vscotrumpet.mjs`:

```
node scripts/build-vscotrumpet.mjs <cartella> [--max 10] [--bitrate 96]
```

- `<cartella>` è una copia di VSCO 2 CE o una cartella con il suo `LICENSE` e `Brass/Trumpet/sus` (20 file wav, 39 MB). I nomi dei
  file sono un'ottava sotto (C3 è il Do centrale): lo script prende la nota dall'altezza misurata.
- 10 note campionate a terze minori da F3 (53) a C6 (84) × 2 strati: quello piano (`v1`, morbido e un po' soffiato) fino a velocity
  110, quello forte (`v3`) sopra. Lo strato piano è registrato molto più basso (fino a −20 dB): lo script dà a ogni strato il
  volume della sua velocity, come per la Iowa, e compensa il 70% delle differenze tra le note.
- Lo script corregge l'intonazione (al massimo 8 cent), taglia da poco prima del soffio dell'attacco (−40 dB dal picco) e a
  −50 dB, al massimo 10 s con 1,5 s di dissolvenza. Stereo, con l'ambiente della sala.
- Estensione suonata: quella della Iowa, E3 (52)–D6 (86), così cambiando kit nessuna nota si perde; le note tra quelle campionate
  suonano la più vicina spostata (fino a un semitono e mezzo), con un timbro appena diverso. `release` 0,1 s. Risultato: 20 file, ~2,8 MB.
- Scelta ascoltando la stessa frase con: Iowa senza vibrato (mf e pp), VSCO aperta piano e forte, con sordina straight e Harmon.
  Per una melodia più naturale: note un poco dopo il tempo, attacchi morbidi, un riverbero e un equalizzatore leggero sulla traccia.

### Trombone Olds e sax tenore VCSL

Il resto di una sezione fiati con la tromba VSCO: due strumenti CC0 senza vibrato, ripresi in sala come lei, con lo stesso
script `scripts/build-hornkit.mjs`:

```
node scripts/build-hornkit.mjs trombone <cartella VSCO-2-CE> [--max 10] [--bitrate 96]
node scripts/build-hornkit.mjs sax <cartella VCSL> [--max 10] [--bitrate 96]
```

- **Trombone** (`olds`): trombone tenore Olds Super degli anni '50 di [VSCO 2 CE](https://github.com/sgossner/VSCO-2-CE),
  `Brass/OldTrombone/Sustain` (cartella con `LICENSE` e quella dei campioni, 136 file, 200 MB). 16 note da F2 (41) a G4 (67)
  × 3 strati scelti tra i 5 registrati: `v1` (morbido) fino a velocity 70, `v3` (pieno) fino a 105, `v5` (squillante) sopra; il
  G4 ha solo `v2` e `v5`, e `v2` fa anche da `v1` e `v3`. Gli strati forti durano 3–4 s, i piani 6–10. Estensione E2 (40)–B♭4 (70).
  Le note gravi forti partono con un colpo oltre 0 dBFS: un limitatore (`alimiter`) toglie solo i picchi dell'attacco, sotto −1 dBFS,
  senza cambiare il corpo che dà il volume. Risultato: 48 file, ~5,5 MB. Scartati per ora `Short` (3 dinamiche con round robin) e
  `Fall`: il formato dei kit non ha articolazioni.
- **Sax tenore** (`vcsl-tenor`): [VCSL](https://github.com/sgossner/VCSL), `Aerophones/Reed Aerophones/Tenor Saxophone/Non-Vibrato`
  (46 file, 96 MB). 23 note a toni interi da A♭2 (44) a E6 (88) × 2 strati: `vl2` fino a velocity 100, `vl3` sopra; 5–10 s.
  Estensione A♭2–E6, sopra E♭5 è il registro sovracuto. Risultato: 46 file, ~6,4 MB. Scartati per ora `Vibrato` e `Staccato`.
- I nomi dei file di entrambe le librerie sono un'ottava sotto (C3 è il Do centrale): la nota è quella del nome più 12;
  l'intonazione si misura solo intorno a quella nota (alcune note gravi del sax hanno la fondamentale debole e una ricerca
  libera troverebbe l'ottava sopra). Le note sono già intonate (al massimo 2 cent). Taglio, dissolvenze, volume per velocity
  e livello (−17 dBFS a velocity 127, come la tromba) come per la tromba VSCO; `release` 0,1 s.
- Scartato MTG.SoloSax: campioni di 4 s fatti per il loop (edimus non ha i loop), CC-BY e stonati.

## Kit registrabili

Fatte tutte le fasi (vedi *Fasi*). Obiettivo: un kit nuovo non richiede nessuna modifica al codice. Basta che la sua
cartella stia in una cartella di kit, messa lì a mano o scaricata dal catalogo del repository GitHub. I **tipi** di
strumento restano nel codice (`InstrumentType`: editor, griglia, MCP, import `.mid` dipendono dal tipo): un kit può
essere solo di un tipo che l'app conosce.

### Il kit

La cartella e il `kit.json` restano quelli di *Kit di campioni*, con qualche campo in più:

```
<tipo>/<id>/              la cartella si chiama come instrument e id del kit.json
  kit.json
  *.ogg                   i file citati in samples (Ogg Opus; anche wav e flac, decodificati dal browser)
  LICENSE                 consigliato: licenza e attribuzione dei campioni
```

```ts
kit.json {
  format: 1;                         // versione del formato dei kit; l'app rifiuta quelli più nuovi del suo KIT_FORMAT
  id: string;                        // [a-z0-9-], unico; è quello scritto nel montaggio
  version: string;                   // versione del kit (semver: 1.0.0), per gli aggiornamenti dal catalogo
  instrument: InstrumentType;        // obbligatorio nei kit nuovi (assente = drums, solo per compatibilità)
  label?: { it: string; en: string } // nome nell'interfaccia; assente = name
  summary?: { it: string; en: string } // una riga di descrizione nell'interfaccia; assente = description
  ...                                // name, description, source, url, license, mix, sampleRate, notes, aliases,
                                     // pitched, polyphonic, range, release: come oggi
}
```

- I nomi dei kit sono nel `kit.json` (`label`), anche per quelli forniti con l'app (le chiavi `kit.<id>` di i18n non ci sono più).
- **Validazione** alla scoperta (`validateKit`, funzione pura in `core/instruments/kit.ts`): `format` supportato, `id` uguale
  alla cartella e `instrument` uguale alla cartella del tipo, tipo conosciuto, almeno una nota con almeno uno strato e un campione;
  per un kit intonato anche `range`. Un kit non valido non entra nei menu: compare nella finestra *Strumenti* con il motivo.
  I file dei campioni non si controllano alla scoperta: uno che manca al caricamento fa tacere solo il suo strato, con un avviso.

### Dove stanno

| Origine | Neutralino | Web |
|---|---|---|
| **forniti** con l'app | `instruments/` tra gli asset (da `public/instruments/`) | uguale |
| **utente** (scaricati o aggiunti) | cartella `kits/` accanto all'app (dai sorgenti `tools/kits/`, fuori da git, come yt-dlp) | Origin Private File System, cartella `kits/` |

- I kit forniti sono elencati in `instruments/index.json`, generato in build (`npm run kits`, lanciato anche da `package`):
  il browser non può elencare una cartella servita.
- I kit utente si trovano scorrendo `kits/<tipo>/<id>/kit.json`. Una cartella senza `kit.json` è un download non finito:
  si ignora e si cancella.
- **Stesso id** in tutte e due: vince la versione più alta, a pari versione quello fornito. Così un aggiornamento dal
  catalogo di un kit fornito non tocca la cartella dell'app.
- Gli aggiornamenti dell'app non toccano `kits/`.

### Porta `KitStore`

Una porta nuova in `core/platform/` (implementata in `src/platform/neutralino/` e `src/platform/web/`); cade il principio
"non serve una porta nuova" di *Principi*.

```ts
KitStore {
  list(): Promise<KitEntry[]>;                       // kit forniti e utente, validati
  read(entry: KitEntry, file: string): Promise<ArrayBuffer>;
  install(instrument, id, files: AsyncIterable<{ name, data }> | Iterable<…>): Promise<void>; // scrive kit.json per ultimo
  remove(entry: KitEntry): Promise<void>;            // solo kit utente
  chooseFolder(title): Promise<KitFolder | null>;     // una cartella scelta dall'utente, da aggiungere come kit
  reveal?(): Promise<void>;                          // apre la cartella kits/ (solo Neutralino)
}
KitFolder { name; files: { name; read(): Promise<ArrayBuffer> }[] }
KitEntry { instrument; id; origin: 'builtin' | 'user'; kit?: DrumKit; problem?: KitProblem; size?: number }  // kit se valido, altrimenti problem
```

- *Aggiungi da cartella*: `KitRegistryService.addFromFolder` legge il `kit.json` della cartella scelta (`chooseFolder`: Neutralino `os.showFolderDialog`, web `<input webkitdirectory>`), lo controlla con `validateKit` usando `instrument` e `id` del `kit.json` (la cartella può chiamarsi in un altro modo) e passa i suoi file, non le sottocartelle, a `install`.
- `InstrumentService` legge i file da `KitStore.read`. Per i kit forniti le due implementazioni usano `fetch`
  (codice comune in `core/instruments/kit-files.ts`: `listBuiltinKits`, `readBuiltinFile`, `kitEntry`).
- `KitRegistryService` (`core/instruments/kit-registry.service.ts`) tiene i kit trovati (`entries`, signal) e quelli
  usabili (`available`, uno per id). Si riempie all'avvio e con `refresh()` (da chiamare alla fine di un download, alla
  rimozione di un kit e con *Aggiorna* nella finestra *Strumenti*, fase 3). Un kit utente aggiornato o tolto si ricarica
  al prossimo uso.
- **Predefinito** di ogni tipo: resta nel codice (`DEFAULT_KITS: Record<InstrumentType, string>`) e deve essere un kit
  fornito, così c'è sempre.
- Ordine nei menu: i forniti nell'ordine di `index.json`, poi quelli utente per nome.

### Catalogo

- Il catalogo sta nel repository degli aggiornamenti (impostazione `updateRepo`, ramo `master`), in `kits/catalog.json`.
  Lo genera `npm run kits` da tutti i kit del repository, forniti e no. Per i file di testo (senza byte nulli: `kit.json`, `LICENSE`)
  dimensione e sha256 sono quelli con i fine riga LF, come li conserva git e li serve `raw.githubusercontent.com`, qualunque cosa ci sia nella copia di lavoro.
- I kit solo scaricabili stanno in git in `kits/<tipo>/<id>/`. Quelli forniti restano in `public/instruments/`.
- I file si scaricano uno per uno da `raw.githubusercontent.com`, che risponde con CORS: lo stesso codice funziona anche
  nella versione web e non serve estrarre uno zip.

```ts
catalog.json {
  format: 1;
  kits: {
    id, version, instrument, format, label, summary, license, source, url;
    path: string;                          // cartella nel repository: public/instruments/piano/steinway
    preview: { path: string; size: number; sha256: string };    // <path>/_preview.ogg, vedi *Anteprime*
    files: { name: string; size: number; sha256: string }[];   // kit.json compreso
  }[]
}
```

- **Download** (`KitCatalogService`, in `core/instruments/`):
  - scarica i file e ne controlla dimensione e sha256;
  - passa tutto a `KitStore.install`, che scrive `kit.json` per ultimo;
  - un errore lascia la cartella senza `kit.json`, che sparirà alla scoperta successiva;
  - mostra l'avanzamento in MB e si può annullare;
  - alla fine `registry.refresh()`, anche dopo un errore (la cartella senza `kit.json` si cancella lì).
- **Anteprime**: `_preview.ogg` nella cartella di ogni kit del repository (Ogg Opus a 96 kbit/s, circa 10 s, 120 KB), una breve frase uguale per tutti i kit
  di uno strumento (accordi lenti per i pad, cioè i polifonici con `release` di almeno 0,5 s) e portata a un livello simile, per confrontarli.
  - Le genera `npm run previews` (senza argomenti quelle che mancano; `-- <id>` per rifarne una, `-- --all` tutte), poi `npm run kits`,
    che rifiuta un kit senza anteprima. Lo script le riconosce dal nome e non le mette tra i `files` del kit: non si scaricano con lui e rifarle non ne cambia la versione.
    La build le lascia fuori dall'app (`ignore` in `angular.json`).
  - Frase e sintesi sono in `core/instruments/kit-preview.ts`, puro: lo usano lo script e l'app.
  - Nell'app (`KitPreviewService`) quella di un kit del catalogo si scarica solo quando la si chiede, con lo stesso controllo dei file;
    un kit installato suona la frase con i suoi campioni, quindi senza rete e anche se è stato aggiunto a mano.
  - Una per volta, all'ascolto diretto (senza master); mette in pausa il montaggio e si ferma quando il montaggio parte, si cambia strumento o si chiude la finestra.
- **Aggiornamenti**: un kit installato con una versione più vecchia di quella del catalogo mostra *Aggiorna*. Il catalogo
  si legge all'apertura della finestra *Strumenti*, mai in automatico.
- Un kit del catalogo con `format` più nuovo dell'app compare con *Richiede una versione più recente di edimus*.
- Nel catalogo entrano solo kit con licenza compatibile (CC0, CC-BY, o comunque da poter redistribuire), come quelli forniti.

### Montaggio con un kit che non c'è

- `Instrument.kit` resta l'id scritto, anche quando il kit manca (`withValidMidi` in `montage-file.ts` sostituisce solo un id
  che non è `[a-z0-9-]`). Non serve cambiare la versione del formato del montaggio.
- In riproduzione e nell'export la traccia suona con il kit predefinito del tipo (`KitRegistryService.played`; i metodi di
  `InstrumentService` accettano l'`Instrument` e lo risolvono). Prima che i kit siano elencati nessun kit risulta mancante.
- La traccia mostra un avviso: icona `warning` al posto della nota sull'intestazione, con *Kit «id» non installato* come
  suggerimento, e una riga nella scheda Info con *Scarica…* (apre la finestra *Strumenti* e scarica il kit; se il catalogo non lo ha lo dice); il menu *Strumento* mostra il kit mancante, non selezionabile.
- L'export avvisa prima di partire se una traccia con clip usa un kit sostituito (*Esporta comunque* / *Annulla*).
- `set_track` e `add_midi_track` accettano solo kit installati; `get_state` segna la traccia con `kitMissing` e `playedKit`.

### Montaggi già fatti

Quando Growly, Sneakybass e Iowa usciranno dall'app, i montaggi che li usano li troveranno mancanti. Lo stesso succede a un
montaggio aperto su un altro PC, che non ha i kit utente di chi l'ha fatto.

- **Non è una questione di formato.** Un kit mancante dipende da cosa c'è installato, non da quando è stato salvato il
  file: la versione del formato non cambia per i kit e `parseMontage` (pura, non conosce i kit installati) non tocca i kit. Scartata
  l'idea di un formato 13 che sostituisce gli id dei kit tolti: perderebbe la scelta, mentre l'id conservato fa tornare il
  suono giusto appena il kit si installa.
- **Il formato ha il suo meccanismo generale**, già fatto: un file di un formato più vecchio si apre aggiornato e risulta
  modificato finché non si salva, con il messaggio *Montaggio aggiornato* ([data-model.md](data-model.md), *Montaggio
  aggiornato all'apertura*). Un file più nuovo dell'app non si apre (*aggiorna l'app*).
- **All'apertura** dalla finestra (`DocumentService.offerMissingKits`, dopo `confirmUpgrade`), finiti l'eventuale messaggio *Montaggio aggiornato* e l'elenco dei kit
  (`KitRegistryService`), se tracce con clip usano kit mancanti l'app chiede con `AskService`: *Il montaggio usa kit non
  installati: Growly, Iowa. Le loro tracce suonano con il kit predefinito.* (*Scarica* / *Più tardi*).
  - *Scarica* legge il catalogo (mai letto senza che l'utente lo chieda) e scarica i kit che ci sono, con l'avanzamento
    della finestra *Strumenti*; alla fine `registry.refresh()` e le tracce suonano con il loro kit. Il montaggio non
    cambia, quindi non risulta modificato e non va salvato.
  - Un kit che il catalogo non ha resta mancante, e il messaggio finale lo dice: la traccia continua a suonare con il
    predefinito e dalla scheda Info si può sceglierne un altro (allora sì, una modifica da salvare).
  - Senza rete o con il download annullato tutto resta com'è; avviso sull'intestazione e *Scarica* nella scheda Info
    restano disponibili.
- L'MCP non chiede nulla all'apertura: `get_state` segna le tracce con `kitMissing` e l'AI propone `install_kit` all'utente (fase 4).

### Licenze

- `npm run licenses` continua a elencare i kit forniti.
- I kit utente compaiono in *Info e licenze*, in una sezione *Kit installati*, con `source`, `url`, `license` e il testo di
  `LICENSE` se c'è, letti a runtime.
- I kit aggiunti a mano sono responsabilità di chi li aggiunge: l'app mostra la loro licenza e non la controlla.

### Interfaccia

- Finestra **Strumenti** (`features/kits/kits-dialog.component.ts`, `openKitsDialog`), aperta dal menu *Strumento* della scheda Info (*Altri kit…*), da *Scarica…* di un kit mancante, dalla domanda all'apertura di un montaggio e dall'Aiuto (scheda Info, *Strumenti…*).
  Barra a sinistra con le categorie (una per tipo di strumento, con il numero di kit; *Non validi* solo se
  ce ne sono) e al centro i kit di quella scelta; nelle finestre strette la barra va sopra. Aperta da una traccia o per scaricare kit mancanti parte dalla categoria di quello strumento
  (`KitsDialogData.instrument`). Sopra i kit una ricerca (parole tutte presenti in id, nome o descrizione, nelle
  due lingue per il catalogo) e il filtro *Tutti* / *Installati* / *Da scaricare*. L'elenco ha altezza fissa e scorre;
  avanzamento del download e messaggi restano sotto. Ogni kit ha nome, descrizione, l'anteprima (▶ / ■) e le informazioni (si aprono sotto la riga:
  autore e origine, pagina, licenza con il testo di `LICENSE`, che per un kit del catalogo si scarica in quel momento). Nella categoria:
  - **installati**: nome, origine (fornito / scaricato / aggiunto: un kit utente risulta scaricato se il catalogo ha la stessa versione), versione, dimensione, licenza, *Rimuovi* (solo kit utente).
    Rimuovere un kit usato nel montaggio aperto lo chiede prima, con `AskService`.
  - **nel catalogo**: quelli non installati, con dimensione e *Scarica*; quelli più nuovi di quello installato, con *Aggiorna*.
  - **non validi**: cartella e motivo (`kitProblem.<codice>`), con *Rimuovi* per quelli utente.
  - In fondo: *Aggiungi da cartella…*, *Apri la cartella dei kit* (Neutralino) e *Aggiorna*.
- Il menu *Strumento* della scheda Info elenca tutti i kit del tipo, forniti e utente.
- Testi in `it.ts` ed `en.ts`; Guida e Come fare (*Aggiungere un kit*) in `help-content.ts`.

### MCP

- `list_instruments` riporta anche i kit utente, con `origin` e `version`; con `catalog: true` anche quelli scaricabili.
- `install_kit { id }` scarica un kit dal catalogo. L'AI lo usa solo se l'utente lo chiede, perché scarica dalla rete.
- `add_midi_track` e `set_track` accettano ogni kit installato del tipo.
- La guida `mcp/guide.mjs` spiega che un kit mancante suona con il predefinito.

### Come preparare un kit

Gli script `build-*.mjs` restano il modo di ricavare un kit da una raccolta di campioni. Per un kit nuovo:

1. Cartella `<tipo>/<id>/` con i campioni in Ogg Opus 48 kHz e il `kit.json` (i `db` si misurano come in *Kit di campioni*).
2. Prova: si copia nella cartella `kits/` e si preme *Aggiorna* nella finestra *Strumenti*.
3. Per pubblicarlo: si mette in `kits/` nel repository e si lanciano `npm run previews` e `npm run kits`, che aggiorna `catalog.json`.

### Kit forniti

Con l'app c'è un kit per tipo, il predefinito: Virtuosity, Meatbass, Steinway, VSCO, Olds e VCSL tenore (~38 MB).
Growly, Sneakybass e Iowa (~15 MB) passano da `public/instruments/` a `kits/` nel repository e si scaricano dal catalogo.
Un montaggio che li usa li trova come kit mancanti e all'apertura offre di scaricarli (vedi *Montaggi già fatti*).

### Scelte aperte

- **Cartella dei kit utente nelle Impostazioni**, per esempio per tenerli fuori da un'app portabile su chiavetta. Proposta:
  non subito, si aggiunge dopo se serve.

### Fasi

1. `format`, `version`, `label` e `summary` nei `kit.json` esistenti; `validateKit`; `index.json` e `npm run kits`. ✔
   (`npm run kits` esegue `kit.ts` così com'è, quindi `validateKit` non importa valori a runtime; in più controlla che
   ci siano i campioni, `version` x.y.z, `label` e `summary` in it ed en e il predefinito di ogni tipo.)
2. Porta `KitStore`, `KitRegistryService` al posto di `KITS`/`INSTRUMENT_KITS`, kit utente dalla cartella e kit mancante
   conservato nel montaggio. ✔
3. ✔ Catalogo, download e finestra *Strumenti*; licenze dei kit installati; domanda *Scarica* all'apertura di un montaggio
   con kit mancanti (vedi *Montaggi già fatti*); Growly, Sneakybass e Iowa spostati in `kits/`.
4. ✔ MCP (`list_instruments`, `install_kit`) e guida; aiuto in linea.

## Riproduzione ed export

- `MixService` programma un `AudioBufferSourceNode` per ogni colpo nell'intervallo da suonare,
  con un `GainNode` per la velocity, poi passa per la stessa catena delle tracce audio (effetti,
  volume, pan, mute/solo). Vale sia per la riproduzione sia per il render offline dell'export.
- Strato e guadagno dalla velocity: `velocityLayer` (vedi *Kit di campioni*). Variante: l'ordine
  del colpo tra quelli della stessa nota nella clip, modulo il numero di varianti (lo stesso colpo
  usa sempre lo stesso campione, anche partendo a metà).
- Choke: quando suona un pezzo con `chokes`, le voci ancora in corso del gruppo sfumano
  (`setTargetAtTime`, costante 20 ms).
- Kit intonati (basso, pianoforte, tromba): `playbackRate` della nota campionata più vicina; la nota finisce alla sua
  `len` (`MidiHit.duration`, con lo swing anche sulla fine) o quando ne inizia una successiva sulla
  stessa traccia (una nota alla volta, come un basso o una tromba; note che iniziano insieme suonano insieme), poi
  sfuma linearmente in `release` (del kit, o della traccia: vedi *Suono della traccia*). Senza `len` suona fino alla nota dopo o alla fine del campione.
  Con `polyphonic` (pianoforte) ogni nota dura la sua `len` qualunque cosa suoni intorno; la ferma prima
  solo la stessa nota ribattuta sulla stessa traccia.
- **Legature tra clip** (`resolveTies`, solo kit intonati): una nota con `tie` che dura fino alla fine della sua clip continua
  nella clip della stessa traccia che comincia proprio lì, se questa inizia con la stessa nota: un attacco solo, fino alla
  fine della seconda (anche attraverso più clip). Altrimenti la legatura non ha effetto e la nota finisce con la clip. Si
  decide a ogni riproduzione sulle clip come si susseguono, anche lungo una sequenza: la stessa clip si lega solo dove il
  seguito lo permette. Le clip mute non contano. Vale per l'export audio e per i file `.mid` (una nota sola); lo spartito
  non la scrive ancora.
- **Pedale** (solo kit `polyphonic`, `pedaledEnd` usata da `midiHits`): una nota rilasciata mentre il pedale è giù
  suona finché si alza, al massimo fino alla fine della clip. Una nota che finisce proprio dove il pedale si preme o si cambia
  si ferma lì; una nota ancora tenuta dalla sua `len` attraversa il cambio. Solo durata: i campioni sono senza
  pedale, quindi manca la risonanza delle altre corde; niente mezzo pedale.
- Swing (`midiHits`): le semicrome in levare (la seconda di ogni croma) si spostano fino a
  1/6 di croma a swing 1 (terzina), anche nei metri in ottavi. Humanize: fino a ±30 ms e ±12 di velocity a humanize 1 (0,2-0,4: ±6-12 ms, un musicista vero),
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

### Suono della traccia

`Instrument.sound` cambia come la traccia suona il suo kit, senza toccare le note (`core/instruments/sound.ts`, funzioni pure).
Un valore assente è quello del kit; cambiando kit i valori restano.

| Campo | Valori | Effetto |
|---|---|---|
| `attack?` | −1..1, 0 = come registrato | sotto 0 una dissolvenza in entrata di 0,4 s × valore² (−0,25 = 25 ms, −0,5 = 100 ms); sopra 0 l'inizio della nota sale fino a +9 dB e torna al livello normale in 80 ms |
| `release?` | 0,02–3 s | dissolvenza di una nota quando finisce, al posto di `release` del kit |
| `dynamics?` | 0–2, 1 = come scritto | allontana o avvicina le velocity a 80 (0 tutte uguali), prima di scegliere lo strato: cambia anche il timbro |

- Attacco e rilascio valgono solo per i kit intonati; la batteria ha solo la dinamica.
- Con uno strumento che suona una nota alla volta (e per la stessa nota ribattuta su un pianoforte) un rilascio lungo cede alla nota dopo:
  la coda finisce al più tardi un `release` del kit dopo il suo inizio.
- Un campione che finisce prima (pianoforte, basso) non si allunga: il rilascio può solo sfumarlo.
- Durante la riproduzione una modifica vale dalle note non ancora programmate, senza far ripartire la riproduzione (`MixService.update`).
- Vale anche per l'ascolto delle note nell'editor. Non entra nei file `.mid` né nello spartito, che hanno le velocity scritte.

### Trasformazione in un altro strumento

`adaptClips` (`core/instruments/adapt.ts`, funzione pura) adatta le clip di una traccia da un kit intonato a uno di un altro strumento;
`EditService.transformTrack` la applica in un passo di annulla. La batteria è esclusa in entrata e in uscita: i suoi pezzi non sono altezze.

- **Ottave**: le stesse per tutte le clip (la tonalità resta), da −5 a +5. Di default quelle che lasciano meno note fuori da `range`, a parità lo
  spostamento minore, poi il più vicino al centro. Le note ancora fuori rientrano una per una (`foldIntoRange`).
- **Una voce** (verso un kit non `polyphonic`): di ogni accordo (note entro 0,08 semiminime, se la parte viene da un polifonico) resta la più acuta, per il basso la più grave;
  via anche le note colpite sotto una nota della voce ancora tenuta, salvo una sovrapposizione da legato (0,125 semiminime). Il pedale si toglie e
  le note restano lunghe come scritte.
- Passando tra uno strumento a una voce e uno polifonico le note sovrapposte finiscono dove comincia la successiva.
- Inizio, tempo, metro e battute delle clip non cambiano, quindi vale anche per le clip bloccate. Restano effetti, volume, pan e `sound`.
- Il nome cambia solo se è quello predefinito dello strumento. Lo spartito salvato della traccia passa alla parte del nuovo strumento, se era quella del vecchio.
- **Copia**: traccia nuova sotto l'originale, senza muto, solo, blocchi e gruppi; proposta quando si perdono note.

## File MIDI (.mid)

Codice puro in `core/montage/midi-file.ts` (`readMidiFile`, `midiFileClips`, `writeMidiFile`), comandi in
`MidiFilesService` (`core/midi-files.service.ts`).

- **Import**: Standard MIDI File formato 0 o 1 con divisione in tick per semiminima (quelli in frame
  SMPTE sono rifiutati). Si legge tutto (tempo, metro, note per traccia e canale, primo program
  change, nome della traccia), ma per ora si importano solo la **batteria** (canale 10, `DRUM_CHANNEL`),
  il **basso**, il **pianoforte**, la **tromba**, il **trombone** e il **sax** (`partInstrument`: program change GM 33–40, cioè 32–39 da 0, `GM_BASSES`,
  GM 1–8, `GM_PIANOS`, GM 57 e 60, `GM_TRUMPETS`, GM 58, `GM_TROMBONE`, e GM 65–68, `GM_SAXES`, tutti i sax sulla traccia del sax tenore; senza program change, una traccia col nome che contiene "bass", "trumpet"/"tromba", "trombon", "sax" o "piano" e non "drum");
  le altre parti sono contate e saltate, e il messaggio lo dice. Il pedale (controller 64, giù da 64 in su) si importa per il pianoforte: quello della
  traccia o, se non ne ha, quello dello stesso canale su un'altra (le due mani su due tracce); le battute della clip contano
  le note finché suonano. Le note fuori dall'estensione del kit sono spostate di ottava
  (`foldIntoRange`) e il messaggio le conta.
- Il file si divide in **tratti di tempo e metro costanti**: un cambio di metro apre un tratto nuovo,
  un cambio di tempo solo se cade su una linea di battuta del tratto corrente (come lo scrivono i DAW);
  gli altri sono ignorati e le note restano sui loro battiti (un accelerando diventa a gradini, e il
  messaggio avvisa). Ogni tratto con note diventa una clip: inizio sulla sua linea di battuta, tempo e
  metro del tratto (`clipMeter`: x/4 e x/8, altrimenti la stessa battuta in quarti o crome, altrimenti
  4/4), battute fino all'ultima nota (non oltre il tratto). La batteria non tiene `len`, gli altri sì; i
  tempi del file sono arrotondati al millesimo di BPM.
- Dove va: dal dialogo, da Apri o rilasciato sotto le tracce, la batteria (tutte le sue parti insieme)
  su una **traccia di batteria nuova** e ogni parte di basso, pianoforte, tromba, trombone o sax su una **traccia nuova del suo strumento**, dall'inizio
  della timeline (nome della traccia del file, se è uno solo, altrimenti "Batteria" / "Basso" / "Pianoforte" / "Tromba" / "Trombone" / "Sax").
  Rilasciato su una traccia MIDI, la prima parte del suo strumento va su quella (col suo kit), dal punto
  del rilascio, le altre su tracce nuove. Un passo di annulla per file.
- **Export**: formato 1, 480 tick per semiminima. Prima traccia con la mappa del tempo: tempo e metro
  dove inizia ogni clip (a inizio uguale vince l'ultima); poi una traccia per ogni traccia MIDI del
  montaggio, con il suo nome; batteria sul canale 10 con note di una semicroma (mai sovrapposte alla
  stessa nota successiva), gli altri strumenti sugli altri canali con la loro `len` (il basso con il
  program change 34, Electric Bass finger, il pianoforte con l'1, Acoustic Grand, la tromba con il 57, il trombone con il 58, il sax con il 67, Tenor Sax: `GM_PROGRAMS`). Il tempo 0 del file
  è l'inizio della prima clip esportata, così il file parte da un 1. Lo swing è scritto nelle posizioni,
  humanize no; il pedale del pianoforte è il controller 64 (127 giù, 0 su). Clip sovrapposte con tempi diversi su tracce diverse: vale la mappa dell'ultima iniziata.
- Interfaccia: `+` sotto le tracce > *Importa un file MIDI…* / *Esporta le tracce MIDI…*; menu di una
  clip MIDI > *Esporta in un file MIDI…* (le clip selezionate); trascinamento e Apri accettano `.mid` e `.midi`.

## Notazione a griglia (MCP)

L'AI legge e scrive gli schemi in una griglia testuale: una riga per strumento, un carattere per
suddivisione, gruppi separati da spazi per movimento (codice in `core/instruments/drum-grid.ts`:
`formatPattern`, `parsePattern`, `repeatPattern`, `applyPattern`).

```
# clip 3f2a… · 96 BPM · 4/4 · bars 1-2 · resolution 16
kick:   x... ..x. x... .x.. | x... ..x. x.x. ....
snare:  .... X..g .g.. X... | .... X..g .g.. X.gg
hh:     x>x> x>x> x>x> x>x> | x>x> x>x> x>x> x>o.
# . or - nothing · x hit (vel 96) · X accent (120) · > soft (64) · g ghost note (40) · o / O open hi-hat on the hh row
```

- Simboli: `.` o `-` niente, `x` colpo normale (vel 96), `X` accento (vel 120), `>` colpo leggero
  (vel 64), `g` ghost note (vel 40), `o` / `O` sulla riga `hh` = charleston aperto (96 / 120). In
  lettura la velocity prende il simbolo più vicino (soglie 52, 80, 108).
- Righe `nome: passi`; il nome è quello breve del kit, oppure `n<nota>` per una nota senza nome.
  Le righe che iniziano con `#` sono commenti (intestazione, legenda, note fuori griglia); una
  riga diversa che contiene `:` è un errore, per non perdere in silenzio una riga sbagliata.
- `|` separa le battute (facoltativo: senza, la riga va divisa in battute intere); le battute
  sono numerate da 1, come le dice un musicista. La lettura le mostra a blocchi di 4 battute,
  ognuno preceduto da `# bars 5-8`; in scrittura una riga `bars N` fa partire da N le righe che
  seguono.
- Passi per battito = risoluzione / 4 (il battito è la semiminima): 16 di default, 12 e 24 per
  le terzine, poi 4, 8, 32, 48. Senza risoluzione la lettura usa la prima tra 16, 12 e 24 che
  contiene tutte le note (le più fini sono poco leggibili); quelle fuori griglia (o due colpi nella stessa cella, come
  charleston chiuso e aperto insieme) sono elencate a parte con la posizione esatta.
- Una clip vuota mostra le righe `kick`, `snare` e `hh` da riempire. Le righe seguono l'ordine
  della notazione: cassa, rullante, tom, charleston, ride, piatti, poi le percussioni.
- Per i dettagli fini (velocity precise, durate) ci sono gli eventi: `{bar, beat, note, vel, len?, tie?}`
  con battuta e battito da 1 (`beat` 2.5 = il "e" del 2), `note` nome breve o numero MIDI.

### Basso, pianoforte e fiati

```
# clip 3f24… · 100 BPM · 4/4 · bars 1-2 · resolution 16
A1:   .... .... .... ..x. | .... .... .... ..x.
G1:   .... .... x=.. .... | .... .... x=.. ....
E1:   x=== ..x= .... .... | x=== ..x= .... ....
```

- Una riga per **nota** (nome con diesis: `E1`, `F#1`; in scrittura anche `Bb1` o `n<numero>`), dalla
  più acuta; fuori dall'estensione del kit è un errore. Una clip vuota mostra le righe `A1` ed `E1`
  (pianoforte: `E4` e `C4`; tromba: `A4` e `D4`; trombone: `F3` e `A#2`; sax: `D4` e `G3`; `usualNotes`). Un accordo sono più righe con una nota sullo stesso passo.
- `=` tiene la nota prima un passo in più; una nota senza `=` dura un passo. Un `=` senza nota prima è
  un errore. Le note con una durata fuori griglia sono scritte arrotondate e anche elencate a parte
  con `len` esatta.
- In `replace` una riga copre **tutte** le note delle sue battute (la linea di basso si sostituisce
  intera, e così gli accordi del pianoforte: per aggiungere una melodia sopra c'è `merge`); lo stesso vale
  per gli eventi, che senza `len` durano un battito.
- **Pedale** (pianoforte): un'ultima riga `pedal`, presente solo se c'è: `x` lo preme (se è già giù lo cambia), `=` lo tiene,
  `.` su; un `=` sul primo passo continua quello della battuta prima. Le pressioni fuori griglia sono elencate a parte. Con
  gli eventi è la lista `pedal` `[{bar, beat, len}]`, anche da sola. Si scrive per conto suo: uno schema che non lo
  contiene lascia quello che c'è (`overwrite` lo alza), una riga `pedal` da sola lascia le note.

### Scrittura (`set_pattern`)

- `replace` (default): ogni riga sostituisce solo le note del suo strumento nelle battute che
  copre (la riga `hh` anche il charleston aperto); gli altri strumenti restano.
- `overwrite`: prima si tolgono tutte le note delle battute coperte (eventi vuoti con
  `fromBar`/`toBar` = svuotare delle battute).
- `merge`: aggiunge soltanto; una nota nuova sul posto di una vecchia vince.
- `repeat`: lo schema ripetuto più volte di seguito (la sua lunghezza va dalla prima all'ultima
  battuta scritta): si scrive un giro e lo si stende sul brano, poi si sovrascrivono i fill.
- Con gli eventi le battute coperte sono `fromBar`..`toBar` o, senza, quelle degli eventi.
- La clip si allunga se lo schema va oltre la fine (non se è bloccata). La risposta rilegge in
  griglia le battute scritte.

## Strumenti MCP

| Strumento | Uso |
|---|---|
| `list_instruments` | kit installati, con `version` e `origin` (`shipped` / `user`): batterie con pezzi (nome breve, nota, note alias, gruppi di choke), bassi, pianoforti e fiati (trombe, tromboni, sax) con estensione (`monophonic`); simboli delle due griglie e risoluzioni (il `kit.json` senza decodificare i campioni: `InstrumentService.info`). Con `catalog: true` legge anche il catalogo e aggiunge `catalog`: i kit da scaricare (`not installed`, `update available`, `needs a newer edimus`) con versione, licenza e `sizeMB` |
| `install_kit` | `{ kit }`: scarica un kit dal catalogo (`KitCatalogService.installIds`) e lo installa tra i kit utente; solo su richiesta dell'utente, perché scarica dalla rete |
| `add_midi_track` | nuova traccia MIDI vuota: `instrument` `drums` (default), `bass`, `piano`, `trumpet`, `trombone` o `sax`, `kit` (default il predefinito del tipo, `DEFAULT_KITS`), nome "Batteria"/"Basso"/"Pianoforte"/"Tromba"/"Trombone"/"Sax" nella lingua dell'app |
| `set_track` | con `kit` cambia il kit di una traccia MIDI, tra quelli installati del suo tipo di strumento (le note restano); `attack` (−100..100), `release` (secondi, `null` = del kit) e `dynamics` (0..200) cambiano il suono (vedi *Suono della traccia*), che `get_state` riporta in `sound` |
| `transform_track` | passa una traccia MIDI a un altro strumento (`kit` installato), adattando le note (vedi *Trasformazione in un altro strumento*); `octaves` e `copy` facoltativi. Risponde con la traccia e `transformed` (`copy`, `octaves`, `notes`, `folded`, `dropped`, `pedalRemoved`) |
| `set_midi_clip` | con `trackId` crea una clip vuota (di default dopo l'ultima della traccia, con il suo tempo e metro, altrimenti 120 BPM 4/4; 4 battute); con `clipId` cambia inizio, tempo, metro (`beatsPerBar`, `beatUnit` 4 o 8), battute, swing, humanize (le note restano nei loro battiti) |
| `get_pattern` | schema di una clip in griglia (tutte le battute o `fromBar`..`toBar`; risoluzione a scelta) o in eventi |
| `set_pattern` | scrive uno schema in griglia o in eventi (vedi *Scrittura*); `replace`, `overwrite` o `merge`, `repeat` |
| `show_note_editor` | apre una clip nell'editor delle note (senza `clipId` lo chiude) e la mostra sulla timeline; non modifica nulla, permesso anche a montaggio bloccato |
| `import_midi` | importa batteria, basso, pianoforte, tromba, trombone e sax di un `.mid` (vedi *File MIDI*): su tracce nuove o, per la prima parte del suo strumento, su `trackId`, da `start` |
| `export_midi` | scrive un `.mid` con `clipIds`, o le clip di `trackIds`, o tutte le tracce MIDI; permesso anche a montaggio bloccato |
| `get_state` | come oggi, con tipo della traccia, strumento e clip MIDI (inizio e fine in secondi e battute) |
| `play` | già esiste; l'AI fa ascoltare un passaggio all'utente, che giudica e corregge |

Le operazioni su clip (`move_clip`, `duplicate_clips`, `split`, `delete_clip`, `lock_clip`, `set_track`, effetti)
valgono anche per le clip MIDI. La guida `mcp/guide.mjs` spiega la griglia e come tradurre
richieste musicali (sincopi, ghost note, fill, swing) in modifiche.

## Interfaccia

- **Nuova traccia**: il `+` sotto le tracce apre il menu *Traccia audio* / *Traccia MIDI*, che
  ha il sottomenu degli strumenti (*Batteria*, *Basso*, *Pianoforte e tastiere*, *Tromba*, *Trombone*, *Sax*). La traccia nasce con una clip vuota di 4
  battute, aperta nell'editor: con tempo, metro e inizio della prima clip MIDI del montaggio, se c'è,
  altrimenti a 120 BPM 4/4 in 0.
- **Scelta del kit**: menu *Strumento* nella scheda Info del pannello della traccia, con i kit installati del suo tipo, forniti e utente
  (`EditService.setTrackKit`): le note restano, il suono cambia anche durante la riproduzione.
  In fondo *Trasforma in…* (non per la batteria) apre il dialogo della trasformazione (`TransformTrackDialogComponent`): strumento e kit, ottave,
  traccia o copia, riepilogo di cosa cambia.
- **Nuova clip**: doppio clic in un punto vuoto di una traccia MIDI. La clip (4 battute, meno se
  la successiva è più vicina) prende tempo e metro della clip che la precede (o della prima) e
  parte sulla sua griglia delle battute, mai sopra di essa; senza clip, 120 BPM 4/4 dove si è
  cliccato.
- **Editor delle note** (`features/midi-editor/drum-editor.component.ts`): pannello sotto le
  tracce, aperto con doppio clic su una clip MIDI, con *Modifica le note…* nel suo menu o da
  `show_note_editor`; segue la clip (`TimelineService.midiEditorClipId`) e si chiude quando
  sparisce. Finché è aperto il play ripete la clip in loop (o l'intervallo selezionato, se c'è); chiuso, torna il
  modo di ascolto di prima ([timeline.md](timeline.md), Loop). Un solo canvas sticky dentro un'area a scorrimento: nomi dei pezzi a sinistra,
  numeri delle battute in alto, una cella per passo.
  - Righe: cassa, rullante e charleston sempre, poi i pezzi usati (gli alias sulla riga del loro
    pezzo), dal basso nell'ordine della notazione (`rowOrder`); un pulsante mostra tutti i pezzi
    del kit. Una riga svuotata resta finché l'editor mostra la stessa clip. Nomi tradotti
    (`drum.<nome>` in i18n, altrimenti il nome breve).
  - Griglia: semiminime, crome, terzine di crome, semicrome, terzine di semicrome, biscrome;
    di default la prima tra 16, 12 e 24 che contiene tutte le note (`autoResolution`). Le note
    fuori griglia sono un segno sottile nella loro posizione esatta.
  - Colpi: blocchi alti e marcati secondo la velocity. Clic su una cella vuota = colpo a 96
    (Maiusc 120, Alt 40, come i simboli della griglia testuale), trascinando se ne aggiungono
    altri sulla stessa riga; clic su un colpo = lo toglie; trascinamento verticale (½ di velocity
    per px) o rotella (±6) su un colpo = velocity. Ogni gesto è un solo passo di annulla
    (`preview` + `commit`; la rotella si chiude dopo 0,6 s di pausa). Operazione pura:
    `setHit` in `midi.ts`.
  - Clic destro su una cella: menu del colpo con la sua posizione, la dinamica (ghost 40,
    normale 96, accento 120, segnata quella attuale), *Togli il colpo* e *Ascolta*; ogni scelta è
    un passo di annulla. È il posto per le future opzioni sul singolo colpo.
  - Selezione: Ctrl+trascina disegna un rettangolo e seleziona i colpi che tocca (con Maiusc li
    aggiunge alla selezione), Ctrl+clic mette o toglie un colpo, Ctrl+A li seleziona tutti; i
    selezionati hanno il colore terziario del tema. Sui colpi selezionati rotella e trascinamento
    verticale cambiano la velocity di tutti, il clic destro apre il menu della selezione (dinamica
    per tutti, *Togli il colpo*, *Deseleziona*). Canc/Backspace elimina la selezione, Esc la toglie:
    i tasti valgono quando l'editor ha il fuoco (lo prende al clic) e non arrivano alle scorciatoie
    dell'app. Un clic normale fuori dalla selezione la toglie. La selezione è un insieme di chiavi
    `noteKey` (battito e nota); le operazioni su più colpi passano da `editNotes` in `midi.ts`.
  - Copia e incolla: Ctrl+C / Ctrl+X (o *Copia* / *Taglia* nel menu della cella o della selezione)
    copiano i colpi selezionati in `EditService.copiedNotes` (`copyNotes`: battiti in semiminime
    dal primo colpo, così passano anche tra clip in x/4 e x/8). Ctrl+V incolla con il primo colpo
    sulla cella sotto il puntatore, altrimenti sul passo del playhead se è nella clip, altrimenti
    all'inizio; *Incolla qui* dal menu della cella. `pasteNotes` sostituisce le note uguali sullo
    stesso battito e lascia fuori quelle oltre la fine; i colpi incollati diventano la selezione.
    Un passo di annulla; gli appunti valgono anche per un'altra clip.
  - **Proprietà** (`NotePropertiesComponent`, a destra della griglia, come gli effetti di una traccia): con una
    nota selezionata tutti i suoi valori in campi numerici, battuta e battito (anche fuori griglia, es. 1,12), nota
    (nome come G#4 o numero MIDI, nell'estensione del kit; per la batteria il pezzo da un elenco), velocity e durata in
    battiti (solo kit intonati). Per le note che arrivano alla fine della clip la casella *Lega alla clip successiva* (`tie`);
    una nota legata ha un segno a tutta altezza sul bordo della clip. Con più note i campi con lo stesso valore su tutte lo mostrano, gli altri restano vuoti
    (*diversi*); un valore scritto va uguale su tutte: la battuta sposta ogni nota in quella battuta tenendo il suo battito,
    il battito le mette tutte allo stesso battito della loro battuta. Sotto, lo strato di campioni che la velocity suona
    (*Campione 2 di 3, velocity 59–90*, l'ultimo in evidenza), quando le note lo condividono: si vede quando una nota passa
    al suono brillante. Senza selezione: tempo, metro e battute della clip (pulsante *Tempo e metro…*), swing e humanize
    in percentuale, numero di note. Ogni campo cambia al tasto Invio o all'uscita, un passo di annulla; un valore non
    valido rimette quello di prima. Operazione pura: `changeNotes` in `midi.ts` (una nota portata fuori dalla clip
    resta dov'era, una durata oltre la fine viene tagliata, una nota spostata su un'altra uguale la sostituisce); la
    selezione segue le note cambiate.
  - Clic sul nome di un pezzo = lo si ascolta (`PlaybackService.audition`: il campione da
    solo, senza effetti, al volume d'ascolto); un colpo messo si sente anche a riproduzione ferma.
    Clic sui numeri delle battute = cursore lì. Ctrl+rotella = zoom orizzontale. Il cursore di
    riproduzione attraversa la griglia. Il bordo superiore cambia l'altezza (doppio clic: torna
    a quella di default).
  - Montaggio bloccato: solo lettura (ascolto e cursore funzionano). Clip bloccata: le note si
    modificano, come per l'MCP.
  - **Basso, pianoforte e fiati** (kit intonati, lo stesso componente): una riga per ogni nota dell'estensione, dalla più
    acuta, con nomi delle note, righe dei tasti neri più scure e una linea sotto ogni Do; all'apertura
    scorre sulle note della clip (vuota: sulle corde basse, intorno al Do centrale o sul registro medio di tromba, trombone e sax). Per il pianoforte, 88 righe, le righe sono più basse
    (`COMPACT_ROW_HEIGHT`) e le note sulla stessa colonna sono un accordo. Le note sono barre lunghe quanto durano.
    Clic su una cella vuota = nota lunga un passo, trascinando a destra si allunga (fino alla nota
    successiva della riga); su una nota: clic = la toglie, trascinamento orizzontale = lunghezza,
    verticale o rotella = velocity. Il pulsante di tutti i pezzi non c'è; l'ascolto dura 0,6 s (dal
    menu della cella, la durata della nota). Operazione pura: `setHit` con `len`.
  - **Pedale** (pianoforte): una corsia in fondo, sempre visibile (`PEDAL_HEIGHT`, riga `PEDAL_ROW`), con una barra per ogni
    pressione. Clic su una cella vuota lo preme per un passo, trascinando a destra più a lungo (fino alla pressione
    successiva); su una pressione: clic = la toglie, trascinamento = lunghezza, Maiusc+clic = cambio di pedale lì. Copia e incolla
    delle note non lo portano con sé.
- Sulla timeline le note con `len` sono barre lunghe quanto durano, in altezza sull'intervallo delle
  note della clip.
- `snapshot` dell'MCP include l'editor, se aperto, sotto le tracce.

## Fasi

1. Questa specifica. ✔
2. Modello (v6), kit di campioni, riproduzione ed export; clip MIDI visibili sulla timeline
   come blocchi (con un segno per nota: più in alto le note più alte, più marcati i colpi più
   forti; griglia delle battute della clip). ✔
3. Strumenti MCP e guida: da qui si compone a parole. ✔
4. Traccia di batteria dal "+", clip con doppio clic ed editor delle note. ✔
5. Import/export `.mid` (✔ batteria, basso, pianoforte e fiati), basso (✔: contrabbassi Meatbass e Sneakybass, elettrici Growly, Swagbass, Pastabass e due fretless, note con `len`, editor e griglia
   MCP), pianoforte (✔: Steinway B, polifonico, con il pedale; tastiere scaricabili: piani elettrici, organi e synth), tromba (✔: VSCO senza vibrato e Iowa, solista), trombone e sax tenore (✔: Olds e VCSL, sezione fiati con la tromba), altri strumenti (da fare).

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
