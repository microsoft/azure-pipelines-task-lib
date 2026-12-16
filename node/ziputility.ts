import type AdmZip = require('adm-zip');
import fs = require('fs');
import path = require('path');
import { _loc } from './internal';

function zipFileSystem(): typeof fs {
    return {
        ...fs,
        openSync(...args: Parameters<typeof fs.openSync>): number {
            const descriptor = fs.openSync(...args);
            // adm-zip@0.6.1 skips both writing and closing descriptor 0 because it tests its truthiness.
            if (descriptor === 0) {
                fs.closeSync(descriptor);
                throw new Error(_loc('LIB_OperationFailed', 'write ZIP output',
                    `Cannot write "${args[0]}": adm-zip does not support file descriptor 0`));
            }
            return descriptor;
        }
    };
}

const cp437HighBytes =
    '\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5' +
    '\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00a2\u00a3\u00a5\u20a7\u0192' +
    '\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u2310\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb' +
    '\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510' +
    '\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567' +
    '\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c\u2588\u2584\u258c\u2590\u2580' +
    '\u03b1\u00df\u0393\u03c0\u03a3\u03c3\u00b5\u03c4\u03a6\u0398\u03a9\u03b4\u221e\u03c6\u03b5\u2229' +
    '\u2261\u00b1\u2265\u2264\u2320\u2321\u00f7\u2248\u00b0\u2219\u00b7\u221a\u207f\u00b2\u25a0\u00a0';

