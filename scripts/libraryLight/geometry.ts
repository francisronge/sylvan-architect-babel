// What the light bake needs to know about the gallery: every flat face with
// a place on the light map, and everything else that only casts shadows.
import { CASE, CEILING, COLUMNS, HEIGHT, ROOM, ROWS, WALLS, WIDTH, slotY, wallPoint } from '../../components/library/scene/architecture.ts';
import { gallery } from '../../components/library/scene/gallery.ts';
import { MAP_SIZE, mapSurfaces } from '../../components/library/scene/irradiance.ts';
import { Surface } from '../../components/library/scene/joinery.ts';
import { passage, stair } from '../../components/library/scene/passage.ts';

type Mesh = { points: number[]; faces: number[]; colours: number[]; uvs: number[] };
const empty = (): Mesh => ({ points: [], faces: [], colours: [], uvs: [] });

export function scene() {
  const meshes = [gallery(true), passage(true), stair(true)];
  const { charts, shelves } = mapSurfaces(meshes);
  const lit = empty(), shade = empty();
  meshes.forEach((geometry, group) => {
    const { position, normal, pigment, illumination } = geometry.attributes;
    const z = group ? ROOM / 2 : 0;
    const index = geometry.index!.array;
    for (let i = 0; i < index.length; i += 3) {
      const corners = [index[i], index[i + 1], index[i + 2]];
      const [a, b, c] = corners.map(k => [position.getX(k), position.getY(k), position.getZ(k)]);
      const surface = pigment.getW(corners[0]);
      if (surface === Surface.lamp) continue;
      const mapped = corners.every(k => illumination.getX(k) > 0);
      const out = mapped ? lit : shade;
      const u = b.map((v, n) => v - a[n]), v = c.map((w, n) => w - a[n]);
      const face = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const facing = face[0] * normal.getX(corners[0]) + face[1] * normal.getY(corners[0]) + face[2] * normal.getZ(corners[0]);
      // The hall draws its floor and its ceiling with one winding.
      const overhead = a[1] === CEILING && b[1] === CEILING && c[1] === CEILING && face[1] > 0;
      const order = facing < 0 !== overhead ? [0, 2, 1] : [0, 1, 2];
      const first = out.points.length / 3;
      for (const n of order) {
        const k = corners[n];
        out.points.push(position.getX(k), position.getY(k), position.getZ(k) + z);
        out.colours.push(pigment.getX(k), pigment.getY(k), pigment.getZ(k), surface);
        out.uvs.push(illumination.getX(k), illumination.getY(k));
      }
      out.faces.push(first, first + 1, first + 2);
    }
  });
  // One flat front stands for each row of books.
  const half = WIDTH * COLUMNS / 2;
  WALLS.forEach((wall, i) => {
    for (let row = 0; row < ROWS; row++) {
      const { x, y, w, h } = shelves[i * ROWS + row];
      const at = (s: number, t: number) => {
        const p = wallPoint(wall, s * half, slotY(row) + t * HEIGHT / 2, CASE + .012);
        return [p.x, p.y, p.z];
      };
      const corner = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (const triangle of [[0, 1, 2], [0, 2, 3]]) {
        const first = lit.points.length / 3;
        for (const n of triangle) {
          const [s, t] = corner[n];
          lit.points.push(...at(s, t));
          lit.colours.push(.21, .15, .095, Surface.spine);
          lit.uvs.push((x + (s + 1) / 2 * w) / MAP_SIZE, (y + (t + 1) / 2 * h) / MAP_SIZE);
        }
        lit.faces.push(first, first + 1, first + 2);
      }
    }
  });
  return { lit, shade, charts, size: MAP_SIZE };
}
