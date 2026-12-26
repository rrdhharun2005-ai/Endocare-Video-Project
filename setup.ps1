# Clones, builds and opens EndoCare with made-up cases. In PowerShell:
#   irm https://raw.githubusercontent.com/rrdhharun2005-ai/Endocare-Video-Project/main/setup.ps1 | iex
# Run it again to update. Everything stays in one folder; delete that folder to remove it.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  $repo = 'https://github.com/rrdhharun2005-ai/Endocare-Video-Project.git'
  $folder = if ($env:ENDOCARE_HOME) { $env:ENDOCARE_HOME } else { Join-Path $HOME 'EndoCare-Video-Project' }

  function Step($text) { Write-Host "`n$text" -ForegroundColor Cyan }
  function Run($what) { if ($LASTEXITCODE -ne 0) { throw "$what failed. Nothing outside $folder was changed." } }
  function Need($command, $package) {
    if (Get-Command $command -ErrorAction SilentlyContinue) { return }
    Step "Installing $command"
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw "Install $command first, then run this again." }
    winget install --id $package --exact --source winget --accept-package-agreements --accept-source-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "$command is installed. Open a new PowerShell window and run this again." }
  }

  if (-not [Environment]::Is64BitOperatingSystem) { throw 'EndoCare needs 64-bit Windows.' }
  Need git Git.Git
  Need node OpenJS.NodeJS.LTS
  if ([version](node -p 'process.versions.node') -lt [version]'22.18.0') { throw 'EndoCare needs Node.js 22.18 or newer. Update Node.js, then run this again.' }

  if (Test-Path (Join-Path $folder '.git')) {
    Step "Updating $folder"
    git -C $folder pull --ff-only; Run 'The update'
  } else {
    Step "Downloading into $folder"
    # Only the app and its sample videos. The research and reference projects stay on GitHub.
    git clone --depth 1 --filter=blob:none --sparse $repo $folder; Run 'The download'
    git -C $folder sparse-checkout set endocare samples; Run 'The download'
  }

  Push-Location (Join-Path $folder 'endocare')
  try {
    $yarn = '.yarn/releases/yarn-4.18.0.cjs'
    Step 'Installing packages'
    node $yarn install --immutable; Run 'Installing packages'
    node $yarn install-electron; Run 'Installing Electron'
    if (-not (Test-Path 'ffmpeg/win32-x64/lib/ffmpeg.exe')) {
      Step 'Downloading FFmpeg'
      node script/downloadFfmpeg.ts win32-x64; Run 'Downloading FFmpeg'
    }
    Step 'Building EndoCare'
    node node_modules/electron-vite/bin/electron-vite.js build -c endocare.vite.config.ts --logLevel error; Run 'The build'

    $demo = Join-Path $folder 'demo'
    if (-not (Test-Path (Join-Path $demo 'storage'))) {
      Step 'Adding two made-up cases'
      node script/endocare/seed.ts (Join-Path $demo 'profile') (Join-Path $demo 'storage') (Join-Path $folder 'samples'); Run 'Adding the cases'
    }
  } finally { Pop-Location }

  Step 'Opening EndoCare'
  Start-Process -FilePath (Join-Path $folder 'Open EndoCare.cmd') -WindowStyle Hidden
  Write-Host "Done. Next time, double-click: $(Join-Path $folder 'Open EndoCare.cmd')"
}
