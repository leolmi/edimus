# Spartito (lead sheet)

Obiettivo: dare a ogni musicista lo spartito del pezzo nello stile del Real Book, con forma, accordi e melodia del
tema, scritto nella chiave e nel trasporto del suo strumento. Non si tratta della partitura esatta di ogni parte:
i musicisti sono jazzisti e suonano dall'armonia.

Stato: specifica, niente codice.

## Principi

- **Tutto viene dal montaggio.** Lo spartito si ricava da dati che ci sono già: le sezioni della struttura
  (nomi, accordi, annotazioni, tempo e metro), una traccia MIDI con la melodia e una sequenza per la forma. Si
  scrive qui solo quello che il montaggio non sa, cioè titolo, autore, stile, tonalità e parti da produrre.
- **Uno spartito, più parti.** Le parti hanno lo stesso contenuto e cambiano solo trasporto, chiave e ottava:
  Do, Si♭, Mi♭ e chiave di basso, come le edizioni del Real Book.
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
  key?: string;             // tonalità d'impianto in Do, es. "Bb", "Gm"; assente = ricavata dagli accordi
  melodyTrackId?: string;   // traccia MIDI del tema (non la batteria); assente = solo accordi
  routeTrackId?: string;    // sequenza che dà la forma; assente = sezioni in ordine di tempo
  parts: LeadSheetPart[];   // almeno una; predefinita ['C']
}

