import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TTSBackend } from '../core/backend.js';
import { freshState } from '../core/state.js';
import { PG_EDIT_SEND_MAX, PG_EDIT_STYLES, pgEditMime, pgEditAspect, pgEditInput, pgEditPrompt } from '../core/pg-edit.js';

import { refPanel } from '../ui/draw-refs.js';
import { createPictureHost } from '../host-pictures.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jA9sAAAAASUVORK5CYII=';
const reply = () => Response.json({candidates: [{content: {parts: [{inlineData: {mimeType: 'image/png', data: png}}]}}]});
const pgURL = 'https://pg.fixture.test/relay';
const pgModel = 'gemini-nano-banana-2.1';
const pgKey = 'PG_FAKE_TEST_KEY';
const fakePrompt = '把背景改为雨后的街道，保留人物外貌和姿势。';
async function fixture(run = async () => reply()) {
    const calls = [], ledger = [], snapshots = [], mem = new Map();
    const keyStore = {load: () => new Map(mem), open: async () => {}, save: (k, v) => mem.set(k, v), flush: async () => {}};
    const b = new TTSBackend({
        settings: freshState(), indexedDB: undefined, keyStore, notify() {}, persist: s => snapshots.push(s),
        library: {listVibes: async () => [], getPhone: async () => ({volume: 1}), addPhoto() {assert.fail('should not save');}},
        imageFetch: (url, init) => {calls.push({url, init}); return run(url, init);},
        tavernHeaders: () => ({'X-Tavern-Secret': 'never send'}),
    });
    b.resumeSongs = async () => {};
    b.drawQueue.gap = () => 0;
    b.ledger.image = engine => ledger.push(engine);
    await b.initialize();
    const c = b.saveImageConnection('gpt', {name: 'PG - test', url: pgURL+'/v1beta', model: 'pg:'+pgModel, key: pgKey});
    const other = b.saveImageConnection('gpt', {name: 'Plain GPT', url: 'https://gpt.fixture.test', model: 'gpt-image-1', key: 'OPENAI_FAKE_TEST_KEY'});
    b.saveImageConnection('nai', {name: 'NAI', url: 'https://nai.fixture.test', key: 'NAI_FAKE_TEST_KEY'});
    b.saveDraw({engine: 'nai', auto: true, gpt: {ask: false}});
    const input = {connectionId: c.id, address: pgURL, model: pgModel, prompt: fakePrompt, image: png, aspect: '3:2', allowPaid: true};
    return {api: b.api(), b, input, calls, ledger, snapshots, c, other, mem};
}

test('a dormant PG connection can edit from NovelAI without touching the selected engines, keys, album or logs', async () => {
    const {api, b, input, calls, ledger, snapshots, c, other, mem} = await fixture();
    const before = structuredClone(b.getState()), saved = snapshots.length, keySnap = [...mem], logs = api.getRequestLogs();
    assert.deepEqual(api.pgEditConnections(), [{id: c.id, name: 'PG - test', address: pgURL, model: pgModel, current: false}]);
    assert.equal(before.draw.connections.gpt.active, other.id);
    assert.equal(before.draw.engine, 'nai');
    const blob = await api.pgEditImage({...input, prompt: '  '+fakePrompt+'  ', privateChat: ['NEVER SEND'], roleRefs: [{image: 'NEVER SEND'}]});
    assert.equal(blob.type, 'image/png');
    assert.equal(Buffer.from(await blob.arrayBuffer()).toString('base64'), png);
    assert.deepEqual(b.getState(), before);
    assert.equal(snapshots.length, saved);
    assert.deepEqual([...mem], keySnap);
    assert.deepEqual(api.getRequestLogs(), logs);
    assert.deepEqual(ledger, ['gpt']);
    const [{url, init}] = calls;
    assert.equal(calls.length, 1);
    assert.equal(url, pgURL+'/v1beta/models/'+pgModel+':generateContent');
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.deepEqual(init.headers, {Authorization: 'Bearer '+pgKey, 'Content-Type': 'application/json'});
    assert.deepEqual(JSON.parse(init.body), {
        contents: [{role: 'user', parts: [{text: fakePrompt}, {inlineData: {mimeType: 'image/png', data: png}}]}],
        generationConfig: {responseModalities: ['TEXT', 'IMAGE'], imageConfig: {aspectRatio: '3:2'}},
    });
});

