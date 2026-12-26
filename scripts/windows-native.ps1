# Run from a checkout or extracted source archive. Requires Windows PowerShell 5.1+.
[CmdletBinding()]
param(
    [ValidateSet('Check', 'Bootstrap', 'Dev', 'Hosted', 'Package')]
    [string] $Mode = 'Check',
    [string] $WasmDirectory = $env:CRYSTAL_WASM_DIR
)
$ErrorActionPreference = 'Stop'

function Invoke-CrystalTool {
    param([string] $File, [string[]] $ToolArgs)
    & $File @ToolArgs
    if ($LASTEXITCODE -ne 0) {
        throw "$File failed with exit code $LASTEXITCODE."
    }
}

$previousPath = $env:Path
$previousWasm = $env:CRYSTAL_WASM_DIR
$previousDevAccount = $env:VITE_DEV_ACCOUNT
if ($WasmDirectory) {
    $WasmDirectory = (Resolve-Path -LiteralPath $WasmDirectory).Path
}
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    # Git Bash must win over the legacy WSL bash.exe launcher. Keep usr/bin
    # off the Windows PATH so MSVC never selects Git's unrelated link.exe.
    $git = (Get-Command git.exe -CommandType Application).Source
    $gitBin = Join-Path (Split-Path -Parent (Split-Path -Parent $git)) 'bin'
    if (-not (Test-Path -LiteralPath (Join-Path $gitBin 'bash.exe'))) {
        throw 'Add the cmd directory of Git for Windows to PATH.'
    }
    $env:Path = "$gitBin;$previousPath"
    $node = (Get-Command node.exe -CommandType Application).Source
    $pnpm = (Get-Command pnpm.cmd, pnpm.exe -CommandType Application -ErrorAction SilentlyContinue |
        Select-Object -First 1).Source
    if (-not $pnpm) { throw 'Install the pnpm version pinned in package.json.' }

    $nodePin = (Get-Content -Raw -LiteralPath .node-version).Trim()
    $pnpmPin = ((Get-Content -Raw -LiteralPath package.json | ConvertFrom-Json).packageManager -split '@')[1]
    if ((Invoke-CrystalTool $node @('-p', 'process.versions.node')) -ne $nodePin) {
        throw "Expected Node $nodePin from .node-version."
    }
    if ((Invoke-CrystalTool $node @('-p', 'process.arch')) -ne 'x64') {
        throw 'Use an x64 build of Node for this Windows x64 entry point.'
    }
    if ((Invoke-CrystalTool $pnpm @('--version')) -ne $pnpmPin) {
        throw "Expected pnpm $pnpmPin from package.json."
    }
    $toolchain = Get-Content -Raw -LiteralPath apps/native/rust-toolchain.toml
    if ($toolchain -notmatch 'channel\s*=\s*"([^"]+)"') { throw 'Missing Rust channel.' }
    $target = 'x86_64-pc-windows-msvc'
    $rust = "$($Matches[1])-$target"
    Invoke-CrystalTool rustup.exe @('run', $rust, 'cargo', 'tauri', '--version')

    if ($WasmDirectory) {
        foreach ($name in @('render_core.js', 'render_core.wasm', 'crystal-wasm.json')) {
            if (-not (Test-Path -LiteralPath (Join-Path $WasmDirectory $name) -PathType Leaf)) {
                throw "Missing $name in -WasmDirectory."
            }
        }
        $env:CRYSTAL_WASM_DIR = $WasmDirectory
    } else {
        Invoke-CrystalTool wsl.exe @('--cd', (Get-Location).Path, '--exec', 'bash', '-lc',
            'set -e; if [ -f ~/.cargo/env ]; then . ~/.cargo/env; fi; command -v rustup; command -v node; command -v emcc || test -f ~/emsdk/emsdk_env.sh')
    }
    Write-Output "Node $nodePin, pnpm $pnpmPin, Rust $rust. Build tools and drivers are checked by the actual build and launch."
    if ($Mode -eq 'Check') { return }

    # No postinstall, private server, git metadata or repository symlinks needed.
    if ($Mode -eq 'Bootstrap') {
        Invoke-CrystalTool $pnpm @('install', '--frozen-lockfile', '--ignore-scripts')
        Invoke-CrystalTool $pnpm @('--filter', 'native', 'run', 'prepare:wasm')
        return
    }
    if (-not (Test-Path -LiteralPath node_modules/tsx)) {
        throw 'Run -Mode Bootstrap first.'
    }
    $env:VITE_DEV_ACCOUNT = 'false'
    if ($Mode -eq 'Dev') {
        Invoke-CrystalTool $pnpm @('native:dev')
    } elseif ($Mode -eq 'Hosted') {
        Invoke-CrystalTool $pnpm @('native:dev:hosted')
    } else {
        $started = [DateTime]::UtcNow
        Invoke-CrystalTool $pnpm @('--filter', 'native', 'run', 'native', 'release')
        $output = $env:CARGO_TARGET_DIR
        if (-not $output) { $output = 'target' }
        if (-not [IO.Path]::IsPathRooted($output)) {
            $output = Join-Path apps/native/src-tauri $output
        }
        $installers = Get-ChildItem -LiteralPath (Join-Path $output "$target/release/bundle/nsis") -File -Filter '*.exe' |
            Where-Object { $_.LastWriteTimeUtc -ge $started }
        if (-not $installers) { throw 'No new NSIS installer found.' }
        $installers | Get-FileHash -Algorithm SHA256 | Format-List Path, Hash
    }
} finally {
    $env:Path = $previousPath
    $env:CRYSTAL_WASM_DIR = $previousWasm
    $env:VITE_DEV_ACCOUNT = $previousDevAccount
    Pop-Location
}
