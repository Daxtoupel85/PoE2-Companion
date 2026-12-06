# Genere app/src-tauri/lib/lua51.lib (bibliotheque d'import) a partir de engine/runtime/lua51.dll.
# L'appli doit utiliser le LuaJIT de PoB (et pas une copie embarquee) car lua-utf8.dll depend de lua51.dll :
# deux runtimes Lua dans le meme processus feraient planter le moteur.
# A relancer si le sous-module engine/ change de version de LuaJIT.

$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$dll = Join-Path $root "engine\runtime\lua51.dll"
$outDir = Join-Path $root "app\src-tauri\lib"
New-Item -ItemType Directory -Force $outDir | Out-Null

$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$vs = & $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath | Select-Object -First 1
$bin = Get-ChildItem "$vs\VC\Tools\MSVC" -Directory | Sort-Object Name -Descending | Select-Object -First 1
$bin = Join-Path $bin.FullName "bin\Hostx64\x64"

$exports = & "$bin\dumpbin.exe" /exports $dll | ForEach-Object {
    if ($_ -match '^\s+\d+\s+[0-9A-F]+\s+[0-9A-F]{8}\s+(\S+)') { $Matches[1] }
}
$def = Join-Path $outDir "lua51.def"
@("LIBRARY lua51", "EXPORTS") + $exports | Set-Content -Encoding ascii $def
$lib = Join-Path $outDir "lua51.lib"
& "$bin\lib.exe" /nologo /def:$def /machine:x64 "/out:$lib" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "lib.exe a echoue" }
Remove-Item (Join-Path $outDir "lua51.exp") -ErrorAction SilentlyContinue
Write-Host ("lua51.lib genere ({0} fonctions exportees)" -f $exports.Count) -ForegroundColor Green
