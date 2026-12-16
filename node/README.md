
# Azure Pipelines Task SDK

Libraries for writing [Azure Pipelines](https://azure.microsoft.com/en-us/services/devops/pipelines) tasks

Reference examples of our in the box tasks [are here](https://github.com/Microsoft/azure-pipelines-tasks)

## TypeScript Tasks

Cross platform tasks are written in TypeScript.  It is the preferred way to write tasks once.

[![NPM version][npm-lib-image]][npm-lib-url]

Step by Step: [Create Task](https://docs.microsoft.com/en-us/azure/devops/extend/develop/add-build-task?view=vsts)

Documentation: [TypeScript API](https://github.com/microsoft/azure-pipelines-task-lib/blob/master/node/docs/azure-pipelines-task-lib.md), [task JSON schema](https://aka.ms/vsts-tasks.schema.json)

Guidance: [Finding Files](https://github.com/microsoft/azure-pipelines-task-lib/blob/master/node/docs/findingfiles.md), [Minimum agent version](https://github.com/microsoft/azure-pipelines-task-lib/blob/master/node/docs/minagent.md), [Proxy](https://github.com/microsoft/azure-pipelines-task-lib/blob/master/node/docs/proxy.md), [Certificate](https://github.com/microsoft/azure-pipelines-task-lib/blob/master/node/docs/cert.md)

## Node Runtime Support

Azure Pipelines supports multiple Node.js runtimes for task execution:

* **Node 6** - Supported
* **Node 10** - Supported
* **Node 16** - Supported
* **Node 20** - Current recommended version
* **Node 24** - Latest version with modern JavaScript features

### Node Version Selection

The Node runtime used depends on the `execution` handler specified in your task's `task.json`:
* `Node` - Uses Node 6 
* `Node10` - Uses Node 10 
* `Node16` - Uses Node 16
* `Node20_1` - Uses Node 20 (Note: handler name includes _1 suffix)
* `Node24` - Uses Node 24

### Upgrading to Newer Node Versions

When upgrading your tasks to newer Node versions:
* **TypeScript**: Ensure you're using a compatible TypeScript version (TS 4.0+ for Node 10+, TS 5.0+ for Node 20+, TS 5.7+ for Node 24)
* **Dependencies**: Review and update npm dependencies for compatibility with the target Node version
* **Testing**: Thoroughly test your tasks with the new Node runtime before publishing
* **Breaking Changes**: Review Node.js release notes for breaking changes between versions (especially `fs` module changes)

## Reference Examples

The [ShellScript Task](https://github.com/Microsoft/azure-pipelines-tasks/tree/master/Tasks/ShellScriptV2) and the [XCode Task](https://github.com/Microsoft/azure-pipelines-tasks/tree/master/Tasks/XcodeV5) are good examples.

## Contributing

We are accepting contributions and we try to stay on top of issues.

[Contribution Guide](https://github.com/microsoft/azure-pipelines-task-lib/blob/master/CONTRIBUTING.md).

[Logging Issues](https://github.com/Microsoft/azure-pipelines-task-lib/issues)

## Building the library

Once:
```bash
$ cd node
$ npm install
```

Build and Test:
```bash
$ npm test
```

Set environment variable TASK_TEST_TRACE=1 to display test output.

[npm-lib-image]: https://img.shields.io/npm/v/azure-pipelines-task-lib.svg?style=flat
[npm-lib-url]: https://www.npmjs.com/package/azure-pipelines-task-lib

## ZIP helpers

`tl.extractZip` and `tl.createZip` (Node tasks) wrap `adm-zip`. Migrating from `extract-zip@2.0.1` `extract(file, { dir })`:

* **Overwrite:** existing files are overwritten by default (`overwrite: true`), matching `extract-zip`, including read-only files. Pass `overwrite: false` to keep existing files. A file/directory conflict always throws before any entry is extracted, regardless of this option: an existing directory where a file goes fails with `Path is not a file`, and an existing file or symbolic link where a directory is needed fails with `Cannot extract ZIP entry '<entry>' because there is a file or symbolic link in the way: <path>`. (`adm-zip@0.6.1`'s own "There is a file in the way" error repeats the first reported path for later errors in the same process.)
* **Conflicting archive paths:** entries that resolve to the same destination after separator and dot-segment normalization are rejected before creating or modifying the destination. On Windows and macOS, comparisons also ignore case and normalize Unicode to NFC, including on case-sensitive volumes. A file also cannot occupy a path needed as another entry's parent directory. These checks apply regardless of `overwrite`; explicit directories and their child entries remain supported.
* **Unix permissions:** archived modes are restored by default (`keepOriginalPermission: true`), so executables stay executable. Explicit `000` modes with Unix file-type metadata are preserved for files and directories. Setuid and setgid bits are dropped. The sticky bit is kept on directories, so a `1777` directory stays `1777` (`extract-zip` gives `0755`). Files without Unix mode metadata, such as entries made by Windows `Compress-Archive` or .NET `ZipFile`, get `0o644` filtered by umask, matching `extract-zip` (plain `adm-zip` gives world-writable `0o666`); the DOS read-only attribute is ignored. Directory modes are restored deepest-first after both regular entries and symbolic links are created. On repeated extraction, existing archived directories temporarily gain owner access so files and symbolic links inside them can be replaced; archived modes are restored afterward, including when extraction fails, while directories rejected before writing keep their previous modes. Directory permission changes never traverse symlink ancestors beneath the destination, including during failure cleanup. Pass `keepOriginalPermission: false` to use `adm-zip`'s default file mode of `0o666` for every file, regardless of umask. Directories without restored modes use filesystem defaults, including umask and inherited default ACLs. Restored modes are applied exactly, not filtered by umask, so check tools that depend on specific modes.
* **Empty archives:** the destination directory is created, including missing parents.
* **Write failures:** both helpers throw (or reject their Promise) when an output receives file descriptor `0`, which `adm-zip@0.6.1` would otherwise skip writing and report as success. This can occur on Unix when stdin is closed; keep stdin open when using these helpers. The rejected descriptor is closed, but a zero-byte output may remain after the failed attempt.
* **Directories:** Unix `S_IFDIR` and the DOS directory bit are recognized even without a trailing slash, including when other DOS flags are set, matching `extract-zip@2.0.1`.
* **Archived symbolic links:** Unix `S_IFLNK` entries are restored as symbolic links, as with `extract-zip`. Unlike `extract-zip`, targets are containment-checked before any destination path is created or modified: the archive is rejected if a target is empty or absolute, loops, or resolves outside the destination (following other archived links and refusing pre-existing destination symlinks), or if another entry is at or beneath a link. Containment must hold under POSIX `..` resolution with case-sensitive and case-insensitive names and under Windows' textual `..` resolution, so the same archive is accepted or rejected on every agent. Links are created after all other entries, so nothing is written through them; `overwrite: false` keeps an existing path at a link's location. With overwrite enabled, the replacement link is created in a temporary location and renamed into place, preserving the existing path if link creation fails. On Windows, creating links requires Developer Mode or `SeCreateSymbolicLinkPrivilege`.
* **Filenames:** extraction honors the ZIP UTF-8 flag, falls back to CP437 for legacy names, and uses Info-ZIP Unicode Path extra fields (`0x7075`) when their version and filename CRC are valid, matching `extract-zip@2.0.1`. Info-ZIP `zip` 3.0 on Linux stores UTF-8 names without the flag, so, as with `extract-zip`, such names are decoded as CP437.
* **Traversal entry names:** names such as `../x`, `/x` or `..\x` are extracted inside the destination (as `x`), as `adm-zip` does. `extract-zip` rejects them with `invalid relative path` or `absolute path`. Nothing is written outside the destination either way.
* **Corrupt archives:** an archive without an end of central directory record fails before anything is written. A CRC mismatch fails at that entry, leaving entries extracted before it in the destination.

The behaviour for real archives made by common tools and for hand-crafted malformed or malicious archives is pinned by [test/fixtures/zip](test/fixtures/zip/README.md).

```ts
await tl.extractZip(archivePath, { dir: destination });                          // extract-zip parity
await tl.extractZip(archivePath, { dir: destination, overwrite: false });         // keep existing files
await tl.extractZip(archivePath, { dir: destination, keepOriginalPermission: false });
```

## Powershell

We also maintain a PowerShell library for Windows task development.

Library: [Powershell Library](https://github.com/microsoft/azure-pipelines-task-lib/tree/master/powershell)

Usage: [Consuming the SDK](https://github.com/microsoft/azure-pipelines-task-lib/blob/master/powershell/Docs/Consuming.md)

## Third Party Notices
To generate/update third party notice file run:
```bash
$ node generate-third-party-notice.js
```
