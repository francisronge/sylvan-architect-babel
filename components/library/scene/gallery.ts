import { BASE, CASE, CEILING, LAMP_X, LAMP_Y, LEVEL, PITCH, ROWS, SIDE, TAN, WALL, WELL } from './architecture';
import { Joinery, Surface, type UV, type XYZ } from './joinery';

const EBONY = 0x38231c, WALNUT = 0x71412a, EMERALD = 0x114c41, SHADE = 0x092721;
const BRASS = 0xb27c3d, GOLD = 0xd9a864, BRONZE = 0x8a592c;
const { brass } = Surface;
export const DOOR = 1.01;

function slab(g: Joinery, y: number, a: number, b: number, colour: number, floor = false) {
  const points: XYZ[] = [[-a * TAN, y, -a], [a * TAN, y, -a], [b * TAN, y, -b], [-b * TAN, y, -b]];
  g.quad(points[0], points[1], points[2], points[3], colour, floor ? Surface.floor : Surface.wood);
}

// A slim spindle swells into a pear above and below one round knop.
const SPINDLE: UV[] = [[.079,.013],[.092,.013],[.1,.0075],[.15,.0072],[.2,.0088],[.236,.0118],[.25,.0085]];
const KNOP: UV[] = [[.248,.008],[.253,.0125],[.262,.0178],[.272,.0208],[.281,.0216],[.29,.0208],[.3,.0178],[.309,.0125],[.314,.008]];
const TOP: UV[] = [[.312,.0085],[.326,.0118],[.362,.0088],[.42,.0072],[.462,.0075],[.47,.0125],[.489,.0125]];
const FOOT: UV[] = [[.079,.045],[.098,.045],[.106,.038],[.115,.031],[.13,.0275],[.146,.0285],[.156,.0275],[.166,.022],[.18,.0195]];
const NECK: UV[] = [[.41,.0195],[.424,.022],[.436,.0285],[.448,.031],[.459,.027],[.47,.0275],[.481,.036],[.49,.044]];

function rail(g: Joinery, detailed: boolean) {
  const w = WELL * TAN * 2;
  g.box(0, -.106, -WELL, w + .015, LEVEL - CEILING, .032, SHADE);
  g.box(0, .028, -WELL, w + .04, .084, .082, EMERALD);
  g.box(0, .073, -WELL, w + .036, .011, .086, BRASS, brass);
  g.box(0, .509, -WELL, w + .028, .04, .052, BRASS, brass);
  if (detailed) {
    g.box(0, -.166, -WELL, w + .02, .014, .057, BRASS, brass);
    g.box(0, -.19, -WELL, w + .04, .034, .082, EMERALD);
    g.box(0, -.024, -WELL, w + .022, .024, .066, WALNUT);
    g.box(0, .536, -WELL, w + .041, .022, .077, EBONY);
    g.box(0, .48, -WELL, w + .02, .02, .027, BRONZE, brass);
    g.box(0, .16, -WELL, w + .012, .015, .018, BRONZE, brass);
  } else {
    g.box(0, .536, -WELL, w + .041, .022, .077, EBONY);
  }
  for (let i = -4; i < 4; i++) {
    const x = i * w / 8;
    if (!detailed) {
      if (i % 2 === 0) g.box(x, .29, -WELL, .021, .44, .018, BRONZE, brass);
      if (i === -4) g.orb(x, .6, -WELL, .05, 0x186855, Surface.glass, 4);
    } else if (i === -4 || i === 0) {
      g.lathe(x, 0, -WELL, FOOT, BRASS, brass, 18, true);
      g.lathe(x, 0, -WELL, [[.18,.0195],[.41,.0195]], BRASS, brass, 10);
      g.lathe(x, 0, -WELL, NECK, BRASS, brass, 18, true);
      g.lathe(x, 0, -WELL, [[.187,.022],[.397,.022]], EMERALD, Surface.wood, 8);
      if (i === -4) {
        g.lathe(x,0,-WELL,[[.52,.055],[.55,.055],[.569,.028],[.58,.03]],BRASS, brass);
        g.orb(x, .6, -WELL, .044, 0x186855, Surface.glass, 7);
        g.lathe(x,0,-WELL,[[.63,.025],[.643,.01]],GOLD,brass);
      }
    } else {
      g.lathe(x, 0, -WELL, SPINDLE, BRONZE, brass, 10, true);
      g.lathe(x, 0, -WELL, KNOP, GOLD, brass, 14, true);
      g.lathe(x, 0, -WELL, TOP, BRONZE, brass, 10, true);
    }
  }
}

