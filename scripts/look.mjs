import sharp from 'sharp';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { measure } from './metrics.mjs';

const studies = JSON.parse(await readFile(new URL('../docs/studies.json', import.meta.url)));
const usage = `Usage: node scripts/look.mjs measure STUDY FRAME.png
       node scripts/look.mjs compare STUDY FRAME.png OUTPUT.png
Studies: ${Object.keys(studies).join(', ')}`;

async function run([mode, name, input, output, ...rest]) {
  const validMode = (mode === 'measure' && !output) || (mode === 'compare' && output);
  if (!validMode || !Object.hasOwn(studies, name) || !input || rest.length) {
    throw new Error(usage);
  }
  const study = studies[name];
  const frame = sharp(input);
  const { format, width, height } = await frame.metadata();
  if (format !== 'png') throw new Error('Expected a PNG frame');

  if (mode === 'measure') {
    const pixels = await frame.resize(study.width, study.height, { fit: 'fill' })
      .flatten().toColourspace('srgb').raw().toBuffer();
    console.log(JSON.stringify({ study: name, results: measure(study, pixels) }, null, 2));
    return;
  }

  const photo = fileURLToPath(new URL('../reference/' + study.photo, import.meta.url));
  const image = await sharp({
    create: { width: study.width + width, height: Math.max(study.height, height),
      channels: 4, background: '#00000000' }
  }).composite([
    { input: photo, left: 0, top: 0 },
    { input, left: study.width, top: 0 }
  ]).png().toBuffer();
  await writeFile(output, image, { flag: 'wx' });
}

run(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
