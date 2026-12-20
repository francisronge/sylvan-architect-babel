import {
  BASE, CASE, CEILING, COLUMNS, HEIGHT, PITCH, ROOM, ROWS, SIDE, STAIR_R, STAIR_X,
  CLOSET_Z, GLASS_X, MIRROR_Y, MIRROR_W, MIRROR_H, WALLS, WELL, WIDTH, clamp, hexDistance, type Point, type Slot, type View,
} from './architecture.ts';
import { walkable } from './route.ts';

export type Destination =
  | { kind: 'catalogue' }
  | { kind: 'well'; above?: boolean }
  | { kind: 'book'; slot: Slot; distance: number }
  | { kind: 'case'; wall: number; along: number }
  | { kind: 'stair' | 'mirror' | 'copy' | 'passage'; side: number }
  | { kind: 'floor'; point: View };

// All hit tests use the planes of the joinery. Hundreds of closed books
// and dozens of distant galleries never have to be raycast on pointer move.
export function destination(eye: View, ray: Point): Destination | undefined {
  let first = Infinity;
  let hit: Destination | undefined;
  const at = (d: number, goal?: Destination) => {
    if (d > 0 && d < first) { first = d; hit = goal; }
  };
  const x = (d: number) => eye.x + d * ray.x;
  const y = (d: number) => eye.y + d * ray.y;
  const z = (d: number) => eye.z + d * ray.z;
  for (const wall of WALLS) {
    const sin = Math.sin(wall * SIDE), cos = Math.cos(wall * SIDE);
    const toward = ray.x * sin - ray.z * cos;
    if (toward <= 0) continue;
    const d = (CASE - eye.x * sin + eye.z * cos) / toward;
    const along = x(d) * cos + z(d) * sin;
    if (Math.abs(along) > 1.48 || y(d) < 0 || y(d) > CEILING) continue;
    const row = Math.floor((y(d) - BASE) / PITCH);
    const column = Math.floor(along / WIDTH + COLUMNS / 2);
    if (row >= 0 && row < ROWS && column >= 0 && column < COLUMNS &&
        y(d) - BASE - row * PITCH <= HEIGHT + .015) {
      at(d, { kind: 'book', slot: { wall, row, column }, distance: d });
    } else at(d, { kind: 'case', wall, along });
  }
  if (ray.y > .001 && Math.abs(eye.z)<2.64) {
    const opening=(CEILING-eye.y)/ray.y;
    if(hexDistance(x(opening),z(opening))<WELL)at(opening,{kind:'well',above:true});
  } else if (ray.y < -.001) {
    const d = -eye.y / ray.y;
    const foot = { x: x(d), z: z(d) };
    if (hexDistance(foot.x, foot.z) < WELL + .1) at(d, { kind: 'well' });
    else if (walkable(foot, .203)) at(d, { kind: 'floor', point: { ...eye, ...foot } });
    // A rail post or the visible drops beyond it lead to the same lean.
    const rail = (Math.min(.79,eye.y) - eye.y) / ray.y;
    if (hexDistance(x(rail),z(rail)) <= WELL+.085) at(rail, { kind: 'well' });
  }
  for (const side of [-1,1]) {
    const hall = side * ROOM / 2;
    const door = (side * 2.64 - eye.z) / ray.z;
    if (Math.abs(eye.z)<2.64 && (door < 0 || Math.abs(x(door)) > .98 || y(door) > 2.22)) continue;
    const dx = eye.x - STAIR_X, dz = eye.z - hall;
    const b = dx * ray.x + dz * ray.z;
    const a = ray.x ** 2 + ray.z ** 2;
    const det = b*b-a*(dx*dx+dz*dz-STAIR_R**2);
    if (det>=0) at((-b-Math.sqrt(det))/a,{ kind:'stair',side });
    const m = (GLASS_X-eye.x)/ray.x;
    if (Math.abs(z(m)-hall) < MIRROR_W/2+.069 && Math.abs(y(m)-MIRROR_Y)<MIRROR_H/2+.074 && eye.x>GLASS_X) at(m,{ kind:'mirror',side });
    for (const s of [-1,1]) {
      const k = (s*.99-eye.x)/ray.x;
      // The other small recess is part of the architecture. Its back wall
      // occludes the passage, but has no action of its own.
      if(Math.abs(z(k)-hall-CLOSET_Z)<.45 && y(k)>0 && y(k)<2.16) at(k,s<0?{ kind:'copy',side }:undefined);
    }
    if (Math.abs(eye.z)<2.64 && door>0 && Math.abs(x(door))<.96 && y(door)>0 && !Number.isFinite(first)) {
      at(door, { kind:'passage',side });
    }
    const exit = (hall+side*2.26-eye.z)/ray.z;
    if (Math.abs(x(exit))<.96 && y(exit)>0 && y(exit)<CEILING) at(exit,{kind:'passage',side});
  }
  return hit;
}

export function pointerLook(start: View, dx: number, dy: number, width: number, height: number, fov: number): View {
  const scale = Math.max(.001, fov * Math.PI / 180 / height);
  return { ...start, yaw: start.yaw + dx * Math.max(scale,1.25 / width),
    pitch: clamp(start.pitch + dy * scale,-1.47,1.45) };
}
