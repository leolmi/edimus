# Modello dati

Tipi in `src/app/core/montage/montage.model.ts`, `envelope.ts`, `src/app/core/audio/tempo.ts`.

## Montage

```ts
Montage { version: 19; title?: string; playedRoute?: string; closedGroups?: string[]; channels: 1 | 2; sources: AudioSource[]; tracks: Track[]; trackGroups?: TrackGroup[]; markers?: Marker[]; master?: MasterChannel; leadSheet?: LeadSheet }
TrackGroup { id: string; name: string; muted?: boolean; solo?: boolean; volume?: number }
Marker { id: string; time: number; name: string }
MasterChannel { volume?: number; effects?: TrackEffect[] }
```

- `playedRoute`: `id` della sequenza che si stava ascoltando al salvataggio, riaccesa all'apertura; assente =
  modo di ascolto normale. Come il titolo sta solo nel file (durante la modifica in `MontageService.playedRoute`):
  cambiare modo di ascolto non è un passo di annulla né una modifica da salvare. Una sequenza che non c'è si ignora.
  Aggiunto senza cambiare versione: una versione precedente apre il file e riparte da *normale*.
- `closedGroups`: `id` dei gruppi di tracce mostrati chiusi. Come `playedRoute` sta solo nel file (durante la modifica in
  `MontageService.closedGroups`): chiudere un gruppo non è un passo di annulla né una modifica da salvare.
- `title`: titolo scelto dall'utente, presente solo nel file e solo se diverso dal nome del file
  (altrimenti il titolo è il nome del file). Durante la modifica sta in `MontageService.title`, fuori
  dal montaggio, così annulla e ripeti non lo toccano. Il primo salvataggio propone il titolo come
  nome del file; rinominare cambia nome anche al file, tranne quando il montaggio ha un titolo suo
  (cambia solo quello). Salva con nome propone il nome del file (o quello appena scelto e non ancora
  salvato): il titolo uguale al nome del file segue il nuovo nome, quello diverso resta.
- `channels`: canali del mix esportato.
- `markers`: punti con nome della timeline (`time` in secondi di timeline), in ordine di tempo;
  assente quando non ce ne sono. All'apertura si scartano quelli senza tempo o nome validi.
- `master`: canale master, per cui passa la somma delle tracce: la sua catena di effetti (vedi *Effetti*), poi
  il suo `volume` (gain lineare 0..`MAX_GAIN`, assente = 1, `masterVolume`), prima del volume d'ascolto; vale per
  ascolto, export e analisi. Assente quando è neutro (`withMaster` toglie volume 1 ed effetti vuoti); dove serve
  un id di traccia (modifica degli effetti, pannello laterale, MCP) il master si chiama `MASTER_ID` (`'master'`).
- Un montaggio vuoto (nessuna traccia) è lo stato iniziale di ogni istanza.
- Le sorgenti non più usate da nessuna clip vengono rimosse (`withoutUnusedSources`).

## AudioSource

| Campo | Significato |
|---|---|
| `id` | identificativo (UUID) usato dalle clip |
| `path` | percorso assoluto del file originale |
| `relativePath?` | percorso relativo al file `.edimus`, scritto al salvataggio; all'apertura, se `path` non esiste più, la sorgente viene ricollocata con questo |
| `fingerprint?` | impronta del file (SHA-256 di dimensione, primi e ultimi 256 KiB, `fingerprint.ts`), scritta al salvataggio; un file aperto o trascinato con la stessa impronta ricollega la sorgente mancante (`SourceFilesService.relink`; senza impronta vale lo stesso nome) |
| `tempo?` | tempo impostato a mano; senza, il tempo è quello rilevato (non salvato) |

Formato, durata, canali e tempo rilevato **non** sono nel file: vengono ricavati a ogni apertura.

## Track

