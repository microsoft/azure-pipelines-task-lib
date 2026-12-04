'use strict';
// Regenerates the hand-crafted fixtures with a minimal ZIP writer that does not use adm-zip, so the archives do not
// share adm-zip's assumptions about headers and attributes. Run from any folder: node generate-handcrafted.js
const fs = require('fs');
const path = require('path');

const out = __dirname;
const dosTime = 0;
const dosDate = ((2020 - 1980) << 9) | (1 << 5) | 1;
const madeByDos = 0x0014;
const madeByUnix = 0x031e;
const madeByMac = 0x0315;

function crc32(data) {
    let crc = 0xffffffff;
    for (const byte of data) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) {
            crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/** Unix entry: external attributes hold the st_mode in the high 16 bits, plus the DOS directory flag for directories. */
function unix(name, mode, data = '') {
    const isDirectory = (mode & 0o170000) === 0o040000;
    return { name, data, made: madeByUnix, attr: ((mode << 16) | (isDirectory ? 0x10 : 0)) >>> 0 };
}

function unixFile(name, data, mode = 0o644) {
    return unix(name, 0o100000 | mode, data);
}

function unixDirectory(name, mode = 0o755) {
    return unix(name, 0o040000 | mode);
}

function unixLink(name, target) {
    return unix(name, 0o120777, target);
}

function dos(name, data = '', attr = 0x20) {
    return { name, data, made: madeByDos, attr };
}

/**
 * Writes stored (uncompressed) entries. Entry options: name (string or raw Buffer), data, made, attr, flags, extra,
 * crc (overrides the computed CRC), descriptor (writes sizes and CRC in a data descriptor, as streaming tools do).
 */
function writeZip(file, entries, { truncateEnd = false } = {}) {
    const local = [];
    const central = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.isBuffer(entry.name) ? entry.name : Buffer.from(entry.name, 'utf8');
        const data = Buffer.from(entry.data || '');
        const extra = entry.extra || Buffer.alloc(0);
        const crc = entry.crc === undefined ? crc32(data) : entry.crc;
        const flags = (entry.flags || 0) | (entry.descriptor ? 0x08 : 0);
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(10, 4);
        header.writeUInt16LE(flags, 6);
        header.writeUInt16LE(0, 8);
        header.writeUInt16LE(dosTime, 10);
        header.writeUInt16LE(dosDate, 12);
        header.writeUInt32LE(entry.descriptor ? 0 : crc, 14);
        header.writeUInt32LE(entry.descriptor ? 0 : data.length, 18);
        header.writeUInt32LE(entry.descriptor ? 0 : data.length, 22);
        header.writeUInt16LE(name.length, 26);
        header.writeUInt16LE(extra.length, 28);
        const parts = [header, name, extra, data];
        if (entry.descriptor) {
            const descriptor = Buffer.alloc(16);
            descriptor.writeUInt32LE(0x08074b50, 0);
            descriptor.writeUInt32LE(crc, 4);
            descriptor.writeUInt32LE(data.length, 8);
            descriptor.writeUInt32LE(data.length, 12);
            parts.push(descriptor);
        }
        const record = Buffer.concat(parts);
        local.push(record);

        const centralHeader = Buffer.alloc(46);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE(entry.made, 4);
        centralHeader.writeUInt16LE(10, 6);
        centralHeader.writeUInt16LE(flags, 8);
        centralHeader.writeUInt16LE(0, 10);
        centralHeader.writeUInt16LE(dosTime, 12);
        centralHeader.writeUInt16LE(dosDate, 14);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(data.length, 20);
        centralHeader.writeUInt32LE(data.length, 24);
        centralHeader.writeUInt16LE(name.length, 28);
        centralHeader.writeUInt16LE(extra.length, 30);
        centralHeader.writeUInt32LE(entry.attr >>> 0, 38);
        centralHeader.writeUInt32LE(offset, 42);
        central.push(Buffer.concat([centralHeader, name, extra]));
        offset += record.length;
    }
    const centralDirectory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralDirectory.length, 12);
    end.writeUInt32LE(offset, 16);
    const zip = Buffer.concat([...local, centralDirectory, ...(truncateEnd ? [] : [end])]);
    fs.writeFileSync(path.join(out, file), zip);
}

