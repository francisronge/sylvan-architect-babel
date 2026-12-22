// Metres. The camera and the carpentry use the same planes. A wall's local
// positive Z faces the centre of the gallery. A passage runs along world Z.
export const TAU = Math.PI * 2;
export const SIDE = TAU / 6;
export const TAN = Math.tan(SIDE / 2);
export const CASE = 2.55;
export const WALL = 2.86;
export const PASSAGE_START = 2.35;
export const WELL = 1.37;
export const CEILING = 2.39;
export const LEVEL = 2.61;
export const ROOM = 9.64;
export const EYE = 1.53;
export const ARRIVAL_DISTANCE = 2.077;
export const LAMP_X = 1.79;
export const LAMP_Y = 1.88;
export const BASE = .16;
export const PITCH = .416;
export const WIDTH = .085;
export const HEIGHT = .354;
// The smaller illustrated book of the Crimson Hexagon.
export const CRIMSON_FORMAT = .966;
export const DEPTH = .241;
export const BOARDS = .005;
export const renderDensity=(w:number,h:number,dpr:number)=>Math.min(2,dpr,Math.sqrt(3600000/(w*h)));
export function fieldOfView(aspect: number) {
  return Math.min(83, Math.max(54, 68 - (aspect - 1.33)*18));
}
export const COLUMNS = 32;
export const ROWS = 5;
export const WALLS = [1, 5, 2, 4];
export const SLOTS = COLUMNS * ROWS * WALLS.length;
export const MIRROR_X = -1.10;
export const MIRROR_W = 1.06;
export const MIRROR_H = 2.085;
export const MIRROR_Y = 1.196;
export const GLASS_X = MIRROR_X + .065;
export const CLOSET_Z = 1.417;
// The writing desk, in its own frame. X runs to the reader's right and
// Z towards the reader, with the origin on the floor under the jamb.
export const DESK = 1.019;
export const SLOPE = {foot:-.118,head:-.476,low:.021,high:.142,half:.302};
export const LEDGE = .118;
export const INKWELL = {x:.283,z:-.566};
export const STAIR_X = 1.19;
export const STAIR_R = .91;
export const STAIR_INNER = .275;
export const STAIR_THICKNESS = .047;
export const STAIR_POST_ANGLE = .104;
export const INNER_RAIL = STAIR_INNER + .018;
export const OUTER_RAIL = STAIR_R - .06;
export const STAIR_STEPS = 17;

export interface Point { x: number; y: number; z: number }
export interface Slot { wall: number; row: number; column: number }
export interface View extends Point { yaw: number; pitch: number }
export const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const interval = (t: number, a: number, b: number) => smooth(clamp((t - a) / (b - a)));
export const angleTo = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

// Keep velocity and acceleration continuous as a moving part meets a
// limit. Beyond the transition span this gives the exact maximum.
export function softMax(a: number, b: number, span: number) {
  const k = Math.max(0, 1 - Math.abs(a - b) / span);
  return Math.max(a, b) + span * k * k * k / 6;
}

export function wallPoint(wall: number, x: number, y: number, depth = CASE): Point {
  const s = Math.sin(wall * SIDE), c = Math.cos(wall * SIDE);
  return { x: x * c + depth * s, y, z: x * s - depth * c };
}
export function hexDistance(x: number, z: number) {
  return Math.max(Math.abs(z), Math.abs(x) * Math.sqrt(.75) + Math.abs(z) / 2);
}
export const slotX = (column: number) => (column - (COLUMNS - 1) / 2) * WIDTH;
export const slotY = (row: number) => BASE + row * PITCH + HEIGHT / 2;
export const spinePosition = (s: Slot) => wallPoint(s.wall, slotX(s.column), slotY(s.row));

// On arrival the catalogue obscures the centre of the opposite case.
// Shelve the first few books at arm height, visible on either side of it.
const pairs=[12,13,11,14,10,15,9,8,7,6,5,4,3,2,1,0];
export function slotAt(index: number): Slot {
  const shelf = Math.floor(index / COLUMNS);
  const place = index % COLUMNS;
  const offset = (place % 2 === 0 ? -1 : 1) * (pairs[Math.floor(place / 2)] + .5);
  return {wall: WALLS[shelf % WALLS.length], row: [2,3,1,4,0][Math.floor(shelf / WALLS.length) % ROWS],
    column:(COLUMNS-1)/2+offset};
}

// The inscription identifies a binding even after moving to a new gallery.
// Neither the sentence nor a private note is lettered on the spine.
export function inscription(id:string) {
  let seed=2166136261;
  for(const letter of id)seed=Math.imul(seed^letter.codePointAt(0)!,16777619);
  return ((seed>>>16)^seed)&127;
}
// Three volumes the librarian of the story names. Their dies are the last of
// the atlas, and no other book on the shelves is stamped with them.
export const TITLES = ['combed thunder', 'the plaster cramp', 'axaxaxas mlo'] as const;
export const ORDINARY_DIES = 128 - TITLES.length;
const named = [7, 15, 24].map(column => ({ wall: 1, row: 3, column }));
// A die for the ornament and, in 128ths, another for the label. Both are
// dealt in strides, so a repeat is never on a neighbouring shelf, and no pair
// is dealt twice: in all the Library there are no two identical books.
export function spineDies() {
  const used = new Set<number>();
  let dealt = 0;
  return (slot: Slot) => {
    const title = named.findIndex(s => slotKey(s) === slotKey(slot));
    let die: number;
    do {
      const deck = Math.floor(dealt / ORDINARY_DIES);
      const body = title < 0 ? (dealt * 53 + deck * 31) % ORDINARY_DIES : ORDINARY_DIES + title;
      die = body + (dealt * 45 + (dealt >> 7) * 23) % 128 / 128;
      dealt++;
    } while (used.has(die));
    used.add(die);
    return die;
  };
}
export const bindingSetback=(die:number)=>.007*Math.sin(die*9.02);
export function slotKey({ wall, row, column }: Slot) {
  return (wall * ROWS + row) * COLUMNS + column;
}

export function randomSource(seed: number) {
  let n = seed | 0;
  return () => {
    n = Math.imul(n, 1664525) + 1013904223 | 0;
    return (n >>> 0) / 4294967296;
  };
}
