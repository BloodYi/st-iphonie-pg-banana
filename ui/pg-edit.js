import {btn, field, select, textArea} from './common.js';
import {icon} from './icons.js';
import {loadImage} from './draw-images.js';
import {saveFile} from '../download.js';
import {PG_EDIT_INPUT_MAX, PG_EDIT_SEND_MAX, PG_EDIT_SIDE, PG_EDIT_PIXELS, PG_EDIT_PROMPT_MAX, PG_EDIT_STYLE_WORDS_MAX, PG_EDIT_STYLES, pgEditMime, pgEditAspect, pgEditPrompt} from '../core/pg-edit.js';

export const pgEditEntry = () => btn('pg-edit', icon('paint') +
  '<span><strong>PG Banana 图生图</strong><small>选一张底图，按指令改图</small></span>' + icon('next'), 'list-row pg-edit-entry', 'aria-haspopup="dialog"');

export async function preparePgEditImage(win, file) {
  if (!file?.size) throw Error('请选择一张非空的图片');
  if (file.size > PG_EDIT_INPUT_MAX) throw Error('底图不能超过 10 MB，请缩小后再选');
  const mime = pgEditMime(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!mime) throw Error('只支持 PNG、JPEG、WebP 图片');
  // Decode only these verified raster types, then redraw locally: no filenames or source EXIF/tEXt go to PG.
  const img = await loadImage(win, file.slice(0, file.size, mime));
  const w = img.naturalWidth, h = img.naturalHeight;
  if (!w || !h || w * h > PG_EDIT_PIXELS) throw Error('底图像素太多，请缩小后再选');
  const canvas = win.document.createElement('canvas');
  try {
    for (const side of [PG_EDIT_SIDE, 1024]) {
      const k = Math.min(1, side / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * k));
      canvas.height = Math.max(1, Math.round(h * k));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw Error('当前浏览器无法处理底图');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      // WebP preserves transparent pixels. Browsers without a WebP encoder return PNG.
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .94));
      if (blob?.size && blob.size <= PG_EDIT_SEND_MAX) return {blob, width: canvas.width, height: canvas.height, aspect: pgEditAspect(w, h)};
    }
    throw Error('底图处理后仍太大或无法编码，请缩小图片');
  } finally { canvas.width = canvas.height = 0; }
}

async function imageBase64(win, blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < data.length; i += 32768) s += String.fromCharCode(...data.subarray(i, i + 32768));
  return win.btoa(s);
}

const setupPG = (ctx, dialog) => {
  dialog.close();
  ctx.open('engines');
  ctx.editEngine?.('gpt');
};

