/** Icons Material Symbols lacks, drawn on its 960 grid so they match its weight and size (use with `svgIcon`). */
export const appIcons: Record<string, string> = {
  // the floppy of "save" with a note in place of the disc: saving the montage as audio (export of the mixdown)
  'save-audio':
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960" fill="currentColor">' +
    '<path d="M840-680v480q0 33-23.5 56.5T760-120H200q-33 0-56.5-23.5T120-200v-560q0-33 23.5-56.5T200-840h480l160 160Zm-80 34L646-760H200v560h560v-446ZM240-560h360v-160H240v160Z"/>' +
    '<circle cx="445" cy="-310" r="75"/>' +
    '<path d="M460-310V-505H600V-450H520V-310Z"/>' +
    '</svg>',
  // mouthpiece, tube, three valves over the bend of the tube and the bell
  trumpet:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960" fill="currentColor">' +
    '<path d="M60-650h80v90h120v-130h80v130h60v-130h80v130h60v-130h80v130q140 0 280-170v420q-140-170-280-170v100q0 58-41 99t-99 41h-80q-58 0-99-41t-41-99v-100H140v90H60v-260Zm280 170v110q0 25 17.5 42.5T400-310h80q25 0 42.5-17.5T540-370v-110H340Z"/>' +
    '</svg>',
  // the tube from the mouthpiece along the slide, round its far bend, back along the slide and up to the bell
  trombone:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960" fill="currentColor">' +
    '<g transform="translate(0 80)" fill="none" stroke="currentColor" stroke-width="50" stroke-linecap="round">' +
    '<path d="M150-380H820A60 60 0 0 0 820-500H260A70 70 0 0 1 260-640H620"/>' +
    '<path d="M560-640V-500" stroke-width="30"/>' +
    '</g>' +
    '<path transform="translate(0 80)" d="M600-670 880-770V-510L600-610Z"/>' +
    '<circle cx="110" cy="-300" r="35"/>' +
    '</svg>',
  // mouthpiece and neck, the body with its keys, the bow and the bell turned up
  sax:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960" fill="currentColor">' +
    '<g transform="translate(-40 20)">' +
    '<path d="M300-830Q400-830 440-760V-320Q440-180 560-180T680-320V-440" fill="none" stroke="currentColor" stroke-width="70" stroke-linecap="round"/>' +
    '<path d="M630-420H730L810-600H550Z"/>' +
    '<circle cx="285" cy="-830" r="40"/>' +
    '<circle cx="505" cy="-650" r="26"/><circle cx="505" cy="-560" r="26"/><circle cx="505" cy="-470" r="26"/><circle cx="505" cy="-380" r="26"/>' +
    '</g>' +
    '</svg>',
};
