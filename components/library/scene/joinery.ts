import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from 'three';
import { TAU } from './architecture.ts';

export const Surface = {
  wood: 0, brass: 1, floor: 2, leather: 3, paper: 4, foil: 5,
  glass: 6, shade: 7, lamp: 8, vellum: 9, spine: 10, cloth: 11, soffit: 12, feather: 13, panelling: 14, tread: 15,
} as const;
export type Finish = (typeof Surface)[keyof typeof Surface];
export type XYZ = [number, number, number];
export type UV = [number, number];
export const column = (x: number, y: number, z: number): XYZ => [x, y, z];

// Batch fixed joinery into a single indexed mesh. One piece can be reused on
// every storey without a draw call per shelf, rail, moulding or baluster.
export class Joinery {
  private vertices: number[] = [];
  private normals: number[] = [];
  private colours: number[] = [];
  private coordinates: number[] = [];
  private indices: number[] = [];
  private grids: Record<number, {cols:number;rows:number}> = {};
  private frame = new Matrix4();
  private point = new Vector3();
  private axis = new Vector3();
  private edge = new Vector3();

  place(x = 0, y = 0, z = 0, yaw = 0, roll = 0) {
    this.frame.makeRotationY(yaw);
    if (roll) this.frame.multiply(new Matrix4().makeRotationZ(roll));
    this.frame.setPosition(x, y, z);
    return this;
  }

  private vertex([x, y, z]: XYZ, normal: Vector3, colour: number, finish: Finish, u: number, v: number) {
    const p = this.point.set(x, y, z).applyMatrix4(this.frame);
    this.vertices.push(p.x, p.y, p.z);
    this.normals.push(normal.x, normal.y, normal.z);
    this.colours.push(((colour >> 16) & 255) / 255, ((colour >> 8) & 255) / 255, (colour & 255) / 255, finish);
    this.coordinates.push(u, v);
  }

  quad(a: XYZ, b: XYZ, c: XYZ, d: XYZ, colour: number, finish: Finish = Surface.wood, uvs?: UV[]) {
    const n = this.axis.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const side = this.edge.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const width = n.length(), height = side.length();
    n.cross(side).transformDirection(this.frame);
    const i = this.vertices.length / 3;
    const u = a[0] + a[2] * .7, v = a[1] - a[2];
    const coords: UV[] = uvs ?? (width >= height
      ? [[u, v], [u + width, v], [u + width, v + height], [u, v + height]]
      : [[v, u], [v, u + width], [v + height, u + width], [v + height, u]]);
    this.vertex(a, n, colour, finish, ...coords[0]);
    this.vertex(b, n, colour, finish, ...coords[1]);
    this.vertex(c, n, colour, finish, ...coords[2]);
    this.vertex(d, n, colour, finish, ...coords[3]);
    this.indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
    return this;
  }

  // A curved face still occupies one rectangle on the baked light map.
  // Its four corners and subdivision counts locate all of its samples.
  grid(cols: number, rows: number, colour: number, finish: Finish,
    sample: (u: number, v: number) => [point: XYZ, normal: XYZ, uv?: UV]) {
    const first = this.vertices.length / 3;
    this.grids[first] = {cols, rows};
    for (let j=0;j<=rows;j++) for (let i=0;i<=cols;i++) {
      const u=i/cols, v=j/rows, [point,normal,uv]=sample(u,v);
      this.vertex(point,this.axis.set(...normal).transformDirection(this.frame),colour,finish,uv?.[0]??u,uv?.[1]??v);
      if(i && j) {
        const k=first+(j-1)*(cols+1)+i-1;
        this.indices.push(k,k+1,k+cols+2, k,k+cols+2,k+cols+1);
      }
    }
  }

  box(x: number, y: number, z: number, w: number, h: number, depth: number,
    colour: number, finish: Finish = Surface.wood) {
    const l = x - w / 2, r = x + w / 2, b = y - h / 2, t = y + h / 2, f = z + depth / 2, k = z - depth / 2;
    this.quad([l,b,f], [r,b,f], [r,t,f], [l,t,f], colour, finish);
    this.quad([r,b,k], [l,b,k], [l,t,k], [r,t,k], colour, finish);
    this.quad([l,t,f], [r,t,f], [r,t,k], [l,t,k], colour, finish);
    this.quad([l,b,k], [r,b,k], [r,b,f], [l,b,f], colour, finish);
    this.quad([l,b,k], [l,b,f], [l,t,f], [l,t,k], colour, finish);
    this.quad([r,b,f], [r,b,k], [r,t,k], [r,t,f], colour, finish);
    return this;
  }

