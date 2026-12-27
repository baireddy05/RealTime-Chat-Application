[CmdletBinding()]
param(
  [ValidateSet("web", "apk", "all")]
  [string]$Mode = "web",
  [string]$WebVersion = "",
  [string]$Notes = "",
  [int]$MinNativeCode = 240,
  [switch]$AutoBumpApk,
  [switch]$SkipLint
)

$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$ClientDir = Join-Path $RepoRoot "client"
$ServerEnvPath = Join-Path $RepoRoot "server\.env"
$GradleFile = Join-Path $ClientDir "android\app\build.gradle"
$PkgFile = Join-Path $ClientDir "package.json"
$AppVerFile = Join-Path $ClientDir "src\lib\appVersion.js"
$ReleasesDir = Join-Path $RepoRoot "releases"

$ApiBase = "https://pulsechat-backend-api.duckdns.org"
$SshHost = "ubuntu@129.225.121.196"
$SshKey = Join-Path $HOME ".ssh\oci-pulse.key"
$SshOptions = @(
  "-i", $SshKey,
  "-o", "StrictHostKeyChecking=no",
  "-o", "ConnectTimeout=15",
  "-o", "ServerAliveInterval=5",
  "-o", "ServerAliveCountMax=3",
  "-o", "BatchMode=yes"
)
$RemoteUpdatesDir = "/home/ubuntu/pulsechat-server/updates"

function Get-PublishSecret {
  if ($env:UPDATE_PUBLISH_SECRET) {
    return $env:UPDATE_PUBLISH_SECRET.Trim()
  }
  if (Test-Path $ServerEnvPath) {
    foreach ($line in Get-Content $ServerEnvPath) {
      if ($line -match '^\s*UPDATE_PUBLISH_SECRET\s*=\s*(.+?)\s*$') {
        return $Matches[1].Trim().Trim('"').Trim("'")
      }
    }
  }
  throw "UPDATE_PUBLISH_SECRET not found in environment or server/.env"
}

function Compare-DottedVersion {
  param([string]$A, [string]$B)
  $pa = @((($A -replace '[^0-9.].*$', '').Split('.') | Where-Object { $_ -ne '' }) | ForEach-Object { [int]$_ })
  $pb = @((($B -replace '[^0-9.].*$', '').Split('.') | Where-Object { $_ -ne '' }) | ForEach-Object { [int]$_ })
  $len = [Math]::Max([Math]::Max($pa.Count, $pb.Count), 4)
  for ($i = 0; $i -lt $len; $i++) {
    $va = if ($i -lt $pa.Count) { $pa[$i] } else { 0 }
    $vb = if ($i -lt $pb.Count) { $pb[$i] } else { 0 }
    if ($va -gt $vb) { return 1 }
    if ($va -lt $vb) { return -1 }
  }
  return 0
}

function Get-GradleInfo {
  $text = Get-Content $GradleFile -Raw
  if ($text -notmatch 'versionCode\s+(\d+)') { throw "Could not find versionCode in build.gradle" }
  $code = [int]$Matches[1]
  if ($text -notmatch 'versionName\s+"([^"]+)"') { throw "Could not find versionName in build.gradle" }
  $name = $Matches[1]
  return @{ Code = $code; Name = $name }
}