LeadSheetPart = 'C' | 'Bb' | 'Eb' | 'bass';
```

- Il titolo è `MontageService.title` (titolo del montaggio o nome del file).
- Una traccia o una sequenza che non esiste più vale come assente.
- Formato del file: **versione 13**. Si aggiunge solo `leadSheet` e non c'è niente da convertire; le versioni
  precedenti rifiutano il file invece di perdere il campo al salvataggio.

## Dal montaggio allo spartito

Codice: `core/leadsheet/` con funzioni pure. `leadsheet.ts` costruisce lo spartito: righe, battute, accordi e
note in durate razionali. `transpose.ts` traspone note e sigle e sceglie come scriverle. `abc.ts` produce il
testo ABC. Il servizio è `core/leadsheet.service.ts`.

### Forma

- **Con una sequenza**: le sezioni si scrivono nell'ordine della loro prima apparizione nel percorso, una volta
  ciascuna. Una sezione ripetuta subito (`AA`) diventa un ritornello `|: :|`. Sotto il titolo una riga riporta
  tutto il percorso, giri compresi, nella forma `routeText` (es. `Forma: AABA | AABA ×3 | AABA C`), così è chiaro
  quante volte si suona.
- **Senza sequenza**: le sezioni si scrivono in ordine di tempo, così come stanno nel montaggio.
- **Lettere di prova**: il nome della sezione in un riquadro all'inizio della sua prima battuta. Se il nome è
  vuoto non c'è riquadro.
- Doppia stanghetta alla fine di ogni sezione e stanghetta finale alla fine dello spartito.
- Sezioni con lo stesso nome ma finali diversi (A e A2) si scrivono separate, ognuna con il suo riquadro.
  Fonderle in volte (1ª e 2ª), e ricavare D.S. e coda, è la fase 5.

### Accordi e annotazioni

- Sigle sopra il rigo, al loro battito, scritte come nella sezione (`Dm7`, `C7(b9)`, `F/A`). `N.C.` resta
  `N.C.`. Una sigla che `isKnownChord` non riconosce si scrive comunque, non trasposta, e viene segnalata.
- Una battuta senza accordi resta senza sigla e vale l'accordo precedente, come si legge nel Real Book. Una
  battuta che ripete quella prima (`%` nel testo) si scrive con le sue sigle.
- Le annotazioni delle battute (`notes`) vanno sopra il rigo, in corsivo, sopra le sigle.

### Melodia

- Si prendono le note delle clip della traccia del tema che cadono dentro le battute di ogni sezione scritta.
  Per ogni nota il tempo sulla timeline (`clip.start + beat · beatLength`) diventa battuta e battito della
  sezione, contando anche `barStarts`. Così la clip MIDI e la sezione possono avere griglie diverse, e una
  sezione a tempo variabile resta scritta in battute regolari.
- **Anacrusi**: le note del tema prima dell'inizio della prima sezione, al massimo una battuta, diventano una
  battuta d'attacco incompleta. Le altre note fuori dalle sezioni si scartano e vengono segnalate.
- **Una voce**: tra note che partono insieme vince la più alta. Una nota che dura oltre l'inizio della
  successiva si accorcia fino a lì.
- **Griglia**: l'inizio e la fine di ogni nota vanno sul punto più vicino tra semicrome e terzine di crome,
  scelto battito per battito in base all'errore minore. Se lo spostamento supera 1/12 di battito la nota viene
  segnalata. I vuoti diventano pause.
- **Swing e humanize** non entrano nella scrittura: le crome restano dritte, come nel Real Book.
- **Divisione delle durate**: una nota che attraversa la stanghetta si divide con una legatura. Dentro la
  battuta valgono le regole comuni: in 4/4 non si attraversa la metà della battuta, salvo note che partono sul
  battere; nei metri composti si raggruppa per gruppi di tre crome. Le crome sono travate per battito
  (per gruppo nei metri composti).
- **Battute di soli accordi** (sezioni senza melodia): barre di ritmo, una per battito, con le sigle sopra. Se
  abcjs non le disegna, pause invisibili (`x`) con le sigle sopra (da verificare nel prototipo).

### Tempo, metro e tonalità

- In alto, sopra la prima battuta: il metro e il tempo (♩ = bpm della prima sezione, arrotondato; nei metri in
  ottavi ♩. = bpm/3). Un cambio di metro o di tempo (più di 2 BPM) all'inizio di una sezione si scrive lì.
- **Tonalità**: `key` se c'è. Altrimenti si ricava dagli accordi: la tonica maggiore o minore che spiega più
  sigle, con l'accordo finale come spareggio. Il risultato è mostrato nel dialogo, dove si può correggere. Una
  sola armatura per tutto il pezzo; i cambi di tonalità per sezione sono rimandati alla fase 5.

### Trasporto e ottava

| Parte | Trasporto della scrittura | Chiave |
|---|---|---|
| `C` | nessuno | violino |
| `Bb` | +2 semitoni (tromba, sax tenore, clarinetto) | violino |
| `Eb` | +9 semitoni (sax contralto e baritono) | violino |
| `bass` | nessuno | basso |

- Le note e le sigle (fondamentale e basso dopo `/`) si traspongono dello stesso intervallo, e così l'armatura.
- **Ottava**: per ogni parte si sceglie l'ottava di tutta la melodia (non nota per nota) che riduce i tagli
  addizionali sul rigo della sua chiave. Il tema resta intero e lo si sposta in blocco.
- **Grafia**: diesis o bemolle secondo l'armatura trasposta (bemolle nelle tonalità con i bemolle, diesis in
  quelle con i diesis, bemolle in Do). Le sigle trasposte usano la stessa regola per la fondamentale. Una grafia
  più fine, che segua l'accordo della battuta, è rimandata alla fase 5.

### Impaginazione

- A4 verticale. Titolo al centro, autore a destra, stile a sinistra, nome della parte (`C`, `B♭`, `E♭`,
  `Basso`) nell'angolo in alto a destra della prima pagina.
- **Quattro battute per riga** e ogni sezione su una riga nuova, come nel Real Book. Un'anacrusi sta sulla prima
  riga senza contare nelle quattro. Una sezione di 6 battute fa una riga da 4 e una da 2, allungata fino al
  margine.
- Le pagine seguono quando non c'è spazio; ogni pagina dopo la prima riporta titolo e parte in piccolo.

## Interfaccia

- **Spartito…**: voce nel menu accanto a *Esporta*, abilitata quando il montaggio ha una struttura.
- Il dialogo (`features/leadsheet/`) contiene:
  - campi: titolo (solo mostrato), autore, stile, tonalità (con il valore ricavato come suggerimento);
  - traccia del tema (le tracce MIDI non di batteria, oppure *Nessuna*) e forma (le sequenze, oppure *Ordine del
    montaggio*);
  - parti da produrre (caselle Do, Si♭, Mi♭, Basso);
  - anteprima della parte scelta (schede, una per parte), disegnata con abcjs e aggiornata a ogni cambio;
  - segnalazioni: elenco cliccabile, ogni voce porta alla sezione e alla battuta sulla timeline;
  - **Salva PDF…**: un file per parte, `«titolo» (Si♭).pdf`. Sul desktop si sceglie il primo file e gli altri
    vanno nella stessa cartella; nel web ogni parte è un download.
- Le scelte del dialogo vanno in `Montage.leadSheet` con un passo di annulla, quando si salva il PDF o si
  chiude con *Salva impostazioni*.
- Si stampa aprendo il PDF: non c'è una stampa diretta.

## Strumenti MCP

| Strumento | Uso |
|---|---|
| `get_leadsheet` | impostazioni attuali (con la tonalità ricavata), testo ABC di ogni parte richiesta e segnalazioni (battuta, battito e motivo) |
| `export_leadsheet` | salva i PDF: `path` (cartella o file della prima parte) e `parts`; i campi di `LeadSheet` passati vengono salvati nel montaggio (un passo di annulla) |

Leggendo l'ABC l'AI può controllare la trascrizione e correggere la melodia con `set_pattern` prima di esportare.
La guida (`mcp/guide.mjs`) spiega che il tema è una traccia MIDI monofonica, di solito tromba o pianoforte.

## Dipendenze

`abcjs`, `jspdf` e `svg2pdf.js`, tutte MIT, da aggiungere a `THIRD_PARTY_LICENSES.md` con `npm run licenses`. Le
sigle e le scritte del PDF richiedono un font incorporato che contenga ♭ e ♯, perché i font standard di jsPDF
non li hanno. Le figure musicali di abcjs sono tracciati e non hanno bisogno di font.

## Fasi

1. Questa specifica. ✔
2. Prototipo: `leadsheet.ts` e `abc.ts` per la sola parte in Do, anteprima nel dialogo. Serve a verificare su
   abcjs barre di ritmo, lettere di prova, quattro battute per riga e disegno nella web view di Neutralino.
3. Trasporti, scelta dell'ottava, tonalità ricavata, PDF, impostazioni salvate (versione 13).
4. Strumenti MCP, guida, aiuto in linea (it/en), segnalazioni nel dialogo.
5. Volte e D.S./coda ricavati dalla sequenza, cambi di tonalità per sezione, grafia delle alterazioni secondo
   l'accordo.

## Domande aperte

- Se il tema passa da uno strumento all'altro (strofa alla tromba, bridge al piano), una sola traccia non basta:
  si potrebbe scegliere la traccia del tema per sezione.
