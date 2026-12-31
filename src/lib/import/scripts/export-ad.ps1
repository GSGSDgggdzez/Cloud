<#
  Read-only export of Active Directory for Cloud setup designer.

  WHAT IT READS
    - Security groups, users, OUs: name, id (SID or GUID), and which is in which.
    - Who has rights on groups, OUs and the top of the domain, and who owns them.

  WHAT IT DOES NOT READ
    - No passwords, emails, phone numbers, descriptions or other details.

  It changes nothing, and it sends nothing anywhere. It writes one file next to
  you: ad-export.json. That file shows who controls what, so treat it as
  confidential and delete it when you are done.

  HOW TO RUN
    1. Use a computer in the domain with the ActiveDirectory module (RSAT).
    2. Open PowerShell and go to a folder you can write in.
    3. Run:  .\export-ad.ps1
       If Windows says it came from the internet, read it first, then allow just
       this file:  Unblock-File .\export-ad.ps1
#>
param([string]$OutFile = (Join-Path (Get-Location).Path 'ad-export.json'))

$ErrorActionPreference = 'Stop'
Import-Module ActiveDirectory

$domain = Get-ADDomain
$root = $domain.DistinguishedName
$sidType = [System.Security.Principal.SecurityIdentifier]
$script:unreadable = 0

# Only permissions that can change something: create child, self, write property,
# extended right, change permissions, change owner (and the two raw "generic" forms).
$changeBits = 1 -bor 8 -bor 32 -bor 256 -bor 262144 -bor 524288 -bor 0x10000000 -bor 0x40000000

# The part of a distinguished name after the first comma that is not escaped.
function Get-ParentName([string]$Name) { return ($Name -replace '^.*?(?<!\\),', '') }

function Read-Permissions([string]$Name) {
  $result = @{ owner = ''; protected = $false; acl = @() }
  try {
    $security = Get-Acl -LiteralPath "AD:\$Name"
    $result.owner = $security.GetOwner($sidType).Value
    $result.protected = [bool]$security.AreAccessRulesProtected
    $result.acl = @(
      foreach ($rule in $security.GetAccessRules($true, $true, $sidType)) {
        $rights = [int]$rule.ActiveDirectoryRights
        if (($rights -band $changeBits) -eq 0) { continue }
        [ordered]@{
          who       = $rule.IdentityReference.Value
          rights    = $rights
          object    = $rule.ObjectType.ToString()
          forClass  = $rule.InheritedObjectType.ToString()
          inherit   = [int]$rule.InheritanceType
          deny      = ($rule.AccessControlType.ToString() -eq 'Deny')
          inherited = [bool]$rule.IsInherited
        }
      }
    )
  } catch {
    $script:unreadable++
  }
  return $result
}

Write-Host 'Reading groups, users and OUs...'
$adGroups = @(Get-ADGroup -Filter 'GroupCategory -eq "Security"' -Properties memberOf)
$adUsers  = @(Get-ADUser -Filter * -Properties memberOf, primaryGroupID)
$adUnits  = @(Get-ADOrganizationalUnit -Filter *)
$adOthers = @(Get-ADObject -Filter 'ObjectClass -eq "foreignSecurityPrincipal"' -Properties memberOf, objectSid)

# Distinguished name -> id. Names themselves never go in the file.
$unitId = @{}
$groupId = @{}
foreach ($u in $adUnits)  { $unitId[$u.DistinguishedName] = $u.ObjectGUID.ToString() }
foreach ($g in $adGroups) { $groupId[$g.DistinguishedName] = $g.SID.Value }

# Built-in containers such as CN=Users also hold groups and people.
$containers = @()
foreach ($item in @($adGroups) + @($adUsers)) {
  $parent = Get-ParentName $item.DistinguishedName
  if ($parent -eq $root -or $unitId.ContainsKey($parent)) { continue }
  $box = Get-ADObject -Identity $parent
  $unitId[$parent] = $box.ObjectGUID.ToString()
  $containers += $box
}

function Get-GroupIds($Names) {
  return @(foreach ($n in $Names) { if ($groupId.ContainsKey($n)) { $groupId[$n] } else { 'not-exported' } })
}
function Get-UnitId([string]$Name) {
  $parent = Get-ParentName $Name
  if ($unitId.ContainsKey($parent)) { return $unitId[$parent] }
  return ''
}

Write-Host "Reading permissions of $($adUnits.Count + $containers.Count) OUs..."
$units = @(
  foreach ($u in @($adUnits) + @($containers)) {
    $p = Read-Permissions $u.DistinguishedName
    [ordered]@{
      id        = $unitId[$u.DistinguishedName]
      name      = $u.Name
      parent    = (Get-UnitId $u.DistinguishedName)
      container = ($u.ObjectClass -ne 'organizationalUnit')
      owner     = $p.owner
      acl       = @($p.acl)
    }
  }
)

Write-Host "Reading permissions of $($adGroups.Count) groups. This can take a few minutes..."
$groups = @(
  foreach ($g in $adGroups) {
    $p = Read-Permissions $g.DistinguishedName
    [ordered]@{
      id        = $g.SID.Value
      name      = $g.Name
      unit      = (Get-UnitId $g.DistinguishedName)
      memberOf  = @(Get-GroupIds $g.memberOf)
      owner     = $p.owner
      protected = $p.protected
      # Inherited rights are already in the OU, so they are not repeated here.
      acl       = @($p.acl | Where-Object { -not $_.inherited })
    }
  }
)

$people = @(
  foreach ($u in $adUsers) {
    [ordered]@{
      id       = $u.SID.Value
      name     = $u.SamAccountName
      unit     = (Get-UnitId $u.DistinguishedName)
      memberOf = @(Get-GroupIds $u.memberOf)
      primary  = [int]$u.primaryGroupID
    }
  }
)

$others = @(
  foreach ($o in $adOthers) {
    if (-not $o.memberOf) { continue }
    [ordered]@{ id = $o.objectSid.Value; memberOf = @(Get-GroupIds $o.memberOf) }
  }
)

$top = Read-Permissions $root

$export = [ordered]@{
  format         = 'cloud-setup-designer-export'
  version        = 1
  source         = 'ad'
  domain         = $domain.DNSRoot
  units          = $units
  groups         = $groups
  people         = $people
  others         = $others
  domainAcl      = @($top.acl)
  unreadableAcls = $script:unreadable
}

[System.IO.File]::WriteAllText($OutFile, ($export | ConvertTo-Json -Depth 8 -Compress))
Write-Host "Done: $($groups.Count) groups, $($people.Count) people, $($units.Count) OUs."
if ($script:unreadable -gt 0) { Write-Warning "$($script:unreadable) permission lists could not be read." }
Write-Host "Saved to $OutFile. Drop this file in the app. It is confidential."
