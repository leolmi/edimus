#!/usr/bin/env node
// edimus MCP server: lets an AI drive a running edimus instance.
//
//   Claude ──stdio──▶ this server ──WebSocket 127.0.0.1──▶ edimus (connects by itself)
//
// The server listens on 127.0.0.1 only and writes port and token to ~/.edimus/mcp-<pid>.json
// (not %APPDATA%: a client packaged as MSIX, like Claude Desktop, would redirect it into its own
// package folder, hidden from the app): the app reads those files and connects to every server, so each
// AI session running one sees the app; every edit made through the tools is an ordinary, undoable
// edit of the montage shown in the app.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { isSea } from 'node:sea';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import { GUIDE } from './guide.mjs';

const PORT = Number(process.env.EDIMUS_MCP_PORT ?? 47816);
const CALL_TIMEOUT = 120_000;
/** Built as a single executable (edimus-mcp.exe, see build-exe.mjs): it sits next to edimus.exe. */
const packaged = isSea();
const here = packaged ? dirname(process.execPath) : dirname(fileURLToPath(import.meta.url));
const appExe = process.platform === 'win32' ? 'edimus.exe' : 'edimus';
const defaultExe = packaged ? join(here, appExe) : join(here, '..', 'release', 'edimus', appExe);
const configDir = join(homedir(), '.edimus');
const configFile = join(configDir, `mcp-${process.pid}.json`);
const token = randomBytes(24).toString('hex');
const log = (...args) => console.error('[edimus-mcp]', ...args);

// ---------------------------------------------------------------------------------------
// bridge to the app instances

/** @type {Map<string, { ws: import('ws').WebSocket, title: string, pid: number, connectedAt: number }>} */
const instances = new Map();
/** @type {Map<number, { resolve: (v: unknown) => void, reject: (e: Error) => void, timer: NodeJS.Timeout }>} */
const pending = new Map();
let selected = null;
let nextId = 1;

/** Set once this server has written its config: only then it removes it on exit. */
let configWritten = false;

/** Removes the config files of servers that are no longer running (killed without cleanup). */
function removeStaleConfigs() {
  let names = [];
  try {
    names = readdirSync(configDir);
  } catch {
    return;
  }
  for (const name of names) {
    const pid = Number(/^mcp-(\d+)\.json$/.exec(name)?.[1]);
    if (name !== 'mcp.json' && !pid) continue;
    let alive = false;
    try {
      // signal 0 only checks that the process exists
      alive = !!pid && process.kill(pid, 0);
    } catch (err) {
      alive = err.code === 'EPERM';
    }
    if (!alive) rmSync(join(configDir, name), { force: true });
  }
}

// the preferred port (fixed, so the web version can be told once) when free, otherwise any free
// port: every server opens its own bridge
listen(PORT);
function listen(port) {
  const server = new WebSocketServer({ host: '127.0.0.1', port });
  server.on('listening', () => {
    const actual = server.address().port;
    removeStaleConfigs();
    mkdirSync(configDir, { recursive: true });
    writeFileSync(configFile, JSON.stringify({ port: actual, token, pid: process.pid }, null, 2));
    configWritten = true;
    log(`listening on 127.0.0.1:${actual}, config in ${configFile}`);
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && port !== 0) listen(0);
    else log('bridge error:', err.message);
  });
  server.on('connection', onConnection);
  return server;
}

function onConnection(ws, request) {
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (url.searchParams.get('token') !== token) {
    ws.close(4001, 'invalid token');
    return;
  }
  let instanceId = null;
  ws.on('message', (raw) => {
    let message;
    try {
      message = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (message.type === 'hello') {
      instanceId = String(message.instanceId);
      instances.set(instanceId, { ws, title: message.title ?? '', pid: message.pid ?? 0, connectedAt: Date.now() });
      if (!selected || !instances.has(selected)) selected = instanceId;
      log(`instance connected: ${instanceId} (${message.title})`);
    } else if (message.type === 'title' && instanceId && instances.has(instanceId)) {
      instances.get(instanceId).title = message.title ?? '';
    } else if (message.type === 'response') {
      const call = pending.get(message.id);
      if (!call) return;
      pending.delete(message.id);
      clearTimeout(call.timer);
      if (message.error) call.reject(new Error(message.error));
      else call.resolve(message.result);
    }
  });
  ws.on('close', () => {
    if (!instanceId) return;
    instances.delete(instanceId);
    if (selected === instanceId) selected = [...instances.keys()].pop() ?? null;
    log(`instance disconnected: ${instanceId}`);
  });
}

function cleanup() {
  if (!configWritten) return;
  try {
    rmSync(configFile, { force: true });
  } catch {
    // ignore
  }
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
// the client closing stdio ends the server (a config left by a hard kill is harmless: the app
// fails to connect to it, and the next server to start removes it)
process.stdin.on('close', () => process.exit(0));

function target(instance) {
  const id = instance ?? selected;
  if (!id || !instances.has(id)) {
    const list = [...instances.entries()].map(([key, i]) => `${key} (${i.title})`).join(', ');
    throw new Error(
      instances.size
        ? `Instance ${id} not found. Connected instances: ${list}`
        : 'No edimus instance is connected: start edimus (tool launch_edimus) and wait a few seconds for it to connect.',
    );
  }
  return instances.get(id);
}

/** Calls a method of the app and waits for its answer. */
function call(method, params = {}, instance, timeout = CALL_TIMEOUT) {
  const { ws } = target(instance);
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`edimus did not answer ${method} within ${timeout / 1000} s`));
    }, timeout);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ type: 'request', id, method, params }));
  });
}

// ---------------------------------------------------------------------------------------
// MCP server

const server = new McpServer(
  { name: 'edimus', version: '1.22.10' },
  {
    instructions:
      'edimus is a non-destructive audio montage editor running on this PC. Read the resource ' +
      'edimus://guide (or call get_guide) before editing: times are seconds on the timeline, volumes are dB, ' +
      'every edit is undoable. Start from get_state to learn the ids of tracks, clips and sources.',
  },
);

const text = (value) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 1) }] });
const failure = (err) => ({ content: [{ type: 'text', text: `Error: ${err.message ?? err}` }], isError: true });

const instanceParam = { instance: z.string().optional().describe('Instance id (see list_instances); default: the selected one') };