function filenameCrc32(data: Buffer): number {
    let crc = 0xffffffff;
    for (let index = 0; index < data.length; index++) {
        crc ^= data[index];
        for (let bit = 0; bit < 8; bit++) {
            crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function decodeZipEntryName(entry: AdmZip.IZipEntry): string {
    const rawName = entry.rawEntryName;
    const extra = entry.extra;
    let unicodeName: string | undefined;
    for (let offset = 0; offset + 4 <= extra.length;) {
        const id = extra.readUInt16LE(offset);
        const size = extra.readUInt16LE(offset + 2);
        const start = offset + 4;
        const end = start + size;
        if (end > extra.length) {
            throw new Error(_loc('LIB_OperationFailed', 'extract ZIP', 'Extra field length exceeds extra field buffer size'));
        }
        // Info-ZIP Unicode Path overrides the header name only when its version and CRC match.
        if (unicodeName === undefined && id === 0x7075 && size >= 6 && extra[start] === 1 &&
            extra.readUInt32LE(start + 1) === filenameCrc32(rawName)) {
            unicodeName = extra.toString('utf8', start + 5, end);
        }
        offset = end;
    }
    if (unicodeName !== undefined) {
        return unicodeName;
    }
    if (entry.header.flags & 0x800) {
        return rawName.toString('utf8');
    }
    return Array.from(rawName, byte => byte < 128 ? String.fromCharCode(byte) : cp437HighBytes[byte - 128]).join('');
}

const maxSymlinkDepth = 40;

interface ArchivedSymlink {
    name: string;
    /** Destination-relative path segments. */
    parts: string[];
    /** Link target, with `/` separators. */
    target: string;
    /** Destination-relative segments the target resolves to. */
    resolved?: string[];
}

/** Archived links keyed by destination-relative path under one filename comparison rule. */
interface LinkLookup {
    key: (parts: string[]) => string;
    links: Map<string, ArchivedSymlink>;
}

/** Destination-relative path segments, matching adm-zip's rooted entry normalization. */
function entryPathParts(name: string): string[] {
    return path.posix.normalize('/' + name.replace(/\\/g, '/')).split('/').filter(part => part.length > 0);
}

function exactKey(parts: string[]): string {
    return parts.join('/');
}

/** Approximates case- and normalization-insensitive filesystems such as NTFS and APFS. */
function foldedKey(parts: string[]): string {
    return parts.join('/').normalize('NFC').toLowerCase();
}

/** @internal ZIP path comparisons follow platform policy rather than probing the destination filesystem. */
export function _isZipPathCaseInsensitive(platform: NodeJS.Platform = process.platform): boolean {
    return platform === 'win32' || platform === 'darwin';
}

/** Rejects aliased destinations and files occupying another entry's parent directory. */
function validateEntryPaths(entries: { name: string, parts: string[], isDirectory: boolean }[]): void {
    const pathKey = _isZipPathCaseInsensitive() ? foldedKey : exactKey;
    const paths = new Map<string, { name: string, isDirectory: boolean }>();
    for (const entry of entries) {
        const key = pathKey(entry.parts);
        if (!key && !entry.isDirectory) {
            throw new Error(_loc('LIB_OperationFailed', 'extract ZIP', `File entry "${entry.name}" resolves to the destination directory`));
        }
        const previous = paths.get(key);
        if (previous) {
            throw new Error(_loc('LIB_OperationFailed', 'extract ZIP', `Conflicting ZIP entry paths "${previous.name}" and "${entry.name}"`));
        }
        paths.set(key, entry);
    }
    for (const entry of entries) {
        for (let length = 1; length < entry.parts.length; length++) {
            const parent = paths.get(pathKey(entry.parts.slice(0, length)));
            if (parent && !parent.isDirectory) {
                throw new Error(_loc('LIB_OperationFailed', 'extract ZIP', `Conflicting ZIP entry paths "${parent.name}" and "${entry.name}"`));
            }
        }
    }
}

function isSymlinkOnDisk(filePath: string): boolean {
    const stats = lstatIfExists(filePath);
    return !!stats && stats.isSymbolicLink();
}

function lstatIfExists(filePath: string): fs.Stats | undefined {
    try {
        return fs.lstatSync(filePath);
    } catch (error: unknown) {
        if (typeof error === 'object' && error !== null && 'code' in error &&
            (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
            return undefined;
        }
        throw error;
    }
}

function lstatWithoutSymlinkAncestors(root: string, parts: string[]): fs.Stats | undefined {
    for (let length = 1; length < parts.length; length++) {
        const ancestor = lstatIfExists(path.join(root, ...parts.slice(0, length)));
        if (!ancestor || !ancestor.isDirectory()) {
            return undefined;
        }
    }
    return lstatIfExists(path.join(root, ...parts));
}

/**
 * Rejects existing destination paths that adm-zip would refuse to extract through: a file or symlink in place of a
 * needed directory, or a symlink in place of a file entry. adm-zip@0.6.1 reports these with a message template that
 * keeps the first reported path for the rest of the process, so they are reported here with the correct path.
 */
function validateExistingPaths(entries: { name: string, parts: string[], isDirectory: boolean, isLink: boolean }[], root: string): void {
    for (const entry of entries) {
        for (let length = 1; length <= entry.parts.length; length++) {
            const isLast = length === entry.parts.length;
            // Existing paths at link locations are replaced or kept by createSymlinks.
            if (isLast && entry.isLink) {
                break;
            }
            const existingPath = path.join(root, ...entry.parts.slice(0, length));
            const stats = lstatIfExists(existingPath);
            if (!stats) {
                break;
            }
            // Directories at file paths are reported as LIB_PathIsNotAFile before this check.
            const allowed = isLast && !entry.isDirectory ? !stats.isSymbolicLink() : stats.isDirectory();
            if (!allowed) {
                throw new Error(_loc('LIB_ZipFileInTheWay', entry.name, existingPath));
            }
        }
    }
}

/** Reads the umask without briefly clearing it, unlike process.umask() on Node.js. */
function currentUmask(): number {
    try {
        const match = /^Umask:\s*([0-7]+)$/m.exec(fs.readFileSync('/proc/self/status', 'utf8'));
        if (match) {
            return parseInt(match[1], 8);
        }
    } catch {
        // Not Linux, or /proc is unavailable.
    }
    return process.umask();
}

/**
 * Resolves target relative to start, following archived links and resolving `..` after them (POSIX semantics).
 * Returns undefined if resolution leaves the destination, loops, or passes through a pre-existing destination symlink.
 * Every component of start is also checked, so an unresolved or symlinked starting directory is rejected.
 */
function resolveInDestination(start: string[], target: string, lookup: LinkLookup, root: string, depth: number = 0): string[] | undefined {
    if (depth > maxSymlinkDepth) {
        return undefined;
    }
    for (let length = 1; length <= start.length; length++) {
        const prefix = start.slice(0, length);
        if (lookup.links.has(lookup.key(prefix)) || isSymlinkOnDisk(path.join(root, ...prefix))) {
            return undefined;
        }
    }
    const parts = start.slice();
    for (const part of target.split('/')) {
        if (!part || part === '.') {
            continue;
        }
        if (part === '..') {
            if (parts.length === 0) {
                return undefined;
            }
            parts.pop();
            continue;
        }
        parts.push(part);
        const link = lookup.links.get(lookup.key(parts));
        if (link) {
            const resolved = resolveInDestination(parts.slice(0, -1), link.target, lookup, root, depth + 1);
            if (!resolved) {
                return undefined;
            }
            parts.splice(0, parts.length, ...resolved);
        } else if (isSymlinkOnDisk(path.join(root, ...parts))) {
            return undefined;
        }
    }
    return parts;
}

/** Resolves `.` and `..` textually, as Windows does for relative link targets. Returns undefined if the result leaves the destination. */
function normalizeLexically(start: string[], target: string): string[] | undefined {
    const parts = start.slice();
    for (const part of target.split('/')) {
        if (!part || part === '.') {
            continue;
        }
        if (part === '..') {
            if (parts.length === 0) {
                return undefined;
            }
            parts.pop();
        } else {
            parts.push(part);
        }
    }
    return parts;
}

/**
 * Validates archived links before anything is written: targets must be relative and non-empty, and must stay
 * inside the destination under POSIX resolution (case-sensitive and case-insensitive) and Windows textual
 * resolution. No other entry may be at or beneath a link, and no existing directory may occupy a link path.
 */
function validateSymlinks(symlinks: ArchivedSymlink[], otherEntries: { name: string, parts: string[] }[], root: string): void {
    const exact: LinkLookup = { key: exactKey, links: new Map() };
    const folded: LinkLookup = { key: foldedKey, links: new Map() };
    for (const link of symlinks) {
        const key = foldedKey(link.parts);
        // Links differing only by case or Unicode normalization would collide on Windows and macOS.
        if (!key || folded.links.has(key)) {
            throw new Error(_loc('LIB_ZipSymlinkNotAllowed', link.name, link.target));
        }
        exact.links.set(exactKey(link.parts), link);
        folded.links.set(key, link);
    }
    // Compared case-insensitively so the result does not depend on the destination filesystem.
    const checked = otherEntries.map(entry => ({ ...entry, isLink: false }))
        .concat(symlinks.map(link => ({ name: link.name, parts: link.parts, isLink: true })));
    for (const entry of checked) {
        const lastPrefix = entry.isLink ? entry.parts.length - 1 : entry.parts.length;
        for (let length = 1; length <= lastPrefix; length++) {
            const owner = folded.links.get(foldedKey(entry.parts.slice(0, length)));
            if (owner) {
                throw new Error(_loc('LIB_ZipEntryBeneathSymlink', entry.name, owner.name));
            }
        }
    }
    for (const link of symlinks) {
        const target = link.target;
        const parentParts = link.parts.slice(0, -1);
        const absolute = target.startsWith('/') || /^[a-zA-Z]:/.test(target);
        let contained = !absolute && target.length > 0 && !target.includes('\0');
        // Resolving the link's own parent first also rejects pre-existing destination symlinks above it.
        for (const lookup of [exact, folded]) {
            const parent = contained ? resolveInDestination([], parentParts.join('/'), lookup, root) : undefined;
            contained = !!parent && !!resolveInDestination(parent, target, lookup, root);
        }
        const lexical = contained ? normalizeLexically(parentParts, target) : undefined;
        link.resolved = lexical && resolveInDestination([], lexical.join('/'), folded, root);
        if (!link.resolved) {
            throw new Error(_loc('LIB_ZipSymlinkNotAllowed', link.name, target));
        }
        const linkPath = path.join(root, ...link.parts);
        const existing = lstatIfExists(linkPath);
        if (existing && existing.isDirectory()) {
            throw new Error(_loc('LIB_PathIsNotAFile', linkPath));
        }
    }
}

/** Creates validated links after all other entries are extracted, so nothing is written through them. */
function createSymlinks(symlinks: ArchivedSymlink[], root: string, overwrite: boolean): void {
    for (const link of symlinks) {
        const linkPath = path.join(root, ...link.parts);
        fs.mkdirSync(path.dirname(linkPath), { recursive: true });
        const exists = isSymlinkOnDisk(linkPath) || fs.existsSync(linkPath);
        if (exists) {
            if (!overwrite) {
                continue;
            }
        }
        // Windows needs the link type up front; links to missing targets are created as file links.
        let type: 'dir' | 'file' = 'file';
        try {
            if (fs.statSync(path.join(root, ...link.resolved!)).isDirectory()) {
                type = 'dir';
            }
        } catch {
            type = 'file';
        }
        if (exists) {
            // Create the replacement before touching the existing path, since the host may deny symbolic links.
            const temporaryDirectory = fs.mkdtempSync(path.join(path.dirname(linkPath), '.zip-symlink-'));
            try {
                const temporaryLink = path.join(temporaryDirectory, 'link');
                fs.symlinkSync(link.target, temporaryLink, type);
                // Windows cannot rename over a directory symlink; remove existing links only after creation succeeds.
                if (process.platform === 'win32' && isSymlinkOnDisk(linkPath)) {
                    fs.unlinkSync(linkPath);
                }
                fs.renameSync(temporaryLink, linkPath);
            } finally {
                fs.rmSync(temporaryDirectory, { recursive: true, force: true });
            }
        } else {
            fs.symlinkSync(link.target, linkPath, type);
        }
    }
}

export interface ExtractZipOptions {
    dir: string;
    /**
     * Whether existing files are overwritten. Defaults to true, matching extract-zip@2.0.1.
     * Set to false to keep existing files. File/directory conflicts always throw, regardless of this option.
     */
    overwrite?: boolean;
    /**
     * Whether archived Unix permissions are restored. Defaults to true, matching extract-zip@2.0.1.
     * Set to false to use adm-zip's default modes (0o666 for files, regardless of umask). Restored modes bypass
     * umask. Setuid and setgid bits are dropped; the sticky bit is kept on directories only. Files without
     * permission metadata, such as entries made on DOS or Windows, get 0o644 filtered by umask, matching
     * extract-zip@2.0.1. Directories without restored modes use filesystem defaults, including umask and
     * inherited default ACLs. Explicit 000 modes with Unix file-type metadata are preserved.
     * This is not exact mode/umask parity.
     * Directory modes are restored deepest-first after regular entries and symbolic links are created.
     * Existing archived directories temporarily gain owner access so repeated extraction can replace their contents.
     */
    keepOriginalPermission?: boolean;
    /** Password for encrypted entries. Strings use UTF-8; Buffers supply raw password bytes. */
    password?: string | Buffer;
}

export interface CreateZipOptions {
    /** Folder inside the archive. Defaults to the archive root. */
    zipPath?: string;
    filter?: AdmZip.EntryFilter;
}

/**
 * Extracts a ZIP synchronously and returns the destination.
 * Rejects existing non-file paths for file entries, and existing files or symlinks where an entry needs a directory,
 * before extracting any entries.
 * Rejects normalized destination collisions and files occupying other entries' parent directories before extraction.
 * Existing files are overwritten unless overwrite is false. At symbolic link paths, an existing file is kept
 * until its replacement link is successfully created.
 * Decodes UTF-8 and CP437 names, honoring valid Info-ZIP Unicode Path extra fields.
 * Recognizes directory entries by trailing separators or Unix/DOS directory attributes.
 * Restores Unix symbolic link entries as symbolic links after all other entries are extracted. Before extracting
 * any entries, rejects archives whose links are empty, absolute, circular, resolve
 * outside the destination (including through other links or pre-existing destination symlinks), or have other
 * entries at or beneath them. Existing archived directories are temporarily unlocked for validation;
 * their original modes are restored if validation fails.
 */
export function extractZipSync(file: string, destination: string | ExtractZipOptions): string {
    if (!file) {
        throw new Error(_loc('LIB_ParameterIsRequired', 'file'));
    }
    const options: ExtractZipOptions = typeof destination === 'string' ? { dir: destination } : destination;
    if (!options || !options.dir) {
        throw new Error(_loc('LIB_ParameterIsRequired', 'dir'));
    }
    const Zip: typeof AdmZip = require('adm-zip');
    // Keep byte-distinct names distinct during adm-zip's duplicate check, before entry metadata is available.
    const decodedNames = new WeakMap<Uint8Array, string>();
    const zip = new Zip(file, {
        fs: zipFileSystem(),
        decoder: {
            encode: name => Buffer.from(name, 'latin1'),
            decode: name => decodedNames.get(name) ?? Buffer.from(name).toString('latin1')
        }
    });
    const entries = zip.getEntries();
    const names = new Set<string>();
    const password = options.password;
    const root = path.resolve(options.dir);
    const symlinks: ArchivedSymlink[] = [];
    const otherEntries: { name: string, parts: string[], isDirectory: boolean }[] = [];
    for (const entry of entries) {
        let name = decodeZipEntryName(entry);
        const unixFileType = (entry.header.attr >>> 16) & 0xf000;
        if (unixFileType === 0xa000) {
            if (names.has(name)) {
                throw new Error(_loc('LIB_OperationFailed', 'extract ZIP', `Duplicate entry name "${name}"`));
            }
            names.add(name);
            const data = entry.getData(password);
            if (!data) {
                throw new Error(_loc('LIB_OperationFailed', 'extract ZIP', `Unable to read symbolic link entry "${name}"`));
            }
            let target = data.toString('utf8');
            // Backslashes are separators on Windows only; on POSIX they are ordinary filename characters.
            if (process.platform === 'win32') {
                target = target.replace(/\\/g, '/');
            }
            symlinks.push({ name, parts: entryPathParts(name), target });
            // Remove before the decoded name is registered: adm-zip's entry table is keyed by the latin1 name.
            zip.deleteEntry(entry);
            continue;
        }
        const unixDirectory = unixFileType === 0x4000;
        const dosDirectory = (entry.header.made >>> 8) === 0 && (entry.header.attr & 0x10) !== 0;
        if (!entry.isDirectory && (unixDirectory || dosDirectory)) {
            // The setter updates adm-zip's directory flag. Preserve the raw encoding until the name is mapped.
            entry.entryName = entry.rawEntryName.toString('latin1') + '/';
            if (!name.endsWith('/') && !name.endsWith('\\')) {
                name += '/';
            }
        }
        if (names.has(name)) {
            throw new Error(_loc('LIB_OperationFailed', 'extract ZIP', `Duplicate entry name "${name}"`));
        }
        names.add(name);
        decodedNames.set(entry.rawEntryName, name);
        otherEntries.push({ name, parts: entryPathParts(name), isDirectory: entry.isDirectory });
    }
    const keepOriginalPermission = options.keepOriginalPermission ?? true;
    const overwrite = options.overwrite ?? true;
    const directoryPermissions: { parts: string[], mode: number }[] = [];
    const zeroPermissionFiles: string[] = [];
    const fileEntries: AdmZip.IZipEntry[] = [];
    for (const entry of zip.getEntries()) {
        if (!entry.isDirectory) {
            fileEntries.push(entry);
        } else if (keepOriginalPermission && (entry.header.attr >>> 16) !== 0) {
            // adm-zip's fileAttr drops the sticky bit; keep it so world-writable directories stay protected.
            // Setuid and setgid bits are still dropped.
            directoryPermissions.push({ parts: entryPathParts(entry.entryName), mode: (entry.header.attr >>> 16) & 0o1777 });
            // A zero mode makes adm-zip skip directory chmod, without changing file permissions.
            entry.header.attr &= ~(0o777 << 16);
        }
    }
    // Parents first, so each chmod can traverse its already unlocked ancestors.
    directoryPermissions.sort((a, b) => a.parts.length - b.parts.length);
    const unlockedDirectories: { parts: string[], mode: number }[] = [];
    let extracting = false;
    try {
        // A previous extraction may have restored read-only archived modes; regain owner access to replace entries.
        for (const directory of directoryPermissions) {
            const directoryPath = path.join(root, ...directory.parts);
            const stats = lstatWithoutSymlinkAncestors(root, directory.parts);
            if (stats && stats.isDirectory() && (stats.mode & 0o700) !== 0o700) {
                const mode = stats.mode & 0o7777;
                fs.chmodSync(directoryPath, mode | 0o700);
                unlockedDirectories.push({ parts: directory.parts, mode });
            }
        }
        validateSymlinks(symlinks, otherEntries, root);
        validateEntryPaths(otherEntries.concat(symlinks.map(link => ({
            name: link.name,
            parts: link.parts,
            isDirectory: false
        }))));
        let fallbackFileMode: number | undefined;
        for (const entry of fileEntries) {
            const hasUnixMode = (entry.header.attr >>> 16) !== 0;
            // Match adm-zip's rooted normalization, including backslashes and traversal segments.
            const entryPath = path.posix.normalize('/' + entry.entryName.replace(/\\/g, '/'));
            const outputPath = path.join(root, entryPath);
            if (fs.existsSync(outputPath) && !fs.statSync(outputPath).isFile()) {
                throw new Error(_loc('LIB_PathIsNotAFile', outputPath));
            }
            let mode = entry.header.fileAttr;
            if (keepOriginalPermission && !hasUnixMode) {
                // Like extract-zip@2.0.1, files without Unix modes (such as DOS/Windows-made entries) get 0o644
                // filtered by umask, rather than adm-zip's world-writable 0o666.
                fallbackFileMode ??= 0o644 & ~currentUmask();
                mode = fallbackFileMode;
                entry.header.attr = (entry.header.attr | (mode << 16)) >>> 0;
            }
            // adm-zip treats a zero mode as absent; Unix file-type bits distinguish an explicit 000 mode.
            if (keepOriginalPermission && mode === 0 &&
                (overwrite || !fs.existsSync(outputPath))) {
                zeroPermissionFiles.push(outputPath);
            }
            if (Buffer.isBuffer(password) && entry.header.encrypted) {
                entry.getData = entry.getData.bind(entry, password);
            }
        }
        validateExistingPaths(otherEntries.map(entry => ({ ...entry, isLink: false }))
            .concat(symlinks.map(link => ({ name: link.name, parts: link.parts, isDirectory: false, isLink: true }))), root);
        // adm-zip creates directories only per entry, so an empty archive would otherwise leave dir missing.
        fs.mkdirSync(options.dir, { recursive: true });
        extracting = true;
        zip.extractAllTo(options.dir, overwrite, keepOriginalPermission, options.password);
        for (const filePath of zeroPermissionFiles) {
            fs.chmodSync(filePath, 0);
        }
        createSymlinks(symlinks, root, overwrite);
    } finally {
        if (extracting) {
            // Deepest first, so restricting a parent does not block restoring its children.
            for (const directory of directoryPermissions.slice().reverse()) {
                const directoryPath = path.join(root, ...directory.parts);
                const stats = lstatWithoutSymlinkAncestors(root, directory.parts);
                if (stats && stats.isDirectory()) {
                    fs.chmodSync(directoryPath, directory.mode);
                }
            }
        } else {
            // Validation failed before writing, so leave existing directories as they were.
            for (const directory of unlockedDirectories.reverse()) {
                const stats = lstatWithoutSymlinkAncestors(root, directory.parts);
                if (stats && stats.isDirectory()) {
                    fs.chmodSync(path.join(root, ...directory.parts), directory.mode);
                }
            }
        }
    }
    return options.dir;
}

/** Promise wrapper around extractZipSync. Rejects on failure. ZIP processing still runs synchronously. */
export async function extractZip(file: string, destination: string | ExtractZipOptions): Promise<string> {
    return extractZipSync(file, destination);
}

/**
 * Archives a folder's contents synchronously and returns the ZIP path.
 * Throws if the destination exists but is not a file, or if writing fails.
 */
export function createZipSync(sourceDirectory: string, destinationZip: string, options?: CreateZipOptions): string {
    if (!sourceDirectory) {
        throw new Error(_loc('LIB_ParameterIsRequired', 'sourceDirectory'));
    }
    if (!destinationZip) {
        throw new Error(_loc('LIB_ParameterIsRequired', 'destinationZip'));
    }
    if (fs.existsSync(destinationZip) && !fs.statSync(destinationZip).isFile()) {
        throw new Error(_loc('LIB_PathIsNotAFile', destinationZip));
    }
    const Zip: typeof AdmZip = require('adm-zip');
    const zip = new Zip({ fs: zipFileSystem() });
    zip.addLocalFolder(sourceDirectory, options && options.zipPath, options && options.filter);
    zip.writeZip(destinationZip, (error) => {
        if (error) {
            throw error;
        }
    });
   return destinationZip;
}

/** Promise wrapper around createZipSync. Rejects on failure. ZIP processing still runs synchronously. */
export async function createZip(sourceDirectory: string, destinationZip: string, options?: CreateZipOptions): Promise<string> {
    return createZipSync(sourceDirectory, destinationZip, options);
}