  // Rotational profile around Y. Consecutive pairs are [height, radius].
  lathe(x: number, y: number, z: number, profile: UV[], colour: number, finish: Finish, sides = 12, turned = false) {
    // Turned work rounds each ring into the next. Sharp profiles keep a
    // separate normal on either side of every edge.
    const slope = (h: number): UV => {
      const a = profile[Math.max(0, h - 1)], b = profile[Math.min(profile.length - 1, h + 1)];
      return [b[0] - a[0], a[1] - b[1]];
    };
    for (let h = 1; h < profile.length; h++) {
      const [y0, r0] = profile[h - 1], [y1, r1] = profile[h];
      const flat: UV = [y1 - y0, r0 - r1];
      const lower = turned ? slope(h - 1) : flat, upper = turned ? slope(h) : flat;
      const start = this.vertices.length / 3;
      for (let j = 0; j <= sides; j++) {
        const t = j * TAU / sides, s = Math.sin(t), c = Math.cos(t);
        this.axis.set(s * lower[0], lower[1], c * lower[0]).transformDirection(this.frame);
        this.vertex([x + s * r0, y + y0, z + c * r0], this.axis, colour, finish, j / sides, y0);
        this.axis.set(s * upper[0], upper[1], c * upper[0]).transformDirection(this.frame);
        this.vertex([x + s * r1, y + y1, z + c * r1], this.axis, colour, finish, j / sides, y1);
        if (j) {
          const k = start + (j - 1) * 2;
          this.indices.push(k, k + 2, k + 3, k, k + 3, k + 1);
        }
      }
    }
    return this;
  }

  // Sweep a circular profile along a helical rail. The normal at the seam
  // follows the same tangent as the next flight, including at the landings.
  handrail(x: number, y: number, radius: number, height: number, tube: number,
    opening: number, segments: number, sides: number, colour: number, phase = 0) {
    const rise = height / TAU, length = Math.hypot(radius, rise);
    const start = this.vertices.length / 3;
    for (let i = 0; i <= segments; i++) {
      const a = phase + opening + (TAU - opening * 2) * i / segments;
      const s = Math.sin(a), c = Math.cos(a);
      for (let j = 0; j <= sides; j++) {
        const t = j * TAU / sides, u = Math.cos(t), v = Math.sin(t);
        const n = this.axis.set(-c * u - s * v * rise / length, v * radius / length, -s * u + c * v * rise / length);
        this.vertex([x - radius * c + tube * n.x, y + rise * a + tube * n.y, -radius * s + tube * n.z],
          n, colour, Surface.brass, a * length, t * tube);
        if (i && j) {
          const k = start + (i - 1) * (sides + 1) + j - 1;
          this.indices.push(k, k + 1, k + sides + 2, k, k + sides + 2, k + sides + 1);
        }
      }
    }
  }

  orb(x: number, y: number, z: number, radius: number, colour: number, finish: Finish, n = 12) {
    const arc = Array.from({ length: n + 1 }, (_, j): UV =>
      [-Math.cos(j * Math.PI / n) * radius, Math.sin(j * Math.PI / n) * radius]);
    return this.lathe(x, y, z, arc, colour, finish, n * 2);
  }

  // Details shaped by the moving light in the doorway still share the
  // hall's draw call. They must not displace any chart in light.webp.
  bake(details?: (g: Joinery)=>void) {
    const g = new BufferGeometry();
    if(details){
      g.userData.chartEnd=this.indices.length;
      details(this);
    }
    g.userData.grids=this.grids;
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.vertices), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.normals), 3));
    g.setAttribute('pigment', new BufferAttribute(new Float32Array(this.colours), 4));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.coordinates), 2));
    g.setAttribute('illumination',new BufferAttribute(new Float32Array(this.vertices.length / 3 * 2),2));
    g.setIndex(this.indices);
    g.computeBoundingSphere();
    return g;
  }
}
