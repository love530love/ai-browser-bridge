// Local yidun-style slider range for rehearsing browser_slider_* end to end.
//
// Two loopback origins on purpose: the page (127.0.0.1:8791) and the background
// image (127.0.0.1:8792) answer without an Access-Control-Allow-Origin header,
// so the page-side pixel read fails exactly like a hosted jigsaw CDN. The piece
// image is same-origin, which is the common real shape: one readable side and
// one unreadable side.
//
// The DOM deliberately mirrors the yidun defect this range exists to catch:
//   - the drag HANDLE (.yidun_slider) appears BEFORE the puzzle piece in tree
//     order, so a selector that takes the first match picks the handle;
//   - a full-screen .yidun_mask covers the track, so a hidden tab's
//     elementFromPoint(start) resolves to the mask, not the handle.
//
// Truth stays on the server: the page reports the drag delta, the server decides
// pass/fail and exposes it on /state. A page that hides its own modal is not
// evidence on its own.
import http from 'node:http';
import { deflateSync } from 'node:zlib';

const HOST = '127.0.0.1';
const PAGE_PORT = 8791;
const IMAGE_PORT = 8792;
const BG_W = 300;
const BG_H = 150;
const PIECE_W = 40;
const PIECE_H = 150;
const OFFSET = 120;
const TOLERANCE = 5;

const luma = (x, y) => (x * 37 + y * 91) % 251;

const crcTable = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
const crc32 = buffer => {
  let c = 0xFFFFFFFF;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
};
const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const name = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, crc]);
};
function png(width, height, pixel) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const value = pixel(x, y);
      const offset = y * (width * 3 + 1) + 1 + x * 3;
      raw[offset] = value; raw[offset + 1] = value; raw[offset + 2] = value;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

const BACKGROUND_PNG = png(BG_W, BG_H, (x, y) => luma(x, y));
const PIECE_PNG = png(PIECE_W, PIECE_H, (x, y) => luma(x + OFFSET, y));

const state = { passed: null, delta: null, at: null, attempts: 0 };

const page = `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>yidun-like slider range</title>
<style>
  body { margin: 0; font: 14px/1.5 system-ui, sans-serif; background: #f6f7f9; }
  .yidun_modal { position: relative; width: 380px; margin: 60px auto; padding: 20px; background: #fff; border: 1px solid #d8dde6; border-radius: 8px; }
  .track { position: relative; width: 300px; height: 150px; margin: 12px 0; }
  .verify-img-panel { position: absolute; left: 0; top: 0; width: 300px; height: 150px; }
  .puzzle-piece { position: absolute; left: 0; top: 0; width: 40px; height: 150px; background-repeat: no-repeat; background-size: 40px 150px; }
  .yidun_slider { position: relative; width: 40px; height: 40px; line-height: 40px; text-align: center; background: #2f6fed; color: #fff; border-radius: 6px; cursor: pointer; user-select: none; }
  .yidun_mask { position: absolute; left: 0; top: 0; width: 100%; height: 100%; background: rgba(0,0,0,.04); }
  #msg { min-height: 20px; color: #c0392b; }
</style></head>
<body>
<div class="yidun_modal" id="modal">
  <div>安全验证</div>
  <div class="track">
    <img class="verify-img-panel" id="bg" src="http://${HOST}:${IMAGE_PORT}/bg.png" alt="">
    <div class="puzzle-piece" id="piece" style="background-image:url('/piece.png')"></div>
    <div class="yidun_mask" id="mask"></div>
  </div>
  <div class="yidun_slider" id="handle">→</div>
  <div id="msg"></div>
</div>
<script>
  // The handle is a child of the modal and appears after the track in this
  // markup, but the range also supports ?handleFirst=1 to put it before the
  // piece in tree order, which is the yidun shape that broke selection.
  if (new URLSearchParams(location.search).get('handleFirst') === '1') {
    const handle = document.getElementById('handle');
    document.getElementById('modal').insertBefore(handle, document.querySelector('.track'));
  }
  let down = null;
  const finish = delta => {
    // The server is the judge. Reflect its verdict in the DOM so the bridge can
    // observe an outcome instead of only trusting the dispatch: a hidden tab
    // still runs promise callbacks, so this works without a foreground window.
    fetch('/report?delta=' + encodeURIComponent(delta))
      .then(response => response.json())
      .then(verdict => {
        if (verdict.passed) {
          document.getElementById('modal').style.display = 'none';
        } else {
          document.getElementById('msg').textContent = '验证失败，请重试';
        }
      })
      .catch(() => {});
  };
  document.addEventListener('mousedown', event => {
    down = { x: event.clientX };
  });
  document.addEventListener('mouseup', event => {
    if (!down) return;
    const delta = Math.round(event.clientX - down.x);
    down = null;
    finish(delta);
  });
</script>
</body></html>`;

const pageServer = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PAGE_PORT}`);
  if (url.pathname === '/piece.png') {
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    return res.end(PIECE_PNG);
  }
  if (url.pathname === '/report') {
    const delta = Number(url.searchParams.get('delta'));
    state.attempts += 1;
    state.delta = Number.isFinite(delta) ? delta : null;
    state.passed = Number.isFinite(delta) && Math.abs(delta - OFFSET) <= TOLERANCE;
    state.at = new Date().toISOString();
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(state));
  }
  if (url.pathname === '/state') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ...state, expectedDelta: OFFSET, tolerance: TOLERANCE }));
  }
  if (url.pathname === '/reset') {
    state.passed = null; state.delta = null; state.at = null; state.attempts = 0;
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(state));
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(page);
});

// No Access-Control-Allow-Origin on purpose: this is the cross-origin CDN shape
// that makes the page-side canvas read fail and forces the CDP capture path.
const imageServer = http.createServer((req, res) => {
  if (req.url?.startsWith('/bg.png')) {
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    return res.end(BACKGROUND_PNG);
  }
  res.writeHead(404);
  res.end('not found');
});

pageServer.listen(PAGE_PORT, HOST, () => {
  imageServer.listen(IMAGE_PORT, HOST, () => {
    console.log(`SLIDER_LAB_READY page=http://${HOST}:${PAGE_PORT}/?handleFirst=1 image=http://${HOST}:${IMAGE_PORT}/bg.png offset=${OFFSET}`);
  });
});

const shutdown = () => { pageServer.close(); imageServer.close(); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
