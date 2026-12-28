# edimus MCP

Server [MCP](https://modelcontextprotocol.io) che permette a un assistente AI (Claude Code, Claude Desktop, …) di usare **edimus mentre è aperto**: legge il montaggio, lo modifica, lo ascolta (analisi livelli/silenzi/battiti, immagine della timeline), lo salva ed esporta. Ogni modifica è un normale passo di *annulla* visibile nella finestra.

```
AI ──stdio──▶ edimus-mcp.exe (o node server.mjs) ──WebSocket 127.0.0.1:47816──▶ edimus (si collega da solo)
```

## Distribuzione: `edimus-mcp.exe`

`npm run mcp:build` (dalla radice; incluso in `npm run package`) crea `mcp/dist/edimus-mcp.exe`
con [build-exe.mjs](build-exe.mjs): `server.mjs` e le sue dipendenze in un solo file (esbuild),
iniettato in una copia di `node.exe` (Node SEA). È un eseguibile autonomo di circa 90 MB (quasi
tutto è il runtime Node): nella cartella portabile sta accanto a `edimus.exe` e non richiede
Node.js né `npm install`. Da exe, `launch_edimus` avvia l'`edimus.exe` della stessa cartella.

## Registrazione

**Automatica**: nell'app, la scheda *Assistente AI* dell'Aiuto (pulsante **?** o F1) trova i client installati e registra il server in quelli
scelti (i file modificati vengono prima copiati in `<file>.bak-edimus`). Al primo avvio l'app
lo propone da sola, una volta, se trova dei client e nessuno è già configurato:

| Client | Dove |
|---|---|
| Claude Code | `claude mcp add --scope user edimus -- …` |
| Claude Desktop | `%APPDATA%\Claude\claude_desktop_config.json` (`mcpServers`) |
| Cursor | `%USERPROFILE%\.cursor\mcp.json` (`mcpServers`) |
| VS Code (Copilot) | `%APPDATA%\Code\User\mcp.json` (`servers`, `type: "stdio"`) |
| Windsurf | `%USERPROFILE%\.codeium\windsurf\mcp_config.json` (`mcpServers`) |
| Gemini CLI | `%USERPROFILE%\.gemini\settings.json` (`mcpServers`) |
| Codex CLI | `%USERPROFILE%\.codex\config.toml` (`[mcp_servers.edimus]`) |

Un file JSON con commenti non viene toccato: va configurato a mano.

**Manuale** (`<edimus>` = cartella di edimus; il dialog mostra i comandi già completi):

```bash
claude mcp add --scope user edimus -- "<edimus>/edimus-mcp.exe"
```

```json
{ "mcpServers": { "edimus": { "command": "<edimus>/edimus-mcp.exe", "args": [] } } }
```

In sviluppo, senza exe: `cd mcp && npm install`, poi comando `node` con argomento
`<edimus>/mcp/server.mjs` (serve Node.js ≥ 20).

## Uso

1. Apri edimus (o chiedi all'AI di farlo: strumento `launch_edimus`).
2. Entro pochi secondi l'app si collega: l'icona 🤖 della toolbar si colora (lampeggia mentre l'AI lavora).
3. Chiedi all'AI cosa fare, ad esempio *"apri questi due brani, allinea il tempo del secondo al primo e fai un crossfade di 4 secondi"*
   o *"aggiungi una batteria funk a 96 BPM per tutto il brano, con un fill ogni 8 battute"*.

Con più finestre aperte l'AI le vede con `list_instances` e sceglie con `select_instance`.

## Strumenti

| Gruppo | Strumenti |
|---|---|
| Guida e istanze | `get_guide`, `list_instances`, `select_instance`, `launch_edimus` |
| Stato | `get_state` |
| Progetto | `new_montage`, `open`, `import_link`, `save`, `export` |
| Trasporto e storia | `play`, `stop`, `seek`, `select`, `undo`, `redo` |
| Clip e tracce | `move_clip`, `duplicate_clips`, `trim_clip`, `split`, `delete_clip`, `delete_range`, `crop`, `set_track`, `move_track`, `delete_track`; `choose_take` (quale delle take di un passaggio suona); `group_clips`, `ungroup_clips` (gruppi di clip gestiti come una sola); `set_track_group`, `ungroup_tracks` (gruppi di tracce: muto, solo e volume in comune, chiusi in una riga) |
| Effetti | `list_effects`, `set_effects` |
| Kit degli strumenti | `list_instruments` con `catalog: true` (kit scaricabili dal catalogo), `install_kit` (scarica un kit; solo su richiesta dell'utente) |
| Tracce MIDI (batteria, basso, pianoforte e fiati) | `list_instruments`, `add_midi_track`, `transform_track` (passa la parte a un altro strumento, adattando le note), `set_midi_clip`, `get_pattern`, `set_pattern`, `show_note_editor`, `import_midi`, `export_midi` (griglia testuale o eventi, per basso, pianoforte e fiati righe di note con `=` per tenerle; `show_note_editor` apre la clip nell'editor delle note; import ed export di file `.mid`, vedi [docs/instruments.md](../docs/instruments.md)) |
| Struttura del pezzo | `get_chart`, `set_chart` (sezioni, accordi e annotazioni come testo, con battuta, battito e secondi di ogni accordo; vedi [docs/structure.md](../docs/structure.md)) |
| Sequenze | `set_route` (in che ordine suonare le sezioni, come testo: `AAPB \| AAPBC \| AAPB`); `play` con `mode` e `export` con `route` le seguono; `unroll_route` la srotola nel montaggio (per registrarci sopra) |
| Spartito | `get_leadsheet` (testo ABC dello spartito di ogni traccia e cosa la trascrizione ha spostato o scartato), `export_leadsheet` (PDF, uno per traccia; vedi [docs/leadsheet.md](../docs/leadsheet.md)) |
| Ingressi | `list_inputs` (dispositivi per l’ingresso di `set_track`) |
| Volume | `set_envelope`, `fade`, `crossfade` |
| Velocità e tempo | `set_clip_timing`, `set_tempo`, `set_bar_map`, `align_tempo` |
| Analisi | `analyze_levels`, `find_silence`, `get_beats`, `snapshot` |

La guida per l'AI (modello dati, unità, ricette) è in [guide.mjs](guide.mjs), esposta come risorsa `edimus://guide`.

## Sicurezza

- Il server ascolta solo su `127.0.0.1`; l'app si autentica con un token casuale che il server scrive in `%USERPROFILE%/.edimus/mcp-<pid>.json` (cancellato all'uscita; non in `%APPDATA%`, che i client impacchettati MSIX come Claude Desktop reindirizzano nella cartella del pacchetto).
- Ogni client AI avvia il proprio server: il primo prende la porta `EDIMUS_MCP_PORT`, gli altri una porta libera; l'app si collega a tutti quelli che trova, quindi ogni sessione vede le finestre aperte.
- Le operazioni che perdono dati (`new_montage` o `open` di un montaggio con modifiche non salvate, sovrascrittura di file) sono rifiutate se l'AI non passa esplicitamente `discard` / `overwrite`.

## Variabili d'ambiente

| Variabile | Default | Uso |
|---|---|---|
| `EDIMUS_MCP_PORT` | `47816` | porta preferita del bridge WebSocket (se occupata, una libera) |
| `EDIMUS_EXE` | `edimus.exe` accanto all'exe del server; da sorgenti `../release/edimus/edimus.exe` | eseguibile avviato da `launch_edimus` |

## Collaudo

Con edimus aperto: `node test-client.mjs` esegue una sequenza completa di strumenti (apertura, modifica, fade, allineamento tempo, analisi, snapshot, salvataggio, export). `node test-midi.mjs` collauda le tracce MIDI: traccia di batteria, clip, pattern a griglia e a eventi, linea di basso, accordi di pianoforte, melodia di tromba, swing, crescita della clip, errori, taglio, salvataggio ed export (in `%TEMP%\edimus-test`). `node test-chart.mjs --instance <id>` collauda la struttura del pezzo: scarta il montaggio aperto in quell'istanza.
