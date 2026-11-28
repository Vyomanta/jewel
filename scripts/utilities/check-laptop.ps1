param([string]$OutputPath = '')

$ErrorActionPreference = 'Stop'
$jewelComputer = Get-CimInstance Win32_ComputerSystem
$jewelOperatingSystem = Get-CimInstance Win32_OperatingSystem
$jewelGraphics = @(Get-CimInstance Win32_VideoController)
$jewelProcessor = Get-CimInstance Win32_Processor | Select-Object -First 1
$jewelReport = [ordered]@{
    capturedAt = (Get-Date).ToString('o')
    computer = [ordered]@{
        manufacturer = $jewelComputer.Manufacturer
        model = $jewelComputer.Model
        ramGiB = [math]::Round($jewelComputer.TotalPhysicalMemory / 1GB, 2)
        freeRamGiB = [math]::Round($jewelOperatingSystem.FreePhysicalMemory / 1MB, 2)
    }
    cpu = [ordered]@{
        name = $jewelProcessor.Name
        cores = $jewelProcessor.NumberOfCores
        logicalProcessors = $jewelProcessor.NumberOfLogicalProcessors
    }
    graphics = @($jewelGraphics | ForEach-Object {
        [ordered]@{ name = $_.Name; driverVersion = $_.DriverVersion }
    })
    nvidiaAdapterDetected = [bool]($jewelGraphics | Where-Object { $_.Name -match 'NVIDIA' })
    note = 'System RAM is not GPU VRAM. NVIDIA presence alone would not verify CUDA, VRAM capacity, or TRELLIS compatibility.'
}
$jewelJson = $jewelReport | ConvertTo-Json -Depth 5
if ($OutputPath) {
    $jewelParent = Split-Path -Parent $OutputPath
    if ($jewelParent) { New-Item -ItemType Directory -Path $jewelParent -Force | Out-Null }
    $jewelJson | Set-Content -LiteralPath $OutputPath -Encoding UTF8
}
$jewelJson
