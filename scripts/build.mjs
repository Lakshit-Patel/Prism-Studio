import {build} from 'esbuild';
import {mkdir, readFile, writeFile, cp, rm} from 'node:fs/promises';

await rm('dist',{recursive:true,force:true});
await mkdir('dist/server',{recursive:true});
await cp('.openai','dist/.openai',{recursive:true});
await cp('drizzle','dist/drizzle',{recursive:true});
const assets = {
  '/demo.mp4': ['client/media/demo.mp4','video/mp4'],
  '/demo': ['client/demo.html','text/html; charset=utf-8'],
  '/': ['client/index.html','text/html; charset=utf-8'],
  '/studio.css': ['client/studio.css','text/css'],
  '/ui.js': ['client/ui.js','text/javascript'],
  '/compare.js': ['client/compare.js','text/javascript'],
  '/sans.woff2': ['node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2','font/woff2'],
  '/display.woff2': ['node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2','font/woff2'],
  '/blue.jpg': ['client/media/blue.jpg','image/jpeg'],
  '/orange.png': ['client/media/orange.png','image/png'],
  '/lake.jpg': ['client/media/lake.jpg','image/jpeg'],
  '/dunes.jpg': ['client/media/dunes.jpg','image/jpeg']
};
const icons=await build({entryPoints:['client/icons.js'],bundle:true,write:false,minify:true,format:'iife'});
const data={'/icons.js':['text/javascript',Buffer.from(icons.outputFiles[0].contents).toString('base64')]};
for(const [path,[name,mime]] of Object.entries(assets)){
  data[path]=[mime,(await readFile(name)).toString('base64')];
}
await writeFile('dist/assets.js','export default '+JSON.stringify(data));
await build({entryPoints:['worker/index.js'],bundle:true,minify:true,format:'esm',
  platform:'browser',target:'es2022',outfile:'dist/server/index.js'});
await rm('dist/assets.js');
