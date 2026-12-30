param(
    [string]$TaskName = "ArchiveGatewaySync",
    [int]$IntervalMinutes = 15
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PullScript = Join-Path $ScriptDir "pull_and_merge.py"
$PythonExe = (Get-Command python -ErrorAction Stop).Source
$PythonwExe = Join-Path (Split-Path -Parent $PythonExe) "pythonw.exe"
if (Test-Path $PythonwExe) {
    $RunnerExe = $PythonwExe
} else {
    $RunnerExe = $PythonExe
}

$Action = New-ScheduledTaskAction -Execute $RunnerExe -Argument "`"$PullScript`"" -WorkingDirectory $ScriptDir
$TriggerRepeat = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) `
    -RepetitionInterval (New-TimeSpan -Minutes $IntervalMinutes) `
    -RepetitionDuration (New-TimeSpan -Days 3650)
$TriggerLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$Settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $Action `
    -Trigger @($TriggerRepeat, $TriggerLogon) `
    -Settings $Settings `
    -Description "Pull pending entries from archive-gateway and merge into local personal archive." `
    -Force

Write-Host "Registered scheduled task '$TaskName' (every $IntervalMinutes min + at logon)."
