// Re-exposes the still that stands in for the gallery while it loads:
//   node scripts/exposeArrival.mjs
// Run it after any change to the gallery's light, carpentry or bindings, or
// the still and the live room will differ as one dissolves into the other.
// It renders the live scene, so it needs a machine with a graphics processor.
// Only the room is drawn afresh. The light field and the saved bindings below
// it are relative exposures and are carried over from the present sheet.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { startBrowserTestServer } from '../tests/helpers/browserTestServer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BINDINGS = 4 * 112;
// `across` and `down` say how much wider and taller the sheet is than the
// screen it is most often seen on, whose vignette it carries.
const sheets = [
  { file: 'arrival', width: 3840, room: 1920, across: 1.8, down: 1.44, quality: .76 },
  { file: 'arrival-portrait', width: 1152, room: 1440, across: 1.73, down: 1, quality: .76 },
];

process.env.BABEL_APP = 'public';
const server = await startBrowserTestServer({ root: root + '/' });
const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu'] });
try {
  for (const sheet of sheets) {
    const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
    await page.route('**/scene/architecture.ts*', async route => {
      const reply = await route.fetch();
      const source = await reply.text(), body = source.replace(/Math\.min\(2,\s*dpr,[^;]*/, '1');
      if (body === source) throw new Error('The density limit was not found.');
      await route.fulfill({ response: reply, body });
    });
    await page.route('**/scene/optics.ts*', async route => {
      const reply = await route.fetch();
      const source = await reply.text();
      const body = source.replace('vec2 offset=v-.5;',
        `vec2 offset=clamp((v-.5)*vec2(${sheet.across.toFixed(3)},${sheet.down.toFixed(3)}),-.5,.5);`);
      if (body === source) throw new Error('The vignette was not found.');
      await route.fulfill({ response: reply, body });
    });
    await page.goto(server.url);
    const data = await page.evaluate(async ({ file, width, room, quality, bindings }) => {
      const { makeWorld, setView } = await import('/components/library/scene/world.ts');
      const { ARRIVAL } = await import('/components/library/scene/route.ts');
      const { fieldOfView } = await import('/components/library/scene/architecture.ts');
      const canvas = document.createElement('canvas');
      const world = await makeWorld(canvas);
      world.resize(width, room, 1);
      world.camera.fov = 83;
      world.camera.updateProjectionMatrix();
      setView(world.camera, ARRIVAL);
      world.paint();
      world.paint();
      const old = new Image();
      old.src = `/library/${file}.webp?${Date.now()}`;
      await old.decode();
      if (canvas.width !== width || canvas.height !== room || old.naturalWidth !== width || old.naturalHeight !== room * 1.25 + bindings) {
        throw new Error('The sheet has changed size.');
      }
      const make = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
      const pen = make(width, room * 1.25 + bindings);
      pen.drawImage(old, 0, 0);
      pen.clearRect(0, 0, width, room);
      pen.drawImage(canvas, 0, 0);
      // No screen ever shows the far corners. Leave them blank, a little
      // beyond the widest view of each shape of window.
      const corners = make(width, room), lens = Math.tan(83 * Math.PI / 360);
      corners.filter = 'blur(14px)';
      for (let aspect = .3; aspect < 4; aspect += .02) {
        const tall = Math.min(1, Math.min(Math.tan(fieldOfView(aspect) * Math.PI / 360) / lens, 2 / aspect));
        const h = room * tall + 56, w = room * tall * aspect + 56;
        corners.fillRect((width - w) / 2, (room - h) / 2, w, h);
      }
      corners.filter = 'none';
      corners.globalCompositeOperation = 'source-out';
      corners.fillStyle = '#040a0a';
      corners.fillRect(0, 0, width, room);
      pen.drawImage(corners.canvas, 0, 0);
      // The lamp and finials that stand in front of the shelves keep their
      // outline and take the colour of the new exposure.
      const wide = width * 3 / 4, high = room / 4;
      const front = make(wide, high);
      front.drawImage(old, width / 4, room, wide, high, 0, 0, wide, high);
      const present = make(wide, high);
      present.drawImage(canvas, 0, room * 7 / 32, width, room * 9 / 16, 0, 0, wide, high);
      const mask = front.getImageData(0, 0, wide, high), fresh = present.getImageData(0, 0, wide, high);
      // A sliver of the glow stays as it was: it has no shelf behind it.
      for (let i = 0; i < mask.data.length; i += 4) if (mask.data[i + 3] > 225) {
        for (let c = 0; c < 3; c++) mask.data[i + c] = fresh.data[i + c];
      }
      pen.clearRect(width / 4, room, wide, high);
      pen.putImageData(mask, width / 4, room);
      return pen.canvas.toDataURL('image/webp', quality).split(',')[1];
    }, { ...sheet, bindings: BINDINGS });
    const target = path.join(root, 'public/library', sheet.file + '.webp');
    await writeFile(target, Buffer.from(data, 'base64'));
    console.log(`${path.relative(root, target)}: ${Math.round(data.length * .75 / 1024)} kB`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(0);
