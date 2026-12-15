// Loaded inside ui/ by the add-on installer. Use iPhonie controls and per-connection key storage.
import {isPG, modelId, pgRoot, PG_DEFAULT} from '../core/pg-banana.js';
import {btn, esc, field, heading, input, toggle} from './common.js';

export {isPG};

export function openPG(api) {
    const existing = api.imageConnectionList('gpt').find(p => isPG(p.model));
    if (existing) {
        api.selectImageConnection('gpt', existing.id);
        return '已切到 PG Banana';
    }
    // Never take the active account's address or token into the new connection.
    api.saveImageConnection('gpt', {name: 'PG Banana', url: '', model: PG_DEFAULT});
    return '已新建独立连接，请先填写 PG 地址，再填写密钥';
}

export function validatePGChange(api, patch) {
    const g = api.getState().draw.gpt;
    if (!isPG(g.model)) return;
    if ('url' in patch) {
        const url = pgRoot(patch.url);
        if (api.keyStatus('gpt') && (!g.url || pgRoot(g.url) !== url)) {
            throw Error('更换 PG 地址前，请先在右上角清除这组密钥');
        }
        patch.url = url;
    }
    if ('key' in patch) pgRoot(g.url);
}

export function pgModelField(api, el) {
    const value = 'pg:' + modelId(el.value);
    api.saveDraw({gpt: {model: value}});
    el.value = value;
}

export function pgPanel({g, actions, engineRow, connectionRow, keyBox, saved, status, list, buttons}) {
    return heading('PG Banana', actions, 'Gemini · 原生生图') +
        '<div class="group pad">' + engineRow + connectionRow +
        field('PG 接口地址', input('gpt-url', g.url, 'url',
            'autocomplete="off" spellcheck="false" placeholder="https://pg.example.com"'),
            '填写自己的 PG 根地址或 /v1。用 HTTPS，允许当前酒馆跨域，不填密钥参数。') +
        keyBox('PG 密钥', saved, '仅填写有生图权限的 API Key', '使用独立连接，密钥不会从原 GPT 或 NovelAI 连接复制。') +
        field('Banana 模型', '<div class="music-selfhost">' +
            input('gpt-model', g.model, 'text', 'autocomplete="off" spellcheck="false" maxlength="80"') +
            btn('gpt-models', '读取', 'secondary small') + '</div>',
            '可直接填原始模型 ID，保存后自动加 pg:，实际请求时会去掉。读取只查模型清单，不发起生图。') +
        '<p class="hint" data-gpt-status aria-live="polite">' + esc(status) + '</p>' +
        '<div class="combo-menu model-list" data-gpt-model-list' + (list.length ? '' : ' hidden') + '>' + buttons + '</div>' +
        '<p class="hint">确认密钥有图片模型权限。启用后，手动画图和正文配图都向 PG 发送画面描述与已选参考图，费用按网关计。</p></div>' +
        '<div class="actions">' + btn('open-draw', '打开绘图') + '</div>';
}

export function pgParams(g) {
    const choices = [['portrait', '竖图 2:3'], ['landscape', '横图 3:2'], ['square', '方图 1:1']];
    const ratios = choices.map(([id, label]) =>
        '<button type="button" data-action="gpt-orientation" data-value="' + id +
        '" aria-pressed="' + (g.orientation === id) + '">' + label + '</button>').join('');
    return '<div class="group pad"><div class="setting-row"><span>PG Banana</span>' +
        btn('go-key', '切换模型', 'text-button') + '</div><p class="hint">' + esc(g.model.slice(3)) +
        '</p><div class="segmented">' + ratios + '</div>' +
        '<p class="hint">正文配图跟随各段画幅，实际像素由模型决定。</p></div>' +
        '<div class="group">' + toggle('gptAsk', '每张先问', g.ask, '与 GPT 生图共用此开关。关闭后可能自动产生生图费用。') + '</div>';
}
