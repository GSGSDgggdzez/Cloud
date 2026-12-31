<#
  Read-only export of Microsoft Entra ID (and Azure roles) for Cloud setup designer.

  WHAT IT READS
    - Security groups, users, administrative units: name, id, and which is in which.
    - Group owners, admin roles, just-in-time (eligible) roles.
    - Who holds roles on your Azure subscriptions (leave out with -SkipAzure).

  WHAT IT DOES NOT READ
    - No passwords, emails, sign-in names, phone numbers or other details.

  It changes nothing: every permission it asks for is read-only. It talks only to
  Microsoft. It writes one file next to you: entra-export.json. That file shows who controls what, so treat it as
  confidential and delete it when you are done.

  BEFORE YOU RUN
    - Install the modules once:
        Install-Module Microsoft.Graph -Scope CurrentUser
        Install-Module Az -Scope CurrentUser
    - Sign in with an account that has the Global Reader role. An administrator
      may have to approve the read permissions the first time.
    - Just-in-time roles need Entra ID P2 or Governance. Without it they are skipped.

  HOW TO RUN
    .\export-entra.ps1 -Domain contoso.com
    .\export-entra.ps1 -Domain contoso.com -SkipAzure
    If Windows says it came from the internet, read it first, then allow just
    this file:  Unblock-File .\export-entra.ps1
#>
param(
  [string]$Domain = '',
  [switch]$SkipAzure,
  [string]$OutFile = (Join-Path (Get-Location).Path 'entra-export.json')
)

$ErrorActionPreference = 'Stop'
$skipped = @()

Connect-MgGraph -ContextScope Process -NoWelcome -Scopes @(
  'GroupMember.Read.All',
  'User.ReadBasic.All',
  'RoleManagement.Read.Directory',
  'AdministrativeUnit.Read.All'
)

Write-Host 'Reading users...'
$people = @(
  foreach ($u in Get-MgUser -All -Property 'id,displayName') {
    [ordered]@{ id = $u.Id; name = $u.DisplayName }
  }
)

Write-Host 'Reading groups, their members and owners. This can take a few minutes...'
$groups = @(
  foreach ($g in Get-MgGroup -All -Filter 'securityEnabled eq true' -Property 'id,displayName,isAssignableToRole') {
    $members = @()
    $owners = @()
    try { $members = @(Get-MgGroupMember -GroupId $g.Id -All | ForEach-Object { $_.Id }) } catch { $skipped += 'members' }
    try { $owners = @(Get-MgGroupOwner -GroupId $g.Id -All | ForEach-Object { $_.Id }) } catch { $skipped += 'owners' }
    [ordered]@{
      id         = $g.Id
      name       = $g.DisplayName
      members    = $members
      owners     = $owners
      assignable = [bool]$g.IsAssignableToRole
    }
  }
)

Write-Host 'Reading administrative units...'
$units = @()
try {
  $units = @(
    foreach ($a in Get-MgDirectoryAdministrativeUnit -All) {
      [ordered]@{
        id      = $a.Id
        name    = $a.DisplayName
        members = @(Get-MgDirectoryAdministrativeUnitMember -AdministrativeUnitId $a.Id -All | ForEach-Object { $_.Id })
      }
    }
  )
} catch { $skipped += 'units' }

Write-Host 'Reading admin roles...'
$definitions = @{}
foreach ($d in Get-MgRoleManagementDirectoryRoleDefinition -All) { $definitions[$d.Id] = $d }

function ConvertTo-Role($Assignment, [bool]$Eligible) {
  $d = $definitions[$Assignment.RoleDefinitionId]
  return [ordered]@{
    who      = $Assignment.PrincipalId
    role     = $(if ($d) { $d.DisplayName } else { $Assignment.RoleDefinitionId })
    builtIn  = $(if ($d) { [bool]$d.IsBuiltIn } else { $false })
    scope    = $Assignment.DirectoryScopeId
    eligible = $Eligible
  }
}
$roles = @(foreach ($r in Get-MgRoleManagementDirectoryRoleAssignment -All) { ConvertTo-Role $r $false })
try {
  $roles += @(foreach ($r in Get-MgRoleManagementDirectoryRoleEligibilityScheduleInstance -All) { ConvertTo-Role $r $true })
} catch { $skipped += 'eligible' }

$azure = @()
$subscriptions = @()
if ($SkipAzure) {
  $skipped += 'azure'
} else {
  Write-Host 'Reading Azure roles...'
  try {
    Connect-AzAccount -Scope Process | Out-Null
    foreach ($s in Get-AzSubscription) {
      $subscriptions += [ordered]@{ id = $s.Id; name = $s.Name }
      try {
        # Without parameters this lists every assignment in the subscription, also the
        # ones on resource groups and resources. With -Scope those would be missing.
        Set-AzContext -Subscription $s.Id -Scope Process | Out-Null
        foreach ($r in Get-AzRoleAssignment) {
          $azure += [ordered]@{
            who     = $r.ObjectId
            whoType = "$($r.ObjectType)"
            role    = $r.RoleDefinitionName
            scope   = $r.Scope
          }
        }
      } catch { $skipped += 'subscription' }
    }
  } catch { $skipped += 'azure' }
}

$export = [ordered]@{
  format        = 'cloud-setup-designer-export'
  version       = 1
  source        = 'entra'
  domain        = $Domain
  units         = $units
  groups        = $groups
  people        = $people
  roles         = $roles
  azure         = $azure
  subscriptions = $subscriptions
  skipped       = @($skipped | Select-Object -Unique)
}

[System.IO.File]::WriteAllText($OutFile, ($export | ConvertTo-Json -Depth 8 -Compress))
Write-Host "Done: $($groups.Count) groups, $($people.Count) people, $($roles.Count) admin roles."
Write-Host "Saved to $OutFile. Drop this file in the app. It is confidential."
