// Standalone PG → Gemini image transport. No ambient cookies, global fetch interception or persisted keys.
export const PG_DEFAULT = 'pg:gemini-nano-banana-2.1';
export const isPG = model => /^pg:/i.test(String(model || '').trim());

export function pgRoot(value) {
    const raw = String(value || '').trim();
    let url;
    try { url = new URL(raw); } catch { throw Error('请先填写 PG 的 HTTPS 接口地址'); }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
        /[?#\\\s]/.test(raw) || url.username || url.password ||
        url.hostname === 'api.openai.com' || !/^https?:\/\//i.test(raw)) {
        throw Error('PG 地址需要独立的 HTTPS 站点，不带用户名、密钥、问号或锚点');
    }
    // iPhonie canonicalizes a GPT connection to …/v1, including …/v1beta/v1.
    const path = url.pathname.replace(/\/+$/, '').replace(/\/v1$/i, '').replace(/\/v1beta$/i, '');
    if (/\/(?:images\/(?:generations|edits)|models(?:\/.*)?)$/i.test(path)) {
        throw Error('请填写 PG 站点根地址，不要带具体模型或生图路径');
    }
    return url.origin + path;
}

export function modelId(input) {
    const id = String(input || '').trim().replace(/^pg:/i, '').replace(/^models\//, '');
    if (!/^[a-z0-9][a-z0-9._-]{0,76}$/i.test(id)) throw Error('PG 模型名无效：请填写 pg: 加模型 ID');
    return id;
}

// Match actual bytes, never trust a filename, mimeType or an arbitrary URL returned by the gateway.
function imageBytes(data) {
    if (typeof data !== 'string' || !data || data.length > 32 * 1024 * 1024) throw Error('PG 图片数据为空或过大');
    let binary;
    try { binary = atob(data); } catch { throw Error('PG 图片的 base64 编码无效'); }
    const mimeType = binary.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png' :
        binary.startsWith('\xff\xd8\xff') ? 'image/jpeg' :
        binary.startsWith('RIFF') && binary.slice(8, 12) === 'WEBP' ? 'image/webp' : '';
    if (!mimeType || binary.length < 24) throw Error('PG 图片不是可识别的 PNG、JPEG 或 WebP');
    return {binary, mimeType};
}

export function pgBody({prompt, size = '1024x1024', refs = []}) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw Error('请先填写绘图提示词');
    const [width, height] = String(size).split('x').map(Number);
    if (!(width > 0 && height > 0)) throw Error('PG 画幅无效');
    const aspectRatio = width === height ? '1:1' : width > height ? '3:2' : '2:3';
    if (refs.length > 14) throw Error('PG 最多接受 14 张参考图，部分模型上限更低');
    const parts = [{text: prompt}];
    let total = 0;
    for (const ref of refs) {
        const image = ref?.image;
        total += image?.length || 0;
        if (total > 18 * 1024 * 1024) throw Error('PG 参考图过大，请压缩后再试');
        const {mimeType} = imageBytes(image);
        parts.push({inlineData: {mimeType, data: image}});
    }
    return {
        contents: [{role: 'user', parts}],
        generationConfig: {responseModalities: ['TEXT', 'IMAGE'], imageConfig: {aspectRatio}},
    };
}

