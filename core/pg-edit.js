// Shared limits for the dedicated PG image-edit dialog. This does not change the generic drawing engines.
export const PG_EDIT_INPUT_MAX = 10 * 1024 * 1024;
export const PG_EDIT_SEND_MAX = 6 * 1024 * 1024;
export const PG_EDIT_SIDE = 2048;
export const PG_EDIT_PIXELS = 40_000_000;
export const PG_EDIT_PROMPT_MAX = 4000;
export const PG_EDIT_ASPECTS = {
  '1:1': '1024x1024',
  '3:2': '1536x1024',
  '2:3': '1024x1536',
};
export const pgEditAspect = (w, h) => w / h > Math.sqrt(1.5) ? '3:2' : h / w > Math.sqrt(1.5) ? '2:3' : '1:1';

/** Identify only accepted raster types by bytes, not filename/extension or the browser-supplied MIME. */
export function pgEditMime(header) {
  if (header.length < 12) return '';
  const ascii = (start, end) => String.fromCharCode(...header.slice(start, end));
  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (header[0] === 255 && header[1] === 216 && header[2] === 255) return 'image/jpeg';
  return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP' ? 'image/webp' : '';
}

export function pgEditInput({prompt, image, aspect} = {}) {
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  if (!text || text.length > PG_EDIT_PROMPT_MAX) throw Error('请填写 1–4000 字的改图指令');
  if (typeof image !== 'string' || !image) throw Error('请先选择一张底图');
  if (image.length > Math.ceil(PG_EDIT_SEND_MAX / 3) * 4) throw Error('底图处理后仍超过 6 MB，请先缩小图片');
  if (!Object.hasOwn(PG_EDIT_ASPECTS, aspect)) throw Error('请选择有效的输出画幅');
  return {prompt: text, size: PG_EDIT_ASPECTS[aspect], refs: [{image}]};
}
