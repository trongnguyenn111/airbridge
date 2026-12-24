// Nén sẵn JS/CSS/HTML bằng gzip + brotli lúc build: server trả bản nén cho
// Safari/Chrome qua Wi-Fi, giảm byte tải lần đầu mà không nén lại mỗi request.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const exts = new Set(['.js', '.css', '.html', '.json', '.svg', '.txt', '.webmanifest']);
let files = 0;
let raw = 0;
let gz = 0;
let br = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (exts.has(path.extname(entry.name)) && fs.statSync(full).size >= 1024) {
      const data = fs.readFileSync(full);
      const gzData = zlib.gzipSync(data, { level: 9 });
      const brData = zlib.brotliCompressSync(data, {
        params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
      });
      fs.writeFileSync(`${full}.gz`, gzData);
      fs.writeFileSync(`${full}.br`, brData);
      files += 1;
      raw += data.length;
      gz += gzData.length;
      br += brData.length;
    }
  }
}
walk(dist);
process.stdout.write(`precompress: ${files} files raw=${raw} gzip=${gz} brotli=${br}\n`);
