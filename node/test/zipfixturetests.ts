// End-to-end tests that extract the checked-in archives in test/fixtures/zip and compare the whole resulting work
// directory with test/fixtures/zip/expected.json. See test/fixtures/zip/README.md.
import assert = require('assert');
import fs = require('fs');
import path = require('path');
import * as tl from '../_build/task';
import * as ziputil from '../_build/ziputility';
import testutil = require('./testutil');

interface TreeNode {
    type: 'file' | 'directory' | 'symlink';
    /** UTF-8 file content; binary content uses base64 instead. */
    content?: string;
    base64?: string;
    /** Symbolic link target, with `/` separators. */
    target?: string;
    /** Octal mode, or "default" for filesystem-default directories. Checked on non-Windows platforms only. */
    mode?: string;
}

interface SetupNode extends TreeNode {
    /** Path relative to the work directory, which contains the `output` extraction directory. */
    path: string;
    linkType?: 'file' | 'dir';
}

interface Outcome {
    /** Whole work directory after extraction. Omitted for errors that must leave the work directory unchanged. */
    tree?: { [relativePath: string]: TreeNode };
    /** Reuses the tree of another scenario of the same fixture. */
    treeFrom?: string;
    /** Regular expression matched against the error. */
    error?: string;
}

interface Scenario extends Outcome {
    name: string;
    options?: { overwrite?: boolean, keepOriginalPermission?: boolean };
    setup?: SetupNode[];
    /** Extracts twice into the same destination; the outcome is for the second extraction. */
    repeat?: boolean;
    /** Skipped when symbolic links cannot be created, for example on Windows without the privilege. */
    symlinks?: boolean;
    /** Outcomes replacing the default for a process.platform value. */
    platforms?: { [platform: string]: Outcome };
}

const isWindows = process.platform === 'win32';
const fixturesDirectory = path.join(__dirname, 'fixtures', 'zip');
const expected: { fixtures: { [fixture: string]: Scenario[] } } =
    JSON.parse(fs.readFileSync(path.join(fixturesDirectory, 'expected.json'), 'utf8'));

function toFullPath(root: string, relativePath: string): string {
    return path.join(root, ...relativePath.split('/'));
}

function formatMode(stats: fs.Stats): string {
    return ('000' + (stats.mode & 0o7777).toString(8)).slice(-4);
}

/** Runs action with owner permission bits temporarily added, so restricted entries can be inspected. */
function withAccess<T>(fullPath: string, stats: fs.Stats, bits: number, action: () => T): T {
    if (isWindows || (stats.mode & bits) === bits) {
        return action();
    }
    fs.chmodSync(fullPath, stats.mode | bits);
    try {
        return action();
    } finally {
        fs.chmodSync(fullPath, stats.mode & 0o7777);
    }
}

function snapshot(root: string): { [relativePath: string]: TreeNode } {
    const tree: { [relativePath: string]: TreeNode } = {};
    const visit = (relativePath: string): void => {
        const fullPath = toFullPath(root, relativePath);
        const stats = fs.lstatSync(fullPath);
        if (stats.isSymbolicLink()) {
            tree[relativePath] = { type: 'symlink', target: fs.readlinkSync(fullPath).replace(/\\/g, '/') };
            return;
        }
        const node: TreeNode = { type: stats.isDirectory() ? 'directory' : 'file' };
        tree[relativePath] = node;
        if (stats.isDirectory()) {
            withAccess(fullPath, stats, 0o500, () => {
                for (const name of fs.readdirSync(fullPath).sort()) {
                    visit(relativePath + '/' + name);
                }
            });
        } else {
            const data = withAccess(fullPath, stats, 0o400, () => fs.readFileSync(fullPath));
            const text = data.toString('utf8');
            if (Buffer.from(text, 'utf8').equals(data)) {
                node.content = text;
            } else {
                node.base64 = data.toString('base64');
            }
        }
        if (!isWindows) {
            node.mode = formatMode(stats);
        }
    };
    for (const name of fs.readdirSync(root).sort()) {
        visit(name);
    }
    return tree;
}

function applySetup(root: string, setup: SetupNode[]): void {
    for (const node of setup) {
        const fullPath = toFullPath(root, node.path);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        if (node.type === 'directory') {
            fs.mkdirSync(fullPath, { recursive: true });
        } else if (node.type === 'file') {
            fs.writeFileSync(fullPath, node.content || '');
        } else {
            fs.symlinkSync(node.target!, fullPath, node.linkType || 'file');
        }
    }
    // Deepest last-listed first, so restricting a directory does not block changing its children.
    for (const node of setup.slice().reverse()) {
        if (node.mode && node.type !== 'symlink') {
            fs.chmodSync(toFullPath(root, node.path), parseInt(node.mode, 8));
        }
    }
}

