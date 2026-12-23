// Document text to safe HTML. Markdown: referenced images are never loaded (alt text instead) and active content is
// removed. Word HTML: only embedded (data:) images are kept. Plain text: paragraphs with their line breaks.
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { esc } from './model.js';

marked.use({ renderer: { image: ({ text }) => esc(text) } });
const FORBID = ['style', 'form', 'button', 'textarea', 'select', 'input', 'iframe', 'object', 'embed', 'video', 'audio', 'source'];
export const renderMd = md =>
  DOMPurify.sanitize(marked.parse(md), { ALLOW_DATA_ATTR: false, FORBID_TAGS: ['img', ...FORBID] });

DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
  if (node.nodeName === 'IMG' && data.attrName === 'src' && !/^data:image\/(png|jpe?g|gif|webp|bmp|svg\+xml);base64,/i.test(data.attrValue)) data.keepAttr = false;
});
export const renderHtml = html =>
  DOMPurify.sanitize(html, { ALLOW_DATA_ATTR: false, FORBID_TAGS: FORBID, ADD_DATA_URI_TAGS: ['img'] });

export const renderText = text =>
  String(text || '').split(/\n{2,}/).map(p => p.trim() ? `<p>${esc(p).replace(/\n/g, '<br>')}</p>` : '').join('');

export function renderBody(node) {
  if (node.render === 'html') return renderHtml(node.html || '');
  if (node.render === 'text') return renderText(node.body);
  return renderMd(node.body || '');
}
