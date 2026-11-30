// browser_read format:"markdown". The renderer runs inside the page (page.js is
// serialised by chrome.scripting and cannot be imported), so its contract is
// pinned at the source level: same budgets as the text read, an explicit
// truncation marker, no raw URLs for javascript:/data:, sensitive regions
// excluded, and cheap mode untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS, validateCall } from '../src/tools.js';
import { capabilityGuide } from '../src/capability-guide.js';

const read = relative => readFileSync(new URL('../' + relative, import.meta.url), 'utf8');
const page = read('extension/page.js');
const tools = read('src/tools.js');

test('browser_read advertises format text|markdown and validates it', () => {
  const tool = TOOLS.find(entry => entry.name === 'browser_read');
  assert.deepEqual(tool.inputSchema.properties.format.enum, ['text', 'markdown']);
  assert.ok(!tool.inputSchema.required.includes('format'), 'format is optional and defaults to text');
  assert.match(tool.description, /format:"markdown"/);
  assert.doesNotThrow(() => validateCall('browser_read', { tabId: 1 }));
  assert.doesNotThrow(() => validateCall('browser_read', { tabId: 1, format: 'markdown', maxChars: 20000 }));
  assert.throws(() => validateCall('browser_read', { tabId: 1, format: 'html' }), /Invalid format/);
});

test('the markdown projection blocks raw script urls and keeps sensitive regions out', () => {
  assert.match(page, /const collectMarkdown = \(\{ max = 16000, deadline = Infinity \} = \{\}\) => \{/);
  // Only javascript-safe URL schemes reach a link or an image.
  assert.match(page, /const safeUrl = raw => \{/);
  assert.match(page, /if \(!value \|\| value\.length > 500 \|\| \/\^\(javascript\|vbscript\|data\|blob\):\/i\.test\(value\)\) return '';/);
  // Skipped subtrees mirror the text read: never scripts, form controls or
  // third-party private regions.
  assert.match(page, /const INLINE_SKIP = new Set\(\['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'CANVAS', 'SVG', 'OBJECT', 'EMBED', 'VIDEO', 'AUDIO', 'INPUT', 'TEXTAREA', 'SELECT', 'HEAD', 'META', 'LINK'\]\);/);
  assert.match(page, /if \(INLINE_SKIP\.has\(el\.tagName\) \|\| sensitive\(el\)\) return '';/);
  assert.match(page, /if \(INLINE_SKIP\.has\(el\.tagName\) \|\| sensitive\(el\)\) continue;/);
});

test('markdown supports the documented block shapes and a hard truncation marker', () => {
  assert.match(page, /if \(\/\^H\[1-6\]\$\/\.test\(tag\)\)/);
  assert.match(page, /'#'.repeat\(Number\(tag\[1\]\)\)/);
  assert.match(page, /const renderList = \(el, depth = 0\) => \{/);
  assert.match(page, /const marker = ordered \? `\$\{index\+\+\}\. ` : '- ';/);
  assert.match(page, /const renderTable = el => \{/);
  assert.match(page, /Array\(width\)\.fill\('---'\)/);
  assert.match(page, /push\('```' \+ lang \+ '\\n' \+ bounded \+ '\\n```'\);/);
  assert.match(page, /parts\.map\(line => `> \$\{line\}`\)\.join\('\\n> '\)/);
  assert.match(page, /…\[markdown truncated at \$\{max\} characters\]/);
  // The budget is the caller's maxChars and the same wall-clock deadline.
  assert.match(page, /const useMarkdown = args\.format === 'markdown';/);
  assert.match(page, /const collected = useMarkdown \? collectMarkdown\(\{ max, deadline \}\) : collectReadableText\(\{ max, maxTextNodes, deadline \}\);/);
  assert.match(page, /format: useMarkdown \? 'markdown' : 'text'/);
  // Cheap mode is untouched and says so instead of silently returning text.
  assert.match(page, /formatIgnored: 'cheap mode returns plain text; call again with mode:"normal" for Markdown'/);
  assert.match(tools, /format: \{ type: 'string', enum: \['text', 'markdown'\]/);
});

test('a markdown goal routes to browser_read without asking for the foreground', () => {
  const guide = capabilityGuide({ goal: '把当前网页正文导出成 markdown' });
  assert.equal(guide.primary.intent, 'markdown-page-text');
  assert.equal(guide.focusRequired, false);
  assert.ok(guide.primary.tools.includes('browser_read'));
  const text = capabilityGuide({ goal: '读出这一页的文字' });
  assert.notEqual(text.primary?.intent, 'markdown-page-text', 'a plain read goal must not be swallowed by the markdown intent');
});