/** Registers a tool executed by the app; `timeout` (ms) for the ones that take long (downloads). */
function appTool(name, title, description, input, annotations = {}, timeout = CALL_TIMEOUT) {
  server.registerTool(
    name,
    { title, description, inputSchema: { ...input, ...instanceParam }, annotations },
    async (args) => {
      try {
        const { instance, ...params } = args ?? {};
        const result = await call(name, params, instance, timeout);
        if (result && typeof result === 'object' && result.image) {
          return {
            content: [
              { type: 'image', data: result.image, mimeType: 'image/png' },
              ...(result.text ? [{ type: 'text', text: result.text }] : []),
            ],
          };
        }
        return text(result);
      } catch (err) {
        return failure(err);
      }
    },
  );
}

server.registerResource(
  'guide',
  'edimus://guide',
  { title: 'edimus guide', description: 'Data model, units and workflow of edimus', mimeType: 'text/markdown' },
  async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: GUIDE }] }),
);

server.registerTool(
  'get_guide',
  { title: 'Guide', description: 'How edimus works: data model, units, typical workflows. Read it first.', annotations: { readOnlyHint: true } },
  async () => text(GUIDE),
);

// --- instances ---------------------------------------------------------------------------
server.registerTool(
  'list_instances',
  {
    title: 'List instances',
    description: 'Running edimus windows connected to this server (each one holds one montage), and which one is selected.',
    annotations: { readOnlyHint: true },
  },
  async () =>
    text({
      selected,
      instances: [...instances.entries()].map(([id, i]) => ({ id, title: i.title, pid: i.pid })),
    }),
);

server.registerTool(
  'select_instance',
  {
    title: 'Select instance',
    description: 'Chooses the edimus window that the other tools act on.',
    inputSchema: { instance: z.string().describe('Instance id from list_instances') },
  },
  async ({ instance }) => {
    try {
      target(instance);
      selected = instance;
      return text(`Selected ${instance} (${instances.get(instance).title})`);
    } catch (err) {
      return failure(err);
    }
  },
);

server.registerTool(
  'launch_edimus',
  {
    title: 'Launch edimus',
    description:
      'Starts a new edimus window (optionally opening files) and waits until it connects. ' +
      'Uses EDIMUS_EXE, or edimus.exe next to this server (the portable build when run from the sources).',
    inputSchema: { files: z.array(z.string()).optional().describe('Audio files or a .edimus montage to open') },
  },
  async ({ files }) => {
    const exe = process.env.EDIMUS_EXE ?? defaultExe;
    if (!existsSync(exe)) return failure(new Error(`edimus executable not found: ${exe} (set EDIMUS_EXE)`));
    const before = new Set(instances.keys());
    const args = (files ?? []).map((f) => `--edimus-open=${f}`);
    spawn(exe, args, { cwd: dirname(exe), detached: true, stdio: 'ignore' }).unref();
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const fresh = [...instances.keys()].find((id) => !before.has(id));
      if (fresh) {
        selected = fresh;
        return text(`edimus started and connected as ${fresh}`);
      }
    }
    return failure(new Error('edimus started but did not connect within 30 s'));
  },
);

// --- observe -----------------------------------------------------------------------------
appTool(
  'get_state',
  'Montage state',
  'The montage: file, audible span (mix without leading/trailing silence), tracks (mute/solo, volume envelope), clips (timeline start/end, source offset, speed, pitch, BPM), ' +
    'sources (file, format, length, tempo), playhead, selection, master channel (volume and effects of the whole mix); MIDI tracks with kind midi and their instrument, MIDI clips with bpm, meter, bars and number of notes. ' +
    'Ids returned here are used by all the other tools.',
  {},
  { readOnlyHint: true },
);

// --- project -------------------------------------------------------------------------------
appTool(
  'new_montage',
  'New montage',
  'Clears the window to a new, empty montage. Fails when there are unsaved changes, unless discard is true.',
  { discard: z.boolean().optional().describe('Discard unsaved changes') },
  { destructiveHint: true },
);
appTool(
  'open',
  'Open files',
  'Opens files: a .edimus montage or .edimuspack bundle replaces the current one (fails with unsaved changes unless discard is true); ' +
    'audio files are added as new tracks (or to trackId from start); an audio file of a missing source (same content, or same name) relinks it instead.',
  {
    paths: z.array(z.string()).min(1).describe('Absolute paths'),
    trackId: z.string().optional().describe('Add the audio files to this track, one after the other'),
    start: z.number().min(0).optional().describe('Timeline time (s) of the first added file, with trackId'),
    discard: z.boolean().optional(),
  },
);
appTool(
  'import_link',
  'Import from a link',
  'Downloads the audio of a web video (YouTube and the other sites of yt-dlp) to a new file and adds it as a new track (or to trackId from start). ' +
    'The audio is kept as it is in the video: the file gets the extension of its format (m4a or opus). Desktop app on Windows only; ' +
    'yt-dlp must have been installed by the user from the window (Open > From a link). Only for content the user may download.',
  {
    url: z.string().url().describe('Link of the video'),
    path: z.string().describe('Absolute path of the new file; the extension is set by the format downloaded'),
    trackId: z.string().optional().describe('Add the audio to this track'),
    start: z.number().min(0).optional().describe('Timeline time (s) of the audio, with trackId'),
    overwrite: z.boolean().optional(),
  },
  {},
  15 * 60_000,
);
appTool(
  'save',
  'Save montage',
  'Saves the montage (.edimus, or .edimuspack for a bundle with copies of the audio files). Without path saves over its file (fails for a never saved montage). ' +
    'A different existing file is overwritten only with overwrite true.',
  { path: z.string().optional(), overwrite: z.boolean().optional() },
);
appTool(
  'export',
  'Export mixdown',
  'Renders the mix of the audible tracks to one audio file. Formats: wav, flac, mp3, ogg, opus, m4a (web version: wav, mp3, ogg). ' +
    'Existing files are overwritten only with overwrite true.',
  {
    path: z.string().describe('Output file; the extension is added if missing'),
    format: z.enum(['wav', 'flac', 'mp3', 'ogg', 'opus', 'm4a']),
    channels: z.union([z.literal(1), z.literal(2)]).optional(),
    sampleRate: z.number().int().optional().describe('Hz (default: highest among the sources; opus is always 48000)'),
    bitDepth: z.union([z.literal(16), z.literal(24), z.literal(32)]).optional().describe('wav/flac'),
    bitrate: z.number().int().optional().describe('kbps, mp3/opus/m4a'),
    quality: z.number().min(0).max(10).optional().describe('ogg vorbis 0–10'),
    normalize: z.boolean().optional().describe('Peak at -1 dBFS'),
    trailingSilence: z.number().min(0).optional().describe('Seconds of silence appended after the end of the montage'),
    route: z.string().optional().describe('trackId of a sequence (see set_route): the whole piece along it; default the montage as it is'),
    overwrite: z.boolean().optional(),
  },
);