test('no paid request when the flag is absent even if ordinary GPT confirmation is disabled', async () => {
    const {api, input, calls, ledger} = await fixture();
    await assert.rejects(api.pgEditImage({...input, allowPaid: false}), {code: 'PAID'});
    await assert.rejects(api.pgEditImage({...input, allowPaid: 'true'}), {code: 'PAID'});
    assert.equal(calls.length, 0);
    assert.equal(ledger.length, 0);
});

test('refuse non-PG targets, changed destinations or models, and absent PG secrets', async () => {
    const {api, input, b, calls, c, other} = await fixture();
    await assert.rejects(api.pgEditImage({...input, connectionId: other.id}), /连接已变化/);
    await assert.rejects(api.pgEditImage({...input, address: 'https://elsewhere.fixture.test'}), /连接已变化/);
    await assert.rejects(api.pgEditImage({...input, model: 'not-confirmed'}), /连接已变化/);
    b.saveImageConnection('gpt', {id: c.id, model: 'pg:gemini-nano-banana-3'});
    await assert.rejects(api.pgEditImage(input), /连接已变化/);
    b.clearKey('gpt');
    assert.equal(api.pgEditConnections().length, 0);
    await assert.rejects(api.pgEditImage({...input, model: 'gemini-nano-banana-3'}), /连接已变化/);
    assert.equal(calls.length, 0);
});

test('missing, bogus and large images are rejected before sending (no text-only fallback)', async () => {
    const {api, input, calls} = await fixture();
    await assert.rejects(api.pgEditImage({...input, image: ''}), /底图/);
    await assert.rejects(api.pgEditImage({...input, prompt: '\t'}), /改图指令/);
    await assert.rejects(api.pgEditImage({...input, aspect: '16:9'}), /画幅/);
    await assert.rejects(api.pgEditImage({...input, image: Buffer.from('<svg viewBox="0 0 100 100"></svg>').toString('base64')}), /可识别/);
    await assert.rejects(api.pgEditImage({...input, image: 'A'.repeat(PG_EDIT_SEND_MAX * 4 / 3 + 4)}), /超过 6 MB/);
    assert.equal(calls.length, 0);
});

test('concurrent submits and cancelled jobs cannot cause duplicate sends', async () => {
    const {api, input, calls, ledger} = await fixture((url, init) => new Promise((resolve, reject) => {
        const signal = init.signal;
        signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    }));
    const c = new AbortController();
    const one = api.pgEditImage({...input, signal: c.signal});
    await assert.rejects(api.pgEditImage(input), /正在生成/);
    assert.equal(calls.length, 1);
    c.abort();
    await assert.rejects(one, {name: 'AbortError'});
    await assert.rejects(api.pgEditImage({...input, signal: c.signal}), {name: 'AbortError'});
    assert.equal(calls.length, 1);
    assert.equal(ledger.length, 0);
});

test('HTTP 429 and missing pictures never retry automatically or show the gateway body', async () => {
    let n = 0;
    const {api, input, calls, ledger} = await fixture(async () =>
        ++n === 1 ? new Response('NEVER SHOW', {status: 429}) : Response.json({candidates: []}));
    await assert.rejects(api.pgEditImage(input), {message: /HTTP 429/});
    assert.equal(calls.length, 1);
    await assert.rejects(api.pgEditImage(input), /未返回图片/);
    assert.equal(calls.length, 2);
    assert.equal(ledger.length, 0);
});

test('client format and orientation guards use actual bytes and nearest supported shape', () => {
    assert.equal(pgEditMime(Buffer.from(png, 'base64').subarray(0, 12)), 'image/png');
    assert.equal(pgEditMime(Buffer.from('ffd8ff000000000000000000', 'hex')), 'image/jpeg');
    assert.equal(pgEditMime(Buffer.from('RIFF....WEBP')), 'image/webp');
    assert.equal(pgEditMime(Buffer.from('fake.png0000')), '');
    assert.equal(pgEditAspect(1200, 1000), '1:1');
    assert.equal(pgEditAspect(1000, 2000), '2:3');
    assert.equal(pgEditAspect(1920, 1080), '3:2');
    assert.throws(() => pgEditInput({prompt: 'x'.repeat(4001), image: png, aspect: '1:1'}), /4000/);
});

