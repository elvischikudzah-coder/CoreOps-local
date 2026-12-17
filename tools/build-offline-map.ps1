# Builds Vantora' offline map of Zimbabwe: map tiles + label fonts in backend\data\maps.
# Vantora then serves the map itself, so maps work with no internet for everyone on this server.
#
#   powershell -ExecutionPolicy Bypass -File tools\build-offline-map.ps1
#
# Optional:  -Work <folder>   where downloads and tools are kept (default: tools\offline-map-work)
#            -MapDir <folder> where the finished map goes   (default: backend\data\maps)
#
# Free, open data and tools only:
#   • Zimbabwe OpenStreetMap extract from Geofabrik (checksum-verified), © OpenStreetMap contributors (ODbL)
#   • tilemaker v2.4.0 (Windows build) turns it into vector tiles in the OpenMapTiles schema
#   • Noto Sans fonts for map labels from OpenFreeMap
# Re-run monthly to pick up new roads and places. Restart Vantora afterwards.
param(
  [string]$Work = (Join-Path $PSScriptRoot 'offline-map-work'),
  [string]$MapDir = (Join-Path (Split-Path $PSScriptRoot -Parent) 'backend\data\maps')
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
New-Item -ItemType Directory -Force $Work, $MapDir | Out-Null

function Get-File($url, $out) {
  if (Test-Path $out) { return }
  Write-Host "Downloading $url"
  for ($i = 1; $i -le 5; $i++) {
    try { Invoke-WebRequest -UseBasicParsing $url -OutFile "$out.part"; Move-Item -Force "$out.part" $out; return }
    catch { Write-Host "  retry $i ($($_.Exception.Message))"; Start-Sleep -Seconds (5 * $i) }
  }
  throw "Could not download $url"
}

# 1. Zimbabwe OpenStreetMap data (verified against Geofabrik's MD5).
$pbf = Join-Path $Work 'zimbabwe-latest.osm.pbf'
Get-File 'https://download.geofabrik.de/africa/zimbabwe-latest.osm.pbf' $pbf
$md5 = (Invoke-WebRequest -UseBasicParsing 'https://download.geofabrik.de/africa/zimbabwe-latest.osm.pbf.md5').Content
if ($md5 -is [byte[]]) { $md5 = [Text.Encoding]::ASCII.GetString($md5) } # Windows PowerShell returns this file as bytes
$md5 = ($md5.Trim() -split '\s+')[0]
if ((Get-FileHash -Algorithm MD5 $pbf).Hash.ToLower() -ne $md5.ToLower()) {
  Remove-Item $pbf; throw 'The Zimbabwe download is damaged or out of date (checksum mismatch). Run the script again.'
}
Write-Host 'Zimbabwe data: OK (checksum matches)'

# 2. tilemaker.
$tmZip = Join-Path $Work 'tilemaker-windows.zip'
$tm = Join-Path $Work 'tilemaker'
Get-File 'https://github.com/systemed/tilemaker/releases/download/v2.4.0/tilemaker-windows.zip' $tmZip
if (-not (Test-Path (Join-Path $tm 'build\RelWithDebInfo\tilemaker.exe'))) { Expand-Archive -Force $tmZip $tm }
$exe = Join-Path $tm 'build\RelWithDebInfo\tilemaker.exe'
$res = Join-Path $tm 'resources'

# 3. Config: OpenMapTiles layers, without sea/ice/glacier layers that need extra shapefiles
#    (Zimbabwe is landlocked).
$cfg = Get-Content -Raw (Join-Path $res 'config-openmaptiles.json') | ConvertFrom-Json
foreach ($k in 'ocean', 'urban_areas', 'ice_shelf', 'glacier') { $cfg.layers.PSObject.Properties.Remove($k) }
$cfg.settings.name = 'Vantora Zimbabwe offline map'
$cfg.settings.filemetadata.tiles = @('/map/tiles/{z}/{x}/{y}.pbf')
$cfg.settings.filemetadata | Add-Member -Force NoteProperty built (Get-Date -Format 'yyyy-MM-dd')
$cfg.settings.filemetadata | Add-Member -Force NoteProperty attribution '© OpenStreetMap contributors'
$cfgFile = Join-Path $res 'config-vantora.json'
[IO.File]::WriteAllText($cfgFile, ($cfg | ConvertTo-Json -Depth 20)) # UTF-8 without a BOM, which tilemaker refuses

# 4. Build the tiles (a few minutes), then swap the new file in.
$tmp = Join-Path $Work 'zimbabwe.mbtiles'
if (Test-Path $tmp) { Remove-Item $tmp }
Write-Host 'Building map tiles (this takes a few minutes)...'
Push-Location $res
& $exe --input $pbf --output $tmp --config $cfgFile --process (Join-Path $res 'process-openmaptiles.lua')
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0 -or -not (Test-Path $tmp)) { throw "tilemaker failed (exit $code)" }
Move-Item -Force $tmp (Join-Path $MapDir 'zimbabwe.mbtiles')

# 5. Fonts for map labels.
foreach ($font in 'Noto Sans Regular', 'Noto Sans Bold') {
  $dir = Join-Path $MapDir "fonts\$font"
  New-Item -ItemType Directory -Force $dir | Out-Null
  for ($i = 0; $i -lt 256; $i++) {
    $r = "$($i * 256)-$($i * 256 + 255)"
    $f = Join-Path $dir "$r.pbf"
    if (-not (Test-Path $f) -or (Get-Item $f).Length -eq 0) {
      try { Invoke-WebRequest -UseBasicParsing "https://tiles.openfreemap.org/fonts/$([uri]::EscapeDataString($font))/$r.pbf" -OutFile $f } catch { }
    }
  }
}

$size = [math]::Round((Get-Item (Join-Path $MapDir 'zimbabwe.mbtiles')).Length / 1MB, 1)
Write-Host ""
Write-Host "Done: $MapDir\zimbabwe.mbtiles ($size MB) and label fonts."
Write-Host 'Restart Vantora. Maps now load from this server, with or without internet.'
