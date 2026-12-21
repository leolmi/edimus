# Spartito (lead sheet)

Obiettivo: dare a ogni musicista del gruppo la sua parte nello stile del Real Book, con forma, accordi e le note della
sua traccia, scritta nella chiave e nel trasporto del suo strumento: al trombettista il tema, al bassista la linea di
basso, al pianista gli accordi su due righi, al batterista i suoi colpi (o solo forma e accordi).

Stato: tutte le fasi sono fatte. Il pulsante *Spartito* apre il dialogo con l'anteprima dello spartito di ogni traccia, l'elenco degli
spartiti da salvare in PDF, le impostazioni salvate nel montaggio e le segnalazioni cliccabili; l'AI legge ed esporta lo
spartito con gli strumenti MCP.

## Principi

- **Tutto viene dal montaggio.** Lo spartito si ricava da dati che ci sono già: le sezioni della struttura
  (nomi, accordi, annotazioni, tempo e metro), le tracce MIDI dei musicisti e una sequenza per la forma. Si
  scrive qui solo quello che il montaggio non sa, cioè titolo, autore, stile, tonalità e spartiti da produrre.
- **Ogni traccia ha il suo spartito.** Forma, accordi e annotazioni sono gli stessi, le note sono quelle della traccia.
  Trasporto e chiave sono quelli naturali del suo strumento e si possono cambiare (il tema in Mi♭ per un sax contralto);
  la batteria ha solo le sue due (con i colpi o senza) e i due righi sono solo per il pianoforte.
