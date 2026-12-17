$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, 8765)
try { $listener.Start() }
catch {
  Write-Error "Could not start Pulseboard on http://localhost:8765/. $($_.Exception.Message)"
  exit 1
}
$lanAddresses = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } |
  Select-Object -ExpandProperty IPAddress)
Write-Host 'Pulseboard running at:'
Write-Host '  http://localhost:8765'
foreach ($address in $lanAddresses) { Write-Host ("  http://{0}:8765" -f $address) }

function Get-Sensors {
  $temperatures = @{ cpu = @{ value = $null; available = $false; label = 'CPU sensor unavailable' }; gpu = @{ value = $null; available = $false; label = 'GPU sensor unavailable' } }
  $gpuUsage = $null
  $queries = @('root/LibreHardwareMonitor:Sensor', 'root/OpenHardwareMonitor:Sensor')
  foreach ($path in $queries) {
    try {
      $sensors = @(Get-CimInstance -Namespace ($path.Split(':')[0]) -ClassName ($path.Split(':')[1]) -ErrorAction Stop)
      foreach ($sensor in $sensors) {
        $name = "$($sensor.Name) $($sensor.Identifier)"
        if ($sensor.SensorType -eq 'Temperature') {
          if ($name -match 'GPU|Graphics' -and $null -eq $temperatures.gpu.value) { $temperatures.gpu = @{ value = [math]::Round([double]$sensor.Value, 1); available = $true; label = $sensor.Name } }
          elseif ($name -match 'CPU|Package|Core' -and $null -eq $temperatures.cpu.value) { $temperatures.cpu = @{ value = [math]::Round([double]$sensor.Value, 1); available = $true; label = $sensor.Name } }
        }
        elseif ($sensor.SensorType -eq 'Load' -and $name -match 'GPU|Graphics' -and $null -eq $gpuUsage) {
          $gpuUsage = [math]::Round([double]$sensor.Value, 1)
        }
      }
    }
    catch { continue }
  }
  return @{ temperatures = $temperatures; gpuUsage = $gpuUsage }
}
function Get-CpuUsage {
  $counter = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'"
  return [math]::Round([math]::Min([double]100, [math]::Max([double]0, [double]$counter.PercentProcessorTime)), 1)
}
function Get-DiskUsage {
  $counter = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfDisk_PhysicalDisk -Filter "Name='_Total'"
  return [math]::Round([math]::Min([double]100, [math]::Max([double]0, [double]$counter.PercentDiskTime)), 1)
}
function Get-Memory {
  $os = Get-CimInstance Win32_OperatingSystem
  $usable = [double]$os.TotalVisibleMemorySize * 1KB
  $free = [double]$os.FreePhysicalMemory * 1KB
  $installed = $script:installedMemoryBytes
  if ($installed -le 0) { $installed = $usable }
  $available = [math]::Min([double]$installed, [math]::Max([double]0, [double]$free))
  $used = $installed - $available
  @{ total = $installed; available = $available; used = $used; usedPercent = if ($installed -gt 0) { [math]::Round(($used / $installed) * 100, 1) } else { 0 } }
}
$script:previousNetworkBytes = $null
$script:previousNetworkTime = $null
$script:logicalProcessorCount = [math]::Max(1, [Environment]::ProcessorCount)
$script:hardwareCache = $null
$script:hardwareCacheTime = [datetime]::MinValue
$script:installedMemoryBytes = 0
$script:sensorCache = $null
$script:sensorCacheTime = [datetime]::MinValue
$script:processCache = @()
$script:processCacheTime = [datetime]::MinValue
function Get-Network {
  $now = [datetime]::UtcNow
  $stats = Get-NetAdapterStatistics
  $total = [double](($stats | Measure-Object -Property ReceivedBytes -Sum).Sum) + [double](($stats | Measure-Object -Property SentBytes -Sum).Sum)
  $rate = 0
  if ($null -ne $script:previousNetworkBytes -and $script:previousNetworkTime) {
    $seconds = ($now - $script:previousNetworkTime).TotalSeconds
    if ($seconds -gt 0) { $rate = [math]::Max([double]0, ($total - $script:previousNetworkBytes) / $seconds) }
  }
  $script:previousNetworkBytes = $total; $script:previousNetworkTime = $now
  @{ bytesPerSecond = [math]::Round($rate, 0) }
}
function Get-Processes {
  $processes = Get-CimInstance -ClassName Win32_PerfFormattedData_PerfProc_Process
  @($processes |
    Where-Object { $_.Name -notin @('_Total', 'Idle') } |
    ForEach-Object {
      @{ name = $_.Name; cpu = [math]::Round(([double]$_.PercentProcessorTime / $script:logicalProcessorCount), 1) }
    } |
    Sort-Object { $_.cpu } -Descending |
    Select-Object -First 5)
}
function Get-Hardware {
  $parts = @()
  $computer = Get-CimInstance Win32_ComputerSystem
  $board = Get-CimInstance Win32_BaseBoard | Select-Object -First 1
  $bios = Get-CimInstance Win32_BIOS | Select-Object -First 1
  $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
  if ($computer) { $parts += @{ type = 'SYSTEM'; name = "$($computer.Manufacturer) $($computer.Model)"; detail = "BIOS $($bios.SMBIOSBIOSVersion)" } }
  if ($board) { $parts += @{ type = 'MOTHERBOARD'; name = "$($board.Manufacturer) $($board.Product)"; detail = 'Motherboard' } }
  if ($cpu) { $parts += @{ type = 'PROCESSOR'; name = $cpu.Name.Trim(); detail = "$($cpu.NumberOfCores) cores / $($cpu.NumberOfLogicalProcessors) threads | $([math]::Round($cpu.MaxClockSpeed / 1000, 2)) GHz" } }
  $memoryModules = @(Get-CimInstance Win32_PhysicalMemory)
  $script:installedMemoryBytes = [double](($memoryModules | Measure-Object -Property Capacity -Sum).Sum)
  foreach ($module in $memoryModules) {
    $capacity = [math]::Round([double]$module.Capacity / 1GB, 1)
    $speed = if ($module.Speed) { "$($module.Speed) MHz" } else { 'Speed unavailable' }
    $kind = switch ($module.SMBIOSMemoryType) { 20 { 'DDR'; break } 21 { 'DDR2'; break } 22 { 'DDR2 FB-DIMM'; break } 24 { 'DDR3'; break } 26 { 'DDR4'; break } 34 { 'DDR5'; break } default { 'RAM' } }
    $manufacturer = ([string]$module.Manufacturer).Trim()
    $model = ([string]$module.PartNumber).Trim()
    $modelName = (@($manufacturer, $model) | Where-Object { $_ -and $_ -notmatch '^0+$' }) -join ' '
    if (-not $modelName) { $modelName = 'Memory module model unavailable' }
    $parts += @{ type = 'MEMORY'; name = $modelName; detail = "$kind | $capacity GB | $speed | Slot $($module.DeviceLocator)" }
  }
  foreach ($disk in @(Get-CimInstance Win32_DiskDrive)) {
    $size = [math]::Round([double]$disk.Size / 1GB, 0)
    $media = if ($disk.MediaType -match 'SSD|Solid') { 'SSD' } elseif ($disk.MediaType -match 'HDD') { 'HDD' } else { 'DRIVE' }
    $interface = if ($disk.InterfaceType) { $disk.InterfaceType } else { 'Interface unavailable' }
    $parts += @{ type = 'STORAGE'; name = "$media | $size GB"; detail = "$($disk.Model) | $interface | $($disk.DeviceID)" }
  }
  foreach ($adapter in @(Get-CimInstance Win32_VideoController)) { $memory = if ($adapter.AdapterRAM) { " $([math]::Round([double]$adapter.AdapterRAM / 1GB, 1)) GB" } else { '' }; $parts += @{ type = 'GRAPHICS'; name = $adapter.Name; detail = "VRAM$memory | Driver $($adapter.DriverVersion)" } }
  foreach ($adapter in @(Get-CimInstance Win32_NetworkAdapter | Where-Object { $_.PhysicalAdapter -eq $true -and $_.NetConnectionID })) {
    $speed = if ($adapter.Speed -and [double]$adapter.Speed -lt 1e12) { "$([math]::Round([double]$adapter.Speed / 1e6, 0)) Mbps" } else { 'Speed unavailable' }
    $parts += @{ type = 'NETWORK'; name = $adapter.Name; detail = "$($adapter.NetConnectionID) | $speed" }
  }
  return $parts
}
function Get-Payload {
  $now = [datetime]::UtcNow
  if ($null -eq $script:hardwareCache -or ($now - $script:hardwareCacheTime).TotalMinutes -ge 30) {
    try { $script:hardwareCache = @(Get-Hardware) }
    catch { $script:hardwareCache = @() }
    $script:hardwareCacheTime = $now
  }
  if ($null -eq $script:sensorCache -or ($now - $script:sensorCacheTime).TotalSeconds -ge 3) {
    $script:sensorCache = Get-Sensors
    $script:sensorCacheTime = $now
  }
  $sensors = $script:sensorCache
  $cpu = Get-CpuUsage
  $disk = Get-DiskUsage
  $memory = Get-Memory
  $network = Get-Network
  if (($now - $script:processCacheTime).TotalSeconds -ge 5) {
    $script:processCache = @(Get-Processes)
    $script:processCacheTime = $now
  }
  @{
    cpu = $cpu
    gpuUsage = $sensors.gpuUsage
    disk = $disk
    memory = $memory
    network = $network
    temperatures = $sensors.temperatures
    processes = $script:processCache
    hardware = $script:hardwareCache
  } | ConvertTo-Json -Depth 5 -Compress
}

