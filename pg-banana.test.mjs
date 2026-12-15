import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PG_DEFAULT, pgRoot, pgBody, pgGenerate, pgModels, pgImage, isPG, modelId} from './pg-banana.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const response = data => new Response(JSON.stringify(data), {headers: {'Content-Type':'application/json'}});
const candidate = (...parts) => ({candidates: [{content: {parts}}]});
const image = {inlineData: {data: png, mimeType: 'image/png'}};
const config = {
    settings: {url: 'https://pg.example/relay/v1', model: PG_DEFAULT},
    key: 'unit-only-secret', prompt: 'a miniature garden',
};

test('native route, real model ID, safe request headers, single call and PNG Blob', async () => {
    let calls = 0;
    const result = await pgGenerate({...config, fetch: async (url, options) => {
        calls++;
        assert.equal(url, 'https://pg.example/relay/v1beta/models/gemini-nano-banana-2.1:generateContent');
        assert.equal(options.method, 'POST');
        assert.equal(options.credentials, 'omit');
        assert.equal(options.redirect, 'error');
        assert.equal(options.referrerPolicy, 'no-referrer');
        assert.equal(options.headers.Authorization, 'Bearer ' + config.key);
        assert.equal(options.headers['Content-Type'], 'application/json');
        assert.ok(!options.body.includes(config.key) && !url.includes(config.key));
        const {contents, generationConfig} = JSON.parse(options.body);
        assert.equal(contents[0].parts[0].text, config.prompt);
        assert.deepEqual(generationConfig.responseModalities, ['TEXT', 'IMAGE']);
        assert.equal(generationConfig.imageConfig.aspectRatio, '1:1');
        return response(candidate({text: 'ready'}, image));
    }});
    assert.equal(calls, 1);
    assert.equal(result.type, 'image/png');
    assert.equal(Buffer.from(await result.arrayBuffer()).toString('base64'), png);
});

test('normalizes address, handles iPhonie /v1 suffix and loopback', () => {
    for (const path of ['', '/', '/v1', '/v1beta', '/v1beta/v1/']) {
        assert.equal(pgRoot('https://pg.example/base' + path), 'https://pg.example/base');
    }
    assert.equal(pgRoot('http://127.0.0.1:3000/v1'), 'http://127.0.0.1:3000');
    assert.ok(isPG(PG_DEFAULT) && !isPG('gpt-image-1'));
    assert.equal(modelId('pg:models/banana-3'), 'banana-3');
});

test('invalid settings cannot leak a key or fall back to OpenAI', async () => {
    let calls = 0;
    const fetch = async () => { calls++; };
    for (const url of ['', 'https://api.openai.com/v1', 'http://pg.example', 'https://x:y@pg.example',
        'https://pg.example/v1?key=invalid', 'https://pg.example/#x', '/proxy/https://pg.example/v1']) {
        const settings = {url, model: PG_DEFAULT};
        await assert.rejects(pgGenerate({...config, settings, fetch}));
        await assert.rejects(pgModels({...config, settings, fetch}));
    }
    for (const model of ['pg:', 'pg:../test', 'pg:redirect/../../a', 'pg:x?q', 'pg:#']) {
        await assert.rejects(pgGenerate({...config, settings: {...config.settings, model}, fetch}));
    }
    for (const key of ['', 'x\ny']) await assert.rejects(pgGenerate({...config, key, fetch}));
    assert.equal(calls, 0);
});

test('preserves ordered inline references, honors portrait and landscape, rejects invalid uploads locally', () => {
    const body = pgBody({...config, size: '1024x1536', refs: [{image: png, type: 'image/jpeg'}]});
    assert.equal(body.generationConfig.imageConfig.aspectRatio, '2:3');
    assert.deepEqual(body.contents[0].parts[1], image);
    assert.equal(pgBody({...config, size: '1536x1024'}).generationConfig.imageConfig.aspectRatio, '3:2');
    assert.throws(() => pgBody({...config, refs: [{image: 'not base64!'}]}));
    assert.throws(() => pgBody({...config, refs: Array(15).fill({image: png})}));
});

test('can skip thought and text parts; never downloads a gateway-returned link', () => {
    assert.equal(pgImage(candidate({...image, thought: true}, {inline_data: {data: png}})).type, 'image/png');
    assert.throws(() => pgImage(candidate({fileData:{fileUri:'https://unknown.example/image'}})), /未返回图片/);
    assert.throws(() => pgImage(candidate({inlineData: {data: btoa('<html>error</html>')}})), /不是可识别/);
    assert.throws(() => pgImage({promptFeedback: {blockReason: 'SAFETY'}}), /审核/);
    assert.throws(() => pgImage({error: {message: config.key}}), /业务错误/);
});

test('model listing is a GET, filters text-only services and deduplicates aliases', async () => {
    const result = await pgModels({...config, fetch: async (url, options) => {
        assert.equal(url, 'https://pg.example/relay/v1/models');
        assert.equal(options.method, 'GET');
        return response({data:[{id: 'text-model'}, {name:'models/banana-3'}, 'banana-3', {id:'gemini-3-pro-image'}]});
    }});
    assert.deepEqual(result, ['pg:banana-3', 'pg:gemini-3-pro-image']);
    await assert.rejects(pgModels({...config, fetch: async () => response({data:[{id:'text-only'}]})}), /白名单/);
});

test('HTTP errors are redacted and never invoke automatic edits/queue retries', async () => {
    for (const status of [400, 401, 403, 404, 429, 500, 503]) {
        let calls = 0;
        await assert.rejects(pgGenerate({...config, fetch: async () => {
            calls++;
            return new Response(config.key, {status});
        }}), error => error.status === undefined && error.message.includes(status) && !error.message.includes(config.key));
        assert.equal(calls, 1);
    }
    await assert.rejects(pgGenerate({...config, fetch: async () => { throw Error(config.key); }}), /无法连接 PG/);
    await assert.rejects(pgGenerate({...config, fetch: async () => new Response('<html>')}), /JSON/);
});

test('the byte cap cancels oversized declared and chunked model lists before parsing', async () => {
    for (const declared of [true, false]) {
        let cancelled = false;
        const stream = new ReadableStream({
            pull(controller) { controller.enqueue(new Uint8Array(65536)); },
            cancel() { cancelled = true; },
        });
        const headers = declared ? {'Content-Length': '5000000'} : {};
        await assert.rejects(pgModels({...config, fetch: async () => new Response(stream, {headers})}), /过大/);
        assert.equal(cancelled, true);
    }
});

test('supports pre-cancellation and in-flight cancellation', async () => {
    const abort = new AbortController();
    abort.abort();
    let calls = 0;
    await assert.rejects(pgGenerate({...config, signal: abort.signal, fetch: async () => { calls++; }}), {name: 'AbortError'});
    assert.equal(calls, 0);
    const next = new AbortController();
    await assert.rejects(pgGenerate({...config, signal: next.signal, fetch: async (_, init) => {
        next.abort();
        assert.equal(init.signal.aborted, true);
        throw Error('cancelled');
    }}), {name: 'AbortError'});
});
