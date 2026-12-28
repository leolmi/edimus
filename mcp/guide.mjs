/** Guide for the AI using the edimus tools (resource edimus://guide). */
export const GUIDE = `# edimus — guide for AI agents

edimus is a **non-destructive multitrack audio montage editor**. The original audio files are
never modified: a *montage* references them and describes how to compose them into one mono or
stereo mix, which is rendered by \`export\`.

## Data model
- **montage** — what one edimus window holds (one montage per window, see list_instances).
  Saved as a \`.edimus\` JSON file, or as a \`.edimuspack\` bundle (zip with copies of the audio
  files, to move or share it); \`dirty\` = unsaved changes (\`upgradedFrom\` = the file had an older format,
  upgraded on opening: it counts as changed until saved, and once saved older edimus versions cannot
  open it, so ask the user before saving it only for that); \`locked\` = the user locked it against
  edits (padlock in the toolbar): reading, playback, seek, select, mute/solo, save and export
  still work, every edit fails until the user unlocks it (ask them, do not work around it).
- **web instances** — edimus also runs in the browser (instances with pid 0). There files have no
  real paths (\`/<id>/<name>\`, from the user's own dialogs or drops): \`open\` works only with
  paths returned by \`get_state\`, and \`save\`/\`export\` to a new path become a download in
  the browser. Export formats there: wav, mp3, ogg.
- **source** — an original audio file (id, path, format, length, detected or manual tempo).
  The tempo may be **variable**: a bar map pins the start of some bars (or of every bar) on the
  audio, for songs recorded without a steady tempo; the grid, \`get_beats\` and the beat snap follow
  it, and \`bpm\` is then the average. The bar tracking also keeps the beats of every bar as played
  (not even), the meter of each bar (mixed meters) and the **free** passages with no pulse (free
  intro, rubato, silence), where there is no grid. It belongs to the source, so every clip of the
  file shares it.
- **marker** — a named point of the timeline (seconds) set by the user on the ruler, to find a
  passage again (\`markers\` in get_state, \`set_markers\` replaces them); seek to its time to
  play from there.
- **track** — a horizontal lane: name, muted, solo, \`volumeDb\` (volume of the whole track), \`pan\`
  (-100 left … 0 centre … 100 right, after the volume), \`effects\`, the audio \`input\` it records
  from (device and channels, set with \`set_track\`; devices from \`list_inputs\`; none = the input of
  the Settings) and clips. Tracks are mixed together; when any track is soloed only soloed tracks are heard.
- **effects** — a chain per track (eq, peq, compressor, echo, reverb, saturation), applied in order to the
  sum of its clips, before the track volume; heard live and in the export (which keeps the tails of
  echoes and reverbs). Each has \`params\` in human units (dB, Hz, %, ms, ratio; the echo time is a
  note division following the tempo of the track's first clip) and may be \`bypass\`ed.
  \`eq\` is the quick equalizer; \`peq\` the parametric one: low cut, low shelf, two bells (\`mid1\`, \`mid2\`, width \`mid1Q\`: higher =
  narrower), high shelf, high cut (slopes "12" or "24" dB/octave as strings) and \`output\`. The cuts are off until \`lowCutOn\` / \`highCutOn\`: "on".
  \`list_effects\` gives ids, ranges, defaults and presets; \`set_effects\` replaces the chain.
- **master** — the master channel (\`master\` in \`get_state\`): the sum of all the tracks goes through
  its effect chain, then its \`volumeDb\`; what is heard and exported. Use trackId \`"master"\` with
  \`set_effects\` (same effects as the tracks; its echoes follow the tempo of the first clip of the montage)
  and \`set_track\` (only \`volumeDb\`). For the whole mix, not for one instrument.
- **clip** — a portion of a source placed on a track:
  - \`start\` / \`end\`: position on the **timeline** (seconds);
  - \`offset\`: where the portion begins inside the source (source seconds);
  - \`rate\`: speed factor (2 = twice as fast, half as long); \`pitch\`: semitones;
    \`mode\`: \`stretch\` (pitch kept, Rubber Band) or \`varispeed\` (pitch follows speed);
  - \`bpm\`: tempo heard in the clip (source BPM × rate, the average one when variable), when known;
  - \`envelope\`: its volume points (fades);
  - \`locked\`: locked by the user (padlock on the clip): it keeps track, place, length and
    timing, and edits that would move, cut or remove it fail (envelope and effects still work);
    \`lock_clip\` locks or unlocks it, but ask the user before unlocking a clip they locked;
  - \`muted\`: muted by the user (loudspeaker on the clip): it stays in place but is not heard in playback
    or export; \`mute_clip\` mutes or unmutes an audio or MIDI clip (allowed also on a locked montage);
  - \`take\` (only on a take): \`{n, group, active}\`. Recording again over a passage of a track makes the
    **takes** of it: overlapping clips of one group, numbered from 1 for good (people say "take 3" to pick one);
    only the \`active\` one plays (mix, export, audible), the others are silent rows under it. \`choose_take\`
    {clipId} makes a take the one that plays; \`delete_clip\` removes one (the highest left plays when the active one
    goes); a group left with one clip becomes a plain clip. \`split\` cuts all the takes of a passage (each part then
    has its own group, so a different take can play in each part: comping); \`move_clip\` moves one take only (to line
    it up; moved away from the others it leaves the group).
  - \`group\` (only on a grouped clip): id of its **group** of clips (audio and MIDI, also on different tracks,
    never sections; chain icon on the clip), handled as one: the user selects, drags, copies and duplicates the
    whole group, so \`move_clip\` on one of them moves all of them (by the change of start and track of that clip,
    onto existing tracks of their kind) and \`duplicate_clips\` copies the whole group (the copy is a new group).
    \`group_clips\` {clipIds} makes a group (existing groups among them merge), \`ungroup_clips\` {clipIds} undoes it.
    Trim, envelope, fades, timing, notes, mute and lock stay of each clip; \`delete_clip\` removes only the clip
    named; \`split\` makes two groups (the parts before and after the cut); a group left with one clip ends.
- **envelope** — volume points of a **clip**, in **dB** (0 dB = unchanged, -100 dB or less =
  silence, max +6 dB), given and returned in timeline seconds. It belongs to the clip: moving,
  splitting, trimming or changing the speed of the clip carries it along. Before the first point
  and after the last one the level stays constant. A segment can be bent (\`curve\`: 0 straight,
  >0 slow start, <0 fast start).

- **track group** (\`trackGroups\` in \`get_state\`, \`group\` on its tracks) — tracks shown together (e.g. a horn
  section), closed into one row or open, with \`muted\`, \`solo\` and \`volumeDb\` in common on top of the ones of
  each track (\`audible\` of a track already counts them). \`set_track_group\` makes one {name, trackIds} or changes it
  {groupId, ...}; \`ungroup_tracks\` {groupId} undoes it, the mix sounds the same. To balance a section as a whole use
  the volume of its group, not the ones of its tracks. Not to be confused with the \`group\` of a clip.

- **MIDI track** (\`kind: "midi"\`) — holds notes instead of audio, played by a virtual
  \`instrument\` (\`{type: "drums" | "bass" | "piano" | "trumpet" | "trombone" | "sax", kit}\`, kits from \`list_instruments\`;
  \`set_track\` {trackId, kit} changes the kit, the notes stay; \`transform_track\` {trackId, kit} passes the part to another kind of
  instrument, adapting octaves and voices: then listen, and rewrite what does not suit it).
  The sound of the track, without touching the notes: \`set_track\` {attack, release, dynamics}. \`attack\` -100..100: negative = the notes
  fade in (a velvet bass around -15..-30, swelling pads or horns -50..-80), positive = the pluck stands out (a more present bass +20..+50);
  \`release\` seconds of the tail (null = the kit's); \`dynamics\` percent of the velocity differences (100 as written; 60-80 evens a part out,
  130 makes it more lively). The drums have only \`dynamics\`. \`get_state\` shows what differs from the kit in \`sound\`.
  A kit not installed (a montage from another PC) stays written in the montage: \`get_state\` marks the track
  \`kitMissing\` and it plays \`playedKit\`, the default kit of its instrument.
  Only the default kit of each instrument ships with the app; the others (e.g. \`growly\`, \`sneakybass\`, \`rhodes\`, \`organ\`, \`iowa\`) are
  downloaded from the catalog of edimus: \`list_instruments\` {catalog: true} lists them, \`install_kit\` {kit} downloads one.
  Both go to the network: use them only when the user asks (or agrees when you propose it, e.g. for a \`kitMissing\` track).
  Volume, pan, effects, mute and solo work as for audio tracks; the export includes it.
- **MIDI clip** (\`kind: "midi"\`, only on MIDI tracks) — \`start\` (timeline seconds, always a
  downbeat), its own steady \`bpm\` and meter (\`beatsPerBar\`, \`beatUnit\` 4 or 8), a whole number
  of \`bars\`, and notes placed in **beats** (so a tempo change carries them along). In x/8 meters
  (\`beatUnit: 8\`: 6/8, 9/8, 12/8, …) the beat is the **eighth**: \`bpm\` counts eighths (6/8 at 60
  dotted quarters = bpm 180), a beat of the grid is an eighth (resolution 16 = two steps per beat,
  24 = three: no resolution 4 or 12), events count beats in eighths; \`swing\` and \`humanize\` (0..1). It moves,
  splits, trims and is deleted like an audio clip, but every cut falls on a bar line. No speed,
  pitch or envelope. Locked: start, tempo, meter and bars stay, the notes remain editable.

- **structure track** (\`kind: "chart"\`, one per montage) — the form of the
  piece: its clips are **sections** (\`name\`, whole \`bars\`, their own tempo, meter and bar lines) with
  chords and remarks. Written, never played: not in the mix, the export, \`duration\` nor \`audible\`.
- **sequence** (\`kind: "route"\`, any number) — a track with no clips: the order the sections of the structure are
  played in (\`route\`, e.g. \`AAPB | AAPBC | AAPB\`), with its passes, length and the place of every step.

## Structure: sections and chords
- \`get_chart\` reads it: the text of each section and every chord with bar, beat, length in beats and
  seconds. Read it before composing on a piece that has one; offer to write it when the user tells you the chords.
- \`set_chart\` {sections: [{name, text}]} writes it, e.g. in 6/8:
  \`Bm9 | % | A13 | % | Dm7 Abdim(b13) | G13 F#7(b13) | Bm9 | %\`. \`|\` separates the bars, \`%\` repeats
  the one before, the chords of a bar share it evenly, \`/\` holds a chord for a beat (then one chord or
  \`/\` per beat), \`"text"\` is a remark, \`N.C.\` no chord. A new section follows the last one on its grid.
- The grid of a section is a **copy** of the one of a clip (\`gridFrom\`), variable tempo included: when the
  tempo or the bar map of that clip changes, or the section is moved along a variable tempo, copy it again
  with \`set_chart\` {sections: [{clipId, gridFrom}]}. Nothing else moves the sections.
- A section in another key than the rest of the piece says it with \`key\` (\`Bb\`, \`F#m\`): the lead sheet writes the new signature there.
- Composing on it: give the MIDI clips the same start, bpm and meter as the sections, so that bar and beat
  of a chord are the ones of the pattern (a section starting later than the clip: add the bars before it).
  Bass: root (or the note after the slash) when the chord changes, chord tones on the strong beats,
  approach note into the next chord; drums: fills at the end of a section, a crash on the first beat of the next;
  piano: the voicings of the chords; trumpet: a melody on their 3rds, 7ths and tensions (see below); trombone and sax: a horn
  section with the trumpet (see below).

## Sequences: a piece written once and played as it goes
- When parts come back, do not duplicate the clips: write every part once, one after the other, with a section of
  the structure for each, then \`set_route\` {route: "AAPB | AAPBC | AAPB"}. Names or first letters of the sections; a
  repeated name takes its sections in time order (two sections A: \`AA\` is the first then the second, \`A2\` the second).
- \`play\` {mode: <trackId>} follows it (\`pass\`: in which pass to start), \`export\` {route: <trackId>} renders the
  whole piece. \`from\`, \`playhead\`, \`duration\`, \`audible\` and the analyses stay in the time of the montage: the length
  of the piece is the \`duration\` of the sequence.
- The jumps cut no tails (cymbals, reverbs). What comes before the first section, a count-in, plays once. Keep
  the clips within their sections: a clip crossing a jump is cut there, notes held included. A part that must
  differ in one pass (a fill, an ending) is a section of its own.
- The sequence followed (or normal) is written by the next \`save\` and followed again when the montage is opened; choosing it
  alone does not make the montage dirty, and loop is not saved.
- No recording while a sequence is followed (a take has one place in the montage, a section plays more than once):
  \`unroll_route\` {trackId} lays the piece out in a straight line first, every pass a copy of its own; every sequence is removed (undoable).

## Lead sheet: the piece on paper for the musicians
- Every player gets a sheet: \`sheets\` [{trackId, part?}], one for each MIDI track, in the part of its instrument unless \`part\` says another.
- \`get_leadsheet\` gives them as in the Real Book, as ABC text: the sections of the structure with chords and remarks, and the notes of
  the track, one at a time (of notes together only the highest is written). A piano has all its notes on two staves (\`piano\`: \`[V:1]\` and \`[V:2]\`,
  divided at C4, \`&\` for notes held under others); a melody played by a piano is \`C\`, one staff. The drums
  have their hits (\`drums\`: \`[V:1]\` the hands, \`[V:2]\` the feet; F kick, c snare, ^c rim, ^g hi-hat, !open! when open, ^f ride, _f bell, ^a crash, A d e toms,
  ^D hi-hat pedal, parentheses for ghost notes, !>! for accents, \`[simile]\` a bar like the one before), or with \`slashes\` form, chords and rhythm slashes only; {} without a track is chords only. A sequence gives the form: every section is written once, with repeats, 1st and 2nd endings, D.C. or D.S., Fine and coda when
  they give the route exactly; equal passes (the solos) are only counted in \`form\`. To get endings call the versions of a section
  A and A2 and write their common bars the same. Without a structure there is no lead sheet.
- Accidentals follow the chord of the bar: a wrong sharp or flat usually means a wrong symbol.
- Check it before exporting: the notes bar by bar, the key (\`guessedKey\` comes from the chords: pass \`key\` when it is
  wrong, or \`set_chart\` {key} for a section in another one) and the \`issues\`. Fix them at the source: \`set_pattern\` for a note off the grid or over
  another, \`set_chart\` for a symbol not recognized or a section missing under the notes. Swung eighths are written
  straight and swing and humanize are not written: they are no mistakes.
- \`export_leadsheet\` {path, sheets} writes the PDFs, one each. Parts: \`C\`, \`Bb\` (trumpet, tenor sax, clarinet), \`Eb\` (alto and baritone sax), \`bass\`
  (bass clef; trombone too), \`piano\` (piano tracks only), \`drums\` and \`slashes\` (drum tracks only). Without \`sheets\`: the ones chosen in the montage, else the first horn. Ask who needs one; composer and style only as the user tells them.

## Drums: composing in words
1. \`list_instruments\` once: piece names (kick, snare, hh, hhopen, ride, crash, tomhi, tomlo, rim, …).
2. \`add_midi_track\`, then \`set_midi_clip\` {trackId, start, bpm, bars}. To play along a song, take
   start and bpm from its clip (\`get_beats\` gives the downbeats) or \`align_tempo\` afterwards with
   the audio clip as reference and alignBars.
3. \`set_pattern\` with a **grid**: one row per piece, one character per step (resolution 16 = four
   steps per beat), a space between beats, \`|\` between bars; bars are numbered from 1.
   \`\`\`
   kick:   x... ..x. x... .x.. | x... ..x. x.x. ....
   snare:  .... X..g .g.. X... | .... X..g .g.. X.gg
   hh:     x>x> x>x> x>x> x>x> | x>x> x>x> x>x> x>o.
   \`\`\`
   Symbols: \`.\` nothing, \`x\` hit (vel 96), \`X\` accent (120), \`>\` soft (64), \`g\` ghost note (40),
   \`o\`/\`O\` open hi-hat on the hh row. Resolution 12 or 24 for triplets / shuffle. A line
   \`bars 9\` makes the following rows start at bar 9; \`fromBar\` does the same for the whole text;
   \`repeat\` copies it several times (write one or two bars of groove, repeat it over the song,
   then overwrite the fills). Modes: \`replace\` (default: each row replaces only its piece in its
   bars), \`overwrite\` (the bars are cleared first), \`merge\` (only adds). The clip grows to hold it.
4. \`get_pattern\` reads it back (format events for exact velocities), \`play\` {from, to} lets the
   user hear the passage; adjust from what they say. \`show_note_editor\` {clipId} opens the clip in the
   note editor under the tracks: the user sees the hits on a grid and can change them by hand. While
   the editor is open the play mode is loop over that clip (or the selected range); closing it brings
   back the mode there was.
- Musical choices: backbeat = snare on 2 and 4; syncopation = kick on the "e"/"a" (2nd/4th
  sixteenth of a beat); ghost notes = \`g\` on the snare between the backbeats; a fill = toms and
  snare in the last beat(s) of a phrase (every 4 or 8 bars), with a crash on the next 1; open
  hi-hat (\`o\`) on an off-beat right before a 1 lifts the groove; ride instead of hh for a chorus;
  swing delays only the 2nd and 4th sixteenth of each beat (sixteenth swing, 0.3-0.6 for a
  funk / hip-hop feel; keep writing them on the straight grid); an eighth-note shuffle is written
  with resolution 12 (\`x.x\` per beat);
  humanize 0.2-0.4 against the mechanical feel. Vary the velocity: accents on the beats, softer off-beats.
- Events (\`set_pattern\` {events: [{bar, beat, note, vel}]}, beat from 1, 2.5 = the "and" of 2)
  are for exact velocities or places off the grid.
- MIDI files: \`import_midi\` {path, start?, trackId?} brings in the drums (channel 10) and the
  bass, piano, trumpet, trombone and sax parts (GM programs 33-40, 1-8, 57 or 60, 58 and 65-68, with the pedal of the piano) of a .mid as clips on new tracks (one clip
  per stretch of steady tempo and meter; other instruments not yet); \`export_midi\`
  {path, clipIds? | trackIds?} writes the MIDI tracks to a .mid for other programs (file time 0 =
  start of the earliest clip).

## Bass: composing in words
0. Kits: \`meatbass\` double bass, warm with a clear attack (default; walking lines, swing), \`growly\` electric
   bass (rock, funk, pop), \`sneakybass\` double bass played very softly, dark and mellow (ballads, quiet jazz);
   \`swagbass\` electric with worn flatwounds, full, the attack grows a lot with the velocity (fusion, modern jazz, smooth jazz),
   \`pastabass\` electric, fingered, soft and even (smooth jazz, ballads), \`fretless\` fretless with three dynamics (singing lines),
   \`fretless-soft\` fretless, simpler and softer (the velocity changes only the volume). All but \`meatbass\` are downloaded from the
   catalog (\`install_kit\`) when not installed. For swing prefer a double bass; for a darker or brighter electric one use the parametric equalizer of the track (\`peq\`).
1. \`add_midi_track\` {instrument: "bass", kit}, then a clip with \`set_midi_clip\`: same start, bpm and meter
   as the drum clip it plays with (its bar lines must match).
2. \`set_pattern\` with a grid whose rows are **notes** (sounding pitch, C4 = 60; the bass reads from
   E1 = 28, its low open string; range in \`list_instruments\`), the highest on top; \`=\` holds the
   note one more step, a note without \`=\` lasts one step:
   \`\`\`
   A1:  .... .... .... ..x. | .... .... .... ....
   G1:  .... .... .... .... | .... .... x=.. x...
   E1:  x=== ..x= .... .... | x=== ..x. .... ..x.
   \`\`\`
   The bass plays **one note at a time**: a note stops the one before. In \`replace\` mode a grid
   replaces the whole bass line of the bars it covers. Events take note names (\`E1\`, \`F#1\`, \`Bb1\`)
   and \`len\` in beats (default 1).
3. A note held over into the next clip (bass, piano, horns): write it in both clips, up to the end of the first and from beat 1
   of the second, and give the first one \`tie: true\` (events only). They sound as one note, with no new attack, wherever that
   clip is followed by one beginning with the same note; elsewhere the note just ends with its clip.
- Musical choices: lock the bass with the kick (notes where the kick hits), root of the chord on the
  1, fifth and octave to move, a chromatic or scale approach note on the last step before a chord
  change; short notes (one step, or \`x=\`) for a tight groove, long ones (\`x===\`) for sustained parts;
  accents (\`X\`) on the 1, ghosts (\`g\`) as rhythmic fills.

## Piano: composing in words
1. \`add_midi_track\` {instrument: "piano"} (kit \`steinway\`, a grand piano, A0-C8), then a clip with the same start,
   bpm and meter as the ones it plays with. Read the chords with \`get_chart\` when the piece has a structure.
2. \`set_pattern\` as for the bass (rows are notes, \`=\` holds), but the piano is **polyphonic**: the rows with a note
   on the same step are a chord, and every note lasts its own length while others start. Dm7 | G7 without roots:
   \`\`\`
   C4:  x=== ==.. .... .... | .... .... .... ....
   B3:  .... .... .... .... | x=== ==.. .... ....
   A3:  x=== ==.. .... .... | x=== ==.. .... ....
   F3:  x=== ==.. .... .... | x=== ==.. .... ....
   \`\`\`
   Events are handier for spread chords or exact velocities: one event per note, same bar and beat, \`len\` in beats.
   In \`replace\` mode a grid replaces **every** piano note of the bars it covers: write both hands together, or add
   the second one (a melody over the chords) with mode \`merge\`, or on a second piano track.
- Dynamics: the tone changes with the velocity (soft up to 58, medium up to 90, bright above). Accompany at 50-80,
  melody 10-20 louder, the top note of a voicing a little louder than the inner ones.
- **Pedal**: a row \`pedal\` in the same grid: \`x\` presses the sustain pedal (or changes it, when it is down), \`=\` keeps
  it down, \`.\` up. The notes released while it is down ring until it comes up (or is changed); notes still held by their
  length go on through a change. One change for each chord, on its first step, never across two harmonies:
  \`\`\`
  pedal: x=== ==== ==== ==== | x=== ==== x=== ====
  \`\`\`
  With the events: \`pedal: [{bar, beat, len}]\` (it may go alone). The pedal is written by itself: rewriting the notes leaves
  the one there (\`overwrite\` lifts it), a pedal row alone leaves the notes. Use it for ballads, arpeggios, broken and
  sustained chords; little or none for comping, walking or fast lines, and shorter (half bar) in the low register.
- Musical choices: with a bass on another track leave the root to it; voicings around C3-C5 with 3rd, 7th and a
  tension (9, 13), moving each voice as little as possible from a chord to the next; below C3 only single notes,
  octaves or fifths (close chords get muddy). Jazz comping: short chords on off-beats (the "and" of 2 and 4, Charleston = 1 and
  the "and" of 2), leaving space; ballad: held chords or slow arpeggios; pop: steady quarters or broken chords.
  humanize 0.1-0.3.
- **Keyboards**: kits of the same instrument "piano", downloaded with \`install_kit\`, then \`set_track\` {trackId, kit}. Electric pianos:
  \`rhodes\` (warm, bell tone, barks above 95), \`wurlitzer\` (reedy, soul), \`pianet\` (soft, round), \`cp80\` (bright electric grand),
  \`dx7\` (glassy 80s FM): write them like the piano. Tonewheel organs: \`organ\` (full), \`organ-perc\` (percussive attack, solos), \`organ-rock\`
  (aggressive). Synths: \`synth-strings\`, \`synth-strings-2\`, \`synth-choir\` (pads), \`synth-brass\` (chords and stabs). Organs and synths hold
  as long as the note, at the same level: write the real lengths, tie common notes between chords, no pedal; the velocity changes only the volume.

## Trumpet: composing in words
1. \`add_midi_track\` {instrument: "trumpet"} (kit \`vsco\`, an open trumpet without vibrato, soft and breathy, recorded in a room; kit \`iowa\`, warm with a light vibrato, dry, downloaded from the catalog with \`install_kit\`; both E3-D6), then a clip with the
   same start, bpm and meter as the ones it plays with. Read the chords with \`get_chart\` when the piece has a structure.
2. \`set_pattern\` as for the bass: rows are notes (sounding pitch, C4 = 60), \`=\` holds, **one note at a time**; in \`replace\`
   mode a grid replaces the whole line of the bars it covers. Events give exact velocities and lengths. Dm7:
   \`\`\`
   A4:  .... .... .... .... | ..x= ==== ==== ....
   F4:  .... ..x= .... .... | x=.. .... .... ....
   D4:  x=== =... .... .... | .... .... .... ....
   \`\`\`
- Sound of \`vsco\` (default): straight tone, no vibrato, a little air in the attack, a room around it; soft and round up to
  velocity 110, fuller and brighter above. Sampled a minor third apart: the notes between are the nearest one moved, so their
  colour changes slightly. Notes last up to 10 s.
- Sound of \`iowa\`: dark and full from A3 to D5, its best register; brighter and thinner above A5, with a light vibrato. The
  tone changes with the velocity: hushed up to 50, full up to 80, brilliant above. A warm ballad sits at 55-80, the peaks of a
  phrase at 90-110. A sample lasts 4-5 s and is recorded without a room: add a reverb with \`set_effects\`.
- Every note is tongued (no slurs): to sound connected, hold each note up to the next one; fast runs sound detached. Keep the
  trumpet in front of the other instruments. A laid-back phrasing: start the notes a little after the beat (+0.05-0.1 beat).
- Musical choices: think in breaths, phrases of 2-4 bars with a rest of at least half a bar after each; few notes, long ones on
  3rds, 7ths and 9ths, approached by step or from a half step below; start phrases off the beat; repeat a short idea and vary it.
  Cool / modal (Miles Davis): middle register, space, held notes; bebop: eighths with swing written on resolution 12.
  humanize 0.2-0.4.

## Trombone, sax and the horn section
1. \`add_midi_track\` {instrument: "trombone"} (kit \`olds\`, a tenor trombone, a 1950s Olds Super recorded in a room, E2-Bb4,
   sampled F2-G4) and {instrument: "sax"} (kit \`vcsl-tenor\`, a tenor sax without vibrato recorded in a room, Ab2-E6, its usual
   range up to Eb5, above that altissimo). Written like the trumpet: rows are notes, sounding pitch, **one note at a time**.
- Sound of the trombone: round and soft up to velocity 70, full up to 105, brassy and loud above (the loud samples last
  3-4 s: long loud notes fade early). Notes last up to 10 s at the softer dynamics. Best register F2-F4.
- Sound of the sax: warm and a little breathy up to velocity 100, edgier above; notes last 5-10 s. Best register Bb2-Bb4;
  sampled a whole tone apart, the notes between are the nearest one moved.
- Section with the trumpet (one track each, the same clips: start, bpm, meter): play the same rhythm, the trumpet on top,
  the sax a 3rd to a 6th below, the trombone under it (or the root/3rd/7th of the chord), so the three make one chord;
  in unison or octaves for strong lines. Short punches (stabs) on the off-beats, with a len of 0.5 beat or less and a
  velocity of 90-115, answer the melody; long pads at 60-80 under a solo. Swells: a note held over a bar with the velocity
  low and a Volume envelope (\`set_envelope\`) that rises. Keep the section below the solo instrument with the track volume.
  humanize 0.1-0.3, and the same laid-back offset on the three tracks so they stay together.

## Audible length
\`get_state\` reports \`audible\`: the span of the mix that is heard (from the first to the last
sound above -60 dBFS of the audible tracks, envelopes and volumes included), i.e. the length
without leading and trailing silences; null while some audio is not ready.

## Units
- All times are **seconds**: timeline seconds unless the parameter says "source"; the notes of
  MIDI clips are in bars and beats (from 1 in the tools).
- Volumes are **dB**; speed is a factor; pitch is semitones; tempo is BPM.

## Workflow
1. \`get_state\` to read ids, positions and lengths (call it again after edits when unsure).
2. Edit with the tools: each call is **one undoable step** (\`undo\` / \`redo\`), also visible in
   the window. Tools return the affected items with their new values.
3. Check with \`analyze_levels\`, \`find_silence\`, \`get_beats\` or \`snapshot\` (an image of the timeline).
4. \`save\` the montage and/or \`export\` the mixdown.

## Recipes
- Remove silence at the start: \`find_silence\` on the clip → \`trim_clip\` its start to the end of
  the first silence (or \`delete_range\` to shift everything back).
- Fade out the last 5 s of a clip: \`fade\` {clipId, type: "out", length: 5}.
- Lower a track by 6 dB: \`set_track\` {trackId, volumeDb: -6}.
- Glue the whole mix and keep its peaks under control: \`set_effects\` {trackId: "master", effects:
  [{type: "compressor", params: {threshold: -12, ratio: 2, attack: 30}}, {type: "compressor",
  params: {threshold: -3, ratio: 20, attack: 1}}]} (a gentle compressor, then a limiter).
- Make an electric bass darker and rounder: \`set_effects\` {trackId, effects: [{type: "peq", params: {lowFreq: 100, low: 2.5,
  mid1Freq: 700, mid1: -2, mid1Q: 0.7, highCutOn: "on", highCut: 1100}}]}; other starting points in the presets of \`list_effects\`.
- Warm up a voice: \`set_effects\` {trackId, effects: [{type: "eq", params: {lowCut: 100, high: 3}},
  {type: "compressor"}, {type: "reverb", params: {size: 35, mix: 15}}]}. To process only part of a
  clip, move that part to a new track (\`split\`, then \`move_clip\` with newTrack) and set effects there.
- Audio of a web video (desktop on Windows): \`import_link\` {url, path} saves it as a new file
  (m4a or opus, as in the video) and adds it as a track. Only for content the user may download;
  yt-dlp must have been installed by the user from the window first (Open > From a link).
- Join two songs: \`open\` both (two tracks), \`move_clip\` the second to start where the first ends
  minus the crossfade, then \`crossfade\` {clipIds: [first, second]} over their whole overlap.
- Show the user what you mean: \`select\` {clipIds, from, to} highlights clips and a range in the window.
- Beat-match: \`align_tempo\` {referenceClipId, targetClipIds, alignBars: true}; check with \`get_beats\`.
- Keep a portion only: \`crop\` {from, to}.
- Repeat a piece (a chorus, a drum clip): \`duplicate_clips\` {clipIds, count} puts the copies one after the
  other right after the originals; \`start\` and \`trackId\` place them elsewhere (spacing and track rows kept).
  The user does the same with Ctrl+C / Ctrl+V.
- Silence before the mix: \`move_clip\` everything later (the export always starts at 0).
  Silence after it: \`export\` {trailingSilence: seconds}.
- Grid drifting away from the music (tempo not steady): \`set_bar_map\` {clipId, action: "track"};
  it follows the beats one by one along the whole source and returns what it found (\`rhythm\`):
  regions (free / pulsed, with bars, BPM range, meters), doubts (\`meterAlternative\`,
  \`downbeatUncertain\`, \`uncertainBars\`, \`bpmAlternatives\`) and the local tempo every 2 s with
  how clear the pulse is. Judge the doubts with what you know of the piece (style, title, what
  the user says, a listen with \`play\`) and \`track\` again with \`meter\` (beats per bar, fixed)
  or \`bpm\` (beat tempo to stay near, e.g. one of bpmAlternatives); \`analyze_rhythm\` gives the
  same report without changing the map, to compare readings first. Tell the user what stays doubtful.
  Where it is still off, \`pin\` the bar on its hit {bar, time} and \`track\` again: a pin says "a 1 is
  about here", the tracking looks for it on the audio within 0.1 s, forces a downbeat there and
  moves the pin onto the beat found. Pins on two neighbouring bars also fix how long a bar is (and
  so the beat level, against a beat taken twice or half as fast). Pin only the key 1s: the start,
  a weak intro, where the tempo or the meter changes, a bar the report doubts;
  \`reset\` removes every pin (back to the starting steady grid), \`clearAuto\` only the tracked ones.
  Keep the work for other montages: \`save\` writes the bar file next to the audio (\`song.mp3.edimusbars\`),
  used by itself when the audio is opened again on the desktop; \`load\` reads it.
  \`align_tempo\` changes the speed only, it cannot make a drifting song steady.

## Good practice
- Never assume ids: read them from \`get_state\`.
- Prefer one precise call over many small ones; check the result before the next step.
- \`new_montage\`, \`open\` of a montage and overwriting files are refused while there are unsaved
  changes or existing files, unless you pass \`discard\` / \`overwrite\`: ask the user first.
`;
