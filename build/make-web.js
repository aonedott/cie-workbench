'use strict';
/* Turns app/ into one HTML file, docs/index.html, which GitHub Pages serves.
   The PDF reader goes inside the file, so it also works offline. */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, 'app', f), 'utf8');

let html = read('index.html');
const lib = read('pdf.min.js');
const worker = read('pdf.worker.min.js');

function swap(from, to){
  if (html.split(from).length !== 2) throw new Error('expected exactly one: ' + from);
  html = html.split(from).join(to);
}

swap(`  // the desktop build carries its own copy, so PDFs import with no internet
  const base = DESK ? './' : 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  pdfjsPromise = withTimeout(loadScriptOnce(base + 'pdf.min.js').then(() => {`,
`  // both halves of the PDF reader are stored at the end of this file, so PDFs
  // import with no internet
  const packed = id => URL.createObjectURL(new Blob([$(id).textContent], { type: 'text/javascript' }));
  pdfjsPromise = withTimeout(loadScriptOnce(packed('pdfjs-lib')).then(() => {`);
swap(`    window.pdfjsLib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.js';`,
`    const workerUrl = packed('pdfjs-worker');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
    // started by hand, because Chrome will not let the reader do it from a file
    try { window.pdfjsLib.GlobalWorkerOptions.workerPort = new Worker(workerUrl); } catch(e){}`);

for (const s of [lib, worker])
  if (/<\/script|<!--/i.test(s)) throw new Error('the PDF reader cannot be stored inside the page');

const at = html.lastIndexOf('</body>');
html = html.slice(0, at) +
  '<script type="text/plain" id="pdfjs-lib">' + lib + '</script>\n' +
  '<script type="text/plain" id="pdfjs-worker">' + worker + '</script>\n' +
  html.slice(at);

fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs', 'index.html'), html);