// --- transport and history -------------------------------------------------------------------
appTool(
  'play',
  'Play',
  'Plays the montage from `from` (default: playhead), stopping at `to` if given. `mode` sets how it is played, also from then on: ' +
    '"normal", "loop" (the selected range over and over; with no range, the clip open in the note editor, else the span of the selected clips) or the trackId of a sequence, whose route is followed (see set_route); get_state tells it as playMode.',
  {
    from: z.number().min(0).optional().describe('Timeline seconds, also along a sequence'),
    to: z.number().min(0).optional().describe('Not along a sequence'),
    mode: z.string().optional().describe('normal, loop or the trackId of a sequence'),
    pass: z.number().int().min(1).optional().describe('Along a sequence: the pass to start in (default: the one of the playhead)'),
    countIn: z.boolean().optional().describe('A bar of metronome first, in the tempo there (default: false)'),
  },
);
appTool('stop', 'Stop', 'Stops the playback (playhead stays where it is).', {});
appTool('seek', 'Move playhead', 'Moves the playhead to a timeline time.', { time: z.number().min(0) });
appTool(
  'set_markers',
  'Set markers',
  'Replaces the markers of the timeline (named points the user sets on the ruler to find passages again; empty list = none). ' +
    'get_state lists them. Allowed also on a locked montage.',
  { markers: z.array(z.object({ name: z.string(), time: z.number().min(0).describe('Timeline seconds') })) },
);
appTool(
  'select',
  'Select',
  'Sets the selection shown in the window: clips (empty or omitted = none) and time range [from, to) (omitted = none). ' +
    'The user then acts on it with the toolbar (delete, split, crossfade, drag together).',
  { clipIds: z.array(z.string()).optional(), from: z.number().min(0).optional(), to: z.number().min(0).optional() },
);
appTool('undo', 'Undo', 'Undoes the last edit (also edits made by hand).', {});
appTool('redo', 'Redo', 'Redoes the last undone edit.', {});