| Campo | Significato |
|---|---|
| `name` | nome mostrato; le copie prendono `"nome (n)"` (`copyName`) |
| `kind?` | `'midi'`: traccia suonata da uno strumento virtuale; `'chart'`: struttura del pezzo, non suona; `'route'`: sequenza, l'ordine in cui suonare le sezioni ([structure.md](structure.md)); assente = audio (`trackKind`, `isMidiTrack`, `isChartTrack`, `isRouteTrack`; `isSoundTrack`: audio e MIDI) |
| `route?` | sequenza: `id` delle sezioni nell'ordine in cui si suonano (la traccia non ha clip) |
| `instrument?` | strumento di una traccia MIDI: `{ type: 'drums' \| 'bass' \| 'piano' \| 'trumpet' \| 'trombone' \| 'sax', kit, sound? }` (`sound`: attacco, rilascio e dinamica della traccia; vedi [instruments.md](instruments.md)) |
| `clips` | clip della traccia (possono sovrapporsi; la selezionata è disegnata sopra): `Clip` audio, `MidiClip` su una traccia MIDI o `ChartClip` sulla struttura (`TrackClip`, `clipKind`, `isMidiClip`, `isChartClip`, `isAudioClip`, `audioClips`) |
| `group?` | `id` del gruppo di tracce (`TrackGroup`) in cui è; assente = nessuno (vedi *Gruppi di tracce*) |
| `muted?`, `solo?` | udibili = non mute (né loro né il loro gruppo) e, se qualche traccia o gruppo è in solo, in solo o in un gruppo in solo; struttura e sequenze mai (`audibleTracks`) |
| `volume?` | volume di tutta la traccia, gain lineare (0..`MAX_GAIN`); assente = 1 (`trackVolume`); nel mix si moltiplica per quello del gruppo (`mixVolume`) |
| `pan?` | posizione stereo dopo il volume, da -1 (sinistra) a 1 (destra), come bilanciamento: si abbassa il lato opposto; assente = 0, centro (`trackPan`) |
| `effects?` | catena di effetti applicata in ordine alla somma delle clip, prima del volume; assente = nessun effetto (vedi *Effetti*) |
| `input?` | ingresso audio da cui la traccia registra: `{ deviceId, label, channels? }`; `label` ritrova il dispositivo se l'id cambia (altro PC, driver); `channels` 0-based, uno (ripresa mono) o due (stereo), assente = i primi due; `input` assente = l'ingresso delle Impostazioni |

## Gruppi di tracce

Tracce mostrate insieme, con muto, solo e volume in comune (`Montage.trackGroups`, `core/montage/track-groups.ts`).
Da non confondere con i gruppi di clip (`group` sulle clip, vedi *Gruppi*).

- Solo tracce con un suono (audio e MIDI): struttura e sequenze no; niente gruppi dentro gruppi.
- `normalizeTrackGroups`, applicata dal service a ogni modifica e all'apertura, tiene **contigue** le tracce di un gruppo
  (dove sta la prima) e toglie i gruppi senza tracce e i riferimenti a gruppi che non ci sono.
- `volume` del gruppo è un gain lineare (0..`MAX_GAIN`) moltiplicato per quello di ogni traccia (`mixVolume`): il volume è
  l'ultimo passaggio lineare della traccia, quindi equivale a un bus senza cambiare il grafo audio.
- `setTrackGroup` crea o cambia un gruppo (nome ed elenco completo delle tracce); `ungroupTracks` lo scioglie passando muto,
  solo e volume alle tracce (con il limite di `MAX_GAIN`), così il mix non cambia; `moveTrack` e `moveTrackGroup` spostano una traccia o tutto
  il gruppo: una traccia che finisce in mezzo a un gruppo ci entra, lontana dal suo ne esce.
- Muto e solo di tracce e gruppi: `toggleMute`, `toggleSolo` (il solo di una traccia toglie anche il muto del suo gruppo).

## Effetti

Tipi e logica in `core/effects/effects.ts`, nodi audio in `core/effects/effect-nodes.ts`.

```ts
TrackEffect { id: string /* unico nella traccia */; type: 'eq' | 'peq' | 'compressor' | 'echo' | 'reverb' | 'saturation';
              bypass?: boolean; params: Record<string, number | string> }
```

