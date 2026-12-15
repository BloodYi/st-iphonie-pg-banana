#!/usr/bin/env node
// Offline, dependency-free installer. Only the explicitly named extension directory is modified.
import {createHash, randomUUID} from 'node:crypto';
import {lstatSync, realpathSync, readFileSync, writeFileSync, renameSync, unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {files} from './hooks.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
const lf = text => text.replaceAll('\r\n', '\n');
const usage = 'node install.mjs [--check|--uninstall] <ST-iPhonie 目录>';
const assets = [
    ['core/pg-banana.js', 'pg-banana.mjs'],
    ['ui/pg-panel.js', 'pg-panel.mjs'],
];

function read(file) {
    const stat = lstatSync(file, {throwIfNoEntry: false});
    if (!stat) return null;
    if (!stat.isFile()) throw Error('不是普通文件，已停止：' + file);
    return readFileSync(file, 'utf8');
}

function replace(file, previous, text, mode) {
    if (read(file) !== previous) throw Error('文件在操作期间发生变化：' + file);
    if (text === null) return unlinkSync(file);
    if (previous === null) return writeFileSync(file, text, {flag: 'wx', mode});
    const tmp = file + '.' + randomUUID() + '.tmp';
    writeFileSync(tmp, text, {flag: 'wx', mode});
    try { renameSync(tmp, file); } catch (error) { unlinkSync(tmp); throw error; }
}

function run(args) {
    const flag = args.length === 2 ? args.shift() : '';
    if (!['', '--check', '--uninstall'].includes(flag) || args.length !== 1 || args[0].startsWith('--')) throw Error(usage);
    const target = realpathSync(args[0]);
    const manifest = JSON.parse(read(join(target, 'manifest.json')) || '{}');
    if (manifest.display_name !== 'ST-iPhonie' || manifest.version !== '1.1.20') {
        throw Error('只支持 ST-iPhonie 1.1.20。请核对路径和版本，未修改文件。');
    }
    for (const folder of ['core', 'ui']) {
        if (!lstatSync(join(target, folder)).isDirectory()) throw Error('拒绝链接目录：' + folder);
    }
    const remove = flag === '--uninstall';
    const changes = [];
    function plan(path, before, after, fallbackMode = 0o644) {
        if (before === after) return;
        const file = join(target, path);
        const mode = before === null ? fallbackMode : lstatSync(file).mode & 0o777;
        changes.push({file, before, after, mode});
    }
    for (const [path, src] of assets) {
        const content = lf(readFileSync(new URL(src, import.meta.url), 'utf8'));
        const current = read(join(target, path));
        if (current !== null && current !== content) throw Error(path + ' 已存在且内容不同，拒绝覆盖');
        plan(path, current, remove ? null : content);
    }
    for (const [path, expected, patch] of files) {
        const current = read(join(target, path));
        const backup = path + '.pg-banana.bak';
        const saved = read(join(target, backup));
        const original = saved ?? current;
        if (original === null || hash(lf(original)) !== expected) {
            throw Error(path + ' 与已验证的原版不一致，未修改任何文件');
        }
        const patched = patch(lf(original)).replaceAll('\n', original.includes('\r\n') ? '\r\n' : '\n');
        if (current !== original && current !== patched) throw Error(path + ' 有其他改动，拒绝覆盖');
        plan(backup, saved, remove ? null : original, 0o600);
        plan(path, current, remove ? original : patched);
    }
    if (flag === '--check') {
        console.log(changes.length ? '版本和文件校验通过，可安装或补全。' : 'PG Banana 已安装，文件校验通过。');
        return;
    }
    // Copy the modules and backups before registering hooks. Reverse that order during uninstall.
    const done = [];
    try {
        for (const change of remove ? changes.reverse() : changes) {
            replace(change.file, change.before, change.after, change.mode);
            done.push(change);
            if (read(change.file) !== change.after) throw Error('写入校验失败：' + change.file);
        }
    } catch (error) {
        for (const {file, before, after, mode} of done.reverse()) {
            try { replace(file, after, before, mode); }
            catch { console.error('请手动检查备份：' + file); }
        }
        throw error;
    }
    console.log('PG Banana ' + (remove ? '已卸载' : '已安装') + (done.length ? '，请强制刷新酒馆。' : '，无需改动。'));
}

try { run(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