// --- clips and tracks ------------------------------------------------------------------------
appTool(
  'move_clip',
  'Move clip',
  'Moves a clip in time and/or to another track (trackId), or to a new track (newTrack true). A clip of a group (group in get_state) ' +
    'moves with its whole group, keeping the spacing: by the change of start and of track of this clip; every clip must land on an existing ' +
    'track of its kind (no newTrack). movedWithGroup lists the other clips moved.',
  {
    clipId: z.string(),
    start: z.number().min(0).optional().describe('New timeline start (s)'),
    trackId: z.string().optional(),
    newTrack: z.boolean().optional(),
  },
);
appTool(
  'duplicate_clips',
  'Duplicate clips',
  'Copies clips (audio or MIDI, also from several tracks) and pastes the copies as new clips, keeping their spacing and their rows of tracks: ' +
    'the earliest copy starts at `start` (default: right after the end of the copied clips), its topmost row on trackId (default: the topmost track of the clips). ' +
    'count > 1 repeats them one after the other (e.g. a bar of drums or a chorus). A clip whose row has no track of its kind goes on a new track. ' +
    'A clip of a group is copied with its whole group, and every copy is a new group. Returns the new clips.',
  {
    clipIds: z.array(z.string()).min(1),
    start: z.number().min(0).optional().describe('Timeline start (s) of the earliest copy'),
    trackId: z.string().optional(),
    count: z.number().int().min(1).max(100).optional(),
  },
);
appTool(
  'trim_clip',
  'Trim clip',
  'Moves the start and/or end edge of a clip (timeline seconds); the other edge stays. The audio cannot extend beyond its source.',
  { clipId: z.string(), start: z.number().min(0).optional(), end: z.number().min(0).optional() },
);
appTool(
  'split',
  'Split',
  'Splits the clips crossing `time` in two (only clipIds if given). Returns the new clips.',
  { time: z.number().min(0), clipIds: z.array(z.string()).optional() },
);
appTool(
  'lock_clip',
  'Lock clip',
  'Locks a clip against accidental edits (locked true, default) or unlocks it (false). A locked clip keeps its track, place, ' +
    'length and timing: edits that would move, trim, split, retime or remove it (also delete_range, crop, align_tempo, delete_track) fail; ' +
    'its envelope and the track effects stay editable. Allowed also on a locked montage.',
  { clipId: z.string(), locked: z.boolean().optional() },
);
appTool(
  'mute_clip',
  'Mute clip',
  'Mutes an audio or MIDI clip (muted true, default) or unmutes it (false): it stays in place but is not heard, in playback and ' +
    'in the export (muted: true in get_state). Sections of the structure do not play. Like the mute of a track, allowed also on a locked montage.',
  { clipId: z.string(), muted: z.boolean().optional() },
);
appTool(
  'group_clips',
  'Group clips',
  'Makes one group of clips (audio and MIDI, also on different tracks; not sections): from then on the user selects, drags, copies and ' +
    'duplicates them as one (move_clip and duplicate_clips too). Clips already in groups merge them into the new one. Trim, split, envelope, ' +
    'fades, timing and notes stay of each clip; a split at a time makes two groups (before and after). Returns the group id and its clips.',
  { clipIds: z.array(z.string()).min(2) },
);
appTool(
  'ungroup_clips',
  'Ungroup clips',
  'Undoes the groups of these clips: all the clips of those groups become plain clips again. Returns them.',
  { clipIds: z.array(z.string()).min(1) },
);
appTool(
  'choose_take',
  'Choose take',
  'Makes a take (a clip with take in get_state: one of the recordings of the same passage of a track) the one that plays; ' +
    'the other takes of its group go silent. Returns the takes of the group. The user names takes by number ("take 3").',
  { clipId: z.string() },
);
appTool('delete_clip', 'Delete clip', 'Removes a clip; its track stays, also when emptied (delete_track removes it).', { clipId: z.string() }, { destructiveHint: true });
appTool(
  'delete_range',
  'Delete range',
  'Removes [from, to) from every track and moves what follows back to close the gap (envelopes too).',
  { from: z.number().min(0), to: z.number().min(0) },
  { destructiveHint: true },
);
appTool(
  'crop',
  'Crop',
  'Keeps only [from, to) of every track, moved to the start of the timeline.',
  { from: z.number().min(0), to: z.number().min(0) },
  { destructiveHint: true },
);
appTool('set_track', 'Track properties', 'Renames, mutes or solos a track (mute and solo exclude each other: switching one on switches the other off), sets the volume (dB) and the pan of the whole track, the audio input it records from, or for a MIDI track the kit that plays it (the notes stay) and its sound (attack, release, dynamics). ' +
  'trackId "master": the master channel, the sum of all the tracks (only volumeDb).', {
  trackId: z.string().describe('Track id, or "master" for the master channel'),
  name: z.string().optional(),
  muted: z.boolean().optional(),
  solo: z.boolean().optional(),
  volumeDb: z.number().max(6).optional().describe('Volume of the whole track in dB (0 = unchanged, max +6)'),
  pan: z.number().min(-100).max(100).optional().describe('Stereo position: -100 left, 0 centre, 100 right'),
  input: z
    .object({
      device: z.string().describe('Input device, by name (or part of it) or id, from list_inputs'),
      channels: z.array(z.number().int().min(1)).min(1).max(2).optional().describe('Channels of the device, from 1: one (mono take) or two (stereo take); default the first two'),
    })
    .nullable()
    .optional()
    .describe('Audio input the track records from; null = the input chosen in the Settings'),
  kit: z.string().optional().describe('MIDI tracks: kit id, of the same kind of instrument (list_instruments), e.g. sneakybass instead of meatbass; installed kits only (install_kit downloads one)'),
  attack: z.number().min(-100).max(100).optional().describe('Pitched MIDI tracks: below 0 the notes fade in (softer; -25 about 25 ms, -50 100 ms, -100 400 ms), above 0 their beginning stands out (+100 = +9 dB for 80 ms); 0 as in the kit'),
  release: z.number().min(0.02).max(3).nullable().optional().describe('Pitched MIDI tracks: fade of a note when it ends, in seconds; null = the one of the kit'),
  dynamics: z.number().min(0).max(200).optional().describe('MIDI tracks: how much the velocities count, in percent: 0 all the same, 100 as written, 200 twice as far from the middle one (80)'),
});
appTool(
  'transform_track',
  'Transform into another instrument',
  'Makes a MIDI track play another kind of instrument, adapting its notes: the whole part moves by octaves into the range of the kit (the key stays), the notes still outside are moved ' +
    'by octaves one by one, an instrument playing one note at a time keeps only the highest voice of the chords (the lowest for a bass) and loses the pedal. Effects, volume and pan stay: ' +
    'check the equalizer. Not from or to the drums; for another kit of the same instrument use set_track. One undo step. Returns the track and in transformed what was done ' +
    '(copy, octaves, notes, folded: moved one by one, dropped: left out). A mechanical adaptation: rewrite phrasing with set_pattern.',
  {
    trackId: z.string(),
    kit: z.string().describe('Id of an installed kit of another instrument (list_instruments), e.g. vcsl-tenor'),
    octaves: z.number().int().min(-5).max(5).optional().describe('Octaves the part moves by; default the smallest move that suits the range'),
    copy: z.boolean().optional().describe('true: on a new track under it, the original stays; false: the track itself. Default: a copy only when notes would be left out'),
  },
);
appTool('list_inputs', 'List audio inputs', 'Audio input devices of the PC (id and name), for the input of set_track.', {}, { readOnlyHint: true });
appTool(
  'set_effects',
  'Set track effects',
  'Replaces the effect chain of a track (applied in order to the sum of its clips, before the track volume; empty list = no effects). ' +
    'trackId "master": the chain of the master channel, applied to the mix of all the tracks before the master volume (e.g. a gentle compressor and a limiter at the end). ' +
    'Types: eq, peq (parametric equalizer, 6 bands), compressor, echo, reverb, saturation; parameter ids, units and ranges from list_effects (missing parameters keep ' +
    'their current value when the effect stays in the same position with the same type, otherwise their default). ' +
    'bypass: true keeps the effect but lets the audio through unchanged. The export keeps the tails of echoes and reverbs.',
  {
    trackId: z.string().describe('Track id, or "master" for the master channel'),
    effects: z.array(
      z.object({
        type: z.enum(['eq', 'peq', 'compressor', 'echo', 'reverb', 'saturation']),
        bypass: z.boolean().optional(),
        params: z.record(z.string(), z.union([z.number(), z.string()])).optional().describe('Values by parameter id, in the units of list_effects'),
      }),
    ),
  },
);
appTool('list_effects', 'List effects', 'Effect types with their parameters (id, unit, range, default) and presets, for set_effects.', {}, { readOnlyHint: true });
appTool(
  'set_track_group',
  'Set track group',
  'Makes a group of tracks (e.g. a horn section), or changes one with groupId: its tracks are shown together, can be closed into one row, and have a mute, a solo ' +
    'and a volume in common, on top of the ones of each track (a track is heard when neither it nor its group is muted; volumes add up in dB). trackIds is the whole list ' +
    'of its tracks: a track in another group leaves it, one left out goes right under the group. Not the structure nor the sequences; no groups in groups. ' +
    'Not to be confused with group_clips (clips moved as one). One undo step (closed is not an edit). Returns the group.',
  {
    groupId: z.string().optional().describe('Group to change (trackGroups in get_state); none = a new one'),
    name: z.string().optional().describe('Needed for a new group'),
    trackIds: z.array(z.string()).min(1).optional().describe('All the tracks of the group; needed for a new one'),
    muted: z.boolean().optional(),
    solo: z.boolean().optional(),
    volumeDb: z.number().max(6).optional().describe('Volume of the group in dB, added to the one of each track (0 = unchanged, max +6)'),
    closed: z.boolean().optional().describe('Shown as one row with the clips of its tracks over one another'),
  },
);
appTool(
  'ungroup_tracks',
  'Ungroup tracks',
  'Undoes a group of tracks: the tracks stay where they are and take its mute, solo and volume, so the mix sounds the same. Returns them.',
  { groupId: z.string() },
);
appTool('move_track', 'Reorder the tracks', 'Moves a track to another place of the list (only how they are shown: the sound does not change, unless it enters or leaves a group). ' +
  'In the middle of a group of tracks it enters it; away from its own group it leaves it.', {
  trackId: z.string(),
  index: z.number().int().min(0).describe('New place, 0 = the first track'),
});
appTool('delete_track', 'Delete track', 'Removes a track with its clips.', { trackId: z.string() }, { destructiveHint: true });

