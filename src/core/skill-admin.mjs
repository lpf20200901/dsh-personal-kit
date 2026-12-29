import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { assertInside, isValidSkillName } from './paths.mjs';

export const MAX_ZIP_BYTES = 32 * 1024 * 1024;
export const MAX_ZIP_UNCOMPRESSED_BYTES = 64 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 2000;

function splitLines(text) {
  const lines = [];
  let index = 0;
  while (index < text.length) {
    let end = index;
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end += 1;
    let eol = '';
    if (text[end] === '\r' && text[end + 1] === '\n') {
      eol = '\r\n';
      end += 2;
    } else if (text[end] === '\n' || text[end] === '\r') {
      eol = text[end];
      end += 1;
    }
    lines.push({ content: text.slice(index, end - eol.length), eol });
    index = end;
  }
  return lines;
}

/**
 * Edit only the two official invocation switches. Existing line endings and a
 * leading BOM survive; non-default switches are inserted only when needed.
 */
export function changeSkillInvocationText(text, changes = {}) {
  const source = String(text ?? '');
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const lines = splitLines(bom ? source.slice(1) : source);
  if (lines[0]?.content.trim() !== '---') {
    throw new Error('这个技能没有可编辑的 frontmatter（第一行必须是 ---）');
  }
  let end = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].content.trim() === '---') {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('frontmatter 缺少结束的 ---');

  const modelGiven = typeof changes.modelInvocable === 'boolean';
  const userGiven = typeof changes.userInvocable === 'boolean';
  if (!modelGiven && !userGiven) return source;
  const wantedModelValue = modelGiven ? !changes.modelInvocable : undefined;
  const wantedUserValue = userGiven ? changes.userInvocable : undefined;
  let foundModel = false;
  let foundUser = false;
  for (let i = 1; i < end; i += 1) {
    const match = /^([A-Za-z0-9_-]+)\s*:/u.exec(lines[i].content);
    if (!match) continue;
    if (modelGiven && match[1] === 'disable-model-invocation') {
      foundModel = true;
      lines[i].content = `disable-model-invocation: ${wantedModelValue}`;
    } else if (userGiven && match[1] === 'user-invocable') {
      foundUser = true;
      lines[i].content = `user-invocable: ${wantedUserValue}`;
    }
  }

  const additions = [];
  if (modelGiven && !foundModel && wantedModelValue !== false) {
    additions.push(`disable-model-invocation: ${wantedModelValue}`);
  }
  if (userGiven && !foundUser && wantedUserValue !== true) {
    additions.push(`user-invocable: ${wantedUserValue}`);
  }
  if (additions.length > 0) {
    const eol = lines[end].eol || lines[end - 1]?.eol || '\n';
    if (end > 0 && !lines[end - 1].eol) lines[end - 1].eol = eol;
    lines.splice(end, 0, ...additions.map((content) => ({ content, eol })));
  }
  return bom + lines.map((line) => line.content + line.eol).join('');
}

function yamlString(value) {
  return JSON.stringify(String(value));
}

export function createSkillDocument({ name, description, whenToUse = '', body = '' } = {}) {
  const id = String(name ?? '').trim();
  if (!isValidSkillName(id)) {
    throw new Error('技能名不合法：只能用小写字母、数字和单连字符，例如 my-skill');
  }
  const desc = String(description ?? '').trim().replace(/\s*\n\s*/gu, ' ');
  if (!desc) throw new Error('请填写技能描述');
  const use = String(whenToUse ?? '').trim().replace(/\s*\n\s*/gu, ' ');
  const lines = ['---', `name: ${id}`, `description: ${yamlString(desc)}`];
  if (use) lines.push(`whenToUse: ${yamlString(use)}`);
  lines.push('---', '');
  const text = String(body ?? '').replace(/\r\n?/g, '\n').trimEnd();
  return `${lines.join('\n')}\n${text || `# ${id}`}\n`;
}

function zipName(bytes, flags) {
  if ((flags & 0x0800) !== 0) return new TextDecoder('utf-8').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gbk').decode(bytes);
    } catch {
      return Buffer.from(bytes).toString('utf8');
    }
  }
}

