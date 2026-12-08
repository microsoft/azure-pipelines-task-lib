# ZIP fixtures

End-to-end fixtures for `extractZipSync` and `extractZip` (`ziputility.ts`). `zipfixturetests.ts` extracts every
archive listed in [expected.json](expected.json) with both functions. It then compares the whole work directory with the
expected result: entry type, content, symbolic link target and, on non-Windows platforms, mode. For errors, it checks
the error message and that the work directory is unchanged, unless the scenario lists the partial result.

CI runs the fixture tests on Windows, Linux and macOS. Symlink scenarios are skipped when the test account cannot create
symbolic links; Unix mode checks run only on non-Windows platforms.

The archives are checked in, so they do not depend on `adm-zip`. Any change to the helper or an `adm-zip` upgrade that
changes the result shows up as a failing test and, once accepted, as a diff to `expected.json`.

## expected.json

`fixtures` maps each archive to a list of scenarios:

| Field | Meaning |
| --- | --- |
| `name` | Test name. |
| `options` | `overwrite` and `keepOriginalPermission` passed to the helper. `dir` is always `<work>/output`. |
| `setup` | Paths created in the work directory before extraction: `{ path, type: file \| directory \| symlink, content, mode, target, linkType }`. |
| `repeat` | Extract twice into the same destination; the expected outcome is for the second extraction. |
| `symlinks` | The scenario creates symbolic links, so it is skipped where the process cannot create them, for example on Windows without Developer Mode. |
| `tree` | Every path in the work directory after extraction: `{ type, content, target, mode }`. `mode` is octal, including special bits, or `"default"` for filesystem-default directories. |
| `treeFrom` | Use the `tree` of another scenario of the same archive. |
| `error` | Regular expression for the error. Without a `tree`, the work directory must be unchanged. |
| `platforms` | Outcome (`tree`, `treeFrom` or `error`) replacing the default on a `process.platform` value. |

Modes assume umask `022`, which the tests set. Directories with no restored archived mode use `"default"`:
the tests measure normal directory creation on the test filesystem, including inherited default ACLs.
This can be `0775` rather than `0755` on Linux CI agents, even with umask `022`.
Archived modes and all file modes are still checked exactly.

## How the archives were produced

| Archive | Produced with | Contents |
| --- | --- | --- |
| `infozip-basic.zip` | Info-ZIP Zip 3.0 on Linux (Debian, `node:22` image), [generate-infozip.sh](generate-infozip.sh) | Files, directories, an empty directory, UTF-8 names (stored without the UTF-8 flag, as Zip 3.0 does), a file with no parent directory entries (`zip -D`). |
| `infozip-streamed.zip` | Info-ZIP, writing to a pipe | Deflated entries with data descriptors, as streaming tools write them. |
| `infozip-modes.zip` | Info-ZIP | File modes `755`, `600`, `444`, `000` and `4755` (setuid); directory modes `555`, `700`, `000` and `1777` (sticky); a `555` directory added after its child. |
| `infozip-symlinks.zip` | Info-ZIP, `zip -y` | Links to a file, to a directory and to a missing target, and a link inside a `555` directory. |
| `windows-compress-archive.zip` | Windows PowerShell 5.1 `Compress-Archive`, [generate-windows.ps1](generate-windows.ps1) | DOS entries with no attributes, `\` separators, a UTF-8 flagged name. A read-only file's attribute is not stored and the empty directory is omitted. |
| `windows-dotnet-zipfile.zip` | .NET `ZipFile.CreateFromDirectory` (PowerShell 7) | Same source as above: DOS entries with `/` separators and the empty directory. |
| `empty.zip` | .NET `ZipFile.CreateFromDirectory` of an empty directory | No entries. |
| `cp437-unicode-names.zip` | Hand-crafted, [generate-handcrafted.js](generate-handcrafted.js) | A CP437 name, a UTF-8 flagged name and an Info-ZIP Unicode Path extra field (`0x7075`). |
| `dos-entries.zip` | Hand-crafted | DOS directory flag without a trailing slash, DOS read-only flag, implicit parent directories. |
| `macos-style.zip` | Hand-crafted | The layout of macOS Finder and `ditto -c -k --sequesterRsrc` archives: data descriptors, decomposed (NFD) names and `__MACOSX/._*` AppleDouble entries. |
| `symlink-parent.zip`, `symlink-absolute.zip`, `symlink-chain-escape.zip`, `entry-beneath-symlink.zip` | Hand-crafted | Links to `../`, to an absolute path, a chain of links that escapes, and an entry beneath an archived link. All rejected. |
| `duplicate-names.zip`, `case-duplicates.zip`, `file-and-directory.zip` | Hand-crafted | A duplicate name, names differing only by case (rejected on Windows and macOS) and a file at another entry's parent path. |
| `traversal-names.zip` | Hand-crafted | `../`, `/`, `nested/../../` and `..\` names. |
| `bad-crc.zip`, `truncated.zip` | Hand-crafted | A CRC mismatch on the second entry, and an archive without an end of central directory record. |

The hand-crafted archives are written by a small ZIP writer that does not use `adm-zip`. Regenerate them with
`node generate-handcrafted.js`, the Info-ZIP archives with the Docker command in `generate-infozip.sh`, and the Windows
archives with `pwsh -File generate-windows.ps1`. The generators are deterministic except for the Info-ZIP and Windows
timestamps and extra fields; review the `expected.json` diff after regenerating.

**Gap:** there is no archive made by macOS Finder or `ditto` itself, because these fixtures were produced without a Mac.
`macos-style.zip` approximates the layout. To add a real one, run
`ditto -c -k --sequesterRsrc --keepParent <folder> macos-ditto.zip` on macOS and add its expected tree.

## Differences from extract-zip@2.0.1

Covered by these fixtures:

1. **Files without Unix modes** (Windows and DOS-made archives) get `0644` filtered by umask, as with `extract-zip`.
   Plain `adm-zip` gives `0666` regardless of umask; `keepOriginalPermission: false` keeps that behaviour.
2. **`../x`, `/x` and `..\x` entry names** are extracted inside the destination as `x` (`traversal-names.zip`).
   `extract-zip` rejects them with `invalid relative path` or `absolute path`. Nothing is written outside the
   destination in either case.
3. **A file or symbolic link in the way** of a needed directory fails before anything is extracted with
   `Cannot extract ZIP entry '<entry>' because there is a file or symbolic link in the way: <path>`. `adm-zip@0.6.1`'s
   own error repeats the first reported path for every later error in the process.
4. **Sticky bit:** a `1777` directory stays `1777`. `extract-zip` gives `0755`. Setuid and setgid bits are dropped, so
   a `4755` file becomes `0755`.
5. **Archived symbolic links** are rejected if they could resolve outside the destination; `extract-zip` creates them.
