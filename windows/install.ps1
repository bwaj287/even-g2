param([string]$NodePath = (Get-Command node.exe -CommandType Application -ErrorAction Stop).Source)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dest = Join-Path $env:LOCALAPPDATA 'EvenG2'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'

foreach ($item in 'dist\index.html', 'scripts\desktop.mjs', 'node_modules\qr-image\package.json') {
    if (-not (Test-Path -LiteralPath (Join-Path $root $item) -PathType Leaf)) {
        throw "Missing $item. Run npm ci and npm run build first."
    }
}
if ((& $NodePath --version) -notmatch '^v24\.') { throw 'Node.js 24 is required. Use -NodePath to select it.' }

$scripts = Join-Path $dest 'scripts'
$modules = Join-Path $dest 'node_modules'
New-Item -ItemType Directory -Path $scripts, $modules -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $root 'dist') -Destination $dest -Recurse -Force
Copy-Item -LiteralPath (Join-Path $root 'node_modules\qr-image') -Destination $modules -Recurse -Force
Get-ChildItem -LiteralPath (Join-Path $root 'scripts') -Filter '*.mjs' -File |
    Where-Object { $_.Name -ne 'check-approval.mjs' } |
    Copy-Item -Destination $scripts -Force
$config = Join-Path $root '.env.local'
if (Test-Path -LiteralPath $config -PathType Leaf) {
    Copy-Item -LiteralPath $config -Destination $dest -Force
}

# Keep the launcher independent of versioned WindowsApps paths and Stream Deck's PATH.
$node = Join-Path $dest 'node.exe'
if (!(Test-Path -LiteralPath $node) -or (Get-FileHash -LiteralPath $node).Hash -ne (Get-FileHash -LiteralPath $NodePath).Hash) {
    Copy-Item -LiteralPath $NodePath -Destination $node -Force
}
Push-Location -LiteralPath $dest
try {
    & $node -e "if (!process.versions.node.startsWith('24.')) process.exit(1); require('qr-image')"
    if ($LASTEXITCODE -ne 0) { throw 'The local Node.js or qr-image check failed.' }
    & $csc /nologo /target:winexe /optimize+ /codepage:65001 /reference:System.Windows.Forms.dll /out:Glance.exe (Join-Path $PSScriptRoot 'Glance.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Glance.exe compilation failed.' }
} finally {
    Pop-Location
}
Write-Output (Join-Path $dest 'Glance.exe')
