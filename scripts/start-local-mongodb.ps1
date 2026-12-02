$ErrorActionPreference = 'Stop'

$mongoHost = '127.0.0.1'
$mongoPort = 27018
$replicaSetName = 'rs0'
$mongoDataPath = Join-Path $env:LOCALAPPDATA 'ResolvAI\MongoDB\rs0'
$mongoLogPath = Join-Path $mongoDataPath 'mongod.log'
$mongoPidPath = Join-Path $mongoDataPath 'mongod.pid'
$mongoExecutable = (Get-Command mongod.exe -ErrorAction SilentlyContinue).Source
$mongoShell = (Get-Command mongosh.exe -ErrorAction Stop).Source

if (-not $mongoExecutable) {
  $defaultMongoExecutable = 'C:\Program Files\MongoDB\Server\9.0\bin\mongod.exe'
  if (-not (Test-Path $defaultMongoExecutable)) {
    throw 'MongoDB Server was not found. Install mongod.exe or add it to PATH.'
  }
  $mongoExecutable = $defaultMongoExecutable
}

New-Item -ItemType Directory -Path $mongoDataPath -Force | Out-Null

function Get-ReplicaStatus {
  try {
    $output = & $mongoShell --quiet --host $mongoHost --port $mongoPort --eval "const h=db.adminCommand({hello:1}); print(JSON.stringify({setName:h.setName||null, primary:!!h.isWritablePrimary}));" 2>$null
    if ($LASTEXITCODE -ne 0) {
      return $null
    }
    return ($output | ConvertFrom-Json)
  } catch {
    return $null
  }
}

$status = Get-ReplicaStatus
if ($status -and $status.setName -and $status.setName -ne $replicaSetName) {
  throw "Port $mongoPort is already used by replica set '$($status.setName)'."
}
if ($status -and -not $status.setName) {
  throw "Port $mongoPort is already used by a standalone MongoDB server."
}

if (-not $status) {
  $arguments = @(
    '--dbpath', "`"$mongoDataPath`"",
    '--port', "$mongoPort",
    '--bind_ip', $mongoHost,
    '--replSet', $replicaSetName,
    '--logpath', "`"$mongoLogPath`"",
    '--logappend'
  )
  $process = Start-Process -FilePath $mongoExecutable -ArgumentList $arguments -PassThru -WindowStyle Hidden
  Set-Content -Path $mongoPidPath -Value $process.Id

  $deadline = (Get-Date).AddSeconds(30)
  do {
    Start-Sleep -Seconds 1
    $status = Get-ReplicaStatus
  } while (-not $status -and (Get-Date) -lt $deadline)

  if (-not $status) {
    throw "MongoDB did not respond on port $mongoPort. Check $mongoLogPath."
  }
}

if (-not $status.setName) {
  & $mongoShell --quiet --host $mongoHost --port $mongoPort --eval "printjson(rs.initiate({_id:'$replicaSetName',members:[{_id:0,host:'$mongoHost`:$mongoPort'}]}));"
  if ($LASTEXITCODE -ne 0) {
    throw "Could not initialize replica set '$replicaSetName'."
  }
}

$deadline = (Get-Date).AddSeconds(30)
do {
  Start-Sleep -Seconds 1
  $status = Get-ReplicaStatus
} while ((-not $status -or -not $status.primary) -and (Get-Date) -lt $deadline)

if (-not $status -or $status.setName -ne $replicaSetName -or -not $status.primary) {
  throw "Replica set '$replicaSetName' did not elect a primary. Check $mongoLogPath."
}

Write-Output "Local MongoDB replica set '$replicaSetName' is ready at mongodb://$mongoHost`:$mongoPort/?replicaSet=$replicaSetName"
if (Test-Path $mongoPidPath) {
  Write-Output "MongoDB process ID: $((Get-Content $mongoPidPath -Raw).Trim())"
}
