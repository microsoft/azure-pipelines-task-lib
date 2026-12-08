#!/bin/sh
# Regenerates the Info-ZIP fixtures with Info-ZIP Zip 3.0 on Linux. Run as root, which is needed to archive
# the 000-mode entries, for example:
#   docker run --rm -v "$PWD:/out" node:22 sh -c 'apt-get update -qq && apt-get install -y -qq zip >/dev/null && sh /out/generate-infozip.sh /out'
set -eu
out=$(cd "${1:-.}" && pwd)
work=$(mktemp -d)
trap 'chmod -R u+rwx "$work"; rm -rf "$work"' EXIT
export TZ=UTC LC_ALL=C.UTF-8
umask 022
stamp() { find . -exec touch -h -d '2020-01-01 00:00:00' {} +; }

# infozip-basic.zip and infozip-streamed.zip: files, directories, an empty directory, Unicode names and,
# with -D, a file whose parent directories have no entries.
mkdir "$work/basic" && cd "$work/basic"
printf 'hello\n' > README.txt
mkdir -p docs/empty 'café' implicit/deep
printf '# Guide\n' > docs/guide.md
printf 'unicode\n' > 'café/日本.txt'
printf 'implicit\n' > implicit/deep/file.txt
stamp
rm -f "$out/infozip-basic.zip" "$out/infozip-streamed.zip"
zip -r "$out/infozip-basic.zip" README.txt docs 'café'
zip -D "$out/infozip-basic.zip" implicit/deep/file.txt
# Writing to a pipe makes zip use data descriptors, as streaming archivers do.
zip -r -fz- - README.txt docs | cat > "$out/infozip-streamed.zip"

# infozip-modes.zip: file and directory modes. late/ is added after its child.
mkdir "$work/modes" && cd "$work/modes"
mkdir -p files dirs/ro dirs/owner dirs/zero dirs/sticky late
printf '#!/bin/sh\necho ok\n' > files/exec.sh && chmod 755 files/exec.sh
printf 'private\n' > files/private.txt && chmod 600 files/private.txt
printf 'readonly\n' > files/readonly.txt && chmod 444 files/readonly.txt
printf 'zero\n' > files/zero.txt && chmod 000 files/zero.txt
printf 'setuid\n' > files/setuid.sh && chmod 4755 files/setuid.sh
printf 'ro\n' > dirs/ro/file.txt
printf 'owner\n' > dirs/owner/file.txt
printf 'zero dir\n' > dirs/zero/file.txt
printf 'late\n' > late/child.txt
stamp
chmod 555 dirs/ro late && chmod 700 dirs/owner && chmod 000 dirs/zero && chmod 1777 dirs/sticky
rm -f "$out/infozip-modes.zip"
zip -r "$out/infozip-modes.zip" files dirs
zip -D "$out/infozip-modes.zip" late/child.txt
zip "$out/infozip-modes.zip" late

# infozip-symlinks.zip: links to a file, a directory, a missing target, and from inside a read-only directory.
mkdir "$work/links" && cd "$work/links"
printf 'target\n' > target.txt
mkdir dir readonly
printf 'inner\n' > dir/inner.txt
printf 'data\n' > readonly/data.txt
ln -s target.txt link-file
ln -s dir link-dir
ln -s missing.txt dangling
ln -s ../target.txt readonly/link
stamp
chmod 555 readonly
rm -f "$out/infozip-symlinks.zip"
zip -y -r "$out/infozip-symlinks.zip" target.txt dir link-file link-dir dangling readonly