test('style selection has a true opt-out, the edit instruction is first, and custom words outrank presets', () => {
    assert.deepEqual(Object.keys(PG_EDIT_STYLES), ['none', 'source', 'cgi', 'illustration', 'photo']);
    assert.equal(pgEditPrompt({instruction: '  '+fakePrompt+'  '}), fakePrompt);
    assert.equal(pgEditPrompt({instruction: fakePrompt, style: 'none', styleWords: ' \t '}), fakePrompt);
    const base = {instruction: '改成 3D CG 并保留动作'};
    for (const [style, word] of [['source','保留底图的绘画媒介'], ['cgi','以 3D CG 渲染'], ['illustration','以 2D 插画'], ['photo','写实摄影质感']]) {
        const text = pgEditPrompt({...base, style, styleWords: '柔和光照、细腻材质'});
        assert(text.startsWith('本次改图指令（最高优先）：\n'+base.instruction));
        assert(text.indexOf('柔和光照、细腻材质') > text.indexOf(base.instruction));
        assert(text.indexOf(word) > text.indexOf('柔和光照、细腻材质'));
        assert.match(text, /改图指令、自定义风格词、画风预设、底图原有画风的顺序/);
    }
    const own = pgEditPrompt({...base,styleWords:'纸张拼贴'});
    assert.match(own, /纸张拼贴/);
    assert(!own.includes('画风预设（补充）'));
    assert.equal(pgEditPrompt({instruction: ' ', style:'cgi'}), '');
    assert.throws(() => pgEditPrompt({...base,style:'__proto__'}), /有效的画风/);
    assert.throws(() => pgEditPrompt({...base,styleWords:'字'.repeat(401)}), /400 字/);
});

test('each optional style sends the exact preview text and still only sends one image to PG per approval', async () => {
    const {api, input, b, calls, ledger} = await fixture();
    const before=b.getState();
    const expected=[];
    for (const style of Object.keys(PG_EDIT_STYLES)) {
        const preview = pgEditPrompt({instruction: input.prompt, style, styleWords: style === 'none' ? '' : '真实光泽，<无额外文字>'});
        expected.push(preview);
        await api.pgEditImage({...input, prompt:preview});
    }
    assert.equal(calls.length, 5);
    assert.equal(ledger.length, 5);
    assert.deepEqual(b.getState(), before);
    for (const [i, call] of calls.entries()) {
        const parts = JSON.parse(call.init.body).contents[0].parts;
        assert.deepEqual(parts, [{text:expected[i]}, {inlineData:{mimeType:'image/png', data:png}}]);
    }
    assert.equal(expected[0], input.prompt);
    const oversized = pgEditPrompt({instruction:'字'.repeat(3980),style:'cgi',styleWords:'电影光'});
    assert(oversized.length > 4000);
    await assert.rejects(api.pgEditImage({...input,prompt:oversized}), /4000/);
    assert.equal(calls.length, 5);
});

test('regular PG defaults to keeping reference style; opted-in manual references send subject/pose/composition only', async () => {
    const {api,b,input,calls,c,other} = await fixture(async (url, init) => url.startsWith(pgURL) ? reply() : Response.json({data:[{b64_json:png}]}));
    b.saveDraw({engine:'gpt'});
    b.selectImageConnection('gpt',c.id);
    const req={prompt:'3D CGI render, volumetric lighting, market scene',allowPaid:true,temporary:true, refs:[{image:png,type:'image/png',label:'Subject from 2D reference'}]};
    await api.generateImage(req);
    await api.generateImage({...req,pgRefSubjectsOnly:true});
    await api.generateImage({...req,refs:[],pgRefSubjectsOnly:true});
    const words = i => JSON.parse(calls[i].init.body).contents[0].parts[0].text;
    assert.match(words(0), /Keep the look of the characters, things and style it shows/);
    assert.match(words(1), /Use it only for the subjects, pose and composition/);
    assert.match(words(1), /do not copy the reference image’s rendering style or medium/);
    assert.match(words(1), /3D CGI render, volumetric lighting, market scene/);
    assert.match(words(1), /Image 1: Subject from 2D reference/);
    assert(!/things and style it shows/.test(words(1)));
    assert.match(words(2), /text description alone/);
    assert(!/reference image is attached/.test(words(2)));
    for (const i of [0,1]) assert.equal(JSON.parse(calls[i].init.body).contents[0].parts[1].inlineData.data,png);
    b.selectImageConnection('gpt',other.id);
    await api.generateImage({...req,pgRefSubjectsOnly:true});
    assert(calls[3].url.endsWith('/images/edits'));
    const ordinary=calls[3].init.body.get('prompt');
    assert.match(ordinary, /Keep the look of the characters, things and style it shows/);
    assert(!ordinary.includes('Use it only for the subjects'));
    assert.notEqual(input.connectionId,other.id);
});