- **Scrittura in ABC, disegno con abcjs.** Funzioni pure trasformano il montaggio in un testo
  [ABC](https://abcnotation.com/wiki/abc:standard:v2.1), che la libreria **abcjs** (MIT) disegna in SVG. L'SVG
  diventa PDF con **jsPDF** e **svg2pdf.js** (MIT). Funziona allo stesso modo su desktop e nel web e non serve una
  porta nuova: il PDF si salva con `FileSystemPort.showSaveDialog` e `writeBinary`.
- **Nessuna magia nascosta.** Quello che la trascrizione deve arrotondare o scartare (note fuori griglia, note
  sovrapposte, sigle sconosciute) viene segnalato nel dialogo e all'MCP, come fa il testo degli accordi.

## Modello

Un campo facoltativo del montaggio, salvato con il file, così l'export successivo si fa con un clic:

```ts
Montage { ...; leadSheet?: LeadSheet }

LeadSheet {
  composer?: string;        // in alto a destra
  style?: string;           // in alto a sinistra, es. "Medium Swing"
  key?: string;             // tonalità in Do, es. "Bb", "Gm", per le sezioni senza la loro; assente = ricavata dagli accordi
  routeTrackId?: string;    // sequenza che dà la forma; assente = sezioni in ordine di tempo
  sheets: LeadSheetItem[];  // quelli da salvare; vuoto finché non se ne aggiungono
}

LeadSheetItem {
  trackId?: string;         // traccia MIDI del musicista; assente = solo accordi
  part: LeadSheetPart;
}

LeadSheetPart = 'piano' | 'C' | 'Bb' | 'Eb' | 'bass' | 'drums' | 'slashes';

ChartClip { ...; key?: string }   // tonalità di una sezione, se diversa da quella del pezzo
```

- Il titolo è `MontageService.title` (titolo del montaggio o nome del file).
- Una sequenza che non esiste più vale come assente; lo spartito di una traccia che non esiste più esce dall'elenco.
- Formato del file: **versione 15** (la 14 è quella di trombone e sax). Si aggiungono solo `leadSheet` e `ChartClip.key` e non c'è niente da convertire; le versioni
  precedenti rifiutano il file invece di perdere il campo al salvataggio. La parte `slashes` (1.22.25) non ha cambiato la
  versione: la 1.22.23 e la 1.22.24 aprono il file e tolgono solo quello spartito dall'elenco.

## Dal montaggio allo spartito

Codice: `core/leadsheet/` con funzioni pure. `leadsheet.ts` costruisce lo spartito: righe, battute, accordi e
note in durate intere (12 tick per semiminima). `roadmap.ts` ricava dal percorso ritornelli, volte, segno e coda.
`piano.ts` divide le note del pianoforte tra le mani e le voci. `drums.ts` dà a ogni pezzo della batteria posto e testa sul rigo. `transpose.ts` traspone note e sigle; `spelling.ts` sceglie come scrivere le alterazioni. `abc.ts` produce il testo ABC. `engraver.ts` carica abcjs quando serve e disegna; `score-pdf.ts` impagina il PDF. La tonalità sta in
`core/montage/keys.ts`. Il servizio è `core/leadsheet.service.ts`.

### Forma

- **Con una sequenza**: le sezioni si scrivono nell'ordine della loro prima apparizione nel percorso, una volta
  ciascuna, con i segni che le fanno suonare in quell'ordine (sotto). Sotto il titolo una riga riporta
  tutto il percorso, giri compresi (es. `Forma: AABA ×3`), così è chiaro quante volte si suona. I nomi sono
  quelli delle sezioni, anche se uguali tra loro: a differenza di `routeText` il testo non va riletto.
- **Senza sequenza**: le sezioni si scrivono in ordine di tempo, così come stanno nel montaggio.
- **Lettere di prova**: il nome della sezione in un riquadro all'inizio della sua prima battuta. Se il nome è
  vuoto non c'è riquadro.
- Doppia stanghetta alla fine di ogni sezione e stanghetta finale alla fine dello spartito.
- Due sezioni uguali in tutto (nome, battute, metro, tonalità, accordi, annotazioni e note della traccia, tempo entro 2 BPM) sono
  la stessa sezione, anche se nel montaggio sono due clip. Due musicisti possono quindi avere segni diversi per la stessa forma,
  se uno suona uguale dove l'altro cambia.
- Una sezione senza accordi, annotazioni né melodia (il conteggio iniziale) non si scrive e non entra nella forma.

### Ritornelli, volte, D.S. e coda

Codice: `roadmap.ts`. La regola è una sola: **i salti si scrivono solo se, seguiti alla lettera, ridanno il percorso**.

- **Ritornello**: una sezione, o più sezioni di fila, suonate due o più volte (`VC VC` → `|: V | C :|`); oltre due volte
  il numero sta sulla stanghetta (`×3`).
- **Volte di una sezione**: versioni della stessa sezione suonate di fila (A e A2: nomi uguali a parte numeri e apici finali,
  stesso metro, tonalità e tempo) con le stesse battute all'inizio si scrivono una volta, con i finali come 1ª e 2ª volta; il
  riquadro porta tutti i nomi (`A, A2`). La parte comune è lunga almeno quanto ogni finale. Una nota legata oltre la parte
  comune porta la sua battuta nei finali. Questo vale anche senza sequenza.
- **Volte di sezioni intere**: `ABAC` → `|: A |1 B :|2 C ||`, con i riquadri B e C dentro le volte e la stessa condizione sulle lunghezze.
- **Un solo salto**: quando il percorso torna indietro, `D.C.` (dall'inizio) o `D.S.` (dal segno) in fondo alla forma, poi
  *al Fine* se si ferma prima della fine o *al Coda* se prosegue con sezioni nuove, scritte dopo. `AABA` → `|: A :| B`
  con *D.C. al Fine*. Dopo il salto non si ripete e si prende l'ultima volta; altrimenti c'è scritto *con ripetizione*.
- **Giri**: i giri uguali di fila (i soli) si scrivono una volta e il loro numero sta nella riga della forma:
  `Intro | AABA ×3 | Coda` è l'intro, la forma con il segno e *D.S. al Coda*, la coda. La coda si prende all'ultimo giro.
- Un percorso che non si spiega con un solo salto (`AAPB | AAPBC | AAPB`) resta senza D.C. né coda: ogni sezione una volta, con i
  ritornelli e le volte di quelle suonate di fila, e la riga della forma dice il resto.
- Un ultimo A diverso dagli altri (A3, dopo il bridge) si scrive per esteso: la coda comincia solo all'inizio di una sezione.

### Accordi e annotazioni

- Sigle sopra il rigo, al loro battito, scritte come nella sezione (`Dm7`, `C7(b9)`, `F/A`). `N.C.` resta
  `N.C.`. Una sigla che `isKnownChord` non riconosce si scrive comunque, non trasposta, e viene segnalata.
- Una battuta senza accordi resta senza sigla e vale l'accordo precedente, come si legge nel Real Book. Una
  battuta che ripete quella prima (`%` nel testo) si scrive con le sue sigle.
- Le annotazioni delle battute (`notes`) vanno sopra il rigo, in corsivo, sopra le sigle.

### Note

- Una clip muta conta (una traccia guida che non si sente è comunque una parte), salvo che al suo posto ce ne sia una
  che suona.
- Si prendono le note delle clip della traccia che cadono dentro le battute di ogni sezione scritta.
  Per ogni nota il tempo sulla timeline (`clip.start + beat · beatLength`) diventa battuta e battito della
  sezione, contando anche `barStarts`. Così la clip MIDI e la sezione possono avere griglie diverse, e una
  sezione a tempo variabile resta scritta in battute regolari.
- **Anacrusi**: le note prima dell'inizio della prima sezione, al massimo una battuta, diventano una
  battuta d'attacco incompleta. Le altre note fuori dalle sezioni si scartano e vengono segnalate.
- **Una voce**: tra note che partono insieme vince la più alta. Il pianoforte su due righi fa eccezione (sotto). Una nota che dura oltre l'inizio della
  successiva si accorcia fino a lì.
- **Griglia**: l'inizio e la fine di ogni nota vanno sul punto più vicino tra semicrome e terzine di crome,
  scelto battito per battito in base all'errore minore. Se lo spostamento supera 1/12 di semiminima (non di
  battito: in 6/8 un tema suonato un po' indietro darebbe solo falsi allarmi) la nota viene segnalata. I vuoti diventano pause, salvo quelli più corti di una croma: lì la nota si scrive piena.
- **Swing e humanize** non entrano nella scrittura: le crome restano dritte, come nel Real Book. Lo swing di crome
  però nel montaggio sta nelle note (levare a 2/3 di battito, vedi `mcp/guide.mjs`): un battito a terzine senza
  note sul secondo terzo si scrive come due crome dritte. Una vera terzina semiminima-croma si scrive allo stesso modo.
- **Divisione delle durate**: una nota che attraversa la stanghetta si divide con una legatura. Dentro la
  battuta valgono le regole comuni: in 4/4 non si attraversa la metà della battuta, salvo note che partono sul
  battere della battuta; nei metri composti si raggruppa per gruppi di tre crome. Le crome sono travate per battito
  (per gruppo nei metri composti).
- **Battute di soli accordi** (sezioni senza note, e tutta la parte `slashes` della batteria): barre di ritmo senza gambo, una per battito (per gruppo nei
  metri composti), con le sigle sopra. In abcjs sono pause con `!style=rhythm!`.
- **Accordo che cambia sotto una nota tenuta**: le sigle di quella battuta vanno su una voce invisibile (`&` con
  un `x` per battito: con pause più lunghe le sigle si toccano), così la nota non si spezza.
- **Nota tenuta oltre la sezione**: legata alla sezione dopo se è scritta subito dopo, nel montaggio la segue senza
  vuoti e nel percorso viene dopo ogni volta; altrimenti finisce con la sezione.

### Pianoforte

Codice: `piano.ts`. La parte `piano` scrive tutte le note, all'ottava in cui sono suonate, su due righi (violino e basso).

- **Quando**: è la parte naturale di una traccia di pianoforte con accordi, o con più di un terzo delle note sotto il Do
  centrale (un arpeggio). Una melodia scritta con il suono del pianoforte resta in *Do*, su un rigo.
- **Mani**: gli accordi si dividono al Do centrale (compreso nel rigo di sopra). Una battuta con una sola linea resta su un rigo,
  se bastano tre tagli addizionali.
- **Accordi rotolati**: note a meno di un decimo di semiminima l'una dall'altra, un quarto in tutto, si scrivono insieme. Fuori
  griglia si segnala solo oltre 1/6 di semiminima, una volta per le due mani.
- **Note tenute sotto altre** (almeno per una semiminima dopo l'attacco successivo della stessa mano): vanno in una seconda voce del
  rigo (`&` in ABC). Un legato più corto si accorcia fino alla nota dopo. Le voci per mano sono al massimo due e un accordo ha una
  durata sola, la più lunga: oltre, le note si accorciano.
- Le sigle, le lettere e i segni della forma stanno sopra il rigo di sopra. Il pedale non si scrive.

### Batteria

Codice: `drums.ts` (posti, teste, accenti), `drumBar` in `leadsheet.ts` (pause), `abc.ts` e `writeDrums` in `engraver.ts`. La parte `drums`
scrive i colpi della traccia, su un rigo solo con due voci: mani con i gambi in su, piedi con i gambi in giù.

| Pezzo | Posto (come in chiave di violino) | Testa |
|---|---|---|
| cassa / charleston a pedale | Fa4 / Re4, voce dei piedi | normale / × |
| rullante e rimshot / cerchio | Do5 | normale / × |
| tom basso, medio, alto | La4, Re5, Mi5 | normale |
| charleston chiuso e aperto (`o` sopra) | Sol5 | × |
| ride e ride piatto / campana | Fa5 | × / rombo |
| crash; sizzle e splash; china | La5; Si5; Do6 | × |
| bonghi e conghe | dal La4 al Mi5 | rombo |
| tamburello, campanaccio, cabasa, shaker, claves, triangolo | da Do5 a Si5 | triangolo |

- I pezzi senza un posto che ogni batterista conosce (piatti particolari e percussioni) hanno il nome scritto la prima volta che
  suonano, nella lingua dell'app.
- **Durate**: un colpo dura fino al successivo della sua voce o alla fine del battito (del gruppo nei metri composti), mai legato. Un
  battito è letto dai colpi di mani e piedi insieme: lo swing si scrive in crome dritte, come nelle altre parti.
- **Pause**: dove suonano solo i piedi sono le loro, altrove quelle delle mani; una battuta vuota ha una pausa intera.
- **Ghost note** tra parentesi: rullante e tom con velocity fino a 50. **Accenti**: colpi delle mani da 105 in su, almeno 15 sopra il
  colpo abituale (la mediana) di quel pezzo, così un rullante suonato sempre forte non ne ha.
- **Battute uguali**: lungo una riga, la battuta uguale alla precedente nella sezione diventa il segno di ripetizione; ogni riga
  ricomincia con i colpi scritti. In ABC è una pausa intera con la scritta `[simile]`, che il disegno sostituisce.
- **Righe**: due battute invece di quattro nelle sezioni con più di 9 attacchi per battuta in media (un groove in sedicesimi).
- Due colpi dello stesso pezzo sullo stesso posto della griglia (flam, trentaduesimi) sono uno, e l'altro viene segnalato.
- **In ABC** la testa è scelta con `%%percmap` e il pezzo si distingue con l'alterazione (`^` ×, `_` rombo, `=` triangolo), che sul rigo
  di percussioni non si disegna. Un'annotazione vuota all'inizio della riga fa posto alle travature sotto le sigle.

### Tempo, metro e tonalità

- In alto, sopra la prima battuta: il metro e il tempo (♩ = bpm della prima sezione, arrotondato; nei metri in
  ottavi ♩. = bpm/3). Un cambio di metro o di tempo (più di 2 BPM) all'inizio di una sezione si scrive lì.
- **Tonalità**: quella della sezione (`ChartClip.key`, campo *Tonalità* nel pannello degli accordi) se c'è, altrimenti
  `leadSheet.key`, altrimenti quella ricavata dagli accordi (`guessKey`): la tonica maggiore o minore che spiega più
  sigle, con l'accordo finale come spareggio. Il risultato è mostrato nel dialogo, dove si può correggere. Dove la
  tonalità cambia, la nuova armatura si scrive all'inizio della sezione.

### Trasporto e ottava

| Parte | Trasporto della scrittura | Chiave |
|---|---|---|
| `C` | nessuno | violino |
| `Bb` | +2 semitoni (tromba, sax tenore, clarinetto) | violino |
| `Eb` | +9 semitoni (sax contralto e baritono) | violino |
| `bass` | nessuno (basso, trombone) | basso |
| `piano` | nessuno | violino e basso |
| `drums`, `slashes` | nessuno, senza armatura | percussioni |

- Le note, le sigle (fondamentale e basso dopo `/`) e l'armatura si traspongono dello stesso intervallo, nome della nota
  compreso. Un'armatura con più di sei diesis passa ai bemolli equivalenti (Fa♯ → Mi♭ invece di Re♯ per gli strumenti
  in Mi♭), e con lei le note e le sigle di quella sezione.
- **Ottava**: per ogni parte, tranne `piano`, si sceglie l'ottava di tutta la melodia (non nota per nota) che riduce i tagli
  addizionali sul rigo della sua chiave. Il tema resta intero e lo si sposta in blocco.
- **Grafia** (`spelling.ts`), nell'ordine:
  1. le note dell'accordo in corso, secondo la sigla: Sol♯ su `E7`, La♭ su `Fm6`, Re♯ su `B7`. Una nota anticipata al massimo di
     una croma e tenuta dentro l'accordo dopo appartiene a quello. La nona aumentata si scrive come terza minore;
  2. le note dell'armatura;
  3. una nota che va alla successiva per semitono: diesis se sale, bemolle se scende;
  4. le altre secondo il grado che di solito hanno su quell'accordo (♭9, ♯11, ♭13); senza accordo bemolle in Do e
     nelle tonalità con i bemolle, diesis nelle altre.

  Mai doppie alterazioni; Do♭, Fa♭, Mi♯ e Si♯ solo come note dell'accordo, se l'armatura non ha già quel suono e l'accordo non è
  diminuito. Una nota legata tiene la sua grafia. Le sigle tengono quella scritta nella sezione.

### Impaginazione

- A4 verticale. Titolo al centro, autore a destra, stile a sinistra, nome della traccia con la parte (`Tromba (Si♭)`;
  solo il nome della traccia per il pianoforte e quando la chiave è già la loro) nell'angolo in alto a destra della prima pagina.
- **Quattro battute per riga** e ogni sezione su una riga nuova, come nel Real Book. Un'anacrusi sta sulla prima
  riga senza contare nelle quattro. Una sezione di 6 battute fa una riga da 4 e una da 2, allungata fino al
  margine.
- La prima volta continua la riga della parte comune; le altre stanno sulla stessa riga se c'è posto (una battuta sola anche come
  quinta), altrimenti vanno a capo.
- Le parole dei salti stanno in una riga `%%edimus-jump` del testo ABC: abcjs ha solo quelle semplici, e `engraver.ts` le sostituisce
  nel disegno.
- Le pagine seguono quando non c'è spazio; ogni pagina dopo la prima riporta titolo e nome in piccolo.

## Interfaccia

- **Spartito**: pulsante accanto a *Esporta audio* (nel menu … quando la finestra è stretta), presente quando il
  montaggio ha una struttura.
- Il dialogo (`features/leadsheet/`) contiene:
  - campi: titolo (solo mostrato), autore, stile, tonalità (con il valore ricavato come suggerimento);
  - traccia (le tracce MIDI, oppure *Nessuna*: solo accordi) e forma (le sequenze, oppure *Ordine del montaggio*);
  - anteprima dello spartito della traccia, disegnata con abcjs e aggiornata a ogni cambio. Scegliendo la traccia si passa alla
    chiave del suo strumento (basso e trombone → *Basso*, tromba e sax → *Si♭*, pianoforte → *Pianoforte*, o *Do* per una
    melodia, batteria → *Batteria*); le schede sopra l'anteprima la cambiano; la batteria ha *Batteria* (i colpi) e *Forma e accordi*;
  - **Aggiungi al salvataggio**, a destra delle schede: mette lo spartito mostrato nell'elenco;
  - **Spartiti da salvare**, sotto i campi: ognuno con la sua traccia e la sua chiave (clic: lo mostra; ×: lo toglie). Forma,
    autore, stile e tonalità valgono per tutti. In fondo *Salva PDF…*, attivo se ce n'è almeno uno;
  - segnalazioni, sotto l'anteprima: un clic seleziona la sezione e porta la testina sul punto della timeline. Il dialogo, che la copre, si
    chiude e le sue scelte restano nel montaggio come con *Salva impostazioni*;
  - **Salva PDF…**: un file per spartito, `«titolo» - Tromba (Sib).pdf`. Sul desktop si sceglie il primo file e gli altri
    vanno nella stessa cartella, chiedendo prima di sostituire; nel web più spartiti sono un solo zip.
- Le scelte del dialogo vanno in `Montage.leadSheet` con un passo di annulla, quando si salva il PDF, si
  chiude con *Salva impostazioni* o si segue una segnalazione.
- Si stampa aprendo il PDF: non c'è una stampa diretta.

## Strumenti MCP

| Strumento | Uso |
|---|---|
| `get_leadsheet` | impostazioni attuali (con la tonalità ricavata), e per ogni spartito (`sheets`: `trackId` e, se serve, `part`) forma, testo ABC e segnalazioni (sezione, battuta, battito, secondi e motivo); i campi di `LeadSheet` passati si provano senza salvarli |
| `export_leadsheet` | salva i PDF: `path` (cartella esistente o file `.pdf` del primo spartito) e `sheets`; i file già presenti si sostituiscono solo con `overwrite`; i campi di `LeadSheet` passati vengono salvati nel montaggio (un passo di annulla). A montaggio bloccato esporta con le scelte che ci sono. Nel web più spartiti sono un solo zip |

Una stringa vuota toglie un campo (`key: ""` torna alla tonalità ricavata).

Leggendo l'ABC l'AI può controllare la trascrizione e correggere le note con `set_pattern` prima di esportare.
Senza spartiti scelti vale quello della prima tromba, sax o trombone, altrimenti i soli accordi.

## Dipendenze

`abcjs`, `jspdf` e `svg2pdf.js`, tutte MIT, caricate solo quando servono. `canvg`, `dompurify` e `html2canvas`, che jsPDF
carica solo per funzioni non usate qui, restano fuori dalla build (`externalDependencies` in `angular.json`). Le
sigle e le scritte usano **DejaVu Sans** (`public/fonts/`, licenza Bitstream Vera), incorporato nel PDF, perché i font
standard di jsPDF non hanno ♭ e ♯. Le figure musicali di abcjs sono tracciati e non hanno bisogno di font.

## Fasi

1. Questa specifica. ✔
2. Prototipo: `leadsheet.ts` e `abc.ts` per la sola parte in Do, anteprima nel dialogo. Serve a verificare su
   abcjs barre di ritmo, lettere di prova, quattro battute per riga. ✔
3. Trasporti, scelta dell'ottava, tonalità ricavata e per sezione, PDF, impostazioni salvate (versione 15). ✔
4. Strumenti MCP, guida, segnalazioni cliccabili nel dialogo. ✔ (collaudo: `npm run mcp:test:chart`)
5. Volte e D.S./coda ricavati dalla sequenza, grafia delle alterazioni secondo
   l'accordo; uno spartito per traccia, con l'elenco di quelli da salvare; pianoforte su due righi. ✔

## Domande aperte

- Batteria: flam e rulli (oggi il colpo in più è solo segnalato), ripetizione di gruppi di due battute.
- Se il tema passa da uno strumento all'altro (strofa alla tromba, bridge al piano), una sola traccia non basta:
  si potrebbe scegliere la traccia per sezione.
