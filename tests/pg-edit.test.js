import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TTSBackend } from '../core/backend.js';
import { freshState } from '../core/state.js';
import { PG_EDIT_SEND_MAX, pgEditMime, pgEditAspect, pgEditInput } from '../core/pg-edit.js';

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