test('reference controls are opt-in, act only on PG, and never change saved user settings', async () => {
    const {api,b,c,other} = await fixture();
    b.saveDraw({engine:'gpt'});
    b.selectImageConnection('gpt',c.id);
    const previous=b.getState();
    const panel=refPanel({ctx:{notify(){assert.fail('unexpected error');}},api,rerender(){},shown:()=>null});
    assert(!panel.html().includes('ref-pg-scope'));
    panel.restore({gptRefs:[{image:png,type:'image/png',preview:'',label:'test'}]});
    assert.match(panel.html(),/含画风（默认）/);
    assert(!(await panel.payload()).pgRefSubjectsOnly);
    await panel.click({dataset:{action:'ref-pg-scope'}});
    assert.match(panel.html(),/aria-pressed="true"/);
    assert.equal((await panel.payload()).pgRefSubjectsOnly,true);
    assert.deepEqual(b.getState(),previous);
    b.selectImageConnection('gpt',other.id);
    assert(!panel.html().includes('ref-pg-scope'));
    assert(!(await panel.payload()).pgRefSubjectsOnly);
    b.saveDraw({engine:'nai'});
    assert(!panel.html().includes('ref-pg-scope'));
    assert(!(await panel.payload()).pgRefSubjectsOnly);
});

test('ordinary PG scope never leaks to a prose picture or alters NovelAI prompts', async () => {
    const {api,b,c,calls} = await fixture(() => reply());
    b.saveDraw({engine:'gpt',enabled:true,mode:'manual'});
    b.selectImageConnection('gpt',c.id);
    await api.generateImage({prompt:'3D CGI, a garden scene',allowPaid:true,temporary:true,
        refs:[{image:png,type:'image/png',label:'daylight scene'}],pgRefSubjectsOnly:true});
    const data=[];
    const fakeNet=globalThis.fetch, beforeConfirm=globalThis.confirm;
    globalThis.fetch=async (url,init)=>{
        assert.equal(url,'/api/images/upload');
        data.push(JSON.parse(init.body));
        return Response.json({path:'/user/images/iPhonie/pg-test.png'});
    };
    globalThis.confirm=()=>true;
    b.library.addPhoto=async()=>({id:'synthetic-1'});
    b.base64=async blob=>Buffer.from(await blob.arrayBuffer()).toString('base64');
    try {
        const chat={chatId:'offline',getRequestHeaders:()=>({}),chat:[{name:'role',mes:'Read the book.\n<img>quiet sunset, no humans</img>',swipe_id:0}],saveChat:async()=>{}};
        const host=createPictureHost({context:()=>chat, settings:()=>b.getState(), backend:b, marker:'offline', scheduleRender(){},redrawMessage(){},notice:assert.fail});
        assert.equal(await host.drawMessage(0),true);
        assert.equal(data.length,1);
        assert.match(JSON.parse(calls.at(-1).init.body).contents[0].parts[0].text,/text description alone/);
        assert.equal(JSON.parse(calls.at(-1).init.body).contents[0].parts.length,1);
    } finally { globalThis.fetch=fakeNet;globalThis.confirm=beforeConfirm; }
    b.saveDraw({engine:'nai'});
    let nai;
    b.novelai.generate=async body=>{nai=body;return new Blob([Buffer.from(png,'base64')],{type:'image/png'});};
    await api.generateImage({prompt:'3d render, a calm library',negative:'flat illustration',allowPaid:true,temporary:true,pgRefSubjectsOnly:true});
    assert.match(nai.input,/3d render, a calm library/);
    assert.match(nai.parameters.negative_prompt,/flat illustration/);
    assert(!/subjects, pose and composition/.test(nai.input));
});