/** Info-ZIP Unicode Path extra field (0x7075): version 1, CRC-32 of the raw header name, UTF-8 name. */
function unicodePathExtra(rawName, unicodeName) {
    const name = Buffer.from(unicodeName, 'utf8');
    const extra = Buffer.alloc(9 + name.length);
    extra.writeUInt16LE(0x7075, 0);
    extra.writeUInt16LE(5 + name.length, 2);
    extra.writeUInt8(1, 4);
    extra.writeUInt32LE(crc32(rawName), 5);
    name.copy(extra, 9);
    return extra;
}

// Names: CP437 without the UTF-8 flag, UTF-8 with the language encoding flag (bit 11), and an Info-ZIP Unicode Path
// extra field that overrides a placeholder header name.
const placeholder = Buffer.from('_-path.txt', 'latin1');
writeZip('cp437-unicode-names.zip', [
    dos(Buffer.from([0x63, 0x61, 0x66, 0x82, 0x2e, 0x74, 0x78, 0x74]), 'cp437\n'),
    { ...dos('\u2713-utf8.txt', 'utf8\n'), flags: 0x800 },
    { ...dos(placeholder, 'unicode path\n'), extra: unicodePathExtra(placeholder, '\u03a9-path.txt') }
]);

// DOS attributes only: a directory flagged with 0x10 but no trailing slash, a read-only file (0x01) and a file
// whose parent directories have no entries.
writeZip('dos-entries.zip', [
    dos('folder', '', 0x10),
    dos('folder/file.txt', 'in folder\n'),
    dos('readonly.txt', 'readonly\n', 0x21),
    dos('nested/deep/file.txt', 'implicit\n')
]);

// Layout produced by macOS Finder ("Compress") and ditto -c -k --sequesterRsrc: data descriptors, decomposed (NFD)
// UTF-8 names and AppleDouble metadata under __MACOSX/. Hand-crafted to approximate those archives.
const appleDouble = Buffer.concat([
    Buffer.from([0x00, 0x05, 0x16, 0x07, 0x00, 0x02, 0x00, 0x00]),
    Buffer.from('Mac OS X        ', 'latin1'),
    Buffer.from([0x00, 0x00])
]);
writeZip('macos-style.zip', [
    { ...unixDirectory('folder/'), made: madeByMac },
    { ...unixFile('folder/cafe\u0301.txt', 'mac\n'), made: madeByMac, flags: 0x800, descriptor: true },
    { ...unixDirectory('__MACOSX/'), made: madeByMac },
    { ...unixDirectory('__MACOSX/folder/'), made: madeByMac },
    { ...unixFile('__MACOSX/folder/._cafe\u0301.txt', appleDouble), made: madeByMac, flags: 0x800, descriptor: true }
]);

// Rejected links.
writeZip('symlink-parent.zip', [unixFile('safe.txt', 'safe\n'), unixLink('link', '../outside/secret')]);
writeZip('symlink-absolute.zip', [unixFile('safe.txt', 'safe\n'), unixLink('link', '/etc/passwd')]);
writeZip('symlink-chain-escape.zip', [
    unixDirectory('a/'),
    unixDirectory('a/b/'),
    unixLink('a/b/up', '..'),
    unixLink('escape', 'a/b/up/../..')
]);
writeZip('entry-beneath-symlink.zip', [
    unixDirectory('dir/'),
    unixLink('link', 'dir'),
    unixFile('link/file.txt', 'through link\n')
]);

// Conflicting paths.
writeZip('duplicate-names.zip', [unixFile('same.txt', 'first\n'), unixFile('same.txt', 'second\n')]);
writeZip('case-duplicates.zip', [unixFile('Readme.txt', 'mixed\n'), unixFile('README.txt', 'upper\n')]);
writeZip('file-and-directory.zip', [unixFile('item', 'file\n'), unixFile('item/child.txt', 'child\n')]);

// Traversal names, which adm-zip clamps to the destination root.
writeZip('traversal-names.zip', [
    unixFile('../parent.txt', 'parent\n'),
    unixFile('/absolute.txt', 'absolute\n'),
    unixFile('nested/../../up.txt', 'up\n'),
    unixFile('..\\backslash.txt', 'backslash\n')
]);

// Malformed archives.
writeZip('bad-crc.zip', [unixFile('good.txt', 'good\n'), { ...unixFile('bad.txt', 'bad\n'), crc: 0x12345678 }]);
writeZip('truncated.zip', [unixFile('file.txt', 'file\n')], { truncateEnd: true });