// --- MIDI tracks and virtual instruments ----------------------------------------------------------
appTool(
  'list_instruments',
  'List instruments',
  'Virtual instruments of the MIDI tracks: the drum kits with their pieces (short name used in the grid and events, General MIDI note, ' +
    'other notes playing the same piece, choke groups); the basses, electric and double bass, with their range of notes (sounding pitch, C4 = 60; they play one note at a time); the pianos, polyphonic and with a sustain pedal, with their range; the trumpet, the trombone and the tenor sax, one note at a time, with their range; ' +
    'the symbols of the grids and the resolutions allowed. Each kit has its version and origin (shipped with the app or user: downloaded or added). ' +
    'catalog: true also reads from the network the catalog of edimus and lists the kits that can be downloaded with install_kit (not installed, or newer than the installed one); only when the user asks for more kits.',
  { catalog: z.boolean().optional().describe('Also list the downloadable kits of the catalog (reads the network)') },
  { readOnlyHint: true, openWorldHint: true },
);
appTool(
  'install_kit',
  'Download an instrument kit',
  'Downloads a kit from the catalog of edimus (list_instruments with catalog: true) and installs it among the user kits: a track whose kit was ' +
    'missing (get_state kitMissing) then plays its own kit, and add_midi_track / set_track accept it. Downloads several MB from the network: ' +
    'use it only when the user asks or agrees.',
  { kit: z.string().describe('Kit id from the catalog, e.g. growly, sneakybass, rhodes, organ, iowa') },
  { openWorldHint: true },
  // a slow connection: several MB
  10 * 60_000,
);
appTool(
  'add_midi_track',
  'Add MIDI track',
  'Adds an empty MIDI track at the bottom, played by a virtual instrument: drums, bass, piano, trumpet, trombone or sax (kits from list_instruments). ' +
    'Then create its clips with set_midi_clip and write the notes with set_pattern.',
  {
    instrument: z.enum(['drums', 'bass', 'piano', 'trumpet', 'trombone', 'sax']).optional().describe('Default drums'),
    name: z.string().optional().describe('Default: Drums / Bass / Piano / Trumpet / Trombone / Sax, in the language of the app'),
    kit: z.string().optional().describe('Kit id of the instrument; default the first of list_instruments (virtuosity; double basses: meatbass, sneakybass; electric basses: growly, swagbass, pastabass, fretless, fretless-soft; steinway: grand piano; keyboards, instrument piano: rhodes, wurlitzer, pianet, cp80, dx7 electric pianos, organ, organ-perc, organ-rock, synth-strings, synth-strings-2, synth-brass, synth-choir; vsco: open trumpet without vibrato; iowa: warm trumpet with vibrato; olds: tenor trombone; vcsl-tenor: tenor sax without vibrato). Only the defaults ship with the app: the others are installed with install_kit'),
  },
);
appTool(
  'set_midi_clip',
  'Create or change a MIDI clip',
  'With trackId (a MIDI track) creates an empty MIDI clip: by default right after the last clip of the track, with its tempo and meter ' +
    '(else 120 BPM, 4/4), 4 bars. With clipId changes a MIDI clip: start (moves it), bpm (the notes follow, they are in beats), ' +
    'beatsPerBar and beatUnit (the meter: 6/8 is beatsPerBar 6, beatUnit 8; the notes keep their beats), bars (fewer bars drop the notes after the end), swing and humanize (0 = off). A clip locked by the user keeps start, tempo, meter and bars. ' +
    'Moving, splitting, deleting and locking work with move_clip, split, delete_clip, lock_clip as for audio clips (cuts always on bar lines).',
  {
    clipId: z.string().optional().describe('Clip to change'),
    trackId: z.string().optional().describe('MIDI track to create the clip on'),
    start: z.number().min(0).optional().describe('Timeline seconds: the first downbeat of the clip'),
    bpm: z.number().min(20).max(400).optional(),
    beatsPerBar: z.number().int().min(1).max(16).optional().describe('Meter: beats per bar, default 4'),
    beatUnit: z.union([z.literal(4), z.literal(8)]).optional().describe('Note of the beat: 4 (x/4, default) or 8 (x/8: the beat is an eighth, bpm counts eighths, grid resolutions 8, 16, 24, 32, 48)'),
    bars: z.number().int().min(1).max(2000).optional(),
    swing: z.number().min(0).max(1).optional().describe('Delays the off-beat sixteenths (2nd and 4th of each quarter): 0 straight, 1 triplet position (eighth-note shuffle: write it with resolution 12)'),
    humanize: z.number().min(0).max(1).optional().describe('Small deterministic variations of timing (up to ±30 ms) and velocity (±12) at 1'),
  },
);
appTool(
  'get_chart',
  'Read the structure of the piece',
  'The structure track: sections (intro, A, B…) with their chords and remarks, written by the user or with set_chart; it does not play. ' +
    'For each section its place, tempo and meter, the text and every chord with bar and beat (from 1, inside the section), length in beats and timeline seconds. ' +
    'Read it before composing bass, drums or anything on the harmony of the piece.',
  {},
  { readOnlyHint: true },
);
appTool(
  'set_chart',
  'Write the structure of the piece',
  'Creates or changes sections of the structure track (made when missing, one per montage), as one undo step. With clipId changes a section ' +
    '(only what is given), without adds one: by default right after the last section, on its grid; the first one takes the grid of the earliest clip with a known tempo. ' +
    'text: bars separated by |, % repeats the bar before, the chords of a bar share it evenly (6/8: "Dm7 G7" = 3+3 eighths), for other divisions one chord or / (hold) for every beat ' +
    '("Dm7 / / G7" in 4/4), "quoted text" is a remark on its bar, N.C. no chord. The text sets the number of bars. ' +
    'Example: Bm9 | % | A13 "build" | % | Dm7 G7 | F#7(b13). Returns the sections written. Delete, move, split and duplicate them with delete_clip, move_clip, split, duplicate_clips.',
  {
    sections: z
      .array(
        z.object({
          clipId: z.string().optional().describe('Section to change; without it a new one'),
          name: z.string().optional().describe('Like Intro, A, Bridge'),
          text: z.string().optional().describe('The chords (see above), replacing the ones there'),
          key: z.string().optional().describe('Key of the section when it is not the one of the piece, in concert pitch, like Bb, F# or Gm (used by the lead sheet); "" removes it'),
          bars: z.number().int().min(1).max(2000).optional().describe('Length of a section without text (default 4)'),
          start: z
            .number()
            .min(0)
            .optional()
            .describe('Timeline seconds. A new section goes on the nearest bar line of the grid it follows, exactly there when bpm is given too'),
          gridFrom: z.string().optional().describe('Clip (audio, MIDI or section) to copy tempo, meter and bar lines from, variable tempo included'),
          bpm: z.number().min(20).max(400).optional().describe('Steady tempo of its own (in x/8 it counts eighths)'),
          beatsPerBar: z.number().int().min(1).max(16).optional(),
          beatUnit: z.union([z.literal(4), z.literal(8)]).optional().describe('6/8 is beatsPerBar 6, beatUnit 8'),
        }),
      )
      .describe('In time order'),
    replace: z.boolean().optional().describe('true: the sections there are removed first (the whole structure written anew)'),
  },
);
appTool(
  'set_route',
  'Write a sequence',
  'Creates (without trackId) or changes a sequence: a track telling in which order the sections of the structure are played, so every part is written once ' +
    'and repeated as the piece wants. `route` is text: names of the sections or their first letters when they tell them apart, also with no spaces, e.g. ' +
    '"AAPB | AAPBC | AAPB" with sections A, A, Ponte, B, C. A repeated name takes its sections in time order (A2 is the second A, #3 the third section of all); ' +
    '| starts a pass over. What comes before the first section (a count-in) plays once at the beginning. Returns passes, length and the place of every step. ' +
    'Listen with play {mode: trackId}, export with export {route: trackId}. A montage may have more than one.',
  {
    trackId: z.string().optional().describe('Sequence to change; without it a new one'),
    route: z.string().optional().describe('The route (see above); a new one without it plays every section once'),
    name: z.string().optional(),
  },
);
appTool(
  'unroll_route',
  'Unroll a sequence',
  'Lays a sequence out in the montage for good, in one undoable step: every pass becomes its own copy of the clips and of the sections, ' +
    'in a straight line (MIDI clips and sections cut at the nearest bar line), what the route never plays is dropped, the markers go to their ' +
    'first pass and every sequence of the montage is removed (on a straight line they would make no sense). The montage is then played as it is. Needed before recording ' +
    'a take over the whole piece: no recording while a sequence is followed.',
  { trackId: z.string().describe('The sequence to unroll') },
  { destructiveHint: true },
);
const leadSheetFields = {
  composer: z.string().optional().describe('Written at the top right; "" removes it'),
  style: z.string().optional().describe('Like Medium Swing, at the top left; "" removes it'),
  key: z.string().optional().describe('Key in concert pitch, like Bb, F# or Gm, for the sections without one of their own (set_chart key); "" goes back to the one worked out from the chords'),
  routeTrackId: z.string().optional().describe('Sequence giving the form (see set_route); "" for the sections in time order'),
};
const leadSheets = z
  .array(
    z.object({
      trackId: z.string().optional().describe('MIDI track of the player; without it, or "", chords only'),
      part: z.enum(['piano', 'C', 'Bb', 'Eb', 'bass', 'drums', 'slashes']).optional().describe('Default the one of the instrument of the track; piano (two staves) only for a piano track; drums (the hits) and slashes (form and chords only) only for drums'),
    }),
  )
  .min(1)
  .optional()
  .describe('One lead sheet for each track wanted; default the ones chosen in the montage, else the one of the first trumpet, sax or trombone');
