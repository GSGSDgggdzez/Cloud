/** The example designs, used by the Examples menu, tests and the docs. */
import type { Target } from '../lang/design';

export interface Example {
  id: string;
  title: string; // shown as the design title in the top bar
  target: Target;
  text: string;
}

export const AZURE_EXAMPLE = `// A small, well-secured Azure setup — passes every check.
Azure contoso.com

Finance: sara, tom
Admins: lena

finance-files is storage
finance-files blocks public access
finance-files requires secure transfer
Finance can read finance-files

Admins act as Global Administrator just in time
Admins must use MFA except break-glass-1, break-glass-2
Finance must use MFA except break-glass-1, break-glass-2

break-glass-1 is an emergency account
break-glass-2 is an emergency account

Block legacy sign-in
Require compliant devices
Turn on audit logging
`;

export const ONPREM_EXAMPLE = `// A small, well-secured on-premises setup — passes every check.
On-premises corp.example.com

Finance in Staff: sara, tom
Admins in IT: lena-admin

Finance can edit \\\\fs01\\finance
Admins act as Domain Admins
Admins must be protected users

Staff must lock screen after 10 minutes
Workstations must block USB
Workstations must turn off LLMNR
Workstations must log PowerShell
Workstations must require SMB signing
Workstations must use LAPS
Workstations must restrict NTLM
Workstations must disable SMBv1

Passwords must have 14 characters
Passwords must lock after 10 tries
Passwords must differ from the last 24

Turn on audit logging
`;

export const INSECURE_EXAMPLE = `// A deliberately risky Azure design. Every check should have something to say.
Azure contoso.com

Admins: lena, raj, mia, sam, nina, omar
Finance: sara, tom, lena

billing is a subscription
Finance can own billing
reports is storage
reports allows public access
Admins act as Global Administrator
`;

export const COMPLEX_AZURE_EXAMPLE = `// A larger Azure tenant: six teams, four resources, hardened to best practice.
Azure northwind.com

Finance: sara, tom, priya
Engineering: raj, mia, noah, ava
Sales: liam, emma
HR: olivia
Security: victor
Admins: lena

finance-data is storage
finance-data blocks public access
finance-data requires secure transfer

app-logs is storage
app-logs blocks public access
app-logs requires secure transfer

reports is storage
reports blocks public access
reports requires secure transfer

prod-rg is a resource group
prod-rg has a monthly budget of $5000, alert finance@northwind.com at 80%
lock prod-rg from deletion
tag prod-rg owner=Engineering, cost-center=CC1042

Finance can read finance-data
Finance can read reports
Engineering can edit app-logs
Engineering can read prod-rg
Sales can read reports
HR can read finance-data
Security can read app-logs

Admins act as Global Administrator just in time
Security act as Security Administrator just in time
Engineering act as Contributor on prod-rg just in time

Everyone must use MFA except break-glass-1, break-glass-2

break-glass-1 is an emergency account
break-glass-2 is an emergency account

Block legacy sign-in
Require compliant devices
Turn on audit logging

Only allow resources in West Europe, North Europe
Require an owner tag
`;

export const COMPLEX_ONPREM_EXAMPLE = `// A larger on-premises forest: departments in OUs, file shares, fully hardened.
On-premises ad.corp.local

Finance in FinanceOU: sara, tom, priya
Engineering in EngineeringOU: raj, mia, noah
Sales in SalesOU: liam, emma
Helpdesk in ITOU: dana
Admins in Tier0: lena-admin, mark-admin

Finance can edit \\\\fs01\\finance
Finance can read \\\\fs01\\shared
Engineering can edit \\\\fs02\\code
Sales can read \\\\fs01\\shared
Helpdesk can read \\\\fs01\\shared

Admins act as Domain Admins
Admins must be protected users

FinanceOU must lock screen after 10 minutes
EngineeringOU must lock screen after 15 minutes
Workstations must block USB
Workstations must turn off LLMNR
Workstations must log PowerShell
Workstations must require SMB signing
Workstations must use LAPS
Workstations must restrict NTLM
Workstations must disable SMBv1

Passwords must have 14 characters
Passwords must lock after 10 tries
Passwords must differ from the last 24

Turn on audit logging
`;

export const ONPREM_PATHS_EXAMPLE = `// Access paths on-premises: design who can reach the crown jewels.
// Open the map, click a box, and read "reaches critical" and "who can control it".
// Drag one box onto another to grant a right. (Step 5 will flag the risky paths.)
On-premises corp.example.com

Helpdesk in ITOU: dana, priya
Server Team in ServersOU: raj
Tier0 Admins in Tier0: lena-admin
Backup Service in Tier0: svc-backup
Domain Admins: lena-admin
Finance in Staff: sara, tom

Domain Admins is critical
Tier0 Admins is critical

// Each line looks harmless, but together they chain all the way up:
Helpdesk can reset passwords in Tier0
Tier0 Admins is a member of Domain Admins
Server Team can administer computers in ServersOU
Backup Service can copy all passwords of the domain

Finance can edit \\\\fs01\\finance

Passwords must have 14 characters
Passwords must lock after 10 tries
Passwords must differ from the last 24
Workstations must block USB
Workstations must turn off LLMNR
Workstations must log PowerShell
Workstations must require SMB signing
Workstations must use LAPS
Workstations must restrict NTLM
Workstations must disable SMBv1
Turn on audit logging
`;

export const EXAMPLES: Example[] = [
  { id: 'azure', title: 'Small office on Azure', target: 'azure', text: AZURE_EXAMPLE },
  { id: 'onprem', title: 'Small office on-premises', target: 'onprem', text: ONPREM_EXAMPLE },
  { id: 'azure-xl', title: 'Large Azure tenant', target: 'azure', text: COMPLEX_AZURE_EXAMPLE },
  { id: 'onprem-xl', title: 'Large on-premises forest', target: 'onprem', text: COMPLEX_ONPREM_EXAMPLE },
  { id: 'onprem-paths', title: 'Access paths (on-premises)', target: 'onprem', text: ONPREM_PATHS_EXAMPLE },
  { id: 'insecure', title: 'Risky by design', target: 'azure', text: INSECURE_EXAMPLE }
];

export const DEFAULT_EXAMPLE = EXAMPLES[0]!;