- Ogni tipo ha un `EffectDescriptor` (`EFFECTS`): parametri con id, etichetta, minimo, massimo,
  valore iniziale, unità (`dB`, `Hz`, `%`, `ms`, `ratio`, `q`), scala logaritmica, fader al posto della
  manopola; oppure scelta tra valori fissi (`choice`, es. la divisione dell'eco). Più i preset. Il
  pannello costruisce i controlli dalla scheda, la lettura del file e l'MCP ne validano i valori
  (`sanitizeEffects`: tipi sconosciuti scartati, valori riportati nell'intervallo, mancanti = iniziale).
- I valori sono nelle unità umane della scheda (dB, Hz…), come in UI e MCP; la conversione per i
  nodi audio è in `effect-nodes.ts`.
- L'eco va a tempo: divisione di nota (`ECHO_DIVISIONS`, in battiti) al tempo della prima clip della
  traccia (`MixService.trackBpm`, 120 se sconosciuto); sul master, al tempo della traccia che comincia per prima
  (`MixService.masterBpm`).
- Operazioni pure: `addEffect`, `removeEffect`, `moveEffect`, `setEffectParams`, `setEffectBypass`,
  `applyPreset`, `setTrackEffects`, con l'id di una traccia o `MASTER_ID` per il master; `effectsTail` dà quanto eco
  e riverbero suonano dopo la fine (quelli del master si sommano alla coda più lunga delle tracce).

## Clip MIDI

Note di uno strumento, in battiti, con un tempo costante della clip (`bpm`, `beatsPerBar`, `beatUnit?` 8 per i metri in ottavi, `bars`
intere, `notes`, `swing?`, `humanize?`, `locked?`, `muted?`; `kind: 'midi'`). Campi, operazioni (sempre a
battute intere) e riproduzione in [instruments.md](instruments.md).

## Sezioni della struttura

`ChartClip` (`kind: 'chart'`): nome, battute con tempo e metro propri (anche variabile, `barStarts`), accordi,
annotazioni e tonalità (`key?`). Campi, invarianti e testo in [structure.md](structure.md).

## Clip

| Campo | Unità | Significato |
|---|---|---|
| `sourceId` | | sorgente |
| `start` | s timeline | posizione sulla timeline |
| `offset` | s sorgente | inizio della porzione nella sorgente |
| `duration` | s sorgente | lunghezza della porzione; `0` = fino alla fine della sorgente |
| `rate?` | fattore | velocità (2 = doppia, metà durata); default 1 |
| `pitch?` | semitoni | trasposizione indipendente dalla velocità; default 0 |
| `varispeed?` | | `true`: la velocità cambia anche il pitch (nastro), `pitch` si somma; `false`: stretch Rubber Band |
| `envelope?` | s sorgente | inviluppo di volume della clip (dissolvenze), ordinato per tempo; assente = guadagno unitario |
| `muted?` | | silenziata dall'utente: resta al suo posto ma non suona (`soundingClips`: ascolto ed export); anche sulle clip MIDI |
| `take?` | | una delle riprese di un passaggio: `{ group, n, active? }` (vedi *Take*); assente = clip normale |
| `group?` | | id del gruppo di clip di cui fa parte (vedi *Gruppi*); anche sulle clip MIDI; assente = clip non raggruppata |

Conversioni (usare sempre queste):

- lunghezza sulla timeline: `TimelineService.clipLength(clip)` = durata sorgente / `rate`;
- timeline → sorgente: `toSource(clip, t)` = `clip.offset + (t - clip.start) * rate`;
- sorgente → timeline: `toTimeline(clip, source)` = `clip.start + (source - clip.offset) / rate`.

`isProcessed(clip)` (rate ≠ 1 o pitch ≠ 0) indica che la clip suona un render (vedi
[architecture.md](architecture.md)).

### Take

Le registrazioni ripetute dello stesso passaggio su una traccia (`core/montage/takes.ts`). Sono clip audio
sovrapposte con lo stesso `take.group`; `take.n` è il numero della take (da 1, mai cambiato: è quello che si ricorda
chi ascolta, "prendi la take 3"); suona solo quella con `active` (`isHeard`, `heardClips`: mix, export, durata
udibile, dissolvenze), le altre restano mute.

- Una registrazione nuova (`addTake`, da `MontageService.addRecording`) entra nel gruppo della clip audio che copre di
  più, se la sovrapposizione è almeno metà della più corta delle due: diventa la take successiva e quella attiva (una
  clip normale diventa la take 1). Altrimenti è una clip normale.
- `normalizeTakes`, applicata a ogni stato del montaggio (`MontageService.apply` e apertura), tiene le take coerenti
  dopo qualunque modifica: le take di un gruppo che non si sovrappongono più (taglio, intervallo eliminato, take
  spostata via) diventano gruppi diversi, uno per ogni insieme sovrapposto; un gruppo con una sola clip la rende
  normale; senza take attiva (o con più di una) suona quella col numero più alto. Una clip di durata non ancora nota
  (sorgente non decodificata) resta nel suo gruppo.
- Spostamento e taglio (`moveClips`, `splitAt`) prendono con una clip tutte le take del suo gruppo (`withTakes`): il
  taglio divide il passaggio in due gruppi, e in ognuno si sceglie una take diversa (comping). `chooseTake` sceglie la
  take attiva. Incollando, le take copiate insieme formano un gruppo nuovo; una take copiata da sola diventa una clip
  normale.

### Gruppi

Clip audio e MIDI, anche su tracce diverse, gestite come una clip sola (`core/montage/groups.ts`): hanno lo stesso
`group` (un UUID). Il gruppo non ha altri dati (nome, colore), quindi non c'è un elenco dei gruppi nel montaggio. Le
sezioni della struttura non si raggruppano.

- `groupClips` fa un gruppo nuovo delle clip indicate (almeno due), con i gruppi in cui sono (che si fondono) e le
  take dei loro passaggi; `ungroupClips` scioglie i gruppi delle clip indicate.
- `normalizeGroups`, applicata a ogni stato del montaggio insieme a `normalizeTakes` e all'apertura, rende normale la
  clip rimasta sola nel suo gruppo (le altre eliminate) e toglie i gruppi non validi (sulle sezioni, id che non sono testo).
- Spostamento (`moveClips`) prende con una clip tutte quelle del suo gruppo (`withGroups`, con le take).
- Taglio (`splitAt`): il gruppo di una clip tagliata diventa due (`splitGroups`): le seconde metà e le clip che
  iniziano dopo il taglio vanno in un gruppo nuovo, così ognuna delle due parti del passaggio si sposta da sola.
- Copia (`copyClips`): una clip copiata senza le altre del suo gruppo diventa normale; incollando (`pasteClips`) le
  clip di un gruppo copiate insieme formano un gruppo nuovo. Srotolando una sequenza (`flattenRoute`) ogni passaggio
  ha il suo gruppo.
- Trim, inviluppo, dissolvenze, velocità, tempo, note, delete range e crop non toccano il gruppo: valgono per ogni clip.

## Inviluppo di volume

```ts
EnvelopePoint { time: number /* s sorgente della clip */; gain: number /* lineare, 0..MAX_GAIN=2 (+6 dB) */; curve?: number }
```

- L'inviluppo è **della clip** e i suoi tempi sono in secondi **sorgente**: segue la clip senza
  ricalcoli quando viene spostata, divisa (le due parti condividono la stessa curva), accorciata
  (i punti nascosti restano e ricompaiono riallargando), rallentata o accelerata (la curva si
  allunga con l'audio). Crop e delete range non lo toccano.
- Prima del primo punto e dopo l'ultimo il livello resta costante.
- `curve` piega il segmento verso il punto successivo: 0 retta, > 0 partenza lenta
  (fade-in naturale), < 0 partenza veloce (fade-out); limite `MAX_CURVE`. È invariante per la
  conversione lineare sorgente ↔ timeline.
- Il modello usa gain lineare; i dB compaiono solo in UI e nell'MCP (`gainToDb`). L'MCP riceve e
  restituisce i punti in secondi di timeline.
- Guadagno ascoltato di una clip = `clipGainAt(clip, t)` × `trackVolume(track)`.
- `withFade` scrive una sfumatura: in entrata silenzio prima, in uscita silenzio dopo; i punti
  dall'altra parte restano.
- La dissolvenza incrociata (`crossfade.ts`) cerca nell'intervallo una clip che finisce sopra
  una che inizia, su qualsiasi traccia (anche la stessa), eventualmente solo tra le clip
  indicate (`findCrossfade`, vince la sovrapposizione più ampia) e scrive nei loro inviluppi un
  fade-out e un fade-in sulla sovrapposizione limitata all'intervallo, con curve a potenza
  costante (√½ a metà: ±0,2 dB dalla legge seno/coseno).

## Tempo

```ts
Tempo { bpm: number; offset: number /* s sorgente */; confidence: number /* 0..1, 1 = manuale */; beatsPerBar?: number /* default 4 */; anchors?: BarAnchor[]; regions?: TempoRegion[] }
BarAnchor { bar: number /* intero */; time: number /* s sorgente */; auto?: true; beats?: number[] /* s sorgente */; confidence?: number /* 0..1 */ }
TempoRegion { from: number; to: number /* s sorgente */; kind: 'free' }
```

- Senza `anchors` la griglia è **costante**: battute ogni `beatsPerBar · 60/bpm` a partire da
  `offset`, in tempo **sorgente**; `offset` è un **1** (inizio battuta) ed è la battuta 0.
- **Mappa delle battute** (tempo variabile, `core/audio/tempo-map.ts`): `anchors` fissa l'inizio di
  alcune battute (numerate come sopra, ordinate per `bar`). Tra due ancore le battute hanno
  durata uniforme; fuori dall'intervallo delle ancore proseguono con la durata del tratto più
  vicino; con una sola ancora valgono la durata di `bpm` e la fase dell'ancora. Dentro una
  battuta i battiti sono equidistanti, salvo che l'ancora abbia `beats`: i battiti dopo l'1 come
  li ha trovati il tracciamento (devono stare tra l'1 e la battuta seguente, altrimenti si torna
  equidistanti). `beats.length + 1` è il metro di quella battuta (`barMeter`, metri misti); senza
  `beats` vale `beatsPerBar`. `barTime(k)` / `barAt(t)` convertono battuta ↔ tempo (k frazionario
  = posizione dentro la battuta, sui suoi battiti); `meanBpm` è il tempo medio tra prima e ultima
  ancora, contando i battiti di ogni battuta.
- `confidence` di un'ancora automatica: affidabilità della battuta (battiti sugli attacchi e
  regolari, 1 che spicca sugli altri movimenti); sotto 0,45 la battuta è incerta.
- `regions`: tratti senza pulsazione trovati dal tracciamento (intro libera, rubato, silenzio):
  lì niente griglia, niente punti per l'aggancio ai battiti né per `get_beats`
  (`freeRegionAt`, `gridPoints`). Vanno via con le ancore automatiche e con "Tempo costante".
- Fissare a mano una battuta (`pinBar`) toglie i `beats` della battuta prima, che non
  corrisponderebbero più.
- Ancore a mano (senza `auto`) e ancore del tracciamento automatico (`auto: true`, una per
  battuta, sostituite a ogni nuovo tracciamento). Quelle a mano sono gli 1 segnati dall'utente
  ("Segna gli 1", `set_bar_map` pin): restano e vincolano il tracciamento, che cerca ognuna
  sull'audio entro ±0,1 s, la sposta sul battito trovato e le dà il numero contato.
- `bpm` e `offset` restano quelli della griglia costante da cui la mappa è partita: tolte le
  ancore (`clearAnchors`) la griglia torna quella.

### File delle battute (`.edimusbars`)

Tempo e mappa di un file audio, per riusarli in altri montaggi (`core/audio/bar-file.ts`,
`bar-file.service.ts`). Si chiama come l'audio con in più l'estensione: `brano.mp3.edimusbars`
(così `brano.mp3` e `brano.wav` nella stessa cartella non si sovrappongono). JSON:

```ts
{ kind: 'edimus-bars'; version: 1; audio: string /* nome del file */; fingerprint?: string;
  tempo: { bpm; offset; beatsPerBar; anchors? /* con beats e confidence */; regions? } }
```

- `fingerprint` è l'impronta dell'audio (come `AudioSource.fingerprint`): un file delle battute
  di un audio diverso con lo stesso nome viene ignorato all'apertura, e il caricamento a mano
  chiede conferma.
- Desktop (`PlatformInfo.filesBesideSources`): il file sta accanto all'audio. Quando la sorgente
  non ha un tempo a mano nel montaggio, `TempoService` lo legge al posto del rilevamento (il
  tempo resta "rilevato": non entra nel montaggio finché non lo si modifica). "Salva le battute"
  scrive lì senza chiedere; con l'impostazione `autoSaveBars` il file si aggiorna da solo a ogni
  cambio del tempo a mano di una sorgente (dopo 1 s di pausa, non all'apertura del montaggio).
- Web: salvataggio e caricamento solo espliciti, con i dialoghi del browser; nessuna lettura
  automatica.
- Il file audio non viene mai modificato.
- La mappa è della **sorgente**: tutte le clip dello stesso file la condividono e trim, split e
  crop non la toccano. Il tempo percepito in una clip è `meanBpm × rate`.
- La mappa fa seguire la griglia all'audio, che non viene modificato; rendere regolare l'audio
  (warp marker) è in [WISHLIST.md](../WISHLIST.md).
- `offset` manuale è normalizzato al primo 1 della sorgente (`downbeat mod battuta`), così le
  battute sono numerate dall'inizio del file; la battuta segnata a mano diventa un'ancora.

## Modifiche e annulla

- Il `Montage` è **immutabile**: ogni modifica ne crea uno nuovo.
- `MontageService.update(fn)`: una modifica = un passo di annulla.
- Gesti trascinati: `preview(m)` a ogni movimento (nessun passo), `commit(from)` al rilascio
  registra un solo passo dallo stato iniziale `from`.
- Le funzioni di modifica sono pure e stanno in `edits.ts` (move di gruppo, trim con lunghezza minima,
  split, crop, deleteRange, setClipTiming), `envelope.ts`, `crossfade.ts`, `tempo-align.ts`.
- Cronologia limitata a 200 passi; `dirty` segnala modifiche non salvate.

## File `.edimus`

JSON compatto del `Montage` (senza a capo né rientri: occupa circa un terzo), con `relativePath` e
`fingerprint` aggiunti a ogni sorgente al salvataggio (`montage-file.ts`). Le clip con `duration` 0 (fino alla fine della sorgente) vengono
scritte con la durata esplicita (`MontageService.withLengths`): stesso suono, ma un montaggio
aperto senza i suoi file sa dove finiscono le clip (segnaposto nella timeline). Un cambio
incompatibile del formato richiede di incrementare `MONTAGE_VERSION` e prevedere la migrazione in `parseMontage`.

**Montaggio aggiornato all'apertura**: una versione più recente di `MONTAGE_VERSION` viene rifiutata (`NewerMontageError`,
messaggio *aggiorna l'app*). Una più vecchia viene portata al formato attuale (`readMontage` restituisce anche `fileVersion`)
e `MontageService.upgradedFrom` la ricorda fino al salvataggio: intanto il montaggio risulta modificato (`dirty`), perché il file
sul disco è ancora quello vecchio. La finestra chiede *Montaggio aggiornato* con cosa è cambiato (*Salva* / *Più tardi*);
l'MCP non chiede nulla e `get_state` riporta `upgradedFrom`. Salvato, le versioni precedenti dell'app non lo aprono più.

**Pacchetto `.edimuspack`**: zip con `montage.edimus` e una copia di ogni sorgente in
`sources/<n>-<nome>` (senza ricompressione); nel montaggio del pacchetto `path` è il nome della
voce nello zip. All'apertura le sorgenti vengono rese disponibili da `FileSystemPort.importFile`
(desktop: cartella `<nome>.sources` accanto al pacchetto, riusata se il file c'è già; web: in
memoria). Si sceglie dal tipo di file di *Salva con nome* (o con l'estensione nel `save` MCP).

Migrazioni:

- **1 → 2** (`upgradeV1`): l'inviluppo della traccia (in secondi di timeline) diventa
  l'inviluppo di ognuna delle sue clip, convertito in secondi sorgente. Il suono non cambia (la
  conversione è lineare, curve comprese); la traccia resta a volume 1. Il file viene riscritto
  nel formato attuale al primo salvataggio (vedi *Montaggio aggiornato all'apertura*).
- **2 → 3**: aggiunge solo gli effetti di traccia, nulla da convertire. Le versioni dell'app che
  non conoscono gli effetti rifiutano i file in versione 3 invece di perderli al salvataggio.
- **3 → 4**: aggiunge solo i marker e il pan delle tracce, nulla da convertire (stesso motivo dell'incremento).
- **4 → 5**: aggiunge solo l'ingresso audio delle tracce, nulla da convertire (stesso motivo dell'incremento).
- **5 → 6**: aggiunge solo le tracce e le clip MIDI, nulla da convertire (stesso motivo dell'incremento).
  La lettura controlla le clip MIDI (`sanitizeMidiClip`) e lascia sulle tracce audio solo clip audio.
- **6 → 7**: aggiunge solo la struttura del pezzo, nulla da convertire (stesso motivo dell'incremento).
  La lettura controlla le sezioni (`sanitizeChartClip`) e tiene una sola struttura.
- **7 → 8**: aggiunge solo il pianoforte e il suo pedale (`MidiClip.pedal`), nulla da convertire (stesso motivo dell'incremento).
- **8 → 9**: aggiunge solo la tromba (tipo di strumento `trumpet`), nulla da convertire (stesso motivo dell'incremento).
- **9 → 10**: aggiunge solo le sequenze (tracce `route`), nulla da convertire (stesso motivo dell'incremento).
- **10 → 11**: aggiunge solo le take (`Clip.take`), nulla da convertire: le versioni precedenti le suonerebbero tutte.
- **11 → 12**: aggiunge solo il canale master (`Montage.master`), nulla da convertire: le versioni precedenti
  suonerebbero il mix senza i suoi effetti e il suo volume.
- **12 → 13**: aggiunge solo il muto delle clip (`Clip.muted`, `MidiClip.muted`), nulla da convertire: le versioni
  precedenti suonerebbero le clip silenziate.
- **13 → 14**: aggiunge solo il trombone e il sax (tipi di strumento `trombone` e `sax`), nulla da convertire: le versioni
  precedenti li suonerebbero con la batteria.
- **14 → 15**: aggiunge solo le legature tra clip (`MidiNote.tie`, vedi [instruments.md](instruments.md)), le impostazioni dello spartito (`Montage.leadSheet`, vedi [leadsheet.md](leadsheet.md)) e la tonalità
  delle sezioni (`ChartClip.key`), nulla da convertire (stesso motivo dell'incremento). La lettura scarta le tonalità
  che non riconosce.
- **15 → 16**: aggiunge solo i gruppi di clip (`Clip.group`, `MidiClip.group`, vedi *Gruppi*), nulla da convertire: le
  versioni precedenti li perderebbero al salvataggio.
- **16 → 17**: aggiunge solo l'equalizzatore parametrico (effetto `peq`), nulla da convertire: le versioni precedenti lo
  scarterebbero.
- **17 → 18**: aggiunge solo il suono degli strumenti (`Instrument.sound`: attacco, rilascio, dinamica), nulla da convertire:
  le versioni precedenti lo perderebbero al salvataggio. La lettura scarta i valori non validi e quelli che lasciano il kit com'è.
- **18 → 19**: aggiunge solo i gruppi di tracce (`Montage.trackGroups`, `Track.group`), nulla da convertire: le versioni
  precedenti ne ignorerebbero muto, solo e volume.
