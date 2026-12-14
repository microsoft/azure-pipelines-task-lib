# Regenerates the Windows fixtures. Run from this folder on Windows with Windows PowerShell 5.1 (powershell.exe)
# and PowerShell 7 (pwsh.exe) installed:
#   pwsh -File generate-windows.ps1
$ErrorActionPreference = 'Stop'
$out = $PSScriptRoot
$work = Join-Path ([IO.Path]::GetTempPath()) ([IO.Path]::GetRandomFileName())
try {
    $source = Join-Path $work 'source'
    New-Item -ItemType Directory -Path (Join-Path $source 'sub'), (Join-Path $source 'empty') | Out-Null
    $utf8 = New-Object Text.UTF8Encoding $false
    [IO.File]::WriteAllText((Join-Path $source 'readme.txt'), "windows`n", $utf8)
    [IO.File]::WriteAllText((Join-Path $source 'sub\nested.txt'), "nested`n", $utf8)
    [IO.File]::WriteAllText((Join-Path $source "unicod$([char]0xe9) $([char]0x2713).txt"), "unicode`n", $utf8)
    $readOnly = Join-Path $source 'readonly.txt'
    [IO.File]::WriteAllText($readOnly, "readonly`n", $utf8)
    (Get-Item $readOnly).Attributes = 'ReadOnly'
    Get-ChildItem $source -Recurse | ForEach-Object { $_.LastWriteTimeUtc = [datetime]'2020-01-01T00:00:00Z' }

    $compressArchive = Join-Path $out 'windows-compress-archive.zip'
    $dotnetZipFile = Join-Path $out 'windows-dotnet-zipfile.zip'
    $emptyZip = Join-Path $out 'empty.zip'
    Remove-Item $compressArchive, $dotnetZipFile, $emptyZip -ErrorAction SilentlyContinue

    # Windows PowerShell 5.1 Compress-Archive (Microsoft.PowerShell.Archive on .NET Framework).
    powershell.exe -NoProfile -Command "Compress-Archive -Path '$source\*' -DestinationPath '$compressArchive'"
    if ($LASTEXITCODE -ne 0) { throw 'Compress-Archive failed' }

    # .NET ZipFile.CreateFromDirectory, as used by many .NET-based tools.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::CreateFromDirectory($source, $dotnetZipFile)
    $emptySource = Join-Path $work 'empty-source'
    New-Item -ItemType Directory -Path $emptySource | Out-Null
    [IO.Compression.ZipFile]::CreateFromDirectory($emptySource, $emptyZip)
} finally {
    if (Test-Path $work) {
        Get-ChildItem $work -Recurse -File | ForEach-Object { $_.IsReadOnly = $false }
        Remove-Item $work -Recurse -Force
    }
}