function shelves(g:Joinery,detailed:boolean) {
  const w=CASE*TAN*2, d=WALL-CASE;
  for (let i = 0; i <= ROWS; i++) {
    const y = BASE + PITCH * i;
    g.box(0, y - .018, -WALL + (d + .051) / 2, w, .036, d + .051, WALNUT);
    if (detailed) {
      g.box(0, y - .016, -CASE + .051, w, .007, .007, BRASS, brass);
      g.box(0, y - .039, -CASE + .017, w, .01, .041, EBONY);
      g.box(0, y - .002, -CASE + .05, w, .004, .008, 0x946039);
    }
  }
}

// The room and the hands have separate depth buffers. Reuse the exact
// planks and mouldings when drawing a hand between two of them.
export function shelfDepth() {
  const g=new Joinery();
  shelves(g,true);
  return g.bake();
}

function caseWall(g: Joinery, detailed: boolean) {
  const w = CASE * TAN * 2;
  g.box(0, CEILING / 2, -WALL + .009, WALL * TAN * 2 + .012, CEILING, .02, 0x110e09);
  g.box(0, .071, -CASE - .085, w, .142, .2, SHADE);
  g.box(0, CEILING - .1, -CASE - .08, w, .2, .198, EMERALD);
  if (detailed) {
    g.box(0, .035, -CASE + .025, w, .065, .066, EBONY);
    g.box(0, .069, -CASE + .028, w, .008, .052, BRONZE, brass);
    g.box(0, CEILING - .068, -CASE, w, .074, .151, EBONY);
    g.box(0, CEILING - .106, -CASE, w, .014, .12, BRASS, brass);
    g.box(0, CEILING - .013, -CASE, w, .025, .19, WALNUT);
  }
  shelves(g,detailed);
  for (const s of [-1, 1]) {
    const x = s * (w / 2 - .053);
    g.box(x, CEILING / 2, -CASE - .065, .113, CEILING, .27, EMERALD);
    if (detailed) {
      g.box(x, 1.19, -CASE + .074, .08, 2.076, .011, SHADE);
      for (let i = -1; i <= 1; i++) {
        g.box(x + i * .031, 1.19, -CASE + .081, i === 0 ? .018 : .005, 2.065, .009, i ? BRASS : EMERALD, i ? brass : Surface.wood);
      }
      for (const y of [.08, CEILING - .083]) {
        g.box(x, y, -CASE + .025, .168, .166, .158, EBONY);
        g.box(x, y, -CASE + .1, .142, .122, .023, BRONZE, brass);
        g.box(x, y, -CASE + .113, .117, .098, .012, EMERALD);
      }
    }
  }
}