function Send-Response($Client, [int]$StatusCode, [string]$ContentType, [string]$Body) {
  $reason = switch ($StatusCode) {
    200 { 'OK'; break }
    404 { 'Not Found'; break }
    500 { 'Internal Server Error'; break }
    default { 'Error' }
  }
  $bodyBytes = [Text.Encoding]::UTF8.GetBytes($Body)
  $head = "HTTP/1.1 $StatusCode $reason`r`nContent-Type: $ContentType`r`nCache-Control: no-store`r`nAccess-Control-Allow-Origin: *`r`nContent-Length: $($bodyBytes.Length)`r`nConnection: close`r`n`r`n"
  $headBytes = [Text.Encoding]::ASCII.GetBytes($head)
  $stream = $Client.GetStream()
  $stream.Write($headBytes, 0, $headBytes.Length)
  $stream.Write($bodyBytes, 0, $bodyBytes.Length)
  $stream.Flush()
  $Client.Close()
}

while ($true) {
  $client = $null
  try {
    $client = $listener.AcceptTcpClient()
    $stream = $client.GetStream()
    $requestBytes = New-Object byte[] 4096
    $requestLength = $stream.Read($requestBytes, 0, $requestBytes.Length)
    if ($requestLength -le 0) { $client.Close(); continue }
    $requestText = [Text.Encoding]::ASCII.GetString($requestBytes, 0, $requestLength)
    $requestLine = $requestText.Split("`r`n")[0]
    $parts = $requestLine.Split(' ')
    $path = [Uri]::UnescapeDataString(([Uri]::new("http://127.0.0.1$($parts[1])")).AbsolutePath)
    if ($path -eq '/health') {
      Send-Response $client 200 'application/json; charset=utf-8' '{"status":"ok"}'
      continue
    }
    if ($path -eq '/api/metrics') {
      $body = Get-Payload
      Send-Response $client 200 'application/json; charset=utf-8' $body
      continue
    }

    $relativePath = if ($path -eq '/') { 'index.html' } else { $path.TrimStart('/') }
    $file = [IO.Path]::GetFullPath((Join-Path $root $relativePath))
    if (-not $file.StartsWith("$root\", [StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path -LiteralPath $file -PathType Leaf)) {
      Send-Response $client 404 'text/plain; charset=utf-8' 'Not found'
      continue
    }
    $contentType = switch ([IO.Path]::GetExtension($file).ToLowerInvariant()) {
      '.html' { 'text/html; charset=utf-8' }
      '.css' { 'text/css; charset=utf-8' }
      '.js' { 'application/javascript; charset=utf-8' }
      '.svg' { 'image/svg+xml' }
      '.ico' { 'image/x-icon' }
      default { 'application/octet-stream' }
    }
    $body = [IO.File]::ReadAllText($file)
    Send-Response $client 200 $contentType $body
  }
  catch {
    $message = $_.Exception.Message
    Write-Warning "Request failed: $message"
    if ($client -and $client.Connected) {
      try { Send-Response $client 500 'application/json; charset=utf-8' '{"error":"Monitor request failed"}' }
      catch { $client.Close() }
    }
  }
}
