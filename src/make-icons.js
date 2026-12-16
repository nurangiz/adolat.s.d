const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const imgDir = path.join(__dirname, '..', 'public', 'images');
if (!fs.existsSync(imgDir)) fs.mkdirSync(imgDir, { recursive: true });

// Pure Node PNG generator (valid RGBA PNG for Android/Chrome/iOS PWA installability)
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = (c >>> 8) ^ crcTable[(c ^ buf[i]) & 0xff];
  }
  return (c ^ -1) >>> 0;
}
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crc = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crc, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function generatePng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.44;
  const cornerR = size * 0.2;

  function insideRoundedRect(x, y) {
    const dx = Math.max(0, Math.abs(x - cx) - (cx - cornerR));
    const dy = Math.max(0, Math.abs(y - cy) - (cy - cornerR));
    return (dx * dx + dy * dy) <= (cornerR * cornerR);
  }

  function isEmblemPixel(x, y) {
    const nx = (x - cx) / radius;
    const ny = (y - cy) / radius;
    const dist = Math.sqrt(nx * nx + ny * ny);

    // Outer white ring
    if (dist > 0.78 && dist < 0.86) return [255, 255, 255, 255];

    // Stylized Balance Scale / "A" emblem
    // Central pillar
    if (Math.abs(nx) < 0.055 && ny > -0.52 && ny < 0.42) return [255, 255, 255, 255];
    // Top gold crown dot
    if (Math.hypot(nx, ny + 0.56) < 0.085) return [255, 215, 0, 255];
    // Base pedestal
    if (Math.abs(nx) < 0.34 && ny >= 0.40 && ny < 0.50) return [255, 255, 255, 255];
    if (Math.abs(nx) < 0.22 && ny >= 0.32 && ny < 0.40) return [255, 255, 255, 255];
    // Horizontal beam
    if (Math.abs(nx) < 0.52 && Math.abs(ny + 0.32) < 0.05) return [255, 255, 255, 255];
    // Left scale strings + pan
    if (ny > -0.30 && ny < 0.05 && Math.abs(Math.abs(nx + 0.42) - (ny + 0.30) * 0.45) < 0.025) {
      return [255, 255, 255, 220];
    }
    if (Math.abs(nx + 0.42) < 0.18 && ny >= 0.04 && ny < 0.14) return [255, 215, 0, 255];
    // Right scale strings + pan
    if (ny > -0.30 && ny < 0.05 && Math.abs(Math.abs(nx - 0.42) - (ny + 0.30) * 0.45) < 0.025) {
      return [255, 255, 255, 220];
    }
    if (Math.abs(nx - 0.42) < 0.18 && ny >= 0.04 && ny < 0.14) return [255, 215, 0, 255];

    return null;
  }

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      if (!insideRoundedRect(x + 0.5, y + 0.5)) {
        raw[px] = 0; raw[px + 1] = 0; raw[px + 2] = 0; raw[px + 3] = 0;
        continue;
      }
      const emblem = isEmblemPixel(x + 0.5, y + 0.5);
      if (emblem) {
        raw[px] = emblem[0];
        raw[px + 1] = emblem[1];
        raw[px + 2] = emblem[2];
        raw[px + 3] = emblem[3];
      } else {
        // Adolat deep red gradient (#B71C1C -> #D32F2F)
        const t = (x + y) / (2 * size);
        raw[px] = Math.round(183 + t * 28);
        raw[px + 1] = Math.round(28 + t * 19);
        raw[px + 2] = Math.round(28 + t * 19);
        raw[px + 3] = 255;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

fs.writeFileSync(path.join(imgDir, 'icon-192.png'), generatePng(192));
fs.writeFileSync(path.join(imgDir, 'icon-512.png'), generatePng(512));

const svgIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" rx="100" fill="#B71C1C"/>
  <circle cx="256" cy="256" r="200" fill="none" stroke="#FFFFFF" stroke-width="14"/>
  <rect x="244" y="130" width="24" height="210" fill="#FFFFFF"/>
  <circle cx="256" cy="118" r="20" fill="#FFD700"/>
  <rect x="140" y="175" width="232" height="20" rx="10" fill="#FFFFFF"/>
  <rect x="176" y="340" width="160" height="24" rx="8" fill="#FFFFFF"/>
  <rect x="120" y="265" width="84" height="22" rx="8" fill="#FFD700"/>
  <rect x="308" y="265" width="84" height="22" rx="8" fill="#FFD700"/>
</svg>`;
fs.writeFileSync(path.join(imgDir, 'icon.svg'), svgIcon, 'utf8');
console.log('Valid PNG & SVG icons generated successfully!');