appTool(
  'get_leadsheet',
  'Read the lead sheets',
  'The lead sheets of the piece, one for each track, in the style of the Real Book: sections, chords and remarks of the structure and the notes of a MIDI track, one at a time (all of them for a piano, on two staves, and for the drums), as ABC text in the part of its ' +
    'instrument (sections written once, with repeats, endings, D.C./D.S. and coda taken from the sequence; piano on two staves, C concert pitch for a melody, Bb trumpet, tenor sax and clarinet, Eb alto and baritone sax, bass in ' +
    'bass clef for bass and trombone, drums the hits in drum notation, slashes a drummer with form, chords and rhythm slashes only; the text is already transposed). Returns also the choices in use, the key worked out from the chords and for each one ' +
    'the issues of the transcription, with section, bar and beat (from 1) and seconds: grid (a note moved to the grid), overlap (notes together, only the highest is written; not in the piano part), close (a drum hit too close to another of the same piece, like a flam, left out), outside (a note in no section, ' +
    'left out), chord (a symbol not recognized, written as it is and not transposed). Read it before export_leadsheet. The other fields try choices without saving them.',
  { sheets: leadSheets, ...leadSheetFields },
  { readOnlyHint: true },
);
appTool(
  'export_leadsheet',
  'Export the lead sheets',
  'Writes the lead sheets as PDF files (A4), one for each track, and returns them with the issues of the transcription (see get_leadsheet). The choices given are saved in the montage, as one undo step; ' +
    'the others stay as they are. Existing files are overwritten only with overwrite true. With no choices given allowed also on a locked montage.',
  {
    path: z.string().describe('An existing folder, for files named after the piece, the track and the part, or the .pdf file of the first one (the others go beside it)'),
    sheets: leadSheets,
    ...leadSheetFields,
    overwrite: z.boolean().optional(),
  },
);
appTool(
  'import_midi',
  'Import a MIDI file',
  'Imports the drums (channel 10, all on one drum track) and each bass, piano, trumpet, trombone and sax part (General MIDI programs 33-40, 1-8, 57 or 60, 58 and 65-68, or a track named bass, piano, trumpet, trombone or sax without a ' +
    'program, each on a track of its own) of a Standard MIDI File (.mid) as MIDI clips, on new tracks; trackId takes the first part of its ' +
    'instrument. Bass, piano and horn notes out of the range of the kit move by octaves into it; the sustain pedal (controller 64) of the piano comes with the notes. One clip for each stretch of steady tempo and meter of the file, ' +
    'placed as in the file from `start`; tempo changes in the middle of a bar are ignored (the notes keep their beats). Parts of other ' +
    'instruments are not imported yet. Returns the tracks with their new clip ids.',
  {
    path: z.string().describe('Absolute path of the .mid file'),
    start: z.number().min(0).optional().describe('Timeline seconds of the start of the file; default 0'),
    trackId: z.string().optional().describe('MIDI track for the first part of its instrument; default new tracks'),
  },
);
appTool(
  'export_midi',
  'Export a MIDI file',
  'Writes MIDI clips to a Standard MIDI File (format 1): clipIds, else every clip of trackIds, else of every MIDI track; one track of the file ' +
    'for each MIDI track (drums on channel 10). Time 0 of the file is the start of the earliest clip; tempo and meter change where each clip starts. ' +
    'Swing is written into the timing, humanize is not; the pedal of the piano is controller 64. Allowed also on a locked montage.',
  {
    path: z.string().describe('Output file; .mid is added if missing'),
    clipIds: z.array(z.string()).optional(),
    trackIds: z.array(z.string()).optional(),
    overwrite: z.boolean().optional(),
  },
);
appTool(
  'get_pattern',
  'Read notes (pattern)',
  'The notes of a MIDI clip as a text grid (one row per piece, for a bass, a piano or a horn one row per note from the highest with = holding a note; one character per step, ' +
    'a space between beats, | between bars, blocks of 4 bars, bars numbered from 1), with the notes off the grid listed apart with their exact place; ' +
    'or as a list of events (format events: bar and beat from 1, piece or note name, note, velocity, len in beats). ' +
    'For a piano also its sustain pedal: a last row "pedal" (x pressed or changed, = kept down, . up), in the events a list of presses. ' +
    'Default resolution: the first of 16, 12, 24 holding every note.',
  {
    clipId: z.string(),
    fromBar: z.number().int().min(1).optional().describe('First bar (from 1); default 1'),
    toBar: z.number().int().min(1).optional().describe('Last bar, included; default the last of the clip'),
    resolution: z.union([z.literal(4), z.literal(8), z.literal(12), z.literal(16), z.literal(24), z.literal(32), z.literal(48)]).optional().describe('Steps per whole note: 16 = sixteenths, 12/24 = triplets'),
    format: z.enum(['grid', 'events']).optional(),
  },
  { readOnlyHint: true },
);
appTool(
  'set_pattern',
  'Write notes (pattern)',
  'Writes notes into a MIDI clip, as a grid (pattern, the format of get_pattern: rows "kick: x... ..x. x... .x..", bars split by |, ' +
    'symbols . none, x 96, X accent 120, > soft 64, g ghost 40, o/O open hi-hat on the hh row; lines starting with # are comments, ' +
    'a line "bars N" makes the next rows start at bar N) or as events (bar and beat from 1, e.g. beat 2.5 = the "and" of 2; piece name or MIDI note; vel 1-127). ' +
    'Bass, piano and horns (trumpet, trombone, sax): rows are note names (E1, F#1, Bb1; C4 = 60), = holds the note before one more step ("E1: x=== .... x=.. x..."), a note without = lasts one step; ' +
    'events take note names and len in beats; the bass and the horns play one note at a time (a note stops the one before), the piano plays chords: several rows or events on the same step, each note for its own length. ' +
    'Piano pedal: a row "pedal" in the grid ("pedal: x=== ==== x=== ====": x presses it, or changes it when it is down, = keeps it down, . up) or the list pedal (with events or alone). It is written by itself: ' +
    'without it the pedal already there stays (overwrite lifts it), and a pedal row alone leaves the notes. ' +
    'mode replace (default): each row (or each piece of the events) replaces only its own notes in the bars it covers, the other pieces stay (bass, piano and horns: every note of those bars; add a melody over the chords with merge); ' +
    'overwrite: every note in the bars covered goes away first (events [] with fromBar/toBar clears bars); merge: only adds. ' +
    'repeat copies the pattern that many times one after the other. The clip grows to hold it. Returns the bars written, read back as a grid.',
  {
    clipId: z.string(),
    pattern: z.string().optional().describe('Grid text, one row per line'),
    events: z
      .array(
        z.object({
          bar: z.number().int().min(1),
          beat: z.number().min(1).describe('From 1, decimals for the subdivisions'),
          note: z.union([z.string(), z.number().int().min(0).max(127)]).describe('Piece name (list_instruments), note name (bass, piano, horns: E1, F#2) or MIDI note'),
          vel: z.number().int().min(1).max(127).optional().describe('Default 96'),
          len: z.number().positive().optional().describe('Beats the note is held (bass, piano and horns, default 1; ignored by the drums)'),
          tie: z.boolean().optional().describe('Bass, piano and horns: a note lasting up to the end of the clip goes on in the clip right after it, when that one begins with the same note (no new attack)'),
        }),
      )
      .optional(),
    pedal: z
      .array(
        z.object({
          bar: z.number().int().min(1),
          beat: z.number().min(1).optional().describe('Default 1'),
          len: z.number().positive().optional().describe('Beats the pedal stays down; default a bar. A press starting where another ends is a change of pedal'),
        }),
      )
      .optional()
      .describe('Piano: presses of the sustain pedal, in place of the ones in the bars covered (empty with fromBar/toBar: pedal up in those bars)'),
    fromBar: z.number().int().min(1).optional().describe('Grid: bar where the rows start (default 1). Events: first bar covered (default: the first of the events)'),
    toBar: z.number().int().min(1).optional().describe('Events: last bar covered, included (default: the last of the events)'),
    resolution: z.union([z.literal(4), z.literal(8), z.literal(12), z.literal(16), z.literal(24), z.literal(32), z.literal(48)]).optional().describe('Of the grid, default 16'),
    mode: z.enum(['replace', 'overwrite', 'merge']).optional(),
    repeat: z.number().int().min(1).max(500).optional(),
  },
);
appTool(
  'show_note_editor',
  'Show note editor',
  'Opens a MIDI clip in the note editor under the tracks (one row per piece, the hits on a grid), so the user sees and edits by hand ' +
    'what was written; the timeline shows the clip. Without clipId closes the editor. Only shows: nothing changes in the montage.',
  { clipId: z.string().optional().describe('MIDI clip to show; omit to close the editor') },
  { readOnlyHint: true },
);

