# Run after install.ps1. Store only in the selected project's local Codex config.
param(
    [string]$Project = (Split-Path -Parent $PSScriptRoot),
    [string]$InstallDirectory = (Join-Path $env:LOCALAPPDATA 'EvenG2')
)
$ErrorActionPreference = 'Stop'
$node = (Resolve-Path -LiteralPath (Join-Path $InstallDirectory 'node.exe')).Path
$source = (Resolve-Path -LiteralPath (Join-Path $InstallDirectory 'scripts\approvals.mjs')).Path
$hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash
$nodeHash = (Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash
# A changed script or runtime must be reviewed again before it can return a decision.
$command = '$s=''' + $source.Replace("'","''") + '''; $n=''' + $node.Replace("'","''") +
    '''; if ((Get-FileHash -LiteralPath $s).Hash -eq ''' + $hash +
    ''' -and (Get-FileHash -LiteralPath $n).Hash -eq ''' + $nodeHash + ''') { & $n $s }'
$config = Join-Path (Resolve-Path -LiteralPath $Project).Path '.codex'
$path = Join-Path $config 'hooks.json'
if (Test-Path -LiteralPath $path) {
    $existing = Get-Content -LiteralPath $path -Raw -Encoding utf8 | ConvertFrom-Json
    $entry = $existing.hooks.PermissionRequest[0].hooks[0]
    if ($entry.commandWindows -eq $command) { Write-Output 'Glance hook already configured'; return }
    if (@($existing.hooks.PSObject.Properties).Count -gt 1 -or
        @($existing.hooks.PermissionRequest).Count -ne 1 -or
        @($existing.hooks.PermissionRequest[0].hooks).Count -ne 1 -or
        $entry.statusMessage -ne 'Glance G2' -or !$entry.commandWindows.Contains($source.Replace("'","''"))) {
        throw 'Existing hooks.json preserved. Review the hooks before merging.'
    }
    Copy-Item -LiteralPath $path -Destination (Join-Path $InstallDirectory ('hooks-before-' + [guid]::NewGuid().ToString('N') + '.json'))
}
$null = New-Item -ItemType Directory -Path $config -Force
$handler = @{type='command';command='exit 0';commandWindows=$command;timeout=55;statusMessage='Glance G2'}
$definition = @{hooks=@{PermissionRequest=@(@{matcher='Bash';hooks=@($handler)})}}
[IO.File]::WriteAllText($path, ($definition | ConvertTo-Json -Depth 8), [Text.UTF8Encoding]::new($false))
Write-Output "Review Glance G2 in Codex /hooks for this project. Config: $path"
