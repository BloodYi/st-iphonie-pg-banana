// Small registration hooks for the stock iPhonie modules. No upstream code is distributed.
const once = (text, anchor, replacement) => {
    const first = text.indexOf(anchor);
    if (first === -1 || first !== text.lastIndexOf(anchor)) throw Error('未找到唯一的安装位置：' + anchor);
    return text.slice(0, first) + replacement + text.slice(first + anchor.length);
};
const before = (text, anchor, extra) => once(text, anchor, extra + anchor);
const after = (text, anchor, extra) => once(text, anchor, anchor + extra);

function atEntry(text, name, lines) {
    const header = text.match(new RegExp('^export async function ' + name + '\\(.*\\) \\{$', 'm'));
    if (!header) throw Error('上游入口已变化：' + name);
    return after(text, header[0], '\n' + lines.join('\n'));
}

function transport(source) {
    let text = "import {isPG, pgModels, pgGenerate} from './pg-banana.js';\n" + source;
    text = atEntry(text, 'gptModels', [
        '  if (isPG(settings.model)) return pgModels({settings, key, fetch});',
    ]);
    return atEntry(text, 'gptGenerate', [
        '  if (isPG(settings.model)) {',
        '    if (!refs?.length && needsGptReference(prompt)) throw Error(GPT_NO_REFERENCE);',
        '    return pgGenerate({settings, key, fetch, prompt, size, refs, signal});',
        '  }',
    ]);
}

function controls(source) {
    let text = "import {isPG, openPG, validatePGChange, pgModelField, pgPanel} from './pg-panel.js';\n" + source;
    text = after(text, "v.root.dataset.engine = 'gpt';", [
        '',
        '    if (isPG(g.model)) {',
        '      v.draw(pgPanel({g, actions: moreButton(), keyBox,',
        "        engineRow: drawingWith('gpt'), connectionRow: imageConnectionRow('gpt'),",
        "        saved: saved && (api.keyHint('gpt') || '已保存'), status: gptStatus,",
        '        list: gptList, buttons: gptModelButtons(g.model)}));',
        '      return;',
        '    }',
    ].join('\n'));
    text = after(text, "+ card('gpt', 'div')",
        "\n      + '<div class=\"actions\">' + btn('pg-connect', 'PG Banana · 独立连接') + '</div>'");
    text = before(text, "case 'gpt-models': {",
        "case 'pg-connect': { const note = openPG(api); imageSaved(); ctx.notify(note); break; }\n      ");
    text = after(text, 'function saveImageField(patch, note) {',
        "\n    if (engine === 'gpt') validatePGChange(api, patch);");
    text = before(text, "if (el.dataset.field === 'gpt-model') {",
        "if (el.dataset.field === 'gpt-model' && isPG(api.getState().draw.gpt.model)) { pgModelField(api, el); updateGptModels(); return; }\n    ");
    return text;
}

function drawing(source) {
    const text = "import {isPG, pgParams} from './pg-panel.js';\n" + source;
    return after(text, 'function gptParams(g) {', '\n    if (isPG(g.model)) return pgParams(g);');
}

export const files = [
    ['core/image-engines.js', 'a45e50a16a0c2a1a4e68e348cc126d8510ea3c51d61050e8d18537853148bd82', transport],
    ['ui/engines.js', 'a8a1f9a98877f95876e426bb78b8336d8b35bac9f0142dfd1bfa682d331d87dd', controls],
    ['ui/draw.js', '6dc400c2a2aa9779713c33e8943d1d2d7fe4726a0ffbefd187ea590e9cd312b6', drawing],
];