// --- volume ----------------------------------------------------------------------------------
const pointSchema = z.object({
  time: z.number().min(0).describe('Timeline seconds'),
  gainDb: z.number().max(6).describe('Volume in dB (0 = unchanged, -100 or less = silence, max +6)'),
  curve: z.number().min(-10).max(10).optional().describe('Bend of the segment to the next point: 0 straight, >0 slow start, <0 fast start'),
});
appTool(
  'set_envelope',
  'Set clip volume envelope',
  'Replaces the volume envelope of a clip (times in timeline seconds; empty list = no envelope, unity gain). ' +
    'The envelope belongs to the clip: it moves, splits, trims and stretches with it.',
  { clipId: z.string(), points: z.array(pointSchema) },
);
appTool(
  'fade',
  'Fade in/out',
  'Adds a fade-in (silence → current level) or fade-out (current level → silence) to a clip: over `length` seconds at its ' +
    'start (in) or end (out), or between two timeline times from/to. The clip is silent before a fade-in and after a ' +
    'fade-out; the rest of its envelope is kept. Shapes: linear, exponential (slow start), logarithmic (fast start), smooth.',
  {
    clipId: z.string(),
    type: z.enum(['in', 'out']),
    length: z.number().positive().optional(),
    from: z.number().min(0).optional(),
    to: z.number().min(0).optional(),
    shape: z.enum(['linear', 'exponential', 'logarithmic', 'smooth']).optional(),
  },
);
appTool(
  'crossfade',
  'Crossfade',
  'Equal-power crossfade where a clip ends over another one starting (any track): fades out the first and fades in ' +
    'the second over their overlap clamped to [from, to] (in the two clip envelopes). With clipIds only those ' +
    'clips are paired and from/to may be omitted (whole overlap). Returns the span used.',
  { clipIds: z.array(z.string()).min(2).optional(), from: z.number().min(0).optional(), to: z.number().min(0).optional() },
);

