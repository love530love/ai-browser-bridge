// MCP clients own their task lifetime. Do not hide a two-minute polling loop
// inside a tool request that clients may cancel after one minute.
//
// Some reads are pictures: a screenshot, an element capture, a captcha capture
// and a character-captcha read. They return an image content block so the
// caller can actually look at the pixels, and the remaining metadata as a text
// block without the base64 payload. The metadata carries bytes and sha256 so a
// picture saved with savePath can be matched against the bytes the bridge
// produced. Everything else stays a single JSON text block.
import { createHash } from 'node:crypto';

const IMAGE_TOOLS = new Set(['browser_capture_element', 'browser_captcha_capture']);

function imageBlock(data, mimeType) {
  return { type: 'image', data, mimeType: typeof mimeType === 'string' ? mimeType : 'image/png' };
}

function payloadDigest(data) {
  const bytes = Buffer.from(data, 'base64');
  return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

export async function mcpToolCall(name, args, rawCall) {
  const effectiveArgs = name === 'browser_wait_until_ready'
    ? { ...args, timeoutMs: Math.min(args.timeoutMs ?? 20000, 20000) }
    : args;
  const response = await rawCall(name, effectiveArgs);
  const result = response?.result ?? response;
  if (name === 'browser_screenshot' && typeof result?.data === 'string' && !result.status) {
    const { data, ...meta } = result;
    const text = JSON.stringify({ ...meta, mimeType: result.mimeType ?? 'image/png', ...payloadDigest(data) });
    return { content: [imageBlock(data, 'image/png'), { type: 'text', text }] };
  }
  if (IMAGE_TOOLS.has(name) && typeof result?.data === 'string' && !result.status) {
    const { data, ...meta } = result;
    const text = JSON.stringify({ ...meta, ...payloadDigest(data) });
    return { content: [imageBlock(data, result.mimeType), { type: 'text', text }] };
  }
  if (name === 'browser_captcha_read_character' && typeof result?.image?.data === 'string') {
    const meta = { ...result, image: { ...result.image, data: undefined } };
    return { content: [imageBlock(result.image.data, result.image.mimeType), { type: 'text', text: JSON.stringify(meta) }] };
  }
  return { content: [{ type: 'text', text: JSON.stringify(result) }] };
}