/** Restores owner access throughout a work directory so it can be removed. */
function unlock(fullPath: string): void {
    const stats = fs.lstatSync(fullPath);
    if (stats.isSymbolicLink()) {
        return;
    }
    if (stats.isDirectory()) {
        fs.chmodSync(fullPath, 0o777);
        for (const name of fs.readdirSync(fullPath)) {
            unlock(path.join(fullPath, name));
        }
    } else {
        fs.chmodSync(fullPath, 0o666);
    }
}

function expectedOutcome(scenario: Scenario, scenarios: Scenario[], defaultDirectoryMode: string): Outcome {
    const outcome = (scenario.platforms && scenario.platforms[process.platform]) || scenario;
    let tree = outcome.tree;
    if (outcome.treeFrom) {
        const source = scenarios.filter(candidate => candidate.name === outcome.treeFrom)[0];
        assert(source && source.tree, `Unknown treeFrom scenario "${outcome.treeFrom}"`);
        tree = source.tree;
    }
    if (tree) {
        const resolvedTree: { [relativePath: string]: TreeNode } = {};
        for (const relativePath of Object.keys(tree)) {
            const node = { ...tree[relativePath] };
            if (isWindows) {
                delete node.mode;
            } else if (node.mode === 'default') {
                assert.strictEqual(node.type, 'directory', 'Only directory modes can use the filesystem default');
                node.mode = defaultDirectoryMode;
            }
            resolvedTree[relativePath] = node;
        }
        tree = resolvedTree;
    }
    return { tree, error: outcome.error };
}

describe('ZIP fixture behaviour tests', function () {
    let originalUmask: number | undefined;
    let canCreateSymlinks: boolean;
    let defaultDirectoryMode: string;

    before(function () {
        testutil.initialize();
        if (!isWindows) {
            // Modes in expected.json assume the common 022 umask.
            originalUmask = process.umask(0o022);
        }
        const probe = fs.mkdtempSync(path.join(testutil.getTestTemp(), 'zipfixture-probe-'));
        try {
            // Default ACLs can override umask even when a directory is created with mode 0777.
            const directory = path.join(probe, 'directory');
            fs.mkdirSync(directory);
            defaultDirectoryMode = formatMode(fs.statSync(directory));
            try {
                fs.symlinkSync('missing', path.join(probe, 'link'), 'file');
                canCreateSymlinks = true;
            } catch {
                canCreateSymlinks = false;
            }
        } finally {
            tl.rmRF(probe);
        }
    });

    after(function () {
        if (originalUmask !== undefined) {
            process.umask(originalUmask);
        }
    });

    for (const fixture of Object.keys(expected.fixtures)) {
        const scenarios = expected.fixtures[fixture];
        describe(fixture, function () {
            for (const scenario of scenarios) {
                for (const variant of ['extractZipSync', 'extractZip']) {
                    it(`${scenario.name} (${variant})`, async function () {
                        const usesSymlinks = scenario.symlinks || (scenario.setup || []).some(node => node.type === 'symlink');
                        if (usesSymlinks && !canCreateSymlinks) {
                            this.skip();
                        }
                        const workDirectory = fs.mkdtempSync(path.join(testutil.getTestTemp(), 'zipfixture-'));
                        try {
                            applySetup(workDirectory, scenario.setup || []);
                            const before = snapshot(workDirectory);
                            const options: ziputil.ExtractZipOptions = { ...scenario.options, dir: path.join(workDirectory, 'output') };
                            const archive = path.join(fixturesDirectory, fixture);
                            const extract = async (): Promise<string> => variant === 'extractZip'
                                ? ziputil.extractZip(archive, options)
                                : ziputil.extractZipSync(archive, options);
                            const outcome = expectedOutcome(scenario, scenarios, defaultDirectoryMode);
                            if (scenario.repeat) {
                                await extract();
                            }
                            if (outcome.error) {
                                await assert.rejects(extract, new RegExp(outcome.error));
                            } else {
                                assert(outcome.tree, 'Successful scenarios must list the expected tree');
                                assert.strictEqual(await extract(), options.dir);
                            }
                            assert.deepStrictEqual(snapshot(workDirectory), outcome.tree || before);
                        } finally {
                            unlock(workDirectory);
                            tl.rmRF(workDirectory);
                        }
                    });
                }
            }
        });
    }
});