export function openPgEdit(ctx) {
  const {api, win, doc} = ctx;
  const targets = api.pgEditConnections();
  if (!targets.length) {
    const dialog = ctx.dialog('PG Banana 图生图',
      '<p class="help-copy">还没有可用的 PG Banana 连接。在「引擎 → 图像 → GPT 生图」中建立 PG Banana 独立连接，填好接口、模型和有生图权限的密钥。这里不会切换默认绘图引擎。</p><div class="actions">' +
      btn('pg-edit-setup', '去配置 PG', 'primary') + '</div>');
    dialog.overlay.classList.add('pg-edit-overlay');
    dialog.body.querySelector('[data-action=pg-edit-setup]').addEventListener('click', () => setupPG(ctx, dialog));
    return;
  }
  const dialog = ctx.dialog('PG Banana 图生图',
    '<div class="group pad pg-edit-fields">' +
    field('PG 连接', select('pg-edit-target', targets[0].id, targets.map(p => [p.id, p.name + ' · ' + p.model]))) +
    '<p class="hint pg-edit-address" data-pg-address></p>' +
    '<div class="pg-edit-pictures"><figure data-pg-source hidden><img alt="将发送的底图"><figcaption data-pg-size></figcaption></figure>' +
    '<figure data-pg-output hidden><img alt="生成结果"><figcaption>生成结果</figcaption></figure></div>' +
    '<div class="actions pg-edit-source-actions"><input type="file" data-pg-file accept="image/png,image/jpeg,image/webp" aria-label="底图文件" hidden>' +
    btn('pg-edit-pick', '选择本地底图') + btn('pg-edit-remove', '移除底图', 'text-button', 'hidden') + '</div>' +
    '<p class="hint">PNG、JPEG、WebP，限 1 张、10 MB。底图在本地移除元数据、缩到长边不超过 2048 像素，不会保存到相册。</p>' +
    field('改图指令', textArea('pg-edit-prompt', '', 'rows="3" maxlength="' + PG_EDIT_PROMPT_MAX + '" placeholder="例如：把背景改成雨后的街道，保留人物脸和衣服"')) +
    field('画风', select('pg-edit-style', 'none', Object.entries(PG_EDIT_STYLES).map(([id, s]) => [id, s.label]))) +
    field('自定义风格词（可选）', textArea('pg-edit-style-words', '', 'rows="2" maxlength="' + PG_EDIT_STYLE_WORDS_MAX + '" placeholder="例如哑光材质、柔和电影光"')) +
    '<p class="hint">优先按改图指令，再按自定义词、所选画风。画风是给模型的指令，不能保证每次完全一致。</p>' +
    '<details class="pg-edit-final"><summary>预览实际发送的提示词 <small data-pg-final-count></small></summary>' +
    '<pre data-pg-final></pre></details><p class="hint error-copy" data-pg-word-error role="status" hidden></p>' +
    field('输出画幅', select('pg-edit-aspect', 'auto', [['auto', '接近底图'], ['1:1', '方图 1:1'], ['3:2', '横图 3:2'], ['2:3', '竖图 2:3']])) +
    '</div><p class="hint" data-pg-status role="status" aria-live="polite"></p>' +
    '<div class="actions pg-edit-actions">' + btn('pg-edit-run', '生成 1 张', 'primary', 'disabled') +
    btn('pg-edit-download', '下载结果', 'secondary', 'hidden') + '</div>');
  dialog.overlay.classList.add('pg-edit-overlay');
  const q = s => dialog.body.querySelector(s);
  const action = a => q('[data-action=pg-edit-' + a + ']');
  const targetEl = q('[data-field=pg-edit-target]'), promptEl = q('[data-field=pg-edit-prompt]'), aspectEl = q('[data-field=pg-edit-aspect]');
  const fileEl = q('[data-pg-file]'), sourceFig = q('[data-pg-source]'), outputFig = q('[data-pg-output]');
  const styleEl = q('[data-field=pg-edit-style]'), styleWordsEl = q('[data-field=pg-edit-style-words]');
  const preview = q('[data-pg-final]'), counter = q('[data-pg-final-count]'), wordError = q('[data-pg-word-error]');
  const finalWords = () => pgEditPrompt({instruction: promptEl.value, style: styleEl.value, styleWords: styleWordsEl.value});

  const ctl = new win.AbortController();
  let busy = false, reading = false, source, output, sourceUrl, outputUrl;
  const selected = () => targets.find(p => p.id === targetEl.value);
  const unurl = url => { if (url) win.URL.revokeObjectURL(url); };
  const info = (message, error = false) => {
    const status = q('[data-pg-status]');
    status.textContent = message;
    status.classList.toggle('error-copy', error);
  };
  function controls() {
    const frozen = busy || reading;
    for (const el of [targetEl, promptEl, styleEl, styleWordsEl, aspectEl, fileEl, action('pick'), action('remove')]) el.disabled = frozen;
    let full = '', error = '';
    try { full = finalWords(); } catch (e) { error = e.message; }
    if (full.length > PG_EDIT_PROMPT_MAX) error = '合成后的提示词超过 4000 字，请缩短后再生成。';
    preview.textContent = full || '填写改图指令后，这里会显示实际发送的文字。';
    counter.textContent = full ? full.length + ' / ' + PG_EDIT_PROMPT_MAX : '';
    wordError.textContent = error;
    wordError.hidden = !error;
    action('run').disabled = frozen || !source || !full || !!error || !selected();
    action('pick').textContent = source ? '更换底图' : '选择本地底图';
    action('remove').hidden = !source;
    action('download').hidden = !output;
    q('[data-pg-address]').textContent = selected()?.address || '';
  }
  function clearOutput() {
    output = null; unurl(outputUrl); outputUrl = null;
    outputFig.querySelector('img').removeAttribute('src');
    outputFig.hidden = true;
  }
  const labelPriorOutput = () => { if (output) outputFig.querySelector('figcaption').textContent = '上次生成的结果'; };
  dialog.onClose(() => { ctl.abort(); unurl(sourceUrl); unurl(outputUrl); source = output = null; });
  targetEl.addEventListener('change', controls);
  promptEl.addEventListener('input', controls);
  styleEl.addEventListener('change', controls);
  styleWordsEl.addEventListener('input', controls);
  fileEl.addEventListener('change', async () => {
    const file = fileEl.files?.[0];
    fileEl.value = '';
    if (!file || busy || reading) return;
    reading = true;
    controls(); info('正在本地检查底图…');
    try {
      const next = await preparePgEditImage(win, file);
      if (!dialog.live) return;
      const url = win.URL.createObjectURL(next.blob);
      unurl(sourceUrl); sourceUrl = url;
      source = next; labelPriorOutput();
      sourceFig.querySelector('img').src = sourceUrl;
      q('[data-pg-size]').textContent = '底图 · ' + source.width + '×' + source.height;
      sourceFig.hidden = false;
      info('底图已预览，尚未上传。');
    } catch (error) {
      if (dialog.live) info(error.message + (source ? '。原底图未更改。' : ''), true);
    } finally { reading = false; if (dialog.live) controls(); }
  });
  action('pick').addEventListener('click', () => { if (!busy && !reading) fileEl.click(); });
  action('remove').addEventListener('click', () => {
    if (busy || reading) return;
    source = null; unurl(sourceUrl); sourceUrl = null;
    sourceFig.querySelector('img').removeAttribute('src');
    sourceFig.hidden = true;
    labelPriorOutput(); info('底图已移除。'); controls();
  });
  action('run').addEventListener('click', async () => {
    if (action('run').disabled) return;
    const target = selected(), prompt = finalWords();
    if (busy || reading || !source || !target || !prompt || prompt.length > PG_EDIT_PROMPT_MAX) return;
    const base = source, aspect = aspectEl.value === 'auto' ? base.aspect : aspectEl.value;
    busy = true;
    controls();
    try {
      const agreed = await ctx.confirm('发送底图并生成 1 张？',
        '将处理后的底图和预览中的提示词发送到 ' + target.address + '（' + target.model + '）。按该 PG 网关计费，不使用 NovelAI 或正文设置。', {over: true});
      if (!agreed || !dialog.live) return;
      labelPriorOutput(); controls();
      info('PG 正在改图。关闭只会停止本地等待；网关若已接单，仍可能计费。');
      const image = await imageBase64(win, base.blob);
      if (!dialog.live) return;
      const blob = await api.pgEditImage({connectionId: target.id, address: target.address, model: target.model,
        prompt, image, aspect, allowPaid: true, signal: ctl.signal});
      if (!dialog.live) return;
      const url = win.URL.createObjectURL(blob);
      clearOutput();
      outputUrl = url; output = blob;
      outputFig.querySelector('figcaption').textContent = '生成结果';
      outputFig.querySelector('img').src = outputUrl;
      outputFig.hidden = false;
      info('已生成 1 张。保存请点「下载结果」，关闭后不保留这次结果。');
    } catch (error) {
      if (dialog.live) info((error.message || '图生图没有完成；请核实网关后再重试。') + (output ? ' 上次的结果仍可下载。' : ''), true);
    }
    finally { busy = false; if (dialog.live) { controls(); action('run').focus({preventScroll: true}); } }
  });
  outputFig.querySelector('img').addEventListener('error', () => {
    if (dialog.live && output) { clearOutput(); controls(); info('网关返回的图片无法预览，请先核实本次结果再重试。', true); }
  });
  action('download').addEventListener('click', async () => {
    if (!output) return;
    try { await saveFile(doc, output, 'PG-Banana-改图-' + Date.now()); }
    catch (error) { if (dialog.live) info(error.message, true); }
  });
  controls();
}