export function pgImage(json) {
    if (json?.error) throw Error('PG 返回业务错误，请核对模型和额度');
    const candidates = Array.isArray(json?.candidates) ? json.candidates : [];
    for (const candidate of candidates) {
        const parts = candidate?.content?.parts;
        if (!Array.isArray(parts)) continue;
        for (const p of parts) {
            if (p?.thought) continue;
            const image = p?.inlineData ?? p?.inline_data;
            if (!image?.data || /^audio\//i.test(image.mimeType || image.mime_type || '')) continue;
            const {binary, mimeType} = imageBytes(image.data);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
            return new Blob([bytes], {type: mimeType});
        }
    }
    if (json?.promptFeedback?.blockReason || candidates.some(c => /SAFETY|PROHIBITED|BLOCKLIST|RECITATION/.test(c?.finishReason))) {
        throw Error('PG 的内容审核未通过，本次没有生成图片');
    }
    throw Error('PG 未返回图片，请确认所选模型支持 Gemini 原生生图');
}

// Do not expose raw gateway bodies, keys or prompts in user-visible errors. Avoid the host's
// special .status retry paths (429 queue and 404 edit fallback): one action = one billed POST.
function pgError(code) {
    const hint = ({
        400: '请检查生图模型、画幅或参考图', 401: '请检查这组连接的 API 密钥',
        403: '当前密钥没有使用权限', 404: '请检查接口根地址和模型名',
        413: '参考图太大，请压缩后重试', 429: '请求过多或额度不足，请稍后再试',
        503: '服务繁忙，请稍后再试',
    })[code] || '请检查网关状态和模型权限';
    return Error('PG 请求失败（HTTP ' + code + '）：' + hint);
}

// Check the decoded stream, not just Content-Length: a gateway may use chunked transfer or compression.
// Do not call .json() or .text() here; iPhonie wraps them to log the response body.
async function readPG(response, max) {
    const stop = () => response.body?.cancel?.().catch(() => {});
    if (!response.ok) { stop(); throw pgError(response.status); }
    if (Number(response.headers?.get('content-length')) > max) { stop(); throw Error('PG 响应过大'); }
    const reader = response.body?.getReader();
    if (!reader) throw Error('PG 响应为空，或当前浏览器不支持流式读取');
    const decoder = new TextDecoder(), chunks = [];
    let count = 0;
    try {
        for (;;) {
            let next;
            try { next = await reader.read(); } catch { throw Error('PG 响应读取失败'); }
            if (next.done) break;
            count += next.value.byteLength;
            if (count > max) {
                reader.cancel().catch(() => {});
                throw Error('PG 响应过大');
            }
            chunks.push(decoder.decode(next.value, {stream: true}));
        }
        chunks.push(decoder.decode());
    } finally {
        reader.releaseLock();
    }
    try { return JSON.parse(chunks.join('')); } catch { throw Error('PG 未返回有效 JSON，请检查地址'); }
}

async function request({url, key, payload, fetch, signal}) {
    const auth = String(key || '').trim().replace(/^Bearer +/i, '');
    if (!/^[\x21-\x7e]{1,4096}$/.test(auth)) throw Error('请先为 PG 连接填写有效密钥');
    const headers = {Authorization: 'Bearer ' + auth};
    if (payload) headers['Content-Type'] = 'application/json';
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.throwIfAborted();
    signal?.addEventListener('abort', abort, {once: true});
    const timer = setTimeout(abort, payload ? 240000 : 20000);
    try {
        let response;
        try {
            response = await fetch(url, {
                method: payload ? 'POST' : 'GET', headers, body: payload ? JSON.stringify(payload) : undefined,
                signal: controller.signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
            });
        } catch {
            throw Error('无法连接 PG，请检查地址、跨域设置及网络；不会自动重发');
        }
        return await readPG(response, (payload ? 40 : 2) * 1024 * 1024);
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        signal?.throwIfAborted();
        if (controller.signal.aborted) throw Error('PG 请求超时，请先核实结果再重试');
    }
}

export async function pgGenerate({settings, key, prompt, size, refs, signal, fetch = globalThis.fetch}) {
    const url = pgRoot(settings.url) + '/v1beta/models/' + modelId(settings.model) + ':generateContent';
    return pgImage(await request({url, key, payload: pgBody({prompt, size, refs}), fetch, signal}));
}

export async function pgModels({settings, key, signal, fetch = globalThis.fetch}) {
    const url = pgRoot(settings.url) + '/v1/models';
    const json = await request({url, key, fetch, signal});
    const rows = json?.data ?? json?.models;
    if (!Array.isArray(rows)) throw Error('PG 返回的不是模型列表，可直接手填 pg: 加模型 ID');
    const names = new Set();
    for (const row of rows) {
        const raw = typeof row === 'string' ? row : row?.id || row?.name;
        if (!/banana|image/i.test(raw)) continue;
        try { names.add('pg:' + modelId(raw)); } catch { /* not a valid model id */ }
    }
    if (!names.size) throw Error('这把 PG 密钥没有列出可用生图模型，请检查白名单或手填授权的模型 ID');
    return [...names].slice(0, 100);
}