function Invoke-NativeBump {
  $info = Get-GradleInfo
  $newCode = $info.Code + 1
  $parts = @($info.Name.Split('.'))
  while ($parts.Count -lt 3) { $parts += '0' }
  $newName = "$($parts[0]).$($parts[1]).$([int]$parts[2] + 1)"

  Write-Host "Auto-bumping native version: v$($info.Name) ($($info.Code)) -> v$newName ($newCode)" -ForegroundColor Cyan

  $gradleRaw = Get-Content $GradleFile -Raw
  $gradleRaw = [regex]::Replace($gradleRaw, 'versionCode\s+\d+', "versionCode $newCode", 1)
  $gradleRaw = [regex]::Replace($gradleRaw, 'versionName\s+"[^"]+"', "versionName `"$newName`"", 1)
  [System.IO.File]::WriteAllText($GradleFile, $gradleRaw, [System.Text.UTF8Encoding]::new($false))

  $pkgRaw = Get-Content $PkgFile -Raw
  $pkgRaw = [regex]::Replace($pkgRaw, '"version"\s*:\s*"[^"]+"', "`"version`": `"$newName`"", 1)
  [System.IO.File]::WriteAllText($PkgFile, $pkgRaw, [System.Text.UTF8Encoding]::new($false))

  $appVerContent = "export const APP_VERSION = `"$newName`";`nexport const NATIVE_VERSION_CODE = $newCode;`n"
  [System.IO.File]::WriteAllText($AppVerFile, $appVerContent, [System.Text.UTF8Encoding]::new($false))
}

function Get-RemoteManifest {
  try {
    $res = Invoke-RestMethod -Method Get -Uri "$ApiBase/api/updates/manifest" -TimeoutSec 15
    return @{
      web = $res.web
      apk = $res.apk
    }
  } catch {
    Write-Warning "Could not fetch existing remote manifest ($($_.Exception.Message)); starting fresh."
    return @{ web = $null; apk = $null }
  }
}

function Resolve-TargetWebVersion {
  param([string]$BaseVersion, $CurrentManifest, [string]$RequestedVersion, [string]$CurrentNativeName)
  if ($RequestedVersion) {
    return $RequestedVersion.Trim()
  }
  if ($Mode -eq "all") {
    return $BaseVersion
  }

  $existingWebVer = if ($CurrentManifest.web -and $CurrentManifest.web.version) { [string]$CurrentManifest.web.version } else { "" }
  $existingApkVer = if ($CurrentManifest.apk -and $CurrentManifest.apk.versionName) { [string]$CurrentManifest.apk.versionName } else { $CurrentNativeName }

  $newerThanWeb = (-not $existingWebVer) -or ((Compare-DottedVersion $BaseVersion $existingWebVer) -gt 0)
  $newerThanApk = (-not $existingApkVer) -or ((Compare-DottedVersion $BaseVersion $existingApkVer) -gt 0)

  if ($newerThanWeb -and $newerThanApk) {
    return $BaseVersion
  }

  # Increment 4th numeric OTA revision (e.g. 2.4.0 -> 2.4.0.1 -> 2.4.0.2)
  $baseParts = @($BaseVersion.Split('.'))
  $prefix = "$($baseParts[0]).$($baseParts[1]).$($baseParts[2])"
  $highestOta = 0
  foreach ($ver in @($existingWebVer, $existingApkVer)) {
    if ($ver -and $ver.StartsWith($prefix)) {
      $p = @($ver.Split('.'))
      if ($p.Count -ge 4) {
        $n = 0
        if ([int]::TryParse(($p[3] -replace '[^0-9].*$', ''), [ref]$n) -and $n -gt $highestOta) {
          $highestOta = $n
        }
      }
    }
  }
  return "$prefix.$($highestOta + 1)"
}

if (-not (Test-Path $SshKey)) {
  throw "SSH key not found at $SshKey"
}
$secret = Get-PublishSecret
New-Item -ItemType Directory -Force -Path $ReleasesDir | Out-Null

if ($AutoBumpApk -and ($Mode -eq "apk" -or $Mode -eq "all")) {
  Invoke-NativeBump
}

$pkgJson = Get-Content $PkgFile -Raw | ConvertFrom-Json
$gradleInfo = Get-GradleInfo
$remoteManifest = Get-RemoteManifest

if (-not $SkipLint) {
  Write-Host "`n[1/5] Running oxlint check..." -ForegroundColor Cyan
  Push-Location $ClientDir
  try {
    & npx oxlint --quiet
    if ($LASTEXITCODE -ne 0) { throw "oxlint failed" }
  } finally {
    Pop-Location
  }
}

Write-Host "`n[2/5] Building web client..." -ForegroundColor Cyan
& npm --prefix $ClientDir run build
if ($LASTEXITCODE -ne 0) { throw "Vite web build failed" }

$newWeb = $remoteManifest.web
$newApk = $remoteManifest.apk

