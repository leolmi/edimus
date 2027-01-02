import type { Language } from '../../core/settings.service';

/** Author and public repository, shown in the Info tab. */
export const APP_INFO = {
  author: 'Leonardo Olmi',
  repository: 'https://github.com/leolmi/edimus',
};

/** A function of the app: what it does and how to use it (one paragraph per entry). */
export interface HelpTopic {
  title: string;
  /** Keyboard shortcuts or gestures, shown as chips. */
  keys?: string[];
  text: string[];
}

/** A group of functions of the Guide tab. */
export interface HelpSection {
  title: string;
  icon: string;
  topics: HelpTopic[];
}

/** A task of the How-to tab, as a sequence of steps. */
export interface HowTo {
  title: string;
  steps: string[];
  /** Remark after the steps (limits, alternatives). */
  note?: string;
}

export interface HelpContent {
  guide: HelpSection[];
  howto: HowTo[];
}

const IT: HelpContent = {
  guide: [
    {
      title: 'Montaggio e file',
      icon: 'folder_open',
      topics: [
        {
          title: 'Montaggio non distruttivo',
          text: [
            'edimus non modifica mai i file audio originali: il montaggio (file .edimus) li richiama e descrive come comporli. Il risultato finale, un file audio, si ottiene con l’esportazione (Esporta audio).',
            'Ogni finestra contiene un montaggio; per lavorare su più montaggi apri più finestre.',
          ],
        },
        {
          title: 'Aprire file audio o un montaggio',
          keys: ['Ctrl+O', 'trascina i file'],
          text: [
            'I file audio (wav, mp3, flac, ogg, opus, m4a, aiff, wma…) vengono aggiunti come nuove tracce; un file .edimus sostituisce il montaggio aperto.',
            'Puoi anche trascinare i file sulla finestra: sull’area vuota sotto le tracce diventano nuove tracce, su una traccia esistente vengono inseriti in quella traccia. Finché il caricamento non è finito, la traccia (o l’area vuota) mostra un indicatore con l’avanzamento.',
          ],
        },
        {
          title: 'Montaggi recenti',
          text: [
            'Apri (Ctrl+O) mostra gli ultimi montaggi aperti o salvati, il più recente in cima: clicca su uno per riaprirlo (torna al primo posto, senza doppioni) o su Sfoglia… per scegliere altri file.',
            'L’elenco tiene gli ultimi 20 file. Con la puntina blocchi un file: resta in elenco anche aprendone molti altri. La X lo toglie; un file non più trovato esce dall’elenco quando provi a riaprirlo, se non è bloccato.',
          ],
        },
        {
          title: 'Importare l’audio da un link',
          text: [
            'Solo nell’app desktop: in Apri (Ctrl+O), “Da link…” chiede il link di un video (YouTube e gli altri siti supportati da yt-dlp). edimus legge il titolo, ti chiede dove salvare il file (di solito accanto al montaggio) e scarica solo l’audio, com’è nel video: m4a, oppure opus se il sito non ha m4a. Il file diventa una nuova traccia, come un file aperto.',
            'Per scaricare edimus usa yt-dlp, che non fa parte dell’app: la prima volta propone di scaricarne l’ultima versione (licenza Unlicense). I siti cambiano spesso: se un link smette di funzionare, “Aggiorna yt-dlp” nel dialogo scarica la versione più recente.',
            'Importa solo contenuti tuoi, liberi o che hai il permesso di usare: i termini di molti siti vietano di scaricarli. I contenuti protetti (DRM) non si possono scaricare.',
          ],
        },
        {
          title: 'Nuovo, salva, salva con nome, rinomina',
          keys: ['Ctrl+N', 'Ctrl+S', 'Ctrl+Shift+S'],
          text: [
            'Il primo salvataggio chiede il nome del montaggio, se non gliel’hai già dato, e lo propone come nome del file. Se al file dai un nome diverso, il titolo che hai scelto resta. Per rinominare il montaggio clicca sul titolo nella barra in alto: al salvataggio cambia nome anche il file, a meno che titolo e file non abbiano già nomi diversi (allora cambia solo il titolo). “Salva con nome” parte dal nome del file: il titolo segue il nuovo nome, oppure resta se è diverso da quello del file. Il pallino accanto al titolo indica modifiche non salvate.',
            'Se sposti il file .edimus insieme ai file audio (stessa struttura di cartelle), i percorsi vengono ritrovati da soli.',
            'Un montaggio salvato con una versione precedente di edimus si apre aggiornato al formato attuale: un messaggio dice cosa è cambiato e il montaggio risulta modificato finché non lo salvi. Dopo il salvataggio le versioni precedenti non possono più aprirlo. Un montaggio di una versione più recente non si apre: aggiorna l’app.',
          ],
        },
        {
          title: 'Pacchetto: montaggio con i file audio',
          text: [
            'In “Salva con nome” puoi scegliere il tipo Pacchetto edimus (.edimuspack): un unico file con il montaggio e una copia di tutti i file audio, comodo per spostarlo o condividerlo.',
            'Aprendo un pacchetto, sul desktop i file audio vengono estratti nella cartella “<nome>.sources” accanto al pacchetto; nella versione web restano in memoria finché la pagina è aperta.',
          ],
        },
        {
          title: 'File audio mancanti',
          text: [
            'Se all’apertura di un montaggio qualche file audio non è raggiungibile, si apre la finestra File del montaggio con lo stato di ogni file. Puoi selezionare più file insieme o indicare una cartella (anche con sottocartelle): edimus li riconosce dal contenuto, anche con un altro nome, e li ricollega da solo. Con Trova… indichi il file di una sola traccia.',
            'Le clip dei file mancanti restano al loro posto, disegnate come un riquadro tratteggiato; la finestra si riapre con Trova i file… sotto la traccia in errore. Anche aprire o trascinare il file giusto lo ricollega, senza aggiungere una nuova traccia.',
            'Nella versione web il browser chiede di nuovo il permesso di leggere i file usati in una sessione precedente: basta Consenti l’accesso nella stessa finestra.',
          ],
        },
        {
          title: 'Esportare il mix',
          keys: ['Ctrl+E'],
          text: [
            'È il passo che salva il montaggio come file audio: pulsante Esporta audio, a destra nella barra in alto (il floppy con la nota).',
            'Produce un unico file mono o stereo con tutte le tracce udibili, i volumi e le modifiche di velocità: wav, mp3, flac, ogg, opus o m4a, con qualità, frequenza di campionamento e normalizzazione a scelta.',
            'Il file parte sempre dall’inizio della linea temporale e arriva alla fine dell’ultima clip; il silenzio finale (es. 2,450 = 2 secondi e 450 millesimi) aggiunge altro silenzio in fondo.',
          ],
        },
        {
          title: 'Annulla e ripeti',
          keys: ['Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+Y'],
          text: ['Ogni modifica, anche fatta da un assistente AI, si può annullare e ripetere.'],
        },
        {
          title: 'Bloccare il montaggio',
          keys: ['Ctrl+L'],
          text: [
            'Il lucchetto accanto al nome del montaggio lo blocca contro le modifiche accidentali: diventa rosso e il montaggio si può solo ascoltare. Restano play, stop, loop, cursore, selezione dell’intervallo, muto e solo delle tracce, zoom e griglia delle battute; spostare, tagliare, eliminare, inviluppi, effetti, volume delle tracce, aggiunta di file o tracce, registrazione, annulla e ripeti sono spenti, anche per un assistente AI.',
            'Un altro clic sul lucchetto (o Ctrl+L) lo sblocca; un montaggio nuovo o aperto parte sbloccato.',
          ],
        },
      ],
    },
    {
      title: 'Ascolto',
      icon: 'play_circle',
      topics: [
        {
          title: 'Play, pausa e stop',
          keys: ['Spazio', 'Home', 'End'],
          text: [
            'I comandi di ascolto sono in basso a destra, con il tempo corrente e la durata. Spazio avvia e mette in pausa; Home e End portano il cursore all’inizio e alla fine. Durante l’ascolto il cursore si ferma a metà della vista e le tracce scorrono sotto.',
            'Il timer accanto al modo di ascolto, spento di serie, fa precedere l’ascolto da una battuta di metronomo nel tempo del pezzo al cursore: quattro battiti in 4/4, tre in 3/4 (primo battito più acuto; senza tempo noto quattro battiti a 120). In loop si conta solo prima del primo giro. La registrazione ha il suo timer, acceso di serie, nell’intestazione della traccia.',
          ],
        },
        {
          title: 'Spostare il cursore e punto iniziale',
          text: [
            'Un clic su un’area vuota delle tracce sposta il cursore. Un clic (o un trascinamento) sul righello dei tempi sposta il cursore e fissa il punto iniziale, segnato da una bandierina: da lì ogni stop riporta il cursore a quel punto. Uno stop quando il cursore è già sul punto iniziale lo annulla e riporta il cursore a zero (premi stop due volte).',
          ],
        },
        {
          title: 'Marker',
          keys: ['clic destro sul righello'],
          text: [
            'Il clic destro sul righello dei tempi crea un marker in quel punto, con il nome che scegli: una linea sulle tracce con il nome sul righello, salvata nel montaggio. Il clic destro su un marker lo fa partire da lì (Avvia da qui), lo rinomina o lo elimina.',
            'Il clic destro ovunque nell’area delle tracce offre Vai al marker (porta il cursore sul marker scelto) ed Elimina tutti i marker. I marker si possono gestire anche con il montaggio bloccato.',
            'Nel trasporto ⏮ (o Backspace) porta il cursore al marker precedente e ⏭ a quello successivo; senza marker vanno all’inizio o alla fine.',
          ],
        },
        {
          title: 'Ripetere un intervallo o una clip (loop)',
          keys: ['Maiusc+Spazio'],
          text: [
            'Seleziona un intervallo trascinando su un’area vuota delle tracce, poi scegli Ripeti l’intervallo selezionato dal pulsante del modo di ascolto, in basso a destra: l’ascolto ripete l’intervallo senza pause. Se il cursore è prima dell’intervallo, l’ascolto parte da lì e, una volta entrato, resta nel loop; se è oltre la fine, parte dall’inizio dell’intervallo.',
            'Senza intervallo il loop ripete le clip selezionate, dall’inizio della prima alla fine dell’ultima. Per ripetere una clip in un colpo solo: clic destro sulla clip > Ripeti la clip, oppure selezionala e premi Maiusc+Spazio. Maiusc+Spazio accende il loop e suona dall’inizio dell’intervallo o, se non c’è, delle clip selezionate; premuto di nuovo mette in pausa.',
            'Mentre il loop ripete delle clip, i loro estremi diventano due marker temporanei tratteggiati, Inizio del loop e Fine del loop: il marker precedente (Backspace) e Vai al marker li raggiungono. In loop lo stop riporta il cursore all’inizio del tratto ripetuto.',
            'Mentre l’editor delle note è aperto il loop è acceso da solo e ripete la clip che vi è aperta (o l’intervallo selezionato, se c’è); se il cursore è fuori, l’ascolto parte dall’inizio della clip. Chiudendo l’editor torna il modo di ascolto di prima, a meno che tu non l’abbia cambiato nel frattempo.',
            'Clic destro sulla clip > Seleziona l’intervallo della clip fa dell’intervallo il tratto della clip (o delle clip selezionate) e mette il cursore al suo inizio.',
          ],
        },
        {
          title: 'Centrare la vista sul cursore',
          text: ['Il pulsante con il mirino porta il cursore al centro della vista (all’inizio o alla fine se è vicino agli estremi).'],
        },
        {
          title: 'Durata udibile',
          text: [
            'Accanto al tempo, “udibile” indica quanto dura il mix senza i silenzi iniziale e finale: dal primo suono dell’insieme delle tracce udibili alla fine dell’ultimo, con volumi e inviluppi (sotto −60 dB è silenzio). Il tooltip mostra inizio e fine; un clic seleziona quell’intervallo, per esempio per ritagliarlo o esportarlo.',
          ],
        },
        {
          title: 'Volume d’ascolto e uscita audio',
          text: [
            'Il cursore del volume e il pulsante muto agiscono solo sull’ascolto, non sull’esportazione.',
            'Il dispositivo di uscita (predefinito di sistema, cuffie, scheda audio…) si sceglie nelle Impostazioni. La prima volta Windows chiede il permesso per il microfono: serve anche a leggere i nomi dei dispositivi.',
          ],
        },
        {
          title: 'Registrare dall’ingresso',
          keys: ['Spazio', 'R', 'Esc'],
          text: [
            'Solo nell’app desktop. Il + sotto le tracce aggiunge una traccia vuota. Il pallino rosso nell’intestazione di una traccia la mette in registrazione: l’intestazione mostra solo i comandi per registrare, l’ingresso usato (quello della traccia, scelto nel pannello Info, o altrimenti quello predefinito delle Impostazioni) e lo stato; la × (o Esc) torna alla traccia normale. Entrando in registrazione l’ascolto si ferma; Spazio avvia e ferma la ripresa invece dell’ascolto, mentre play e stop restano disponibili (spenti solo durante la ripresa) per riascoltare subito.',
            '“Registra” (o Spazio, o R) registra dal cursore mentre il montaggio suona come base: sulla traccia compare la clip in registrazione, che si allunga verso destra finché non premi “Ferma” (Spazio o R). Poi scegli dove e con che nome salvare il file WAV, che diventa la clip della traccia (si annulla con Ctrl+Z); annullando la scelta la registrazione viene scartata.',
            'Due interruttori accanto a “Registra”, accesi di serie: la cuffia fa sentire ciò che suoni attraverso la traccia, con i suoi effetti, volume e pan (spegnila se la scheda audio lo fa già, o sentiresti il suono due volte); il timer fa precedere la registrazione da una battuta di metronomo nel tempo del pezzo al cursore (primo battito più acuto; senza tempo noto quattro battiti a 120), che continua nella musica senza interruzioni. I marker precedente e successivo (⏮ ⏭ nel trasporto) aiutano a mettere il cursore dove partire.',
            'Prima di partire la base viene preparata come un unico mix (lo stesso dell’esportazione, senza la traccia che stai registrando: una take nuova si suona senza sentire quella di prima): il montaggio si sente identico, e la registrazione si allinea alla base togliendo la latenza, cioè il ritardo tra il suono emesso e quello che torna dal microfono. Si misura una volta nelle Impostazioni (pulsante “Misura”: casse accese e microfono vicino); senza misura si usa una stima, meno precisa.',
            'Il segnale si registra così com’è: cancellazione dell’eco, riduzione del rumore e guadagno automatico restano spenti. Ascolta la base in cuffia, se non vuoi che finisca nella registrazione.',
          ],
        },
        {
          title: 'Take: più registrazioni dello stesso passaggio',
          text: [
            'Registrando di nuovo sopra una clip della traccia, la nuova registrazione non la sostituisce: diventa la take successiva dello stesso passaggio. Ogni take ha un numero che non cambia mai (Take 1, Take 2, Take 3…), così chi ascolta può dire “della chitarra sulla parte C prendi la take 3”.',
            'Suona una take sola: quella grande, con il numero davanti al nome del file. Le altre restano mute, in righe grigie e basse sotto la traccia, ognuna con il suo numero. Un clic su una riga fa suonare quella take (Ctrl+Z torna alla precedente); il tasto destro sulla riga permette anche di eliminarla.',
            'Spostando o tagliando la take che suona si spostano e si tagliano anche le altre. Tagliando, ogni parte sceglie la sua take: per esempio la strofa dalla take 2 e il ritornello dalla take 4. Quando hai deciso, “Tieni solo la take n” (tasto destro sulla take che suona) elimina le altre.',
          ],
        },
      ],
    },
    {
      title: 'Vista',
      icon: 'zoom_in',
      topics: [
        {
          title: 'Zoom e scorrimento',
          keys: ['rotella', 'Shift+rotella'],
          text: [
            'La rotella sulle tracce o sul righello ingrandisce e riduce attorno al puntatore; Shift+rotella (o la rotella orizzontale) scorre il tempo; la rotella sulle intestazioni delle tracce le scorre in verticale.',
            'I pulsanti in alto a destra ingrandiscono e riducono attorno al cursore del tempo (che resta dov’è sullo schermo, o viene portato al centro se era fuori vista) e adattano la vista all’intero montaggio, o all’intervallo selezionato se c’è. All’apertura di un montaggio la vista si adatta da sola all’intero contenuto.',
            'Sulle tracce vuote e sull’area vuota sotto le tracce, trascinando si sposta la vista a destra e a sinistra; un clic su una traccia vuota sposta il cursore.',
          ],
        },
        {
          title: 'Finestre strette',
          text: [
            'Quando la finestra si restringe, la barra in alto sposta i comandi meno usati nel menu Altri comandi (…): prima lo zoom, poi i comandi di modifica (e l’esportazione resta solo con l’icona), poi nuovo, salva con nome e il cursore del volume d’ascolto, infine annulla e ripeti.',
          ],
        },
        {
          title: 'Forma d’onda',
          text: [
            'Ogni clip mostra la forma d’onda dei suoi canali, già scalata dal suo inviluppo e dal volume della traccia: vedi il livello che ascolti. Ogni file sorgente ha un suo colore.',
          ],
        },
      ],
    },
    {
      title: 'Tracce e clip',
      icon: 'view_timeline',
      topics: [
        {
          title: 'Tracce',
          text: [
            'Nell’intestazione di ogni traccia: muto, solo (se una traccia è in solo si sentono solo quelle in solo; di base il Solo è esclusivo e spegne quello delle altre tracce, nelle Impostazioni si può rendere additivo), il pulsante i dei dettagli e la × in fondo al nome per eliminare la traccia.',
            'Il pulsante i (o un clic sul nome) apre a destra il pannello della traccia sulla scheda Info: nome (Invio per confermare), ingresso audio da cui registra (solo app desktop: dispositivo, canali se la scheda ne ha più di uno, livello dal vivo con Prova l’ingresso (il microfono resta aperto solo finché è acceso), misura della latenza per quel dispositivo; senza scelta vale quello predefinito delle Impostazioni), contenuto della traccia e il pulsante File della traccia…, che apre l’elenco dei file usati con formato, durata, dimensione, tempo e il pulsante per mostrarli in Esplora risorse. La scheda Effetti dello stesso pannello ha la catena degli effetti.',
            'Ogni clip mostra in basso a sinistra il nome del suo file; passandoci sopra, un suggerimento ne riporta le caratteristiche (formato, frequenza, canali, bitrate, durata, tempo). Quando la clip esce a sinistra dalla vista il nome scorre restando dentro la clip.',
            'Trascinando il bordo inferiore di un’intestazione cambia l’altezza di tutte le tracce (fino a tre volte quella iniziale); un doppio clic sul bordo torna all’altezza iniziale.',
            'Per cambiare l’ordine delle tracce trascina una traccia, prendendola per il nome, sopra o sotto le altre.',
          ],
        },
        {
          title: 'Gruppi di tracce',
          text: [
            'Più tracce, per esempio una sezione fiati, possono stare in un gruppo: Raggruppa tracce… (clic destro nell’area delle tracce, o il + sotto le tracce) chiede il nome e quali tracce. Le tracce del gruppo stanno una sotto l’altra, con una riga di intestazione e una striscia dello stesso colore a sinistra.',
            'La freccia dell’intestazione chiude il gruppo in una riga sola, con le clip di tutte le sue tracce sovrapposte, ognuna nel suo colore. È una vista d’insieme: per modificare clip e note si riapre il gruppo (freccia, o doppio clic sulla riga). Quali gruppi sono chiusi si salva con il montaggio, ma non è una modifica da annullare.',
            'Muto, Solo e volume dell’intestazione valgono per tutto il gruppo: il volume si aggiunge a quello delle singole tracce, che mantengono il loro equilibrio. Una traccia si sente se non è muta né lei né il suo gruppo.',
            'Trascinando una traccia per il nome in mezzo a quelle di un gruppo aperto (o subito sotto la sua intestazione) ci entra; trascinandola altrove, o sotto l’ultima traccia, ne esce. Trascinando l’intestazione si sposta tutto il gruppo. Un clic sul nome del gruppo permette di cambiare nome e tracce, o di scioglierlo: le tracce restano e prendono muto, solo e volume del gruppo, così il suono non cambia. Struttura e sequenze non entrano nei gruppi. Anche l’assistente AI può creare e cambiare i gruppi.',
          ],
        },
        {
          title: 'Tracce MIDI (batteria, basso, pianoforte e fiati)',
          text: [
            'Una traccia MIDI non contiene audio ma le note suonate da uno strumento virtuale: la batteria (kit Virtuosity Drums), il basso (contrabbasso, Meatbass, il predefinito, e Sneakybass, o elettrico: Growlybass, Swagbass, Pastabass e due fretless), il pianoforte (a coda, Steinway B) e le tastiere (piani elettrici, organi e synth, da scaricare), la tromba (aperta senza vibrato, VSCO, o calda con vibrato, Bach Stradivarius), il trombone (tenore, Olds Super) o il sax tenore (senza vibrato, VCSL). Le note si salvano nel montaggio e l’app le suona: nessun file audio, tutto resta modificabile. Si compongono a parole con l’assistente AI o a mano nell’editor delle note.',
            'Ogni clip MIDI ha un suo tempo (BPM), un metro e una lunghezza in battute, scritti in basso; i segni nella clip sono le note, più in alto i pezzi più acuti (cassa in basso, piatti e percussioni in alto), più marcati i colpi più forti.',
            'Una clip MIDI si sposta come una clip audio, ma solo tra tracce MIDI; divisione, trim, crop ed eliminazione di un intervallo tagliano sempre sulla battuta più vicina. Volume, pan, effetti, muto e solo valgono come per le altre tracce, e l’export la include.',
            'Allinea il tempo accetta anche le clip MIDI: come riferimento le clip audio raggiungono il loro tempo, come destinazione cambia solo il BPM della clip (le note seguono) e, con le battute allineate, l’inizio va sull’1 più vicino.',
            'Una traccia di batteria si aggiunge con il pulsante + sotto le tracce (Traccia MIDI > Batteria): nasce con una clip vuota di 4 battute. Un doppio clic in un punto vuoto della traccia crea un’altra clip, sulla griglia delle battute di quella prima e con il suo tempo.',
            'Editor delle note: doppio clic su una clip MIDI (o Modifica le note… nel suo menu) la apre sotto le tracce, una riga per pezzo e una cella per suddivisione. Clic su una cella vuota: un colpo (con Maiusc un accento, con Alt una ghost note; trascinando se ne mettono altri sulla stessa riga); clic su un colpo: lo toglie; trascinando in verticale o con la rotella su un colpo se ne cambia la velocity (l’altezza del blocco); il clic destro su una cella apre il suo menu: dinamica (ghost, normale, accento), togli il colpo, ascolta. Per lavorare su più colpi insieme: Ctrl+trascina disegna un’area di selezione (con Maiusc aggiunge), Ctrl+clic seleziona un colpo, Ctrl+A tutti; sui colpi selezionati rotella, trascinamento e clic destro valgono per tutti, Canc li elimina ed Esc toglie la selezione. Ctrl+C e Ctrl+X copiano e tagliano i colpi selezionati (anche dal clic destro), Ctrl+V li incolla dalla cella sotto il puntatore (o dal cursore), anche in un’altra clip; “Incolla qui” del clic destro li incolla da quella cella; i colpi incollati restano selezionati. Clic sul nome di un pezzo per ascoltarlo, sui numeri delle battute per spostarci il cursore; Ctrl+rotella cambia lo zoom, il menu Griglia la suddivisione (terzine comprese), il pulsante accanto mostra tutti i pezzi del kit. Tempo e metro… (nel menu della clip o con un clic su tempo e metro in alto nell’editor) cambia BPM, metro e numero di battute: ci sono anche i metri in ottavi (6/8, 9/8, 12/8…), dove il battito è la croma e i BPM contano le crome.',
            'Proprietà delle note: a destra dell’editor, come gli effetti di una traccia, ci sono i valori esatti della selezione. Con una nota selezionata (Ctrl+clic) si vedono e si cambiano battuta, battito (anche fuori griglia, es. 1,12), nota (G#4 o il numero MIDI; per la batteria il pezzo), velocity e durata in battiti. Con più note i campi che hanno lo stesso valore su tutte lo mostrano, gli altri dicono “diversi”: un valore scritto va uguale su tutte (la battuta sposta le note in quella battuta, il battito le allinea allo stesso battito). Sotto la velocity si legge quale campione dello strumento suona (es. Campione 3 di 3 per velocity da 91 a 127, il suono brillante del pianoforte). Senza selezione ci sono i dati della clip: tempo, metro, battute (Tempo e metro…), swing e humanize (piccole variazioni di tempo e di velocity per un suono meno meccanico: fino a ±30 ms al 100%, 20-40% è un musicista vero). Ogni valore cambia con Invio o uscendo dal campo, e si annulla con Ctrl+Z.',
            'Note legate tra due clip: quando una nota arriva alla fine della clip, tra le sue proprietà c’è Lega alla clip successiva. Se la clip attaccata dopo, sulla stessa traccia, comincia con la stessa nota, le due suonano come una nota sola, senza un secondo attacco; altrimenti la nota finisce con la sua clip. La nota legata ha un segno sul bordo della clip. Vale per basso, pianoforte e fiati, anche lungo una sequenza.',
            'Basso: + sotto le tracce > Traccia MIDI > Basso aggiunge una traccia con una clip di 4 battute, con tempo, metro e inizio della prima clip MIDI del montaggio (così suona insieme alla batteria). Nell’editor ogni riga è una nota (le più acute in alto, le righe dei tasti neri più scure, una linea sotto ogni Do); clic su una cella vuota mette una nota lunga una suddivisione, trascinando a destra la si allunga; trascinando una nota in orizzontale se ne cambia la lunghezza, in verticale (o con la rotella) la velocity; clic su una nota la toglie. Il basso suona una nota alla volta: una nota ferma quella prima, come su uno strumento vero.',
            'Suono del basso: nel pannello della traccia (scheda Info) il menu Strumento sceglie tra il basso elettrico e due contrabbassi pizzicati: caldo, con l’attacco definito (Meatbass), o morbido e scuro, suonato pianissimo (Sneakybass). Le note restano le stesse; si può cambiare anche durante l’ascolto.',
            'Suono di una traccia MIDI: nel pannello della traccia (scheda Info), sotto lo Strumento, tre manopole cambiano come suona il kit senza toccare le note. Attacco: a sinistra le note entrano morbide, a destra il loro inizio risalta. Rilascio: quanto dura la coda di una nota quando finisce. Dinamica: quanto conta la velocity (0% note tutte uguali, 100% come scritte, 200% differenze raddoppiate). Doppio clic su una manopola torna al suono del kit. La batteria ha solo la Dinamica. Si possono girare anche durante l’ascolto.',
            'Trasforma in un altro strumento: in fondo al menu Strumento della traccia (non per la batteria), Trasforma in… passa la parte a un altro strumento tra quelli installati e adatta le note. Tutta la traccia si sposta di ottava quanto basta per entrare nell’estensione, quindi la tonalità resta; le poche note che restano fuori si spostano da sole. Da un pianoforte a uno strumento che suona una nota alla volta resta la voce più acuta (la più grave per il basso) e il pedale si toglie. La finestra dice prima che cosa cambia, permette di scegliere le ottave e se trasformare la traccia o crearne una copia (proposta quando si perdono note). Effetti, volume e pan restano. È un passo solo di Annulla.',
            'Kit e finestra Strumenti: con l’app c’è un kit per strumento (Virtuosity, Meatbass, Steinway, VSCO, Olds, VCSL tenore); gli altri, come i bassi elettrici (Growly con corde ruvide, Swagbass pieno con attacco variabile, Pastabass morbido a dita, i fretless Otto e LightCool), Sneakybass, le tastiere e la tromba con vibrato, si scaricano dal catalogo di edimus. La finestra Strumenti (Altri kit… nel menu Strumento, o Aiuto > Info > Strumenti…) ha a sinistra gli strumenti (Batteria, Basso, Pianoforte e tastiere, Tromba, Trombone, Sax; aperta da una traccia parte dal suo) e al centro i kit di quello scelto, installati e del catalogo, con una ricerca per nome o descrizione e il filtro Tutti, Installati o Da scaricare. Di ogni kit si può ascoltare un’anteprima (▶, una breve frase uguale per tutti i kit dello stesso strumento) anche prima di scaricarlo: per un kit del catalogo si scarica solo quel piccolo file audio, per uno installato suonano i suoi campioni, senza rete. Il pulsante con la i mostra autore, pagina e licenza; Scarica o Aggiorna installano il kit. Il catalogo si legge solo quando si apre la finestra. In fondo: Aggiungi da cartella… (un kit con il suo kit.json), Apri la cartella dei kit (la cartella kits accanto all’app; nella versione web lo spazio del browser) e Aggiorna, dopo aver copiato un kit a mano. Rimuovi toglie un kit scaricato o aggiunto, chiedendo prima se il montaggio lo usa. Le licenze dei kit installati sono in Info e licenze.',
            'Kit non installato: un montaggio che lo usa (fatto su un altro PC, o con un kit non più fornito con l’app) lo conserva; la traccia suona con il kit predefinito del suo strumento e mostra un avviso (l’icona accanto al nome e, nella scheda Info, una riga con Scarica…). All’apertura l’app propone di scaricare dal catalogo i kit mancanti: il montaggio non cambia e non va salvato. L’export avvisa prima di partire.',
            'Pianoforte: + sotto le tracce > Traccia MIDI > Pianoforte e tastiere. Si scrive come il basso, su tutti gli 88 tasti (scorri in verticale per le altre ottave), ma le note suonano insieme: più note sulla stessa colonna fanno un accordo e ognuna dura quanto la sua barra, anche mentre ne iniziano altre. La velocity cambia il volume e il timbro, da morbido a brillante. Il pedale ha una corsia in fondo all’editor: clic e trascina per premerlo, clic su una barra per toglierlo, trascinala per cambiarne la lunghezza, Maiusc+clic per cambiare il pedale in quel punto (su e di nuovo giù, di solito a ogni accordo). Le note rilasciate con il pedale giù suonano finché si alza. Dal catalogo si scaricano le tastiere, che si scrivono allo stesso modo: piani elettrici (Rhodes, Wurlitzer, Pianet, CP80, FM anni ’80), organi tipo Hammond (drawbar, percussivo, rock) e synth (archi, ottoni, pad coro). Organi e synth restano tenuti per tutta la durata della nota, e la velocity ne cambia solo il volume.',
            'Tromba: + sotto le tracce > Traccia MIDI > Tromba, per le melodie e gli assoli, dal Mi sotto il Do centrale (E3) al Re acuto (D6). Si scrive come il basso e come quello suona una nota alla volta; ogni nota ha il suo attacco. Ci sono due trombe, da scegliere nella scheda Info della traccia. Aperta senza vibrato (VSCO, la predefinita): suono fermo, un po’ soffiato e morbido, ripreso in una stanza; con velocity sopra 110 diventa più piena e brillante; le note durano fino a 10 secondi. Calda con vibrato (Bach Stradivarius): scura e piena nelle note basse e medie, con la velocity passa da soffusa (fino a 50) a piena (fino a 80) a squillante; le note durano al massimo 4-5 secondi e i campioni sono senza ambiente: un effetto Riverbero sulla traccia la mette in una stanza.',
            'Trombone e sax: + sotto le tracce > Traccia MIDI > Trombone o Sax, per una sezione fiati con la tromba (una traccia per strumento, stesso ritmo, la tromba sopra, il sax una terza o una sesta sotto, il trombone ancora più giù) o per una melodia. Si scrivono come la tromba, una nota alla volta. Trombone tenore (Olds Super anni ’50, ripreso in una sala), dal Mi grave (E2) al Si bemolle sopra il Do centrale (B♭4): rotondo e morbido fino a velocity 70, pieno fino a 105, squillante sopra; le note forti durano 3-4 secondi, le altre fino a 10. Sax tenore senza vibrato (VCSL, ripreso in una sala), dal La bemolle grave (A♭2) al Mi acuto (E6), sopra il Mi bemolle (E♭5) è il registro sovracuto: caldo e un po’ soffiato fino a velocity 100, più aspro sopra; le note durano 5-10 secondi.',
            'File MIDI (.mid): trascinali sulla finestra, aprili da Apri o scegli Importa un file MIDI… dal pulsante + sotto le tracce. Per ora si importano la batteria (canale 10), il basso, il pianoforte, la tromba, il trombone e il sax (program change General MIDI dei bassi, dei pianoforti, delle trombe, del trombone e dei sax, il pedale del pianoforte compreso): ognuno va su una traccia nuova dall’inizio della timeline o, trascinato su una traccia dello stesso strumento, su quella dal punto del rilascio; le note fuori estensione sono spostate di ottava; si crea una clip per ogni tratto del file con tempo e metro costanti. Per esportare: Esporta in un file MIDI… nel menu di una clip MIDI (le clip selezionate) o Esporta le tracce MIDI… dal pulsante + (tutte); il file parte dall’inizio della prima clip, con lo swing nelle posizioni delle note.',
          ],
        },
        {
          title: 'Struttura del pezzo (sezioni e accordi)',
          text: [
            'La struttura è una traccia che non suona: mostra in alto le sezioni del pezzo (Intro, A, B…) con gli accordi e le annotazioni sulle battute, numerate in piccolo dall’inizio di ogni sezione; le tacche in basso segnano i battiti (in 6/8 le crome, più alta la quarta). Non entra nell’ascolto, nell’export né nella durata. Ce n’è una per montaggio: si aggiunge con il pulsante + sotto le tracce > Struttura; un doppio clic in un punto vuoto della traccia aggiunge una sezione.',
            'Gli accordi si scrivono come testo nel pannello sotto le tracce (doppio clic sulla sezione): | separa le battute, % ripete quella prima, N.C. vuol dire nessun accordo, "testo" tra virgolette è un’annotazione. Più accordi in una battuta se la dividono in parti uguali; per altre divisioni scrivi un accordo o una / per ogni battito, per esempio Dm7 / / G7 in 4/4. Una battuta che non torna è segnalata e la timeline resta com’era finché non la correggi; una sigla non riconosciuta è solo evidenziata.',
            'La prima sezione copia tempo, metro e battute dalla clip selezionata (o dalla prima del montaggio), anche quando il tempo è variabile; le altre continuano da quella prima. Se poi cambi il tempo o le battute della clip, nel pannello scegli Prendi le battute da. Per un cambio di metro fai una sezione nuova e cambiane il metro dal pulsante del tempo.',
            'Le sezioni si spostano (di battuta in battuta, attaccandosi all’inizio e alla fine delle altre sezioni quando ci passano vicino; Alt per muoverle liberamente), allungano, dividono, copiano e bloccano come le clip MIDI. L’assistente AI le legge e le scrive: così può comporre basso, batteria e pianoforte sugli accordi.',
          ],
        },
        {
          title: 'Sequenza (in che ordine suonare le sezioni)',
          text: [
            'Con una sequenza ogni parte del pezzo si scrive una volta sola: la sequenza dice in che ordine suonare le sezioni della struttura, per esempio AAPB | AAPBC | AAPB. Si aggiunge con il pulsante + sotto le tracce > Sequenza (serve la struttura); un montaggio può averne più di una.',
            'È disegnata come un binario: una linea per ogni giro, con una fermata all’inizio di ogni sezione e il tratteggio che torna indietro dove ricomincia il giro dopo. Durante l’ascolto il tratto già percorso si colora. La sequenza che stai seguendo ha l’intestazione segnata dal colore principale, le altre restano più tenui. Un clic su una fermata, o in un punto della linea, parte da lì in quel giro.',
            'Per costruire il percorso trascina il cerchio con il + in fondo alla linea sulla sezione che deve seguire (o fai clic e sceglila da un elenco); il clic destro su una fermata la ripete, ne aggiunge una dopo o la toglie. Oppure scrivilo: Scrivi il percorso… (la matita sulla traccia) accetta nomi o iniziali delle sezioni. Un nome ripetuto prende le sue sezioni nell’ordine: con due A, AA sono la prima e la seconda; A2 è direttamente la seconda.',
            'Per ascoltarla scegli la sequenza dal pulsante del modo di ascolto, in basso a destra (Normale, Ripeti l’intervallo selezionato, le sequenze). Da una parte all’altra si passa senza pause e senza tagliare piatti e riverberi. L’orologio grande segna il tempo dall’inizio del percorso; accanto, in piccolo, si leggono il giro e la durata della sequenza. Quello che viene prima della prima sezione (il quattro) suona solo all’inizio.',
            'La sequenza che ascolti viene salvata con il montaggio: riaprendolo la ritrovi già scelta. Cambiarla non conta come modifica, quindi alla chiusura non viene chiesto di salvare: resta quella dell’ultimo salvataggio. La ripetizione dell’intervallo non viene salvata.',
            'In Esporta audio si sceglie cosa esportare: il montaggio com’è o una sequenza.',
            'Con una sequenza in ascolto non si registra: una ripresa ha un solo posto nel montaggio, mentre una sezione suona più volte. Per suonare sopra tutto il pezzo usa Srotola (il pulsante sotto il percorso, nell’intestazione della sequenza; prima di procedere una conferma spiega cosa succede): ogni giro diventa una copia delle sue clip e delle sue sezioni, in fila nel montaggio, e tutte le sequenze del montaggio vengono tolte. Prima, il montaggio con le sequenze viene salvato in una copia accanto al suo file («nome (con sequenza)»; se non ha ancora un file, chiede dove).',
          ],
        },
        {
          title: 'Spartito',
          text: [
            'Il pulsante Spartito, a sinistra di Esporta audio, compare quando c’è la struttura (nelle finestre strette è nel menu …): dà a ogni musicista la sua parte, scritta come nel Real Book: quattro battute per riga, con le sezioni, gli accordi, le annotazioni e le note della sua traccia.',
            'Scegli la Traccia MIDI: si scrive una nota alla volta, tranne per la batteria, che ha tutti i suoi colpi, e per il pianoforte, che ha tutte le sue note su due righi, divise al Do centrale; le crome swing si scrivono dritte. Le sezioni senza note hanno le barre di ritmo. Le alterazioni seguono l’accordo della battuta.',
            'Scegliendo una sequenza ogni sezione è scritta una volta e sotto il titolo si legge tutta la forma. Dal percorso nascono ritornelli, prima e seconda volta (per esempio con le sezioni A e A2, uguali tranne il finale), D.C. o D.S. al Fine o al Coda. I giri uguali, come i soli, si contano solo nella forma. Se il percorso è troppo vario per questi segni, vale la riga della forma.',
            'In Da controllare, sotto l’anteprima, ci sono le note spostate, tolte o fuori dalle sezioni e le sigle non riconosciute. Un clic su una voce chiude lo spartito, tenendone le scelte, e porta a quel punto della timeline.',
            'La chiave è quella dello strumento della traccia. Le schede sopra l’anteprima la cambiano, se serve: Do, Si♭ (tromba, sax tenore, clarinetto), Mi♭ (sax contralto e baritono) o Basso, in chiave di basso; il pianoforte ha anche la sua, su due righi. La batteria ha i suoi colpi (mani con i gambi in su, piedi in giù, ghost note tra parentesi, un segno per le battute uguali) oppure, con Forma e accordi, solo le barre di ritmo. Con Aggiungi al salvataggio metti lo spartito mostrato tra gli Spartiti da salvare; quando ci sono tutti premi Salva PDF…: ognuno ha il suo file.',
            'La tonalità è ricavata dagli accordi: se non è quella giusta scrivila (Bb, F#, Gm). Se una sezione è in un’altra tonalità, scrivila nel campo Tonalità del pannello dei suoi accordi: lì lo spartito cambia armatura. Le scelte restano nel montaggio quando salvi il PDF o con Salva impostazioni. Anche l’assistente AI può leggere lo spartito e salvarne i PDF.',
          ],
        },
        {
          title: 'Menu contestuali',
          keys: ['clic destro'],
          text: [
            'Il clic destro su una clip la seleziona (se non è già tra le selezionate) e apre il suo menu: tempo e battute, velocità e intonazione, allineamento del tempo, inviluppo, divisione al cursore, effetti e dettagli della traccia, file della clip, eliminazione delle clip selezionate. Con il montaggio bloccato restano solo i dettagli e il file.',
            'Passando sopra una clip audio o MIDI compaiono, nell’angolo in alto a destra, l’altoparlante e il lucchetto. L’altoparlante (o Silenzia la clip nel menu) la silenzia: resta al suo posto, sbiadita, ma non si sente né nell’ascolto né nell’export; un altro clic la riattiva. Con più clip selezionate vale per tutte. Come il muto delle tracce, funziona anche con il montaggio bloccato.',
            'Sotto, e ovunque nell’area delle tracce, il menu delle tracce: Vai al marker ed Elimina tutti i marker. Sul righello, il menu dei marker.',
          ],
        },
        {
          title: 'Selezionare e spostare una clip',
          keys: ['←', '→', 'Shift+← →'],
          text: [
            'Una clip è una porzione di un file audio posata su una traccia. Un clic (premi e rilascia nello stesso punto) la seleziona; poi trascinandola la sposti nel tempo o su un’altra traccia, e trascinandola sotto l’ultima traccia ne crea una nuova. Trascinando da una clip non selezionata si seleziona invece un intervallo di tempo.',
            'Inizio, fine e punti dell’inviluppo della clip si agganciano all’inizio, alla fine e ai punti dell’inviluppo delle altre clip, su qualsiasi traccia, quando ci passano vicino (anche con la griglia visibile). Con la griglia delle battute visibile la clip si sposta a passi (battuta, semiminima o croma, da scegliere nelle Impostazioni): il punto della griglia della clip sotto il puntatore si aggancia al più vicino delle altre clip (quelle audio silenziate non contano: le loro battute non si sentono). Tieni premuto Alt per spostarla liberamente.',
            'Con la tastiera, le frecce ← → spostano le clip selezionate di un pixel (più ingrandisci, più il passo è fine); con Shift saltano al punto di aggancio successivo: inizio, fine o punto d’inviluppo di un’altra clip, oppure il cursore. Tenendo premuta la freccia, o premendola più volte di seguito, lo spostamento è un solo passo di annulla.',
          ],
        },
        {
          title: 'Selezionare più clip',
          keys: ['Ctrl+clic', 'Ctrl+A'],
          text: [
            'Ctrl+clic aggiunge una clip alla selezione o la toglie; Ctrl+A seleziona tutte le clip, Esc nessuna. Trascinando una delle clip selezionate si spostano tutte insieme, mantenendo le distanze (cambiano traccia insieme finché restano tutte su tracce esistenti); un clic senza trascinare lascia selezionata solo quella clip.',
            'Le operazioni agiscono sulle clip selezionate: Canc le elimina, S le divide al cursore, la dissolvenza incrociata lavora tra quelle, Ctrl+C / Ctrl+X le copiano / tagliano e Ctrl+V incolla le copie dal cursore (vedi Come fare).',
          ],
        },
        {
          title: 'Raggruppare le clip',
          keys: ['Ctrl+G', 'Ctrl+Maiusc+G'],
          text: [
            'Seleziona più clip (audio e MIDI, anche su tracce diverse) e premi Ctrl+G, o Raggruppa nel menu della clip: da quel momento sono un gruppo e si gestiscono come una clip sola. Un clic su una di loro seleziona tutto il gruppo, trascinandola si sposta tutto il gruppo mantenendo le distanze (anche su altre tracce, finché restano tutte su tracce del loro tipo), e copia, taglia, incolla e duplica copiano tutto il gruppo: la copia è un gruppo nuovo. Raggruppando clip già in gruppi diversi, questi diventano uno solo. Le sezioni della struttura non si raggruppano.',
            'Le clip del gruppo hanno una catena nell’angolo in alto a sinistra; passando sopra una di loro, le altre del gruppo hanno un contorno tratteggiato, su tutte le tracce. Bordi (trim), inviluppo, dissolvenze, velocità, tempo e note restano di ogni clip: valgono per quella sotto il puntatore, e la barra della clip mostra quella cliccata. Canc elimina tutto il gruppo; dividendo con S il gruppo diventa due, uno con le parti prima del cursore e uno con quelle dopo. Muto e lucchetto valgono per tutto il gruppo; una clip bloccata ferma il gruppo.',
            'Ctrl+Maiusc+G, o Separa nel menu della clip, scioglie il gruppo: le clip tornano clip normali. Anche l’assistente AI può raggruppare e separare le clip.',
          ],
        },
        {
          title: 'Accorciare una clip (trim)',
          text: ['Trascina il bordo sinistro o destro della clip. La parte nascosta non è persa: riallargando il bordo ricompare (la clip selezionata mostra tratteggiata l’estensione dell’intero file).'],
        },
        {
          title: 'Dividere',
          keys: ['S'],
          text: ['Divide in due, nel punto del cursore, le clip selezionate; senza selezione divide tutte le clip attraversate dal cursore.'],
        },
        {
          title: 'Selezionare un intervallo di tempo',
          keys: ['Esc'],
          text: [
            'Trascina su un’area vuota delle tracce, o partendo da una clip non selezionata: la fascia selezionata vale per tutte le tracce. Serve per ritagliare, eliminare o ripetere in loop un tratto. Trascinando dentro la fascia la sposti (si sposta la selezione, non l’audio). Esc toglie la selezione.',
            'Sul righello dei tempi, Maiusc+trascina seleziona l’intervallo anche sopra le clip (utile con una traccia sola). Maiusc+clic estende l’intervallo fino al punto cliccato; senza intervallo seleziona dal cursore al punto.',
          ],
        },
        {
          title: 'Ritagliare (crop) ed eliminare',
          keys: ['Canc'],
          text: [
            '“Ritaglia alla selezione” tiene solo l’intervallo selezionato e lo porta all’inizio.',
            'Canc elimina l’intervallo selezionato da tutte le tracce chiudendo il buco; senza intervallo elimina le clip selezionate; la traccia resta anche se vuota: si elimina con la sua ×. Se un file audio non è più usato da nessuna clip, chiede se eliminare anche il file dal disco (di norma no: Solo la clip).',
          ],
        },
        {
          title: 'Dissolvenza incrociata',
          text: [
            'Dove una clip finisce sopra un’altra che inizia (su qualsiasi traccia, anche la stessa), il pulsante “Dissolvenza incrociata” scrive nell’inviluppo delle due clip la sfumatura in uscita della prima e in entrata della seconda, a potenza costante, così il volume complessivo non cala. Le sfumature seguono le clip se poi le sposti.',
            'Con due o più clip selezionate (Ctrl+clic) la dissolvenza è tra quelle, su tutta la loro sovrapposizione; altrimenti vale la fascia di tempo selezionata e, se contiene più coppie, la più ampia. Con clip e fascia insieme, la dissolvenza è tra le clip e limitata alla fascia.',
            'Il resto della clip che finisce resta muto, così come l’inizio di quella che entra prima della dissolvenza.',
          ],
        },
      ],
    },
    {
      title: 'Volume',
      icon: 'show_chart',
      topics: [
        {
          title: 'Inviluppo di volume della clip',
          keys: ['E', 'Alt'],
          text: [
            'Ogni clip ha il suo inviluppo di volume, per sfumature e dissolvenze: segue la clip quando la sposti, la dividi, la accorci o ne cambi la velocità.',
            'Con la modalità inviluppo attiva (pulsante o tasto E) il clic su una clip aggiunge un punto di volume; i punti si trascinano dentro la clip, il clic destro li elimina.',
            'Trascinando, il punto si aggancia ai bordi delle clip, ai punti degli inviluppi delle altre clip e, in verticale, a 0 dB; Alt lo sposta liberamente. Anche le clip trascinate si agganciano ai punti degli inviluppi delle altre clip: ogni punto è segnato da una linea verticale tratteggiata su tutte le tracce.',
            'Il pallino a metà di un segmento lo curva (per dissolvenze naturali); doppio clic lo raddrizza. Prima del primo punto e dopo l’ultimo il volume resta costante.',
          ],
        },
        {
          title: 'Volume della traccia',
          text: [
            'Il fader verticale sul lato destro dell’intestazione della traccia regola il volume di tutta la traccia (da −30 a +6 dB): trascinalo o clicca lungo la guida, usa la rotellina o le frecce; doppio clic lo riporta a 0 dB.',
            'La manopola sotto i pulsanti è il bilanciamento (pan): sposta la traccia a sinistra (S) o a destra (D); trascinala in verticale, doppio clic la riporta al centro (C).',
            'Accanto al fader, durante l’ascolto, il misuratore mostra il livello della traccia (due barre se è stereo): verde, arancio sopra −6 dB, rosso sopra 0 dB, quando il suono rischia di distorcere.',
          ],
        },
      ],
    },
    {
      title: 'Effetti',
      icon: 'tune',
      topics: [
        {
          title: 'Effetti della traccia',
          text: [
            'Il pulsante FX nell’intestazione della traccia apre a destra il pannello della traccia sulla scheda Effetti (Esc lo chiude); il pulsante è colorato quando la traccia ha effetti attivi. A pannello aperto, selezionando una clip di un’altra traccia il pannello mostra gli effetti di quella traccia.',
            'In fondo all’intestazione la catena degli effetti li mostra in ordine: un quadratino colorato per effetto con la sua sigla (EQ, PQ equalizzatore parametrico, C compressore, E eco, R riverbero, S saturazione), vuoto se escluso; il tooltip dà nome e valori, un clic apre il pannello.',
            'Gli effetti disponibili sono equalizzatore, equalizzatore parametrico, compressore, eco, riverbero e saturazione. Agiscono in ordine, dall’alto in basso, sul suono di tutte le clip della traccia e prima del suo volume; l’ordine si cambia trascinando la maniglia. Il menu dei preset offre impostazioni pronte e i valori iniziali; l’interruttore esclude l’effetto senza perderne le impostazioni.',
            'Durante l’ascolto le regolazioni si sentono subito, e un’intera regolazione è un solo passo di annulla. L’esportazione tiene le code di eco e riverbero dopo la fine dell’ultima clip. L’eco va a tempo con la prima clip della traccia (divisioni da 1/2 a 1/16).',
            'L’equalizzatore parametrico ha sei bande: taglio bassi, bassi, due medi, alti e taglio acuti. Trascina i punti sulla curva per frequenza e guadagno (una banda spenta si accende), usa la rotella per la larghezza della banda dei medi scelta e il doppio clic per azzerare; sotto, i pulsanti 1–6 scelgono la banda e ne mostrano i valori esatti. Durante l’ascolto dietro la curva vedi lo spettro del suono in uscita.',
            'Il compressore mostra un grafico che segue i valori: a sinistra la curva di compressione (ingresso → uscita, con la soglia), a destra come la riduzione arriva con l’attacco e se ne va con il rilascio su un colpo forte.',
            'Per mettere un effetto solo su un pezzo, dividi la clip e sposta quel pezzo su una traccia a parte con i suoi effetti.',
          ],
        },
        {
          title: 'Canale master',
          text: [
            'La striscia stretta a sinistra delle tracce è il master: tutte le tracce, dopo i loro effetti, volumi e pan, si sommano lì. Il misuratore mostra il livello del mix che arriva all’export (rosso sopra 0 dB: rischia di distorcere), il fader ne regola il volume (doppio clic: 0 dB).',
            'Il pulsante FX della striscia apre a destra gli effetti del master, con gli stessi effetti, preset e controlli delle tracce; sotto il pulsante la catena li mostra in ordine. Agiscono sul mix intero, prima del volume del master: per esempio un compressore leggero e, in fondo, il preset Limitatore per tenere i picchi sotto 0 dB.',
            'Il volume d’ascolto della toolbar viene dopo il master e non cambia l’export; il volume del master sì.',
          ],
        },
        {
          title: 'Manopole e fader',
          text: [
            'Si regolano trascinando in verticale (con Maiusc più finemente), con la rotellina o con le frecce dopo averli selezionati; doppio clic torna al valore iniziale. Un clic sul valore sotto la manopola permette di scriverlo (es. 1,5k per 1500 Hz).',
          ],
        },
      ],
    },
    {
      title: 'Velocità, intonazione e tempo',
      icon: 'speed',
      topics: [
        {
          title: 'Velocità e intonazione di una clip',
          text: [
            'Seleziona la clip e usa “Velocità e intonazione” nella barra in basso (o doppio clic sulla clip). Stretch cambia la velocità mantenendo l’intonazione; varispeed la cambia come un nastro (più veloce = più acuto). L’intonazione si sposta anche da sola, in semitoni.',
          ],
        },
        {
          title: 'Rilevamento del tempo e griglia delle battute',
          keys: ['B'],
          text: [
            'All’apertura edimus stima i BPM di ogni file. La griglia (pulsante nota o tasto B) mostra le battute come fasce alternate numerate, con i movimenti più leggeri.',
          ],
        },
        {
          title: 'Correggere il tempo',
          keys: ['T'],
          text: [
            'Seleziona la clip e premi il pulsante BPM nella barra in basso: puoi scegliere il metro (2/4, 3/4, 4/4, 6/8), scrivere i BPM, dimezzarli o raddoppiarli, battere il tempo (Tap o tasto T) e spostare il primo battito.',
            '“Segna gli 1” è il modo più preciso: segni sulla forma d’onda solo alcuni 1, quelli fondamentali (dove inizia il brano, in un’intro dove il tempo si sente poco, dove il tempo cambia), e “Rileva le battute” trova il resto (vedi “Brani a tempo non costante”).',
          ],
        },
        {
          title: 'Brani a tempo non costante',
          text: [
            'Se il brano è stato registrato senza un tempo fisso, la griglia dopo qualche battuta non coincide più con la musica. Puoi far seguire alla griglia l’audio, senza modificarlo: la mappa delle battute appartiene al file, quindi vale per tutte le sue clip.',
            'A mano: con la griglia visibile tieni premuto Maiusc e trascina una linea di battuta sul colpo giusto (si aggancia all’attacco più vicino; Alt per muoverla liberamente). Quella battuta resta fissata, segnata da un triangolino: le battute tra lei e la battuta fissata precedente si allargano o stringono in modo uniforme, quelle successive prendono la nuova durata. Maiusc+clic destro su una battuta fissata la libera.',
            'In automatico: nel dialogo del tempo “Rileva le battute” segue i battiti uno a uno su tutto il file (la musica suonata non è mai perfettamente regolare, nemmeno dentro la battuta), riconosce le parti senza pulsazione (un’intro libera o solo cantata, un rubato, i silenzi), che restano senza griglia e appaiono tratteggiate con la scritta “tempo libero”, e mette l’1 di ogni battuta sugli accenti (cassa, cambi di accordo). Con “Metro automatico” trova 3/4 o 4/4 battuta per battuta, anche misti (il nuovo metro è scritto accanto al numero della battuta); spento, usa il metro scelto. Le battute fissate a mano restano e vi impongono un 1. Se cambi i BPM nel dialogo prima di rilevare, il rilevamento resta vicino a quel tempo.',
            'Segnando gli 1: “Segna gli 1” nel dialogo del tempo apre la marcatura, con le istruzioni in un pannello a destra. Un clic sulla clip mette un 1, trascinandolo lo sposti, Canc lo elimina; non serve precisione, perché ogni 1 viene cercato sull’audio entro un decimo di secondo da dove l’hai messo. Con gli 1 di due battute vicine il rilevamento capisce anche quanto è lunga la battuta. “Rileva le battute” (o Invio) segue il brano a partire dai tuoi 1 e li sposta sul colpo che trova.',
            'Dopo il rilevamento il pannello elenca i punti “Da decidere”: battute di un metro diverso dalle vicine (un 3/4 in mezzo al 4/4), battute incerte, parti dove l’1 non si distingue dagli altri movimenti, parti che potrebbero avere un altro metro. Un clic su un punto mostra la battuta sulla forma d’onda; i pulsanti accanto lo risolvono (“Va bene così”, “È in 4/4”, “L’1 è giusto”, “Riprova in …”). Le battute incerte hanno sulla griglia la linea tratteggiata.',
            'Per quello che il rilevamento non ha visto, clic destro su una battuta della clip: puoi dire quanti movimenti ha (da 2 a 6), che l’1 è un movimento prima o dopo, o che la battuta è giusta; su un 1, eliminarlo. Ogni scelta aggiunge gli 1 che servono e rileva di nuovo. “Fine” (o Esc) chiude la marcatura.',
            'Sempre nel dialogo: “Rimuovi ancore” toglie tutte le battute fissate e torna alla griglia costante di partenza; “Rimuovi ancore automatiche” toglie solo quelle trovate da “Rileva le battute” e tiene le tue; “Tempo costante” toglie la mappa lasciando un tempo costante pari alla sua media.',
            '“Salva le battute” scrive tempo e ancore in un file accanto all’audio, con lo stesso nome e l’estensione .edimusbars (per esempio brano.mp3.edimusbars): quando riapri quell’audio, anche in un altro montaggio, edimus lo usa al posto del tempo rilevato. “Carica le battute” lo ricarica a mano. Nelle Impostazioni puoi farlo salvare da solo a ogni modifica. Nella versione web il file si salva e si apre scegliendolo, e non viene letto da solo.',
            'Allineare il tempo di più clip cambia solo la velocità: non rende costante un brano che accelera o rallenta.',
          ],
        },
        {
          title: 'Allineare il tempo di più clip',
          text: [
            'Il pulsante con le frecce nella barra in alto porta più clip allo stesso tempo: scegli la clip di riferimento, quelle da adattare, il tempo da raggiungere e, se vuoi, l’allineamento delle battute.',
          ],
        },
      ],
    },
    {
      title: 'Impostazioni e assistente AI',
      icon: 'settings',
      topics: [
        {
          title: 'Impostazioni',
          keys: ['Ctrl+,'],
          text: [
            'Il pulsante ingranaggio in alto a destra apre le preferenze che si cambiano di rado: tema chiaro, scuro o di sistema; lingua; uscita audio, ingresso audio predefinito (quello delle tracce senza un ingresso loro), latenza di registrazione; passo di aggancio delle clip alla griglia; aggiornamenti (vedi Aggiornamenti); apertura degli strumenti per sviluppatori all’avvio (vale dal prossimo avvio, o con “Riavvia ora”). Ogni modifica resta salvata.',
          ],
        },
        {
          title: 'Aggiornamenti',
          text: [
            'All’avvio l’app desktop cerca una versione più recente tra le release del suo repository GitHub (impostabile nelle Impostazioni, dove si può anche spegnere il controllo o lanciarlo con “Verifica ora”). Se c’è, mostra cosa cambia e chiede se aggiornare: “Salta questa versione” non la propone più all’avvio.',
            'Con “Aggiorna e riavvia” scarica il pacchetto, chiede di salvare le modifiche, chiude edimus, sostituisce l’app e il server MCP e avvia la nuova versione; ffmpeg resta quello installato. Le altre finestre di edimus vanno chiuse prima che i file vengano sostituiti. Se qualcosa va storto torna la versione precedente.',
            'ffmpeg, che edimus usa per leggere ed esportare l’audio, non fa parte dell’app: se all’avvio manca nella cartella, edimus propone di scaricarlo dalla sua distribuzione (build “essentials” di gyan.dev, licenza GPL), alla versione legata a quella di edimus. Se una nuova versione richiede un ffmpeg più recente, il dialogo di aggiornamento offre prima di aggiornare ffmpeg.',
          ],
        },
        {
          title: 'Assistente AI (MCP)',
          text: [
            'Un assistente AI (Claude, Cursor, Copilot, Gemini…) può aprire, ascoltare, modificare e salvare il montaggio. La scheda Assistente AI di questo Aiuto lo configura automaticamente e mostra se un assistente è collegato.',
            'Al primo avvio (o al primo dopo l’aggiornamento che introduce la proposta), se trova assistenti installati e nessuno è già configurato, edimus propone di collegarli: lo chiede una volta sola e non registra nulla senza conferma.',
          ],
        },
      ],
    },
    {
      title: 'Versione web',
      icon: 'language',
      topics: [
        {
          title: 'edimus nel browser',
          text: [
            'La versione web lavora tutta sul tuo computer: i file audio non vengono mai caricati su un server.',
            'Con Chrome o Edge i file aperti o trascinati vengono ritrovati anche nelle sessioni successive (il browser chiede di nuovo il permesso, vedi File audio mancanti) e il salvataggio usa le finestre del sistema. Con gli altri browser i file vanno indicati di nuovo a ogni sessione e ogni salvataggio diventa un download.',
            'Esportazione in wav, mp3 e ogg. Velocità e intonazione usano lo stesso motore (Rubber Band) dell’app desktop; i render restano in una cache del browser.',
            'Per collegare un assistente AI, avvia il server MCP sul PC e inserisci porta e token nella scheda Assistente AI di questo Aiuto.',
          ],
        },
      ],
    },
  ],
  howto: [
    {
      title: 'Usare l’audio di un video online',
      steps: [
        'Apri (Ctrl+O) e scegli “Da link…”.',
        'Incolla il link del video e premi Importa…; la prima volta conferma il download di yt-dlp.',
        'Scegli dove salvare il file: l’audio diventa una nuova traccia.',
      ],
      note: 'Solo app desktop, e solo per contenuti che hai il diritto di scaricare. Se un link non funziona più, usa “Aggiorna yt-dlp” nello stesso dialogo.',
    },
    {
      title: 'Tagliare via un pezzo da una traccia',
      steps: [
        'Porta il cursore all’inizio del pezzo e premi S per dividere la clip; ripeti alla fine del pezzo.',
        'Seleziona la clip centrale con un clic e premi Canc.',
        'Se vuoi chiudere il buco, trascina a sinistra la clip che segue.',
      ],
      note: 'Per togliere lo stesso tratto da tutte le tracce insieme, selezionalo trascinando su un’area vuota e premi Canc: il buco si chiude da solo.',
    },
    {
      title: 'Spostare (tagliare e incollare) un pezzo di traccia',
      steps: [
        'Isola il pezzo dividendo la clip con S all’inizio e alla fine.',
        'Seleziona il pezzo con un clic e trascinalo dove serve, anche su un’altra traccia o sotto l’ultima per crearne una nuova.',
      ],
      note: 'In alternativa: Ctrl+X taglia il pezzo selezionato, poi porta il cursore dove deve andare, clicca una clip della traccia di destinazione (o usa “Incolla qui” dal clic destro sulla traccia) e premi Ctrl+V.',
    },
    {
      title: 'Copiare e incollare clip (ripetere un pezzo)',
      steps: [
        'Seleziona le clip (anche su più tracce) e premi Ctrl+C, o Ctrl+X per tagliarle.',
        'Porta il cursore dove devono andare e premi Ctrl+V: le copie partono dal cursore, sulla traccia della clip selezionata (altrimenti su quella da cui vengono), con le stesse distanze.',
        'Il cursore va alla fine delle copie: premendo ancora Ctrl+V le ripeti una dopo l’altra.',
      ],
      note: 'Dal clic destro su una traccia, “Incolla qui” mette le copie in quel punto di quella traccia. Le clip MIDI vanno solo su tracce MIDI e quelle audio su tracce audio: se manca una traccia adatta, ne viene creata una. Nell’editor della batteria Ctrl+C, Ctrl+X e Ctrl+V lavorano sui colpi selezionati.',
    },
    {
      title: 'Spostare insieme più clip (gruppo)',
      steps: [
        'Seleziona le clip con Ctrl+clic (o Ctrl+A), anche su tracce diverse.',
        'Premi Ctrl+G (o Raggruppa dal clic destro): ora un clic su una di loro le seleziona tutte e trascinandola si spostano insieme.',
        'Per tornare a lavorarle una per una, selezionale e premi Ctrl+Maiusc+G (Separa).',
      ],
      note: 'Copiando o duplicando un gruppo la copia è un gruppo nuovo. Bordi, inviluppo, velocità e note restano di ogni clip.',
    },
    {
      title: 'Riunire più tracce in una riga (es. sezione fiati)',
      steps: [
        'Clic destro nell’area delle tracce e scegli Raggruppa tracce…',
        'Scrivi il nome, spunta le tracce e premi Raggruppa.',
        'Premi la freccia accanto al nome del gruppo per chiuderlo in una riga; ancora la freccia (o doppio clic sulla riga) per riaprirlo.',
        'Con la manopola, M e S dell’intestazione regoli il volume di tutto il gruppo, lo silenzi o lo ascolti da solo.',
      ],
      note: 'Per tornare alle tracce separate: clic sul nome del gruppo e Sciogli il gruppo.',
    },
    {
      title: 'Tenere solo una parte del brano',
      steps: ['Seleziona l’intervallo trascinando su un’area vuota delle tracce.', 'Premi il pulsante “Ritaglia alla selezione”: resta solo l’intervallo, portato all’inizio.'],
    },
    {
      title: 'Mettere a tempo più tracce tra loro',
      steps: [
        'Attiva la griglia (B) e controlla che le battute di ogni traccia cadano sui colpi; se una è sbagliata, correggila con il pulsante BPM della clip (meglio con “Segna gli 1”).',
        'Apri “Allinea il tempo delle clip” (pulsante con le frecce in alto).',
        'Scegli la clip di riferimento e le clip da adattare; come tempo usa quello del riferimento, oppure una via di mezzo per stirare meno ogni clip.',
        'Lascia attivo l’allineamento delle battute: le clip si spostano perché i loro “1” cadano sugli “1” del riferimento.',
      ],
      note: 'Stretch mantiene l’intonazione; varispeed suona più naturale per piccole correzioni ma cambia l’intonazione.',
    },
    {
      title: 'Far seguire la griglia a un brano che va fuori tempo',
      steps: [
        'Attiva la griglia (B), premi il pulsante BPM della clip e “Segna gli 1”.',
        'Clicca sulla forma d’onda gli 1 fondamentali: dove inizia il brano, due battute vicine all’inizio, nell’intro se il tempo si sente poco, dove il tempo cambia.',
        'Premi “Rileva le battute” (o Invio): la griglia segue il brano su tutto il file, a partire dai tuoi 1.',
        'Nel pannello a destra scorri i punti “Da decidere”: un clic mostra la battuta, i pulsanti accanto la risolvono.',
        'Dove una battuta è sbagliata e non è nell’elenco, clic destro sulla battuta e scegli la correzione (movimenti, 1 prima o dopo), oppure aggiungi un 1 e rileva di nuovo.',
        'Premi “Salva le battute” per ritrovarle la prossima volta che apri lo stesso audio.',
      ],
      note: 'Maiusc+clic destro su una battuta fissata la libera; “Rimuovi ancore” le toglie tutte.',
    },
    {
      title: 'Mettere a tempo l’ultima traccia aggiunta con quelle già presenti',
      steps: [
        'Aggiungi il file (Ctrl+O o trascinandolo) e controlla con la griglia che il suo tempo sia rilevato bene; correggilo se serve.',
        'Apri “Allinea il tempo delle clip”: come riferimento scegli una clip già presente, come clip da adattare solo quella nuova.',
        'Come tempo scegli quello del riferimento, così le tracce esistenti non cambiano; attiva l’allineamento delle battute.',
        'Ascolta un tratto in loop per verificare e, se serve, sposta a mano la nuova clip di una battuta.',
      ],
    },
    {
      title: 'Fare una dissolvenza tra due brani',
      steps: [
        'Metti i due brani su tracce diverse e sovrapponi la fine del primo all’inizio del secondo.',
        'Seleziona i due brani con Ctrl+clic (oppure trascina su un’area vuota una fascia che comprenda la sovrapposizione).',
        'Premi “Dissolvenza incrociata”: il primo brano sfuma in uscita, il secondo in entrata, a volume costante.',
        'Se vuoi ritoccarla, attiva la modalità inviluppo (E) e sposta o curva i punti creati.',
      ],
    },
    {
      title: 'Abbassare il volume di una traccia',
      steps: ['Trascina verso il basso il fader del volume sul lato destro dell’intestazione della traccia (doppio clic: torna a 0 dB).'],
    },
    {
      title: 'Aggiungere riverbero o eco a una voce',
      steps: [
        'Premi il pulsante FX nell’intestazione della traccia.',
        'Nel pannello a destra premi Aggiungi effetto e scegli Riverbero (o Eco).',
        'Scegli un preset dal menu dell’effetto, poi regola il Mix ascoltando.',
      ],
      note: 'Per una voce più presente aggiungi prima un Equalizzatore e un Compressore con il preset Voce: gli effetti agiscono dall’alto in basso.',
    },
    {
      title: 'Rendere un basso più morbido o più presente',
      steps: [
        'Premi il pulsante FX nell’intestazione della traccia del basso.',
        'Premi Aggiungi effetto e scegli Equalizzatore parametrico.',
        'Dal menu dei preset scegli Basso vellutato (scuro e morbido), Basso, medi in avanti (cantabile) o Basso definito (attacco più chiaro).',
        'Durante l’ascolto trascina i punti sulla curva: il 6 toglie o ridà gli acuti, il 2 regola il corpo.',
        'Se è una traccia MIDI, nella scheda Info gira la manopola Attacco: a sinistra toglie il pizzicato, a destra lo mette in evidenza.',
      ],
    },
    {
      title: 'Rifinire il mix di tutte le tracce',
      steps: [
        'Premi FX nella striscia del master, a sinistra delle tracce.',
        'Aggiungi un Compressore con il preset Leggero, poi un altro Compressore con il preset Limitatore.',
        'Ascolta il pezzo e regola il fader del master finché il misuratore non va più sul rosso.',
      ],
      note: 'Gli effetti del master agiscono su tutto il mix e finiscono nell’export; quelli di una traccia solo su di lei.',
    },
    {
      title: 'Mettere un effetto solo su un pezzo di traccia',
      steps: [
        'Dividi la clip all’inizio e alla fine del pezzo (S).',
        'Seleziona il pezzo con un clic e trascinalo su una traccia vuota (le strisce in fondo): diventa una traccia nuova.',
        'Aggiungi gli effetti a quella traccia.',
      ],
    },
    {
      title: 'Registrare una voce sulla base',
      steps: [
        'Nell’app desktop, nelle Impostazioni scegli l’ingresso e, la prima volta, misura la latenza (per un ingresso diverso su una traccia: pulsante i della traccia, scheda Info).',
        'Aggiungi una traccia con il + sotto le tracce e premi il suo pallino rosso.',
        'Porta il cursore dove vuoi partire (un po’ prima, per avere tempo di prepararti).',
        'Premi “Registra” (o Spazio): dopo una battuta di metronomo parte la base; registra, e ferma con “Ferma” (o di nuovo Spazio).',
        'Scegli dove e con che nome salvare il file.',
      ],
      note: 'La registrazione è una clip come le altre: si taglia, si sposta e si rifinisce.',
    },
    {
      title: 'Registrare una traccia da un ingresso della scheda audio',
      steps: [
        'Premi il pulsante i della traccia (o clicca sul suo nome): si apre il pannello Info.',
        'In Ingresso audio scegli il dispositivo e, se la scheda ha più ingressi, i canali: uno per una ripresa mono (es. il microfono sul canale 3), due per una stereo.',
        'Premi Prova l’ingresso e controlla sul misuratore che il segnale arrivi su quel canale e, la prima volta, misura la latenza.',
        'Registra dal pallino rosso della traccia come al solito.',
      ],
      note: 'L’ingresso è salvato nel montaggio con la traccia: su un altro PC si ritrova per nome; se non è collegato si registra dall’ingresso predefinito.',
    },
    {
      title: 'Registrare sopra un pezzo scritto con una sequenza',
      steps: [
        'Nell’intestazione della sequenza premi Srotola e conferma: il pezzo diventa lineare nel montaggio, un giro dopo l’altro.',
        'Metti la traccia in registrazione con il pallino rosso e registra come al solito.',
      ],
      note: 'Con una sequenza in ascolto la registrazione non parte. Prima di srotolare il montaggio con le sequenze viene salvato in una copia accanto al suo file («nome (con sequenza)»): per riavere le sequenze apri quella.',
    },
    {
      title: 'Registrare più take di un passaggio e scegliere la migliore',
      steps: [
        'Porta il cursore poco prima del passaggio e registra come al solito.',
        'Riporta il cursore allo stesso punto e registra di nuovo: la nuova registrazione diventa la take successiva e suona al posto delle altre, che restano sotto la traccia con il loro numero.',
        'Ascolta le take facendo clic sulla loro riga: suona quella scelta.',
        'Per prendere parti da take diverse taglia il passaggio dove serve (S) e scegli una take per ogni parte.',
        'Quando hai deciso, tasto destro sulla take che suona → Tieni solo la take n.',
      ],
      note: 'I numeri delle take non cambiano mai: si può dire “prendi la take 3” e ritrovarla.',
    },
    {
      title: 'Ascoltare in loop un passaggio',
      steps: ['Seleziona il passaggio trascinando su un’area vuota delle tracce.', 'Dal pulsante del modo di ascolto, in basso a destra, scegli Ripeti l’intervallo selezionato e premi Spazio.'],
    },
    {
      title: 'Ascoltare in loop una clip',
      steps: ['Clic destro sulla clip > Ripeti la clip: l’ascolto parte dall’inizio della clip e la ripete.', 'Oppure seleziona la clip (o più clip) e premi Maiusc+Spazio; di nuovo Maiusc+Spazio (o Spazio) per fermare.'],
    },
    {
      title: 'Ascoltare un montaggio senza rischiare di modificarlo',
      steps: ['Clic sul lucchetto accanto al nome del montaggio (o Ctrl+L): diventa rosso.', 'Ascolta, sposta il cursore, usa muto, solo e loop: le clip non si possono toccare.', 'Per tornare a modificare, clic di nuovo sul lucchetto.'],
    },
    {
      title: 'Cambiare velocità senza cambiare intonazione',
      steps: ['Seleziona la clip e apri “Velocità e intonazione” (o doppio clic sulla clip).', 'Imposta la velocità in modalità stretch e conferma.'],
    },
    {
      title: 'Esportare il risultato',
      steps: ['Premi Ctrl+E (o Esporta audio, a destra nella barra in alto).', 'Scegli formato, qualità e canali, poi il file di destinazione.'],
      note: 'Si esportano solo le tracce udibili: controlla muto e solo prima di esportare.',
    },
    {
      title: 'Aggiungere silenzio all’inizio del file esportato',
      steps: [
        'Seleziona tutte le clip (Ctrl+A).',
        'Trascinale verso destra della durata voluta: l’export parte sempre da 0, quindi lo spazio vuoto iniziale diventa silenzio.',
      ],
      note: 'Il silenzio vale per tutto il mix solo se si spostano le clip di tutte le tracce udibili.',
    },
    {
      title: 'Aggiungere silenzio alla fine del file esportato',
      steps: ['Premi Ctrl+E.', 'In Silenzio finale scrivi i secondi da aggiungere, es. 2,450 (2 secondi e 450 millesimi), poi esporta.'],
    },
    {
      title: 'Condividere un montaggio con i suoi file audio',
      steps: ['Premi Ctrl+Shift+S (salva con nome).', 'Come tipo di file scegli Pacchetto edimus (.edimuspack) e salva.', 'Invia il file .edimuspack: si apre con edimus, desktop o web.'],
      note: 'Chi riceve solo il file .edimus può trascinare i propri file audio: quelli mancanti vengono ricollegati da soli.',
    },
    {
      title: 'Aggiornare edimus',
      steps: [
        'Apri le Impostazioni (Ctrl+,) e premi Verifica ora (all’avvio il controllo è automatico).',
        'Se c’è una nuova versione, salva i montaggi aperti nelle altre finestre e chiudile.',
        'Premi Aggiorna e riavvia: edimus si chiude e si riapre nella nuova versione.',
      ],
      note: 'Se un assistente AI sta usando edimus, riavvialo per usare il nuovo server MCP.',
    },
    {
      title: 'Far lavorare un assistente AI sul montaggio',
      steps: [
        'Apri l’Aiuto (pulsante ? o F1) e la scheda Assistente AI.',
        'Scegli gli assistenti installati e premi Configura.',
        'Riavvia l’assistente e chiedigli, per esempio: “allinea il tempo della seconda traccia alla prima”.',
      ],
    },
    {
      title: 'Comporre una traccia di batteria a parole',
      steps: [
        'Collega un assistente AI (vedi sopra).',
        'Descrivi la batteria che vuoi, per esempio: “aggiungi una batteria funk a 96 BPM sotto il brano, con ghost note sul rullante e un fill ogni 8 battute”.',
        'Ascolta e chiedi le correzioni a parole: “cassa più sincopata nella battuta 3”, “charleston aperto prima del ritornello”, “un po’ di swing”.',
      ],
      note: 'L’assistente crea una traccia MIDI e scrive le note in una griglia testuale: tutto resta modificabile e annullabile come le altre modifiche.',
    },
    {
      title: 'Scrivere una batteria a mano',
      steps: [
        'Premi + sotto le tracce e scegli Traccia MIDI > Batteria: si apre l’editor delle note su una clip di 4 battute.',
        'Clicca le celle per mettere i colpi (Maiusc: accento, Alt: ghost note) e ascolta con Play; clicca un colpo per toglierlo, trascinalo in su o in giù per cambiarne la forza.',
        'Allunga la clip trascinandone il bordo destro sulla timeline (a battute intere) e regola il tempo con Allinea il tempo.',
      ],
    },
    {
      title: 'Aggiungere un basso',
      steps: [
        'Premi + sotto le tracce e scegli Traccia MIDI > Basso: la clip nuova prende tempo e metro della batteria.',
        'Nell’editor clicca e trascina a destra per scrivere le note con la loro lunghezza; ascolta con Play.',
        'Per un contrabbasso apri il pannello della traccia e scegli lo Strumento nella scheda Info.',
        'Oppure chiedilo all’assistente AI: “aggiungi un basso che segue la cassa, in Mi, con un passaggio verso il La alla fine di ogni giro”.',
      ],
    },
    {
      title: 'Aggiungere un pianoforte',
      steps: [
        'Premi + sotto le tracce e scegli Traccia MIDI > Pianoforte e tastiere: la clip nuova prende tempo e metro della prima clip MIDI.',
        'Nell’editor clicca e trascina a destra per scrivere le note; per un accordo metti più note sulla stessa colonna.',
        'Per legare gli accordi premi il pedale nella corsia in fondo: clic e trascina, una barra per ogni accordo.',
        'Per ripetere un accordo: Ctrl+trascina per selezionarlo, Ctrl+C, poi Ctrl+V con il puntatore sulla cella dove va.',
        'Oppure chiedilo all’assistente AI: “aggiungi un accompagnamento di pianoforte jazz sugli accordi della struttura”.',
      ],
    },
    {
      title: 'Usare un piano elettrico, un organo o un synth',
      steps: [
        'Aggiungi una traccia MIDI > Pianoforte e tastiere, o usa una traccia di pianoforte che c’è già.',
        'Nel menu Strumento della traccia scegli Altri kit… e scarica la tastiera che vuoi (Rhodes, Wurlitzer, organo, synth…).',
        'Sceglila nel menu Strumento: le note restano, cambia solo il suono.',
      ],
    },
    {
      title: 'Aggiungere un assolo di tromba',
      steps: [
        'Premi + sotto le tracce e scegli Traccia MIDI > Tromba: la clip nuova prende tempo e metro della prima clip MIDI.',
        'Nell’editor clicca e trascina a destra per scrivere le note; resta tra il La sotto il Do centrale e il Re una nona sopra (A3-D5) per il suono più scuro e pieno.',
        'Lascia pause tra le frasi e varia la velocity con la rotella: più bassa per le note di passaggio, più alta dove la frase arriva.',
        'Aggiungi un Riverbero nella scheda Effetti della traccia.',
        'Oppure chiedilo all’assistente AI: “aggiungi un assolo di tromba lento e cantabile, alla Miles Davis, sugli accordi della struttura”.',
      ],
    },
    {
      title: 'Aggiungere una sezione fiati',
      steps: [
        'Premi + sotto le tracce e aggiungi tre tracce MIDI: Tromba, Sax e Trombone; le clip nuove prendono tempo e metro della prima clip MIDI.',
        'Scrivi lo stesso ritmo sulle tre tracce: la tromba sulla nota più alta, il sax una terza o una sesta sotto, il trombone ancora più giù, così le tre note fanno l’accordo.',
        'Per i colpi (stab) note corte sui controtempi con velocity alta (90-115); sotto un assolo note lunghe e piano (60-80).',
        'Tieni la sezione sotto lo strumento solista con il volume delle tracce e metti lo stesso Riverbero sulle tre.',
        'Oppure chiedilo all’assistente AI: “aggiungi una sezione fiati con tromba, sax e trombone negli ultimi ritornelli, colpi sui controtempi sugli accordi della struttura”.',
      ],
    },
    {
      title: 'Scrivere gli accordi di un pezzo',
      steps: [
        'Seleziona la clip di cui seguire le battute, poi premi + sotto le tracce e scegli Struttura.',
        'Scrivi gli accordi nel pannello, per esempio Bm9 | % | A13 | % | Dm7 G7 | Cmaj7, e dai un nome alla sezione.',
        'Aggiungi le altre sezioni con un doppio clic nella traccia dopo l’ultima; per un giro uguale copia e incolla la sezione.',
        'Con un assistente AI collegato puoi dettarli, o chiedere: “scrivi un basso sugli accordi della struttura”.',
      ],
      note: 'La struttura non suona e non finisce nell’audio esportato.',
    },
    {
      title: 'Far suonare le parti più volte senza copiarle',
      steps: [
        'Scrivi ogni parte una volta sola, una dopo l’altra, con una sezione della struttura per ognuna (A, A, Ponte, B…).',
        'Premi + sotto le tracce e scegli Sequenza.',
        'Con la matita sulla traccia scrivi il percorso, per esempio AAPB | AAPBC | AAPB, o trascina il cerchio in fondo alla linea sulla sezione che segue.',
        'Premi Spazio: l’ascolto segue la sequenza (si sceglie dal pulsante del modo di ascolto, in basso a destra).',
        'In Esporta audio scegli la sequenza per avere il pezzo intero.',
      ],
    },
    {
      title: 'Usare batteria, basso, pianoforte e fiati da un file MIDI',
      steps: [
        'Trascina il file .mid su una traccia di batteria, di basso, di pianoforte o di un fiato, nel punto da cui deve partire, oppure nello spazio vuoto sotto le tracce per tracce nuove (una per la batteria e una per ogni basso, pianoforte, tromba, trombone o sax).',
        'Ritocca le note nell’editor e allinea il tempo al brano con Allinea il tempo.',
        'Per portarla in un altro programma: clic destro sulle clip > Esporta in un file MIDI…',
      ],
      note: 'Per ora si importano solo batteria (canale 10), basso, pianoforte, tromba, trombone e sax; le parti degli altri strumenti vengono saltate e il messaggio lo dice.',
    },
    {
      title: 'Passare una parte a un altro strumento',
      steps: [
        'Apri il pannello della traccia MIDI sulla scheda Info (un clic sul suo nome).',
        'Nel menu Strumento scegli Trasforma in… e poi lo strumento e il kit.',
        'Controlla il riepilogo; se serve cambia le ottave, o scegli Una copia per tenere anche la traccia di prima.',
        'Premi Trasforma (o Crea la copia), ascolta e ritocca le note nell’editor e l’equalizzatore negli effetti.',
      ],
      note: 'L’adattamento rende la parte suonabile ma non la riarrangia: per quello chiedi all’assistente AI, ad esempio “riscrivi l’assolo pensando a un sax”.',
    },
    {
      title: 'Aggiungere un kit',
      steps: [
        'Apri la finestra Strumenti: menu Strumento nella scheda Info di una traccia MIDI > Altri kit…, oppure Aiuto > Info > Strumenti….',
        'Scegli lo strumento a sinistra; con ▶ ascolti un’anteprima di un kit prima di scaricarlo, con la i ne leggi autore e licenza.',
        'Per un kit del catalogo di edimus premi Scarica (Aggiorna se ne è uscita una versione nuova): l’avanzamento è in fondo alla finestra e si può annullare.',
        'Per un kit preparato da te o avuto da altri premi Aggiungi da cartella… e scegli la cartella con il suo kit.json e i campioni.',
        'Il kit compare subito nel menu Strumento delle tracce del suo tipo.',
      ],
      note: 'Un kit si toglie con Rimuovi nella stessa finestra (solo quelli scaricati o aggiunti). Se copi a mano una cartella nella cartella dei kit, premi Aggiorna.',
    },
  ],
};