function passageWall(g: Joinery, detailed: boolean) {
  const w = WALL * TAN;
  for (const s of [-1, 1]) {
    const x = s * (DOOR + w) / 2;
    g.box(x, CEILING / 2, -WALL + .057, w - DOOR, CEILING, .116, EMERALD);
    g.box(x, .08, -WALL + .13, w - DOOR, .16, .061, EBONY);
    g.box(s * (DOOR + .034), 1.09, -WALL + .088, .11, 2.18, .17, WALNUT);
    g.box(s * (DOOR + .065), 1.09, -WALL + .181, .013, 2.18, .022, BRASS, brass);
    if (detailed) {
      g.box(s * (DOOR - .012), 1.09, -WALL + .099, .028, 2.18, .201, EBONY);
      for (const [y,h] of [[.56,.671],[1.537,1.15]]) {
        g.box(x, y, -WALL + .111, .368, h, .037, SHADE);
        for (const side of [-1,1]) {
          g.box(x + side * .183, y, -WALL + .139, .014, h, .014, BRONZE, brass);
          g.box(x, y + side * h / 2, -WALL + .139, .382, .014, .014, BRONZE, brass);
        }
      }
    }
  }
  g.box(0, CEILING - .108, -WALL + .1, w * 2, .22, .24, SHADE);
  g.box(0, CEILING - .106, -WALL + .235, w * 2, .082, .05, EMERALD);
  g.box(0, CEILING - .218, -WALL + .102, DOOR * 2 + .22, .022, .25, BRASS, brass);
}

function fruits(g: Joinery, detailed: boolean) {
  for (const s of [-1, 1]) {
    const x = s * LAMP_X;
    g.orb(x, LAMP_Y, 0, .116, 0xffedb4, Surface.lamp, detailed ? 18 : 5);
    g.lathe(x, LAMP_Y, 0, [[.096,.055],[.137,.023],[.153,.011],[.45,.009],[.49,.061],[.51,.067]], BRONZE, brass);
    if (detailed) {
      const cap: UV[] = [[.085,.067],[.093,.071],[.105,.064],[.111,.047],[.137,.031],[.142,.019],[.165,.019]];
      g.lathe(x, LAMP_Y, 0, cap, BRASS, brass, 24);
      g.lathe(x, LAMP_Y, 0, [[-.157,.004],[-.132,.014],[-.125,.021],[-.12,.027],[-.109,.047]], BRASS, brass, 16);
      g.lathe(x, LAMP_Y, 0, [[.203,.017],[.294,.017]], BRASS, brass);
      g.lathe(x, LAMP_Y, 0, [[.4,.023],[.455,.035],[.487,.088],[.492,.119],[.51,.119]], BRASS, brass, 24);
      for (let i = 0; i < 6; i++) {
        g.place(x, LAMP_Y, 0, SIDE * i + .18);
        for (let j = 0; j < 14; j++) {
          const p = (side: number, n: number): XYZ => {
            const a = n * Math.PI / 14;
            return [side * .0021, -.118 * Math.cos(a), .118 * Math.sin(a)];
          };
          g.quad(p(-1,j),p(1,j),p(1,j+1),p(-1,j+1),BRASS,brass);
        }
        // Curled metal sepals clasp the milk glass.
        g.quad([-.028,.107,.049],[0,.075,.091],[.028,.107,.049],[0,.136,.034],0x7d8641,brass);
      }
      g.place();
    }
  }
}

export function gallery(detailed: boolean) {
  const g = new Joinery();
  for (let side = 0; side < 6; side++) {
    g.place(0, 0, 0, -side * SIDE);
    slab(g, 0, WELL, WALL + .002, 0x90654c, true);
    slab(g, CEILING, WALL + .002, WELL, 0x204e41);
    rail(g, detailed);
    if (detailed) {
      g.box(0, .002, -WELL - .114, (WELL + .114) * 2 * TAN, .003, .044, 0x3f281a);
      g.box(0, .004, -WELL - .114, (WELL + .114) * 2 * TAN, .002, .009, BRASS, brass);
      g.box(0, CEILING - .023, -WELL - .074, (WELL + .074) * 2 * TAN, .049, .12, EBONY);
      g.box(0, CEILING - .053, -WELL - .102, (WELL + .102) * 2 * TAN, .012, .052, BRONZE, brass);
    }
    if (side % 3) caseWall(g, detailed);
    else passageWall(g, detailed);
  }
  g.place();
  fruits(g, detailed);
  return g.bake();
}
