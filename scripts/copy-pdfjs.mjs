// Copy PDF.js's font and character-map data next to the app, so PDFs render with the right
// fonts offline (in the Android app there is no internet to fetch them from).
import { cpSync, mkdirSync } from 'node:fs';

const from = 'node_modules/pdfjs-dist';
const to = 'public/pdfjs';
mkdirSync(to, { recursive: true });
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) cpSync(`${from}/${dir}`, `${to}/${dir}`, { recursive: true });
