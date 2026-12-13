// Compare the actual Windows RT_GROUP_ICON / RT_ICON bytes to the approved ICO.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const approved = new URL('../desktop/brand/live-2d-nano.ico', import.meta.url);
const hex = (buffer) => createHash('sha256').update(buffer).digest('hex');
const dimension = (n) => n || 256;

export async function verifyEmbeddedIcon(executable) {
  const ico = await readFile(approved);
  const expected = new Map();
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const entry = 6 + i * 16;
    const offset = ico.readUInt32LE(entry + 12);
    expected.set(dimension(ico[entry]), hex(ico.subarray(offset, offset + ico.readUInt32LE(entry + 8))));
  }
  const bytes = await readFile(executable);
  const pe = bytes.readUInt32LE(0x3c);
  assert.equal(bytes.readUInt32LE(pe), 0x4550);
  const optional = pe + 24;
  const magic = bytes.readUInt16LE(optional);
  assert([0x10b, 0x20b].includes(magic));
  const rsrcRva = bytes.readUInt32LE(optional + (magic === 0x20b ? 112 : 96) + 16);
  const sections = optional + bytes.readUInt16LE(pe + 20);
  function offsetOf(rva) {
    for (let i = 0; i < bytes.readUInt16LE(pe + 6); i++) {
      const j = sections + i * 40;
      const start = bytes.readUInt32LE(j + 12);
      if (rva >= start && rva < start + bytes.readUInt32LE(j + 16)) return bytes.readUInt32LE(j + 20) + rva - start;
    }
    throw new Error(`PE resource RVA ${rva} not in file`);
  }
  const base = offsetOf(rsrcRva);
  function entries(relative) {
    const offset = base + relative;
    const count = bytes.readUInt16LE(offset + 12) + bytes.readUInt16LE(offset + 14);
    return Array.from({ length: count }, (_, i) => {
      const loc = offset + 16 + 8 * i;
      const value = bytes.readUInt32LE(loc + 4);
      return { id: bytes.readUInt32LE(loc), dir: Boolean(value >>> 31), offset: value & 0x7fffffff };
    });
  }
  function readKind(kind) {
    const type = entries(0).find((entry) => entry.id === kind && entry.dir);
    assert(type, `Missing Windows resource ${kind}`);
    return new Map(entries(type.offset).map(({ id, offset }) => {
      const language = entries(offset).find((entry) => !entry.dir);
      assert(language);
      const header = base + language.offset;
      const data = offsetOf(bytes.readUInt32LE(header));
      return [id, bytes.subarray(data, data + bytes.readUInt32LE(header + 4))];
    }));
  }
  const groups = readKind(14), icons = readKind(3);
  const matches = [...groups.values()].some((group) => {
    const actual = new Map();
    for (let i = 0; i < group.readUInt16LE(4); i++) {
      const entry = 6 + i * 14;
      const payload = icons.get(group.readUInt16LE(entry + 12));
      if (payload) actual.set(dimension(group[entry]), hex(payload));
    }
    return [...expected].every(([size, hash]) => actual.get(size) === hash);
  });
  assert(matches, 'No embedded icon group matches all approved ICO sizes and pixel payloads');
  console.log(`PASS embedded PE icon (${[...expected.keys()].join(', ')} px): ${path.basename(executable)}`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const exes = process.argv.slice(2);
  assert(exes.length, `Usage: node ${path.basename(fileURLToPath(import.meta.url))} <exe> [<exe>...]`);
  for (const exe of exes) await verifyEmbeddedIcon(exe);
}