// --- speed, pitch, tempo ------------------------------------------------------------------------
appTool(
  'set_clip_timing',
  'Speed and pitch',
  'Changes the speed of a clip by factor (rate), by target length (s) or by target BPM, and its pitch (semitones). ' +
    'mode stretch keeps the pitch (Rubber Band); varispeed lets the pitch follow the speed (pitch is then extra).',
  {
    clipId: z.string(),
    rate: z.number().min(0.25).max(4).optional(),
    length: z.number().positive().optional(),
    bpm: z.number().positive().optional(),
    pitch: z.number().min(-24).max(24).optional(),
    mode: z.enum(['stretch', 'varispeed']).optional(),
  },
);
appTool(
  'set_tempo',
  'Set source tempo',
  'Sets by hand a steady tempo for the source of a clip (BPM and time of a downbeat in source seconds; any bar map is dropped), or with reset true goes back to the detected one.',
  {
    clipId: z.string(),
    bpm: z.number().min(20).max(400).optional(),
    firstBeat: z.number().min(0).optional(),
    reset: z.boolean().optional(),
  },
);
appTool(
  'set_bar_map',
  'Bar map',
  'For sources whose tempo is not steady (badly recorded, no click): the bar grid follows a map of pinned bars. ' +
    'action track: follows the beats one by one along the whole source, finds the free passages (no pulse: no grid there), ' +
    'puts the downbeats on the accents (meter 3 or 4 bar by bar, or `meter` fixed; beat tempo near `bpm` if given, as heard in the clip), ' +
    'keeps the bars pinned by hand (each a 1 looked for on the audio within 0.1 s of its time, forced to be a downbeat and moved onto the beat found; ' +
    'pins of two neighbouring bars also set the beat level) and returns the report (rhythm, as analyze_rhythm); ' +
    'pin: puts the start of bar `bar` (number as on the grid, from 1) at timeline second `time`, the bars between it and the pinned ones around stretch evenly; ' +
    'unpin: takes the pin away from bar `bar`; reset: removes all the pins, back to the steady grid the map started from; ' +
    'clearAuto: removes only the pins of the tracking, keeps those set by hand; steady: drops the map leaving a steady tempo equal to its average; ' +
    'save: writes tempo and map to the bar file next to the audio (song.mp3.edimusbars; in the browser the user chooses where); ' +
    'load: reads them back from there (on the desktop such a file is also used by itself when the audio is opened). ' +
    'The map belongs to the source: every clip of the same file follows it.',
  {
    clipId: z.string(),
    action: z.enum(['track', 'pin', 'unpin', 'reset', 'clearAuto', 'steady', 'save', 'load']),
    bar: z.number().int().optional(),
    time: z.number().min(0).optional(),
    meter: z.number().int().min(2).max(12).optional().describe('track: beats per bar for the whole source; default found bar by bar'),
    bpm: z.number().positive().optional().describe('track: tempo of the beat to stay near (e.g. a bpmAlternative)'),
  },
);
appTool(
  'analyze_rhythm',
  'Rhythm analysis',
  'What the bar tracking finds on the source of a clip, without changing the map: regions (free = no pulse, pulsed with bars, ' +
    'BPM range, meters, meterAlternative, downbeatUncertain, confidence), bpmAlternatives (beat twice/half as fast), uncertainBars ' +
    '(numbers as on the grid) and tempoCurve (local tempo every 2 s with the clarity of the pulse, 0-1). Times in timeline seconds, BPM as heard. ' +
    'meter / bpm as in set_bar_map track, to compare readings before applying one.',
  {
    clipId: z.string(),
    meter: z.number().int().min(2).max(12).optional(),
    bpm: z.number().positive().optional(),
  },
  { readOnlyHint: true },
);
appTool(
  'align_tempo',
  'Align tempo',
  'Brings clips to a common tempo: the reference one (target reference), a common one in between (middle, all clips change) ' +
    'or a given bpm (custom); mode stretch/varispeed; alignBars moves the adapted clips so their bars start on the reference bars.',
  {
    referenceClipId: z.string(),
    targetClipIds: z.array(z.string()).min(1),
    target: z.enum(['reference', 'middle', 'custom']).optional(),
    bpm: z.number().positive().optional(),
    mode: z.enum(['stretch', 'varispeed']).optional(),
    alignBars: z.boolean().optional(),
  },
);

// --- analysis --------------------------------------------------------------------------------
appTool(
  'analyze_levels',
  'Levels',
  'Peak and RMS (dB) in consecutive windows: of a clip as heard (speed, pitch and track envelope applied) or of the mix in [from, to).',
  {
    clipId: z.string().optional(),
    from: z.number().min(0).optional(),
    to: z.number().min(0).optional(),
    windows: z.number().int().min(1).max(500).optional().describe('Number of windows (default 40)'),
  },
  { readOnlyHint: true },
);
appTool(
  'find_silence',
  'Find silence',
  'Intervals (timeline seconds) where the clip or the mix stays below thresholdDb for at least minDuration.',
  {
    clipId: z.string().optional(),
    from: z.number().min(0).optional(),
    to: z.number().min(0).optional(),
    thresholdDb: z.number().max(0).optional().describe('Default -45'),
    minDuration: z.number().positive().optional().describe('Seconds, default 0.5'),
  },
  { readOnlyHint: true },
);
appTool(
  'get_beats',
  'Beats',
  'Beat times (timeline seconds) of a clip with a known tempo, in [from, to) (default: the whole clip, at most 400 beats); ' +
    'downbeats carry their bar number (as on the grid), when pinned in the bar map anchor manual/auto, meter when the bar ' +
    'differs from the usual one, uncertain when the tracking doubts it; free lists the passages with no pulse (no beats there).',
  { clipId: z.string(), from: z.number().min(0).optional(), to: z.number().min(0).optional() },
  { readOnlyHint: true },
);
appTool('snapshot', 'Timeline image', 'PNG image of the timeline as currently shown (tracks, waveforms, envelopes, playhead).', {}, { readOnlyHint: true });

// no top-level await: the executable build bundles this file as CommonJS
server.connect(new StdioServerTransport()).then(() => log('MCP server ready'));