if ($Mode -eq "web" -or $Mode -eq "all") {
  $targetWebVer = Resolve-TargetWebVersion -BaseVersion $pkgJson.version -CurrentManifest $remoteManifest -RequestedVersion $WebVersion -CurrentNativeName $gradleInfo.Name
  $bundleFile = "web-$targetWebVer.zip"
  $bundlePath = Join-Path $ReleasesDir $bundleFile
  if (Test-Path $bundlePath) { Remove-Item $bundlePath -Force }

  Write-Host "`n[3/5] Packaging OTA web bundle $bundleFile..." -ForegroundColor Cyan
  $distDir = Join-Path $ClientDir "dist"
  $distItems = @(Get-ChildItem -Force $distDir | ForEach-Object { $_.Name })
  if ($distItems.Count -eq 0) { throw "No built files found in $distDir" }
  & tar.exe -a -cf $bundlePath -C $distDir @distItems
  if ($LASTEXITCODE -ne 0) { throw "Failed creating zip archive with tar.exe" }

  # Capgo's ZipInputStream unpacker rejects "./" root entries and "\" separators.
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zipCheck = [System.IO.Compression.ZipFile]::OpenRead($bundlePath)
  try {
    $badEntry = $zipCheck.Entries | Where-Object {
      -not $_.FullName -or
      $_.FullName -eq "." -or
      $_.FullName -eq "./" -or
      $_.FullName.StartsWith("./") -or
      $_.FullName.Contains("\") -or
      $_.FullName.Contains("..")
    } | Select-Object -First 1 -ExpandProperty FullName
    if ($badEntry) {
      throw "Invalid zip entry for Android OTA unpacker: '$badEntry'"
    }
    if (-not ($zipCheck.Entries | Where-Object { $_.FullName -eq "index.html" })) {
      throw "OTA zip archive is missing top-level index.html"
    }
  } finally {
    $zipCheck.Dispose()
  }

  $webHash = (Get-FileHash $bundlePath -Algorithm SHA256).Hash.ToLowerInvariant()
  $webSize = (Get-Item $bundlePath).Length

  Write-Host "Uploading $bundleFile ($([Math]::Round($webSize / 1MB, 2)) MB) to OCI..." -ForegroundColor Cyan
  & scp @SshOptions $bundlePath "${SshHost}:${RemoteUpdatesDir}/bundles/${bundleFile}"
  if ($LASTEXITCODE -ne 0) { throw "Failed uploading OTA bundle to OCI" }

  $newWeb = [ordered]@{
    version = $targetWebVer
    bundleUrl = "$ApiBase/api/updates/bundles/$bundleFile"
    sha256 = $webHash
    size = $webSize
    minNativeVersionCode = $MinNativeCode
    notes = $Notes
    publishedAt = (Get-Date).ToUniversalTime().ToString("o")
  }
}

if ($Mode -eq "apk" -or $Mode -eq "all") {
  Write-Host "`n[3b/5] Syncing Capacitor & assembling Android distribution APK v$($gradleInfo.Name) (Build $($gradleInfo.Code))..." -ForegroundColor Cyan
  Push-Location $ClientDir
  try {
    & npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "cap sync android failed" }
  } finally {
    Pop-Location
  }

  Push-Location (Join-Path $ClientDir "android")
  try {
    & .\gradlew.bat assembleDistribution
    if ($LASTEXITCODE -ne 0) { throw "Gradle assembleDistribution failed" }
  } finally {
    Pop-Location
  }

  $builtApk = Join-Path $ClientDir "android\app\build\outputs\apk\distribution\app-distribution.apk"
  $rootApk = Join-Path $RepoRoot "PulseChat.apk"
  Copy-Item $builtApk $rootApk -Force

  $apkFile = "PulseChat-v$($gradleInfo.Name)-b$($gradleInfo.Code).apk"
  $apkReleasePath = Join-Path $ReleasesDir $apkFile
  Copy-Item $builtApk $apkReleasePath -Force

  $apkHash = (Get-FileHash $apkReleasePath -Algorithm SHA256).Hash.ToLowerInvariant()
  $apkSize = (Get-Item $apkReleasePath).Length

  Write-Host "Uploading $apkFile ($([Math]::Round($apkSize / 1MB, 2)) MB) to OCI..." -ForegroundColor Cyan
  & scp @SshOptions $apkReleasePath "${SshHost}:${RemoteUpdatesDir}/apk/${apkFile}"
  if ($LASTEXITCODE -ne 0) { throw "Failed uploading APK to OCI" }

  $newApk = [ordered]@{
    versionCode = [int]$gradleInfo.Code
    versionName = $gradleInfo.Name
    apkUrl = "$ApiBase/api/updates/apk/$apkFile"
    sha256 = $apkHash
    size = $apkSize
    notes = $Notes
    publishedAt = (Get-Date).ToUniversalTime().ToString("o")
  }
}

Write-Host "`n[4/5] Updating OCI manifest.json atomically..." -ForegroundColor Cyan
$manifestObj = [ordered]@{
  web = $newWeb
  apk = $newApk
}
$tmpManifest = Join-Path $ReleasesDir "manifest.json"
$jsonText = $manifestObj | ConvertTo-Json -Depth 6
[System.IO.File]::WriteAllText($tmpManifest, $jsonText, [System.Text.UTF8Encoding]::new($false))

& scp @SshOptions $tmpManifest "${SshHost}:/tmp/pulse-manifest.json"
if ($LASTEXITCODE -ne 0) { throw "Failed uploading manifest.json" }
& ssh -n @SshOptions $SshHost "mv /tmp/pulse-manifest.json ${RemoteUpdatesDir}/manifest.json"
if ($LASTEXITCODE -ne 0) { throw "Failed moving manifest.json into place" }

Write-Host "`n[5/5] Broadcasting live update notification over Socket.io..." -ForegroundColor Cyan
$announceRes = Invoke-RestMethod -Method Post -Uri "$ApiBase/api/updates/announce" -Headers @{ "x-update-secret" = $secret } -TimeoutSec 15

Write-Host "`nPublished update successfully!" -ForegroundColor Green
if ($newWeb) {
  Write-Host "  Web OTA : v$($newWeb.version) ($($newWeb.sha256.Substring(0, 12))...)" -ForegroundColor Gray
}
if ($newApk) {
  Write-Host "  Native  : v$($newApk.versionName) Build $($newApk.versionCode) ($($newApk.sha256.Substring(0, 12))...)" -ForegroundColor Gray
}
Write-Host "  Manifest: $ApiBase/api/updates/manifest" -ForegroundColor Gray
Write-Host "  Live Announce: $($announceRes.announced)" -ForegroundColor Gray
if ($announceRes.push -and $null -ne $announceRes.push.users) {
  Write-Host "  Push Notified: $($announceRes.push.users) user(s) ($($announceRes.push.kind) v$($announceRes.push.version))" -ForegroundColor Gray
}