function zipEntryName(name) {
  if (!name || name.includes('\u0000')) throw new Error('ZIP 里有非法文件名');
  const normalized = String(name).replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[A-Za-z]:/u.test(normalized)) {
    throw new Error('ZIP 不允许绝对路径');
  }
  const parts = normalized.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..')) throw new Error('ZIP 里有越界路径（..）');
  return parts.join('/');
}

/** Minimal ZIP reader (store/deflate, no ZIP64); enough for one skill bundle. */
export function readZipEntries(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length === 0) throw new Error('ZIP 文件是空的');
  if (buf.length > MAX_ZIP_BYTES) throw new Error('ZIP 超过 32 MB 上限');
  let eocd = -1;
  const floor = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= floor; i -= 1) {
    if (i >= 0 && buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是有效的 ZIP 文件');
  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdOffset === 0xffffffff) throw new Error('暂不支持 ZIP64');
  if (total > MAX_ZIP_ENTRIES) throw new Error('ZIP 里的文件超过 2000 个');
  if (cdOffset > buf.length) throw new Error('ZIP 目录偏移不合法');

  const entries = [];
  let offset = cdOffset;
  let expanded = 0;
  for (let index = 0; index < total; index += 1) {
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('ZIP 目录项损坏');
    }
    const flags = buf.readUInt16LE(offset + 8);
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const nameLength = buf.readUInt16LE(offset + 28);
    const extraLength = buf.readUInt16LE(offset + 30);
    const commentLength = buf.readUInt16LE(offset + 32);
    const externalAttrs = buf.readUInt32LE(offset + 38);
    const localOffset = buf.readUInt32LE(offset + 42);
    if (flags & 0x0001) throw new Error('不支持加密 ZIP');
    if (offset + 46 + nameLength + extraLength + commentLength > buf.length) {
      throw new Error('ZIP 目录项越界');
    }
    const rawName = zipName(buf.subarray(offset + 46, offset + 46 + nameLength), flags);
    const name = zipEntryName(rawName);
    offset += 46 + nameLength + extraLength + commentLength;
    if (!name || name.endsWith('/')) continue;
    if (((externalAttrs >>> 16) & 0o170000) === 0o120000) {
      throw new Error('ZIP 不允许符号链接');
    }
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error('ZIP 本地文件头损坏');
    }
    const localNameLength = buf.readUInt16LE(localOffset + 26);
    const localExtraLength = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) throw new Error('ZIP 文件数据越界');
    const compressed = buf.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) {
      try {
        data = zlib.inflateRawSync(compressed, {
          maxOutputLength: Math.max(1, MAX_ZIP_UNCOMPRESSED_BYTES - expanded + 1),
        });
      } catch {
        throw new Error('ZIP 解压失败或解压后超过 64 MB 上限');
      }
    } else {
      throw new Error(`ZIP 压缩方式不支持：${method}`);
    }
    if (data.length !== uncompressedSize) throw new Error('ZIP 条目的解压大小不一致');
    expanded += data.length;
    if (expanded > MAX_ZIP_UNCOMPRESSED_BYTES) throw new Error('ZIP 解压后超过 64 MB 上限');
    entries.push({ name, data });
  }
  return entries;
}

/**
 * Materialise one skill from a ZIP (either root SKILL.md or a single top folder).
 * Caller owns the returned staging directory and must remove it.
 */
export function unpackSkillZip(buffer) {
  const entries = readZipEntries(buffer);
  const files = new Map(entries.map((entry) => [entry.name, entry.data]));
  let prefix = '';
  if (!files.has('SKILL.md')) {
    const tops = [...new Set(entries.map((entry) => entry.name.split('/')[0]))];
    const candidates = tops.filter((top) => files.has(`${top}/SKILL.md`));
    if (candidates.length !== 1) {
      throw new Error('ZIP 里需要在根目录或单个文件夹里包含 SKILL.md');
    }
    prefix = `${candidates[0]}/`;
  }
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-personal-kit-import-'));
  const skillDir = path.join(stageDir, 'skill');
  try {
    for (const entry of entries) {
      if (!entry.name.startsWith(prefix)) continue;
      const relative = entry.name.slice(prefix.length);
      if (!relative) continue;
      const target = assertInside(skillDir, path.join(skillDir, ...relative.split('/')), 'ZIP 文件');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, entry.data);
    }
  } catch (error) {
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch { /* best effort */ }
    throw error;
  }
  return { stageDir, skillDir };
}
