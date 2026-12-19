// Shared limits for the dedicated PG image-edit dialog. This does not change the generic drawing engines.
export const PG_EDIT_INPUT_MAX = 10 * 1024 * 1024;
export const PG_EDIT_SEND_MAX = 6 * 1024 * 1024;
export const PG_EDIT_SIDE = 2048;
export const PG_EDIT_PIXELS = 40_000_000;
export const PG_EDIT_PROMPT_MAX = 4000;
export const PG_EDIT_STYLE_WORDS_MAX = 400;
export const PG_EDIT_STYLES = Object.freeze({
  none: Object.freeze({label: '不指定（默认）', instruction: ''}),
  source: Object.freeze({label: '保留底图画风', instruction: '保留底图的绘画媒介、呈现方式和整体风格，只改动本次指令要求的内容。'}),
  cgi: Object.freeze({label: '3D CG', instruction: '以 3D CG 渲染呈现，突出真实的立体体积、材质、空间和光影；不要照搬底图的平面线稿或平涂风格。'}),
  illustration: Object.freeze({label: '2D 插画', instruction: '以 2D 插画呈现，使用统一的二维形状和笔触，而不是三维渲染或摄影。'}),
  photo: Object.freeze({label: '写实摄影感', instruction: '呈现写实摄影质感，采用自然光学、真实的材质和合理的景深，而不是平面插画或明显的 CG 外观。'}),
});

/** Build the exact text shared by preview and submit. No setting means we send the same text as before. */
export function pgEditPrompt({instruction, style = 'none', styleWords = ''} = {}) {
  const words = typeof styleWords === 'string' ? styleWords.trim() : '';
  if (!Object.hasOwn(PG_EDIT_STYLES, style)) throw Error('请选择有效的画风');
  if (words.length > PG_EDIT_STYLE_WORDS_MAX) throw Error('自定义风格词不能超过 400 字');
  const text = typeof instruction === 'string' ? instruction.trim() : '';
  if (!text || (style === 'none' && !words)) return text;
  return [
    '本次改图指令（最高优先）：\n' + text,
    words && '自定义风格词（其次）：\n' + words,
    style !== 'none' && '画风预设（补充）：\n' + PG_EDIT_STYLES[style].instruction,
    '如有冲突，按本次改图指令、自定义风格词、画风预设、底图原有画风的顺序处理。保留指令未要求改动的人物、动作和构图。'
  ].filter(Boolean).join('\n\n');
}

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