const EN: HelpContent = {
  guide: [
    {
      title: 'Montage and files',
      icon: 'folder_open',
      topics: [
        {
          title: 'Non-destructive montage',
          text: [
            'edimus never changes the original audio files: the montage (.edimus file) refers to them and describes how to combine them. The final result, an audio file, comes from the export (Export audio).',
            'Each window holds one montage; open more windows to work on more montages.',
          ],
        },
        {
          title: 'Open audio files or a montage',
          keys: ['Ctrl+O', 'drag the files'],
          text: [
            'Audio files (wav, mp3, flac, ogg, opus, m4a, aiff, wma…) are added as new tracks; a .edimus file replaces the open montage.',
            'You can also drag files onto the window: on the empty area below the tracks they become new tracks, on an existing track they are inserted into it. Until the loading is over, the track (or the empty area) shows an indicator with the progress.',
          ],
        },
        {
          title: 'Recent montages',
          text: [
            'Open (Ctrl+O) shows the montages opened or saved lately, the most recent at the top: click one to reopen it (it goes back to the top, without duplicates) or Browse… to choose other files.',
            'The list keeps the last 20 files. The pin keeps a file in the list however many others are opened. The X removes it; a file no longer found leaves the list when you try to reopen it, unless pinned.',
          ],
        },
        {
          title: 'Importing audio from a link',
          text: [
            'Desktop app only: in Open (Ctrl+O), “From a link…” asks for the link of a video (YouTube and the other sites supported by yt-dlp). edimus reads the title, asks where to save the file (usually next to the montage) and downloads only the audio, as it is in the video: m4a, or opus when the site has no m4a. The file becomes a new track, as an opened file.',
            'To download, edimus uses yt-dlp, which is not part of the app: the first time it offers to download its latest version (Unlicense). Sites change often: when a link stops working, “Update yt-dlp” in the dialog downloads the newest version.',
            'Import only content that is yours, free, or that you are allowed to use: the terms of many sites forbid downloading it. Protected content (DRM) cannot be downloaded.',
          ],
        },
        {
          title: 'New, save, save as, rename',
          keys: ['Ctrl+N', 'Ctrl+S', 'Ctrl+Shift+S'],
          text: [
            'The first save asks for the name of the montage, unless you already gave it one, and proposes it as the file name. If you give the file another name, the title you chose stays. To rename the montage click the title in the top bar: the next save renames the file too, unless title and file already have different names (then only the title changes). “Save as” starts from the file name: the title follows the new name, or stays when it differs from the file name. The dot next to the title means unsaved changes.',
            'If you move the .edimus file together with the audio files (same folder structure), the paths are found again by themselves.',
            'A montage saved by an older version of edimus opens upgraded to the current format: a message says what changed and the montage counts as changed until you save it. Once saved, older versions can no longer open it. A montage of a newer version does not open: update the app.',
          ],
        },
        {
          title: 'Bundle: montage with the audio files',
          text: [
            'In “Save as” you can choose the type edimus bundle (.edimuspack): one file with the montage and a copy of all its audio files, handy to move or share it.',
            'When a bundle is opened, on the desktop the audio files are extracted into the folder “<name>.sources” next to it; in the web version they stay in memory while the page is open.',
          ],
        },
        {
          title: 'Missing audio files',
          text: [
            'When some audio files cannot be reached as a montage is opened, the Files of the montage window shows the state of each file. Choose several files at once or a folder (subfolders included): edimus recognizes them by their content, also with another name, and relinks them by itself. With Find… you choose the file of a single track.',
            'The clips of the missing files stay in place, drawn as a dashed box; the window opens again with Find the files… below the track in error. Opening or dropping the right file relinks it too, without adding a new track.',
            'In the web version the browser asks again the permission to read the files used in an earlier session: just Allow access in the same window.',
          ],
        },
        {
          title: 'Export the mix',
          keys: ['Ctrl+E'],
          text: [
            'It is the step that saves the montage as an audio file: the Export audio button, at the right of the top bar (the floppy with a note).',
            'Produces a single mono or stereo file with all the audible tracks, volumes and speed changes: wav, mp3, flac, ogg, opus or m4a, with the quality, sample rate and normalization you choose.',
            'The file always starts at the beginning of the timeline and ends with the last clip; the trailing silence (e.g. 2.450 = 2 seconds and 450 thousandths) adds more silence at the end.',
          ],
        },
        {
          title: 'Undo and redo',
          keys: ['Ctrl+Z', 'Ctrl+Shift+Z', 'Ctrl+Y'],
          text: ['Every edit, also one made by an AI assistant, can be undone and redone.'],
        },
        {
          title: 'Lock the montage',
          keys: ['Ctrl+L'],
          text: [
            'The padlock next to the name of the montage locks it against accidental edits: it turns red and the montage can only be listened to. Play, stop, loop, playhead, range selection, track mute and solo, zoom and bar grid still work; moving, cutting, deleting, envelopes, effects, track volume, adding files or tracks, recording, undo and redo are off, also for an AI assistant.',
            'Another click on the padlock (or Ctrl+L) unlocks it; a new or opened montage starts unlocked.',
          ],
        },
      ],
    },
    {
      title: 'Listening',
      icon: 'play_circle',
      topics: [
        {
          title: 'Play, pause and stop',
          keys: ['Space', 'Home', 'End'],
          text: [
            'The transport is at the bottom right, with the current time and the length. Space plays and pauses; Home and End move the playhead to the start and the end. While playing, the playhead stops in the middle of the view and the tracks scroll under it.',
            'The timer next to the play mode, off by default, puts a bar of metronome before the playback, in the tempo of the piece at the playhead: four beats in 4/4, three in 3/4 (first beat higher; with no known tempo four beats at 120). In a loop it counts only before the first pass. Recording has its own timer, on by default, in the header of the track.',
          ],
        },
        {
          title: 'Moving the playhead and start point',
          text: [
            'A click on an empty area of the tracks moves the playhead. A click (or a drag) on the time ruler moves the playhead and sets the start point, marked by a flag: from then on every stop brings the playhead back there. A stop when the playhead is already on the start point drops it and brings the playhead to zero (press stop twice).',
          ],
        },
        {
          title: 'Markers',
          keys: ['right click on the ruler'],
          text: [
            'A right click on the time ruler creates a marker there, with the name you choose: a line over the tracks with the name on the ruler, saved in the montage. A right click on a marker plays from there (Play from here), renames it or deletes it.',
            'A right click anywhere in the tracks area offers Go to marker (brings the playhead to the chosen marker) and Delete all markers. Markers can be managed also with the montage locked.',
            'In the transport ⏮ (or Backspace) brings the playhead to the previous marker and ⏭ to the next one; with no markers they go to the start or the end.',
          ],
        },
        {
          title: 'Repeating a range or a clip (loop)',
          keys: ['Shift+Space'],
          text: [
            'Select a range by dragging on an empty area of the tracks, then choose Repeat the selected range from the play mode button, at the bottom right: playback repeats the range without gaps. When the playhead is before the range, playback starts from there and, once inside, stays in the loop; when it is past the end, it starts from the beginning of the range.',
            'With no range the loop repeats the selected clips, from the start of the first to the end of the last. To loop a clip in one go: right click on the clip > Loop the clip, or select it and press Shift+Space. Shift+Space turns the loop on and plays from the start of the range or, when there is none, of the selected clips; pressed again it pauses.',
            'While the loop repeats clips, their edges become two dashed temporary markers, Loop start and Loop end: the previous marker (Backspace) and Go to marker reach them. In loop, stop brings the playhead back to the start of what is repeated.',
            'While the note editor is open the loop is on by itself and repeats the clip open there (or the selected range, when there is one); with the playhead outside, playback starts from the start of the clip. Closing the editor brings back the play mode there was before, unless you changed it meanwhile.',
            'Right click on the clip > Select the range of the clip makes the range the span of the clip (or of the selected clips) and moves the playhead to its start.',
          ],
        },
        {
          title: 'Centering the view on the playhead',
          text: ['The crosshair button brings the playhead to the middle of the view (to the start or the end when it is close to them).'],
        },
        {
          title: 'Audible length',
          text: [
            'Next to the time, “audible” tells how long the mix lasts without its leading and trailing silences: from the first sound of the audible tracks to the end of the last one, with volumes and envelopes (below −60 dB is silence). The tooltip shows start and end; a click selects that range, for example to crop or export it.',
          ],
        },
        {
          title: 'Listening volume and audio output',
          text: [
            'The volume slider and the mute button affect only listening, not the export.',
            'The output device (system default, headphones, audio interface…) is chosen in the Settings. The first time Windows asks for microphone permission: it is also needed to read the device names.',
          ],
        },
        {
          title: 'Recording from the input',
          keys: ['Space', 'R', 'Esc'],
          text: [
            'Desktop app only. The + below the tracks adds an empty track. The red dot in the header of a track puts it in recording mode: the header shows only the recording commands, the input used (the one of the track, chosen in the Info panel, or else the default one of the Settings) and the state; the × (or Esc) goes back to the normal track. Entering recording mode stops the playback; Space starts and stops the take instead of the playback, while play and stop stay available (off only during the take) to listen back at once.',
            '“Record” (or Space, or R) records from the playhead while the montage plays as the backing: the clip being recorded appears on the track and grows to the right until you press “Stop” (Space or R). Then you choose where and with which name to save the WAV file, which becomes the clip of the track (undone with Ctrl+Z); cancelling the choice discards the recording.',
            'Two switches next to “Record”, on by default: the headphones let you hear what you play through the track, with its effects, volume and pan (turn them off if the audio card does it already, or you would hear the sound twice); the timer puts a bar of metronome before the recording, in the tempo of the piece at the playhead (first beat higher; with no known tempo four beats at 120), going on into the music without a break. The previous and next markers (⏮ ⏭ in the transport) help putting the playhead where to start.',
            'Before starting, the backing is prepared as a single mix (the same as the export, without the track you are recording: a new take is played without hearing the one before): the montage sounds the same, and the recording is lined up with it by removing the latency, that is, the delay between the sound played and the one coming back from the microphone. It is measured once in the Settings (“Measure” button: speakers on and the microphone close); without a measure an estimate is used, less precise.',
            'The signal is recorded as it is: echo cancellation, noise suppression and automatic gain stay off. Listen to the backing on headphones if you do not want it in the recording.',
          ],
        },
        {
          title: 'Takes: several recordings of the same passage',
          text: [
            'Recording again over a clip of the track does not replace it: the new recording becomes the next take of the same passage. Every take has a number that never changes (Take 1, Take 2, Take 3…), so that whoever listens can say “for the guitar in part C take 3”.',
            'One take plays: the large one, with its number before the name of the file. The others stay silent, in low grey rows under the track, each with its number. A click on a row makes that take play (Ctrl+Z goes back to the previous one); a right click on the row also lets you delete it.',
            'Moving or cutting the take that plays moves and cuts the others too. After a cut each part chooses its own take: say the verse from take 2 and the chorus from take 4. Once you have decided, “Keep only take n” (right click on the take that plays) deletes the others.',
          ],
        },
      ],
    },
    {
      title: 'View',
      icon: 'zoom_in',
      topics: [
        {
          title: 'Zoom and scroll',
          keys: ['wheel', 'Shift+wheel'],
          text: [
            'The wheel on the tracks or on the ruler zooms around the pointer; Shift+wheel (or the horizontal wheel) scrolls the time; the wheel on the track headers scrolls them vertically.',
            'The buttons at the top right zoom in and out around the playhead (which keeps its place on the screen, or is brought to the centre when it was out of view) and fit the whole montage in the view, or the selected range when there is one. When a montage is opened, the view fits its whole content by itself.',
            'On empty tracks and on the empty area below the tracks, dragging pans the view left and right; a click on an empty track moves the playhead.',
          ],
        },
        {
          title: 'Narrow windows',
          text: [
            'As the window narrows, the bar at the top moves the less used commands into the More commands menu (…): first the zoom, then the editing commands (and the export keeps only its icon), then new, save as and the listening volume slider, last undo and redo.',
          ],
        },
        {
          title: 'Waveform',
          text: ['Each clip shows the waveform of its channels, already scaled by its envelope and the track volume: you see the level you hear. Each source file has its own color.'],
        },
      ],
    },
    {
      title: 'Tracks and clips',
      icon: 'view_timeline',
      topics: [
        {
          title: 'Tracks',
          text: [
            'In the header of each track: mute, solo (when a track is soloed only the soloed tracks are heard; by default Solo is exclusive and switches off the one of the other tracks, the Settings can make it additive), the i button of the details and the × at the end of the name to remove the track.',
            'The i button (or a click on the name) opens the track panel on the right on its Info tab: name (Enter to confirm), audio input it records from (desktop app only: device, channels when the card has more than one, live level with Test the input (the microphone stays open only while it is on), latency measure for that device; with no choice the default one of the Settings applies), contents of the track and the Track files… button, which lists the files used with format, length, size, tempo and the button to show them in File Explorer. The Effects tab of the same panel holds the effect chain.',
            'Each clip shows the name of its file at the bottom left; hovering it, a tooltip gives the details of the file (format, rate, channels, bitrate, length, tempo). When the clip runs out of the view on the left the name slides along, staying inside the clip.',
            'Dragging the bottom edge of a header changes the height of all the tracks (up to three times the initial one); a double click on the edge goes back to the initial height.',
            'To change the order of the tracks drag a track, by its name, above or below the others.',
          ],
        },
        {
          title: 'Track groups',
          text: [
            'Several tracks, for example a horn section, can be in a group: Group tracks… (right click in the tracks area, or the + under the tracks) asks for the name and the tracks. The tracks of the group stay one under the other, with a header row and a stripe of the same colour on the left.',
            'The arrow of the header closes the group into a single row, with the clips of all its tracks over one another, each in its own colour. It is an overview: to edit clips and notes open the group again (arrow, or double click on the row). Which groups are closed is saved with the montage, but it is not a change to undo.',
            'Mute, Solo and volume of the header apply to the whole group: the volume is added to the one of each track, so their balance stays. A track is heard when neither it nor its group is muted.',
            'Dragging a track by its name among the ones of an open group (or right under its header) puts it in; dragging it elsewhere, or below the last track, takes it out. Dragging the header moves the whole group. A click on the name of the group lets you change its name and tracks, or ungroup it: the tracks stay and take the mute, solo and volume of the group, so the sound does not change. The structure and the sequences cannot be in a group. The AI assistant can make and change groups too.',
          ],
        },
        {
          title: 'MIDI tracks (drums, bass, piano and horns)',
          text: [
            'A MIDI track holds no audio but the notes played by a virtual instrument: the drums (Virtuosity Drums kit), the bass (double bass, Meatbass, the default, and Sneakybass, or electric: Growlybass, Swagbass, Pastabass and two fretless ones), the piano (grand, Steinway B) and the keyboards (electric pianos, organs and synths, to download), the trumpet (open without vibrato, VSCO, or warm with vibrato, Bach Stradivarius), the trombone (tenor, Olds Super) or the tenor sax (without vibrato, VCSL). The notes are saved in the montage and the app plays them: no audio file, everything stays editable. They are composed in words with the AI assistant or by hand in the note editor.',
            'Each MIDI clip has its own tempo (BPM), meter and length in bars, written at the bottom; the marks in the clip are the notes, higher pieces higher (kick at the bottom, cymbals and percussion on top), louder hits stronger.',
            'A MIDI clip moves like an audio clip, but only between MIDI tracks; split, trim, crop and delete of a range always cut on the nearest bar line. Volume, pan, effects, mute and solo work as for the other tracks, and the export includes it.',
            'Align tempo also takes MIDI clips: as the reference, the audio clips reach their tempo; as a target, only the BPM of the clip changes (the notes follow) and, with the bars aligned, its start goes to the nearest downbeat.',
            'A drum track is added with the + button under the tracks (MIDI track > Drums): it starts with an empty clip of 4 bars. A double click on an empty spot of the track creates another clip, on the bar grid of the clip before it and with its tempo.',
            'Note editor: a double click on a MIDI clip (or Edit notes… in its menu) opens it under the tracks, one row per piece and one cell per step. Click an empty cell: a hit (with Shift an accent, with Alt a ghost note; dragging puts more on the same row); click a hit: it goes away; dragging up or down or the wheel on a hit changes its velocity (the height of the block); a right click on a cell opens its menu: dynamics (ghost, normal, accent), remove the hit, listen. To work on many hits at once: Ctrl+drag draws a selection area (with Shift it adds), Ctrl+click selects a hit, Ctrl+A all of them; on the selected hits wheel, drag and right click act on all, Delete removes them and Esc drops the selection. Ctrl+C and Ctrl+X copy and cut the selected hits (also from the right click), Ctrl+V pastes them from the cell under the pointer (or from the playhead), also into another clip; “Paste here” in the right click menu pastes them from that cell; the pasted hits stay selected. Click the name of a piece to hear it, the bar numbers to move the playhead there; Ctrl+wheel zooms, the Grid menu sets the subdivision (triplets included), the button beside it shows all the pieces of the kit. Tempo and meter… (in the menu of the clip or clicking tempo and meter at the top of the editor) changes BPM, meter and number of bars: eighth-note meters are there too (6/8, 9/8, 12/8…), where the beat is the eighth and BPM count eighths.',
            'Note properties: on the right of the editor, like the effects of a track, are the exact values of the selection. With one note selected (Ctrl+click) you see and change bar, beat (also off the grid, e.g. 1.12), note (G#4 or the MIDI number; for the drums the piece), velocity and length in beats. With more notes the fields with the same value on all show it, the others say “mixed”: a value written goes the same to all (the bar moves the notes into that bar, the beat lines them up on the same beat). Under the velocity you read which sample of the instrument plays (e.g. Sample 3 of 3 for velocity 91 to 127, the bright sound of the piano). Without a selection there are the data of the clip: tempo, meter, bars (Tempo and meter…), swing and humanize (small changes of timing and velocity for a less mechanical sound: up to ±30 ms at 100%, 20-40% sounds like a real player). Every value changes with Enter or leaving the field, and is undone with Ctrl+Z.',
            'Notes tied between two clips: when a note lasts up to the end of the clip, its properties have Tie to the next clip. If the clip right after it, on the same track, begins with the same note, the two sound as one note, without a second attack; otherwise the note ends with its clip. A tied note has a mark on the edge of the clip. For bass, piano and horns, also along a sequence.',
            'Bass: + under the tracks > MIDI track > Bass adds a track with a clip of 4 bars, with the tempo, meter and start of the first MIDI clip of the montage (so it plays along with the drums). In the editor each row is a note (the highest on top, the rows of the black keys darker, a line under each C); a click on an empty cell puts a note one step long, dragging right makes it longer; dragging a note sideways changes its length, up or down (or the wheel) its velocity; a click on a note removes it. The bass plays one note at a time: a note stops the one before, as on a real instrument.',
            'Sound of the bass: in the panel of the track (Info tab) the Instrument menu chooses between the electric bass and two plucked double basses: warm, with a clear attack (Meatbass), or mellow and dark, played very softly (Sneakybass). The notes stay the same; it can be changed while listening too.',
            'Sound of a MIDI track: in the panel of the track (Info tab), under the Instrument, three knobs change how the kit plays without touching the notes. Attack: to the left the notes come in softly, to the right their beginning stands out. Release: how long the tail of a note lasts when it ends. Dynamics: how much the velocity counts (0% all notes the same, 100% as written, 200% twice the differences). A double click on a knob goes back to the sound of the kit. The drums have only the Dynamics. They can be turned while playing too.',
            'Transform into another instrument: at the bottom of the Instrument menu of the track (not for the drums), Transform into… passes the part to another of the installed instruments and adapts the notes. The whole track moves by the octaves needed to fit the range, so the key stays; the few notes still outside move on their own. From a piano to an instrument playing one note at a time the highest voice stays (the lowest for the bass) and the pedal is removed. The window tells what changes first, and lets you choose the octaves and whether to transform the track or create a copy (suggested when notes get lost). Effects, volume and pan stay. It is a single Undo step.',
            'Kits and the Instruments window: the app ships one kit per instrument (Virtuosity, Meatbass, Steinway, VSCO, Olds, VCSL tenor); the others, like the electric basses (Growly with roundwound strings, Swagbass full with a variable attack, Pastabass soft and fingered, the fretless Otto and LightCool), Sneakybass, the keyboards and the trumpet with vibrato, are downloaded from the catalog of edimus. The Instruments window (More kits… in the Instrument menu, or Help > Info > Instruments…) has the instruments on the left (Drums, Bass, Piano and keyboards, Trumpet, Trombone, Sax; opened from a track it starts from its own) and in the middle the kits of the chosen one, installed and of the catalog, with a search by name or description and the filter All, Installed or To download. Every kit has a preview to hear (▶, a short phrase, the same for the kits of an instrument), even before downloading it: for a kit of the catalog only that small audio file is downloaded, for an installed one its samples play, with no network. The button with the i shows author, page and license; Download or Update install the kit. The catalog is read only when the window opens. At the bottom: Add from folder… (a kit with its kit.json), Open the kits folder (the kits folder beside the app; in the web version the storage of the browser) and Refresh, after copying a kit by hand. Remove takes away a downloaded or added kit, asking first if the montage uses it. The licenses of the installed kits are in Info and licenses.',
            'Kit not installed: a montage using one (made on another PC, or with a kit no longer shipped with the app) keeps it; the track plays the default kit of its instrument and shows a warning (the icon beside its name and, in the Info tab, a line with Download…). When the montage opens the app offers to download the missing kits from the catalog: the montage does not change and needs no saving. The export warns before starting.',
            'Piano: + under the tracks > MIDI track > Piano and keyboards. It is written like the bass, on all the 88 keys (scroll up and down for the other octaves), but the notes sound together: several notes on the same column make a chord and each one lasts as long as its bar, also while others start. The velocity changes the volume and the tone, from mellow to bright. The pedal has a lane at the bottom of the editor: click and drag to press it, click a bar to remove it, drag the bar to change its length, Shift+click to change the pedal there (up and down again, usually at each chord). The notes released with the pedal down sound until it comes up. The keyboards, written in the same way, are downloaded from the catalog: electric pianos (Rhodes, Wurlitzer, Pianet, CP80, 80s FM), Hammond-style organs (drawbar, percussive, rock) and synths (strings, brass, choir pad). Organs and synths hold for the whole length of the note, and the velocity changes only their volume.',
            'Trumpet: + under the tracks > MIDI track > Trumpet, for melodies and solos, from the E below middle C (E3) to the high D (D6). It is written like the bass and like that plays one note at a time; each note has its own attack. There are two trumpets, chosen in the Info tab of the track. Open without vibrato (VSCO, the default): a straight tone, a little breathy and soft, recorded in a room; with a velocity above 110 it gets fuller and brighter; the notes last up to 10 seconds. Warm with vibrato (Bach Stradivarius): dark and full in the low and middle notes, with the velocity it goes from hushed (up to 50) to full (up to 80) to brilliant; the notes last 4-5 seconds at most and the samples have no room in them: a Reverb effect on the track puts it in one.',
            'Trombone and sax: + under the tracks > MIDI track > Trombone or Sax, for a horn section with the trumpet (one track per instrument, the same rhythm, the trumpet on top, the sax a third or a sixth below, the trombone lower still) or for a melody. They are written like the trumpet, one note at a time. Tenor trombone (1950s Olds Super, recorded in a room), from the low E (E2) to the B flat above middle C (B♭4): round and soft up to velocity 70, full up to 105, brassy above; the loud notes last 3-4 seconds, the others up to 10. Tenor sax without vibrato (VCSL, recorded in a room), from the low A flat (A♭2) to the high E (E6), above the E flat (E♭5) is the altissimo: warm and a little breathy up to velocity 100, edgier above; the notes last 5-10 seconds.',
            'MIDI files (.mid): drop them on the window, open them from Open or choose Import a MIDI file… from the + button under the tracks. For now the drums (channel 10), the bass, the piano, the trumpet, the trombone and the sax (General MIDI bass, piano, trumpet, trombone and sax program changes, with the pedal of the piano) are imported: each on a new track from the start of the timeline or, dropped on a track of the same instrument, on that one from the drop point; notes out of range are moved by octaves; there is a clip for each stretch of the file with steady tempo and meter. To export: Export to a MIDI file… in the menu of a MIDI clip (the selected clips) or Export the MIDI tracks… from the + button (all of them); the file starts at the start of the first clip, with the swing in the positions of the notes.',
          ],
        },
        {
          title: 'Structure of the piece (sections and chords)',
          text: [
            'The structure is a track that does not play: it shows at the top the sections of the piece (Intro, A, B…) with the chords and the remarks on the bars, numbered in small type from the start of each section; the marks at the bottom are the beats (in 6/8 the eighths, the fourth one taller). It is not in playback, in the export nor in the duration. There is one per montage: add it with the + button under the tracks > Structure; a double click on an empty spot of the track adds a section.',
            'The chords are written as text in the panel under the tracks (double click the section): | separates the bars, % repeats the one before, N.C. means no chord, "text" in quotes is a remark. The chords of a bar share it evenly; for other divisions write a chord or a / for every beat, for example Dm7 / / G7 in 4/4. A bar that does not add up is pointed out and the timeline stays as it was until you correct it; a symbol not recognized is only highlighted.',
            'The first section copies tempo, meter and bars from the selected clip (or the first one of the montage), also when the tempo is variable; the others go on from the one before. If you later change the tempo or the bars of the clip, choose Take the bars from in the panel. For a change of meter make a new section and change its meter from the tempo button.',
            'The sections move (from bar to bar, snapping to the start and end of the other sections when they pass close by; Alt to move them freely), stretch, split, copy and lock like MIDI clips. The AI assistant reads and writes them: so it can compose bass, drums and piano on the chords.',
          ],
        },
        {
          title: 'Sequence (the order the sections are played in)',
          text: [
            'With a sequence every part of the piece is written once: the sequence tells in which order the sections of the structure are played, for example AAPB | AAPBC | AAPB. Add it with the + button under the tracks > Sequence (the structure is needed); a montage may have more than one.',
            'It is drawn as a railway line: one line per pass, with a stop where each section starts and a dotted line going back to where the next pass starts. While playing, the part already travelled is coloured. The sequence being followed has its header marked by the main colour, the others stay fainter. A click on a stop, or on a point of the line, starts from there in that pass.',
            'To build the route drag the circle with the + at the end of the line onto the section that follows (or click it and choose the section from a list); a right click on a stop repeats it, adds one after it or removes it. Or write it: Write the route… (the pencil on the track) takes names or first letters of the sections. A repeated name takes its sections in order: with two A sections, AA are the first and the second one; A2 is the second one directly.',
            'To listen to it choose the sequence from the play mode button, at the bottom right (Normal, Repeat the selected range, the sequences). Parts follow each other without gaps and without cutting cymbals and reverbs. The large clock tells the time from the beginning of the route; next to it, in small, you read the pass and the length of the sequence. What comes before the first section (the count-in) plays only at the beginning.',
            'The sequence you listen to is saved with the montage: when you open it again it is already chosen. Changing it does not count as an edit, so closing does not ask to save: the one of the last save stays. Repeating the range is not saved.',
            'In Export audio you choose what to export: the montage as it is or a sequence.',
            'No recording while a sequence is followed: a take has one place in the montage, while a section plays more than once. To play over the whole piece use Unroll (the button under the route, in the header of the sequence; a confirmation tells what happens before going on): every pass becomes a copy of its clips and of its sections, in a row in the montage, and every sequence of the montage is removed. First, the montage with its sequences is saved in a copy beside its file (“name (with sequence)”; without a file yet, it asks where).',
          ],
        },
        {
          title: 'Lead sheet',
          text: [
            'The Lead sheet button, to the left of Export audio, appears when there is a structure (in narrow windows it is in the … menu): it gives each player their part, written as in the Real Book: four bars a line, with the sections, the chords, the remarks and the notes of their track.',
            'Choose the MIDI Track: one note at a time is written, except for the drums, which have all their hits, and for a piano, which has all its notes on two staves, divided at the middle C; swung eighths are written straight. The sections without notes have rhythm slashes. Accidentals follow the chord of the bar.',
            'With a sequence every section is written once and the whole form is under the title. The route gives repeats, first and second endings (for example with sections A and A2, the same but for the end), D.C. or D.S. al Fine or al Coda. Equal passes, like the solos, are only counted in the form. When the route is too varied for these signs, go by the line of the form.',
            'To check, under the preview, lists the notes moved, left out or outside the sections and the chord symbols not recognized. A click on one closes the lead sheet, keeping its choices, and goes to that point of the timeline.',
            'The clef and the transposition are the ones of the instrument of the track. The tabs above the preview change them, if needed: C, B♭ (trumpet, tenor sax, clarinet), E♭ (alto and baritone sax) or Bass, in bass clef; a piano also has its own, on two staves. The drums have their hits (hands with stems up, feet with stems down, ghost notes in parentheses, a sign for equal bars) or, with Form and chords, only the rhythm slashes. Add to save list puts the lead sheet shown among the Lead sheets to save; when they are all there press Save PDF…: each has its own file.',
            'The key is worked out from the chords: if it is not the right one write it (Bb, F#, Gm). If a section is in another key, write it in the Key field of the panel of its chords: the lead sheet changes signature there. The choices stay in the montage when you save the PDF or with Save settings. The AI assistant can read the lead sheet and save its PDFs too.',
          ],
        },
        {
          title: 'Context menus',
          keys: ['right click'],
          text: [
            'A right click on a clip selects it (unless it is already selected) and opens its menu: tempo and bars, speed and pitch, tempo alignment, envelope, split at the playhead, track effects and details, clip file, deletion of the selected clips. With the montage locked only the details and the file are left.',
            'Hovering an audio or MIDI clip shows, in its top right corner, the loudspeaker and the padlock. The loudspeaker (or Mute the clip in the menu) mutes it: it stays in place, faded, but is not heard in playback or in the export; another click unmutes it. With several clips selected it applies to all of them. Like the mute of the tracks, it works also with the montage locked.',
            'Below it, and anywhere in the tracks area, the tracks menu: Go to marker and Delete all markers. On the ruler, the markers menu.',
          ],
        },
        {
          title: 'Select and move a clip',
          keys: ['←', '→', 'Shift+← →'],
          text: [
            'A clip is a portion of an audio file placed on a track. A click (press and release on the same spot) selects it; then dragging it moves it in time or to another track, and dragging it below the last track creates a new one. Dragging from a clip not selected selects a time range instead.',
            'The start, end and envelope points of the clip snap to the start, end and envelope points of the other clips, on any track, when they pass close by (also with the grid shown). With the bar grid shown the clip moves by steps (bar, quarter or eighth note, chosen in the Settings): the grid point of the clip under the pointer snaps to the nearest one of the other clips (muted audio does not count: its bars are not heard). Hold Alt to move it freely.',
            'With the keyboard, the arrows ← → move the selected clips by one pixel (the more you zoom in, the finer the step); with Shift they jump to the next snap point: start, end or envelope point of another clip, or the playhead. Holding the arrow down, or pressing it several times in a row, makes the move a single undo step.',
          ],
        },
        {
          title: 'Select several clips',
          keys: ['Ctrl+click', 'Ctrl+A'],
          text: [
            'Ctrl+click adds a clip to the selection or removes it; Ctrl+A selects all the clips, Esc none. Dragging one of the selected clips moves them all together, keeping their spacing (they change track together while all of them stay on existing tracks); a click without dragging leaves only that clip selected.',
            'The operations act on the selected clips: Delete removes them, S splits them at the playhead, the crossfade works between them, Ctrl+C / Ctrl+X copy / cut them and Ctrl+V pastes the copies from the playhead (see How to).',
          ],
        },
        {
          title: 'Group clips',
          keys: ['Ctrl+G', 'Ctrl+Shift+G'],
          text: [
            'Select several clips (audio and MIDI, also on different tracks) and press Ctrl+G, or Group in the menu of the clip: from then on they are a group and are handled as one clip. A click on one of them selects the whole group, dragging it moves the whole group keeping the spacing (also onto other tracks, as long as they all stay on tracks of their kind), and copy, cut, paste and duplicate copy the whole group: the copy is a new group. Grouping clips already in different groups merges them into one. The sections of the structure are not grouped.',
            'The clips of a group have a chain in their top left corner; hovering one of them, the others of the group get a dashed outline, on every track. Edges (trim), envelope, fades, speed, tempo and notes stay of each clip: they act on the one under the pointer, and the clip bar shows the one clicked. Delete removes the whole group; splitting with S makes two groups, one with the parts before the playhead and one with those after. Mute and padlock act on the whole group; a locked clip keeps the group still.',
            'Ctrl+Shift+G, or Ungroup in the menu of the clip, undoes the group: the clips become plain clips again. An AI assistant can group and ungroup clips too.',
          ],
        },
        {
          title: 'Shorten a clip (trim)',
          text: ['Drag the left or right edge of the clip. The hidden part is not lost: widening the edge brings it back (the selected clip shows the extent of the whole file dashed).'],
        },
        {
          title: 'Split',
          keys: ['S'],
          text: ['Splits the selected clips in two at the playhead; with no selection it splits every clip under the playhead.'],
        },
        {
          title: 'Select a time range',
          keys: ['Esc'],
          text: [
            'Drag on an empty area of the tracks, or starting from a clip not selected: the selected band applies to all the tracks. Use it to crop, delete or loop a stretch. Dragging inside the band moves it (the selection moves, not the audio). Esc clears the selection.',
            'On the time ruler, Shift+drag selects the range over the clips too (handy with a single track). Shift+click extends the range to the clicked point; with no range it selects from the playhead to the point.',
          ],
        },
        {
          title: 'Crop and delete',
          keys: ['Delete'],
          text: [
            '“Crop to selection” keeps only the selected range and moves it to the start.',
            'Delete removes the selected range from all the tracks closing the gap; with no range it removes the selected clips; the track stays even when empty: remove it with its ×. When an audio file is no longer used by any clip, it asks whether to delete the file from the disk too (by default no: Only the clip).',
          ],
        },
        {
          title: 'Crossfade',
          text: [
            'Where a clip ends over another one that starts (on any track, even the same one), the “Crossfade” button writes in the envelopes of the two clips the fade-out of the first and the fade-in of the second, at constant power, so the overall volume does not drop. The fades follow the clips if you move them afterwards.',
            'With two or more clips selected (Ctrl+click) the crossfade is between them, over their whole overlap; otherwise the selected time range applies and, if it holds several pairs, the widest one. With clips and range together, the crossfade is between the clips, clamped to the range.',
            'The rest of the ending clip stays silent, and so does the start of the incoming one before the crossfade.',
          ],
        },
      ],
    },
    {
      title: 'Volume',
      icon: 'show_chart',
      topics: [
        {
          title: 'Clip volume envelope',
          keys: ['E', 'Alt'],
          text: [
            'Each clip has its own volume envelope, for fades and crossfades: it follows the clip when you move it, split it, trim it or change its speed.',
            'With the envelope mode on (button or E key) a click on a clip adds a volume point; points can be dragged inside the clip, a right click removes them.',
            'While dragging, the point snaps to the clip edges, to the envelope points of the other clips and, vertically, to 0 dB; Alt moves it freely. Dragged clips also snap to the envelope points of the other clips: each point is marked by a dashed vertical line across all the tracks.',
            'The dot in the middle of a segment bends it (for natural fades); a double click straightens it. Before the first point and after the last one the volume stays constant.',
          ],
        },
        {
          title: 'Track volume',
          text: [
            'The vertical fader on the right of the track header sets the volume of the whole track (from −30 to +6 dB): drag it or click along the rail, use the wheel or the arrow keys; a double click brings it back to 0 dB.',
            'The knob under the buttons is the pan: it moves the track to the left (L) or to the right (R); drag it vertically, a double click brings it back to the centre (C).',
            'Beside the fader, while playing, the meter shows the level of the track (two bars when stereo): green, orange above −6 dB, red above 0 dB, when the sound risks distorting.',
          ],
        },
      ],
    },
    {
      title: 'Effects',
      icon: 'tune',
      topics: [
        {
          title: 'Track effects',
          text: [
            'The FX button in the track header opens the track panel on the right on its Effects tab (Esc closes it); the button is coloured when the track has effects switched on. While the panel is open, selecting a clip of another track shows the effects of that track.',
            'At the bottom of the header the effect chain shows them in order: a coloured square per effect with its letters (EQ, PQ parametric equalizer, C compressor, E echo, R reverb, S saturation), hollow when bypassed; the tooltip gives name and values, a click opens the panel.',
            'The effects available are equalizer, parametric equalizer, compressor, echo, reverb and saturation. They act in order, top to bottom, on the sound of all the clips of the track and before its volume; drag the handle to change the order. The presets menu offers ready settings and the default values; the switch bypasses the effect keeping its settings.',
            'While playing, changes are heard at once, and a whole adjustment is one undo step. The export keeps the tails of echoes and reverbs after the end of the last clip. The echo follows the tempo of the first clip of the track (divisions from 1/2 to 1/16).',
            'The parametric equalizer has six bands: low cut, low, two mids, high and high cut. Drag the points on the curve for frequency and gain (a band that is off goes on), use the wheel for the width of the chosen mid band and a double click to reset; below, the buttons 1–6 choose the band and show its exact values. While playing, the spectrum of the resulting sound is behind the curve.',
            'The compressor shows a graph that follows its values: on the left the compression curve (input → output, with the threshold), on the right how the reduction comes in with the attack and goes away with the release on a loud hit.',
            'To put an effect on a part only, split the clip and move that part to a track of its own with its effects.',
          ],
        },
        {
          title: 'Master channel',
          text: [
            'The narrow strip on the left of the tracks is the master: all the tracks, after their effects, volumes and pans, are summed there. The meter shows the level of the mix the export gets (red above 0 dB: it may distort), the fader sets its volume (double click: 0 dB).',
            'The FX button of the strip opens the master effects on the right, with the same effects, presets and controls as the tracks; under the button the chain shows them in order. They act on the whole mix, before the master volume: for instance a gentle compressor and, at the end, the Limiter preset to keep the peaks under 0 dB.',
            'The listening volume in the toolbar comes after the master and does not change the export; the master volume does.',
          ],
        },
        {
          title: 'Knobs and faders',
          text: [
            'Drag them vertically (finer with Shift), use the wheel, or the arrow keys once selected; a double click goes back to the default value. A click on the value under a knob lets you type it (e.g. 1.5k for 1500 Hz).',
          ],
        },
      ],
    },
    {
      title: 'Speed, pitch and tempo',
      icon: 'speed',
      topics: [
        {
          title: 'Speed and pitch of a clip',
          text: [
            'Select the clip and use “Speed and pitch” in the bottom bar (or double click the clip). Stretch changes the speed keeping the pitch; varispeed changes it like a tape (faster = higher). The pitch can also be shifted by itself, in semitones.',
          ],
        },
        {
          title: 'Tempo detection and bar grid',
          keys: ['B'],
          text: ['On opening edimus estimates the BPM of each file. The grid (note button or B key) shows the bars as numbered alternate bands, with the beats lighter.'],
        },
        {
          title: 'Correcting the tempo',
          keys: ['T'],
          text: [
            'Select the clip and press the BPM button in the bottom bar: you can choose the meter (2/4, 3/4, 4/4, 6/8), type the BPM, halve or double it, tap the tempo (Tap or T key) and move the first beat.',
            '“Mark the 1s” is the most precise way: you mark on the waveform only a few 1s, the key ones (where the song starts, in an intro where the beat is hard to hear, where the tempo changes), and “Detect bars” finds the rest (see “Songs without a steady tempo”).',
          ],
        },
        {
          title: 'Songs without a steady tempo',
          text: [
            'When a song was recorded without a steady tempo, after a few bars the grid no longer matches the music. You can make the grid follow the audio, without changing it: the bar map belongs to the file, so it holds for all its clips.',
            'By hand: with the grid shown hold Shift and drag a bar line onto the right hit (it snaps to the nearest attack; Alt to move it freely). That bar stays pinned, marked by a small triangle: the bars between it and the previous pinned bar stretch or shrink evenly, the following ones take the new length. Shift+right click on a pinned bar unpins it.',
            'Automatically: in the tempo dialog “Detect bars” follows the beats one by one along the whole file (played music is never perfectly even, not even inside the bar), recognizes the parts with no pulse (a free or sung-only intro, a rubato, the silences), which stay without grid and are hatched with the words “free tempo”, and puts the 1 of each bar on the accents (kick, chord changes). With “Automatic meter” it finds 3/4 or 4/4 bar by bar, also mixed (the new meter is written next to the bar number); off, it uses the meter chosen. The bars pinned by hand stay and force a 1 there. If you change the BPM in the dialog before detecting, the detection stays near that tempo.',
            'Marking the 1s: “Mark the 1s” in the tempo dialog opens the marking, with the instructions in a panel on the right. A click on the clip puts a 1, dragging moves it, Del removes it; no need to be precise, since each 1 is looked for on the audio within a tenth of a second of where you put it. With the 1s of two neighbouring bars the detection also learns how long a bar is. “Detect bars” (or Enter) follows the song from your 1s and moves them onto the hit it finds.',
            'After the detection the panel lists the points “To decide”: bars in another meter than their neighbours (a 3/4 among 4/4), uncertain bars, parts where the 1 does not stand out from the other beats, parts that may have another meter. A click on a point shows the bar on the waveform; the buttons next to it settle it (“It is right”, “It is in 4/4”, “The 1 is right”, “Try again in …”). Uncertain bars have a dashed line on the grid.',
            'For what the detection missed, right click on a bar of the clip: you can say how many beats it has (2 to 6), that the 1 is one beat earlier or later, or that the bar is right; on a 1, remove it. Each choice adds the 1s needed and detects again. “Done” (or Esc) ends the marking.',
            'In the same dialog: “Remove anchors” removes all the pinned bars and goes back to the steady grid the map started from; “Remove automatic anchors” removes only those found by “Detect bars” and keeps yours; “Steady tempo” drops the map leaving a steady tempo equal to its average.',
            '“Save bars” writes tempo and anchors to a file next to the audio, with the same name and the .edimusbars extension (for example song.mp3.edimusbars): when you open that audio again, even in another montage, edimus uses it instead of the detected tempo. “Load bars” loads it by hand. In the Settings you can have it saved by itself at every change. In the web version the file is saved and opened by choosing it, and it is not read by itself.',
            'Aligning the tempo of several clips changes only their speed: it does not make a song that speeds up or slows down steady.',
          ],
        },
        {
          title: 'Matching the tempo of several clips',
          text: [
            'The arrows button in the top bar brings several clips to the same tempo: choose the reference clip, the clips to adapt, the tempo to reach and, if you want, the alignment of the bars.',
          ],
        },
      ],
    },
    {
      title: 'Settings and AI assistant',
      icon: 'settings',
      topics: [
        {
          title: 'Settings',
          keys: ['Ctrl+,'],
          text: [
            'The gear button at the top right opens the preferences changed rarely: light, dark or system theme; language; audio output, default audio input (the one of the tracks with no input of their own), recording latency; snap step of the clips on the grid; updates (see Updates); opening the developer tools at startup (applies from the next start, or with “Restart now”). Every change is saved.',
          ],
        },
        {
          title: 'Updates',
          text: [
            'At startup the desktop app looks for a newer version among the releases of its GitHub repository (set in the Settings, where the check can also be turned off or run with “Check now”). If there is one, it shows what changes and asks whether to update: “Skip this version” no longer offers it at startup.',
            '“Update and restart” downloads the package, asks to save the changes, closes edimus, replaces the app and the MCP server and starts the new version; ffmpeg stays the installed one. The other edimus windows must be closed before the files are replaced. If anything goes wrong the previous version comes back.',
            'ffmpeg, which edimus uses to read and export audio, is not part of the app: when it is missing from the folder at startup, edimus offers to download it from its distribution (gyan.dev “essentials” build, GPL license), at the version tied to that of edimus. When a new version needs a newer ffmpeg, the update dialog first offers to update ffmpeg.',
          ],
        },
        {
          title: 'AI assistant (MCP)',
          text: [
            'An AI assistant (Claude, Cursor, Copilot, Gemini…) can open, listen to, edit and save the montage. The AI assistant tab of this Help sets it up automatically and shows whether an assistant is connected.',
            'At the first start (or the first one after the update that brings this offer), if it finds installed assistants and none is configured yet, edimus offers to connect them: it asks only once and registers nothing without confirmation.',
          ],
        },
      ],
    },
    {
      title: 'Web version',
      icon: 'language',
      topics: [
        {
          title: 'edimus in the browser',
          text: [
            'The web version works entirely on your computer: the audio files are never uploaded to a server.',
            'With Chrome or Edge the files opened or dropped are found again in later sessions (the browser asks the permission again, see Missing audio files) and saving uses the system dialogs. With other browsers the files must be shown again at every session and every save becomes a download.',
            'Export to wav, mp3 and ogg. Speed and pitch use the same engine (Rubber Band) as the desktop app; the renders are kept in a browser cache.',
            'To connect an AI assistant, start the MCP server on the PC and enter its port and token in the AI assistant tab of this Help.',
          ],
        },
      ],
    },
  ],
  howto: [
    {
      title: 'Use the audio of an online video',
      steps: [
        'Open (Ctrl+O) and choose “From a link…”.',
        'Paste the link of the video and press Import…; the first time, confirm the download of yt-dlp.',
        'Choose where to save the file: the audio becomes a new track.',
      ],
      note: 'Desktop app only, and only for content you have the right to download. When a link no longer works, use “Update yt-dlp” in the same dialog.',
    },
    {
      title: 'Cut a piece out of a track',
      steps: [
        'Move the playhead to the start of the piece and press S to split the clip; repeat at the end of the piece.',
        'Select the middle clip with a click and press Delete.',
        'To close the gap, drag the following clip to the left.',
      ],
      note: 'To remove the same stretch from all the tracks at once, select it by dragging on an empty area and press Delete: the gap closes by itself.',
    },
    {
      title: 'Move (cut and paste) a piece of a track',
      steps: ['Isolate the piece by splitting the clip with S at its start and end.', 'Select the piece with a click and drag it where you need it, also to another track or below the last one to create a new track.'],
      note: 'Or: Ctrl+X cuts the selected piece, then bring the playhead where it must go, click a clip of the destination track (or use “Paste here” from the right click on the track) and press Ctrl+V.',
    },
    {
      title: 'Copy and paste clips (repeat a piece)',
      steps: [
        'Select the clips (also on several tracks) and press Ctrl+C, or Ctrl+X to cut them.',
        'Bring the playhead where they must go and press Ctrl+V: the copies start at the playhead, on the track of the selected clip (else on the one they come from), with the same spacing.',
        'The playhead goes to the end of the copies: pressing Ctrl+V again repeats them one after the other.',
      ],
      note: 'From the right click on a track, “Paste here” puts the copies at that point of that track. MIDI clips go only on MIDI tracks and audio clips on audio tracks: when there is no fitting track, a new one is created. In the drum editor Ctrl+C, Ctrl+X and Ctrl+V work on the selected hits.',
    },
    {
      title: 'Move several clips together (group)',
      steps: [
        'Select the clips with Ctrl+click (or Ctrl+A), also on different tracks.',
        'Press Ctrl+G (or Group from the right click): now a click on one of them selects them all and dragging it moves them together.',
        'To work on them one by one again, select them and press Ctrl+Shift+G (Ungroup).',
      ],
      note: 'Copying or duplicating a group makes the copy a new group. Edges, envelope, speed and notes stay of each clip.',
    },
    {
      title: 'Gather several tracks into one row (e.g. a horn section)',
      steps: [
        'Right-click in the tracks area and choose Group tracks…',
        'Type the name, tick the tracks and press Group.',
        'Press the arrow next to the name of the group to close it into one row; the arrow again (or a double click on the row) opens it.',
        'With the knob, M and S of the header you set the volume of the whole group, mute it or listen to it alone.',
      ],
      note: 'To go back to separate tracks: click the name of the group and choose Ungroup.',
    },
    {
      title: 'Keep only part of the song',
      steps: ['Select the range by dragging on an empty area of the tracks.', 'Press the “Crop to selection” button: only the range is left, moved to the start.'],
    },
    {
      title: 'Put several tracks in time with each other',
      steps: [
        'Switch on the grid (B) and check that the bars of each track fall on the hits; if one is wrong, correct it with the BPM button of the clip (best with “Mark the 1s”).',
        'Open “Align the tempo of the clips” (arrows button at the top).',
        'Choose the reference clip and the clips to adapt; as tempo use the reference one, or a middle one to stretch each clip less.',
        'Keep the bar alignment on: the clips move so that their “1” fall on the “1” of the reference.',
      ],
      note: 'Stretch keeps the pitch; varispeed sounds more natural for small corrections but changes the pitch.',
    },
    {
      title: 'Make the grid follow a song that drifts out of time',
      steps: [
        'Switch on the grid (B), press the BPM button of the clip and “Mark the 1s”.',
        'Click on the waveform the key 1s: where the song starts, two neighbouring bars near the start, in the intro if the beat is hard to hear, where the tempo changes.',
        'Press “Detect bars” (or Enter): the grid follows the song along the whole file, from your 1s.',
        'In the panel on the right go through the points “To decide”: a click shows the bar, the buttons next to it settle it.',
        'Where a bar is wrong and not in the list, right click on the bar and choose the correction (beats, 1 earlier or later), or add a 1 and detect again.',
        'Press “Save bars” to find them again the next time you open the same audio.',
      ],
      note: 'Shift+right click on a pinned bar unpins it; “Remove anchors” removes them all.',
    },
    {
      title: 'Put the last track added in time with the existing ones',
      steps: [
        'Add the file (Ctrl+O or by dragging it) and check with the grid that its tempo is detected correctly; correct it if needed.',
        'Open “Align the tempo of the clips”: as reference choose a clip already there, as clip to adapt only the new one.',
        'As tempo choose the reference one, so the existing tracks do not change; switch on the bar alignment.',
        'Loop a stretch to check it and, if needed, move the new clip by one bar by hand.',
      ],
    },
    {
      title: 'Crossfade two songs',
      steps: [
        'Put the two songs on different tracks and overlap the end of the first with the start of the second.',
        'Select the two songs with Ctrl+click (or drag on an empty area a band that contains the overlap).',
        'Press “Crossfade”: the first song fades out, the second fades in, at constant volume.',
        'To retouch it, switch on the envelope mode (E) and move or bend the points created.',
      ],
    },
    {
      title: 'Lower the volume of a track',
      steps: ['Drag down the volume fader on the right of the track header (double click: back to 0 dB).'],
    },
    {
      title: 'Add reverb or echo to a voice',
      steps: [
        'Press the FX button in the track header.',
        'In the panel on the right press Add effect and choose Reverb (or Echo).',
        'Choose a preset from the menu of the effect, then set the Mix while listening.',
      ],
      note: 'For a more present voice add an Equalizer and a Compressor with the Voice preset first: effects act top to bottom.',
    },
    {
      title: 'Make a bass softer or more present',
      steps: [
        'Press the FX button in the header of the bass track.',
        'Press Add effect and choose Parametric equalizer.',
        'From the presets menu choose Velvet bass (dark and soft), Bass, forward mids (singing) or Defined bass (clearer attack).',
        'While playing, drag the points on the curve: 6 takes away or gives back the treble, 2 sets the body.',
        'On a MIDI track, turn the Attack knob in the Info tab: to the left it takes the pluck away, to the right it brings it out.',
      ],
    },
    {
      title: 'Polish the mix of all the tracks',
      steps: [
        'Press FX in the master strip, on the left of the tracks.',
        'Add a Compressor with the Gentle preset, then another Compressor with the Limiter preset.',
        'Play the piece and set the master fader until the meter no longer goes red.',
      ],
      note: 'The master effects act on the whole mix and end up in the export; those of a track only on that track.',
    },
    {
      title: 'Put an effect on part of a track only',
      steps: [
        'Split the clip at the start and at the end of the part (S).',
        'Select the part with a click and drag it onto an empty track (the strips at the bottom): it becomes a new track.',
        'Add the effects to that track.',
      ],
    },
    {
      title: 'Record a voice over the backing',
      steps: [
        'In the desktop app, in the Settings choose the input and, the first time, measure the latency (for a different input on a track: i button of the track, Info tab).',
        'Add a track with the + below the tracks and press its red dot.',
        'Move the playhead where you want to start (a little earlier, to have time to get ready).',
        'Press “Record” (or Space): after a bar of metronome the backing starts; record, and stop with “Stop” (or Space again).',
        'Choose where and with which name to save the file.',
      ],
      note: 'The recording is a clip like the others: it is cut, moved and refined.',
    },
    {
      title: 'Record a track from an input of the sound card',
      steps: [
        'Press the i button of the track (or click its name): the Info panel opens.',
        'In Audio input choose the device and, when the card has several inputs, the channels: one for a mono take (e.g. the microphone on channel 3), two for a stereo one.',
        'Press Test the input and check on the meter that the signal arrives on that channel and, the first time, measure the latency.',
        'Record from the red dot of the track as usual.',
      ],
      note: 'The input is saved in the montage with the track: on another PC it is found again by name; when it is not connected the default input is recorded.',
    },
    {
      title: 'Record over a piece written with a sequence',
      steps: [
        'In the header of the sequence press Unroll and confirm: the piece becomes a straight line in the montage, one pass after the other.',
        'Put the track in recording mode with the red dot and record as usual.',
      ],
      note: 'While a sequence is followed the recording does not start. Before unrolling, the montage with its sequences is saved in a copy beside its file (“name (with sequence)”): open that one to get the sequences back.',
    },
    {
      title: 'Record several takes of a passage and choose the best',
      steps: [
        'Put the playhead a little before the passage and record as usual.',
        'Bring the playhead back to the same point and record again: the new recording becomes the next take and plays instead of the others, which stay under the track with their numbers.',
        'Listen to the takes by clicking their rows: the chosen one plays.',
        'To take parts from different takes, cut the passage where needed (S) and choose a take for each part.',
        'Once you have decided, right click on the take that plays → Keep only take n.',
      ],
      note: 'The numbers of the takes never change: you can say “take 3” and find it again.',
    },
    {
      title: 'Loop a passage',
      steps: ['Select the passage by dragging on an empty area of the tracks.', 'From the play mode button, at the bottom right, choose Repeat the selected range and press Space.'],
    },
    {
      title: 'Loop a clip',
      steps: ['Right click on the clip > Loop the clip: playback starts from the start of the clip and repeats it.', 'Or select the clip (or several clips) and press Shift+Space; Shift+Space (or Space) again to stop.'],
    },
    {
      title: 'Listen to a montage with no risk of changing it',
      steps: ['Click the padlock next to the name of the montage (or Ctrl+L): it turns red.', 'Listen, move the playhead, use mute, solo and loop: the clips cannot be touched.', 'To edit again, click the padlock once more.'],
    },
    {
      title: 'Change speed without changing pitch',
      steps: ['Select the clip and open “Speed and pitch” (or double click the clip).', 'Set the speed in stretch mode and confirm.'],
    },
    {
      title: 'Export the result',
      steps: ['Press Ctrl+E (or Export audio, at the right of the top bar).', 'Choose format, quality and channels, then the destination file.'],
      note: 'Only the audible tracks are exported: check mute and solo before exporting.',
    },
    {
      title: 'Add silence at the start of the exported file',
      steps: [
        'Select all the clips (Ctrl+A).',
        'Drag them right by the length you want: the export always starts at 0, so the empty space at the start becomes silence.',
      ],
      note: 'The silence applies to the whole mix only if the clips of all the audible tracks are moved.',
    },
    {
      title: 'Add silence at the end of the exported file',
      steps: ['Press Ctrl+E.', 'In Trailing silence type the seconds to add, e.g. 2.450 (2 seconds and 450 thousandths), then export.'],
    },
    {
      title: 'Share a montage with its audio files',
      steps: ['Press Ctrl+Shift+S (save as).', 'As file type choose edimus bundle (.edimuspack) and save.', 'Send the .edimuspack file: it opens with edimus, desktop or web.'],
      note: 'Whoever gets just the .edimus file can drop their own audio files: the missing ones are relinked by themselves.',
    },
    {
      title: 'Update edimus',
      steps: [
        'Open the Settings (Ctrl+,) and press Check now (at startup the check is automatic).',
        'If there is a new version, save the montages open in the other windows and close them.',
        'Press Update and restart: edimus closes and opens again in the new version.',
      ],
      note: 'If an AI assistant is using edimus, restart it to use the new MCP server.',
    },
    {
      title: 'Let an AI assistant work on the montage',
      steps: [
        'Open the Help (? button or F1) and the AI assistant tab.',
        'Choose the installed assistants and press Configure.',
        'Restart the assistant and ask it, for example: “match the tempo of the second track to the first one”.',
      ],
    },
    {
      title: 'Compose a drum track in words',
      steps: [
        'Connect an AI assistant (see above).',
        'Describe the drums you want, for example: “add a funk drum track at 96 BPM under the song, with ghost notes on the snare and a fill every 8 bars”.',
        'Listen and ask for changes in words: “a more syncopated kick in bar 3”, “open hi-hat before the chorus”, “a bit of swing”.',
      ],
      note: 'The assistant creates a MIDI track and writes the notes in a text grid: everything stays editable and undoable like the other edits.',
    },
    {
      title: 'Write drums by hand',
      steps: [
        'Press + under the tracks and choose MIDI track > Drums: the note editor opens on a clip of 4 bars.',
        'Click the cells to put the hits (Shift: accent, Alt: ghost note) and listen with Play; click a hit to remove it, drag it up or down to change its strength.',
        'Make the clip longer by dragging its right edge on the timeline (whole bars) and set its tempo with Align tempo.',
      ],
    },
    {
      title: 'Add a bass',
      steps: [
        'Press + under the tracks and choose MIDI track > Bass: the new clip takes the tempo and meter of the drums.',
        'In the editor click and drag right to write the notes with their length; listen with Play.',
        'For a double bass open the panel of the track and choose the Instrument in the Info tab.',
        'Or ask the AI assistant: “add a bass that follows the kick, in E, with a walk up to A at the end of each round”.',
      ],
    },
    {
      title: 'Add a piano',
      steps: [
        'Press + under the tracks and choose MIDI track > Piano and keyboards: the new clip takes the tempo and meter of the first MIDI clip.',
        'In the editor click and drag right to write the notes; for a chord put several notes on the same column.',
        'To join the chords press the pedal in the lane at the bottom: click and drag, one bar for each chord.',
        'To repeat a chord: Ctrl+drag to select it, Ctrl+C, then Ctrl+V with the pointer on the cell where it goes.',
        'Or ask the AI assistant: “add a jazz piano accompaniment on the chords of the structure”.',
      ],
    },
    {
      title: 'Use an electric piano, an organ or a synth',
      steps: [
        'Add a MIDI track > Piano and keyboards, or use a piano track you already have.',
        'In the Instrument menu of the track choose More kits… and download the keyboard you want (Rhodes, Wurlitzer, organ, synth…).',
        'Choose it in the Instrument menu: the notes stay, only the sound changes.',
      ],
    },
    {
      title: 'Add a trumpet solo',
      steps: [
        'Press + under the tracks and choose MIDI track > Trumpet: the new clip takes the tempo and meter of the first MIDI clip.',
        'In the editor click and drag right to write the notes; stay between the A below middle C and the D a ninth above it (A3-D5) for the darkest, fullest sound.',
        'Leave rests between the phrases and vary the velocity with the wheel: lower for the passing notes, higher where the phrase lands.',
        'Add a Reverb in the Effects tab of the track.',
        'Or ask the AI assistant: “add a slow, singing trumpet solo, Miles Davis style, on the chords of the structure”.',
      ],
    },
    {
      title: 'Add a horn section',
      steps: [
        'Press + under the tracks and add three MIDI tracks: Trumpet, Sax and Trombone; the new clips take the tempo and meter of the first MIDI clip.',
        'Write the same rhythm on the three tracks: the trumpet on the top note, the sax a third or a sixth below, the trombone lower still, so the three notes make the chord.',
        'For stabs, short notes on the off-beats with a high velocity (90-115); under a solo, long soft notes (60-80).',
        'Keep the section below the solo instrument with the track volumes and put the same Reverb on the three.',
        'Or ask the AI assistant: “add a horn section with trumpet, sax and trombone in the last choruses, stabs on the off-beats on the chords of the structure”.',
      ],
    },
    {
      title: 'Write the chords of a piece',
      steps: [
        'Select the clip whose bars to follow, then press + under the tracks and choose Structure.',
        'Write the chords in the panel, for example Bm9 | % | A13 | % | Dm7 G7 | Cmaj7, and give the section a name.',
        'Add the other sections with a double click on the track after the last one; for the same round copy and paste the section.',
        'With an AI assistant connected you can dictate them, or ask: “write a bass on the chords of the structure”.',
      ],
      note: 'The structure does not play and is not in the exported audio.',
    },
    {
      title: 'Play the parts several times without copying them',
      steps: [
        'Write every part once, one after the other, with a section of the structure for each (A, A, Bridge, B…).',
        'Press + under the tracks and choose Sequence.',
        'With the pencil on the track write the route, for example A A Bridge B | C, or drag the circle at the end of the line onto the section that follows.',
        'Press Space: playback follows the sequence (chosen from the play mode button, at the bottom right).',
        'In Export audio choose the sequence to get the whole piece.',
      ],
    },
    {
      title: 'Use drums, bass, piano and horns from a MIDI file',
      steps: [
        'Drop the .mid file on a drum, bass, piano or horn track, at the point where it should start, or in the empty space under the tracks for new tracks (one for the drums and one for each bass, piano, trumpet, trombone or sax).',
        'Touch up the notes in the editor and align the tempo to the song with Align tempo.',
        'To take it to another program: right click on the clips > Export to a MIDI file…',
      ],
      note: 'For now only drums (channel 10), bass, piano, trumpet, trombone and sax are imported; the parts of the other instruments are skipped and the message says so.',
    },
    {
      title: 'Pass a part to another instrument',
      steps: [
        'Open the panel of the MIDI track on the Info tab (a click on its name).',
        'In the Instrument menu choose Transform into…, then the instrument and the kit.',
        'Check the summary; change the octaves if needed, or choose A copy to keep the track as it was too.',
        'Press Transform (or Create the copy), listen, and touch up the notes in the editor and the equalizer in the effects.',
      ],
      note: 'The adaptation makes the part playable but does not rearrange it: for that ask the AI assistant, for example “rewrite the solo with a sax in mind”.',
    },
    {
      title: 'Add a kit',
      steps: [
        'Open the Instruments window: Instrument menu in the Info tab of a MIDI track > More kits…, or Help > Info > Instruments….',
        'Choose the instrument on the left; ▶ plays a preview of a kit before you download it, the i shows its author and license.',
        'For a kit of the catalog of edimus press Download (Update when a new version is out): the progress is at the bottom of the window and can be cancelled.',
        'For a kit you made or got from someone else press Add from folder… and choose the folder with its kit.json and the samples.',
        'The kit shows at once in the Instrument menu of the tracks of its kind.',
      ],
      note: 'A kit is taken away with Remove in the same window (only downloaded or added ones). If you copy a folder into the kits folder by hand, press Refresh.',
    },
  ],
};

export const HELP_CONTENT: Record<Language, HelpContent> = { it: IT, en: EN };
