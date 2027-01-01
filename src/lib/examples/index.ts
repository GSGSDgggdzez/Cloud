/** The example designs in the Examples menu. Each one starts by saying what it shows. */
import type { Target } from '../lang/design';
import type { View } from '../layout/view';

export interface Example {
  id: string;
  title: string; // shown as the design title in the top bar
  about: string; // one line in the menu
  target: Target;
  /** The view that shows best what the example is about. */
  view: View;
  text: string;
}

const MISTAKES = String.raw`// START HERE: a small company with six common mistakes.
// The red boxes on the map show where it goes wrong.
// "Checks" below says why. Fix a line and watch it disappear.
On-premises corp.example.com

// ---------- People ----------
Finance in Staff: sara, tom
Sales in Staff: emma, liam, nina
Helpdesk in IT: dana, omar
Backup Service in ServiceAccounts: svc-backup

// ---------- Mistakes 1 and 2: a hidden path to everything ----------
// Each line looks harmless. Together they give the helpdesk the whole company:
// reset the password of svc-backup, sign in as svc-backup, copy every password.
Helpdesk can reset passwords in ServiceAccounts
Backup Service can copy all passwords of the domain

// ---------- Mistake 3: one account for daily work and for admin work ----------
// One bad email to nina, and the attacker is a Domain Admin.
Admins in IT: lena-admin, nina
Admins act as Domain Admins
Admins must be protected users

// ---------- Mistake 4: more access than needed ----------
// "own" lets Finance change who gets in. "edit" is enough.
Finance can own \\fs01\finance
Sales can edit \\fs01\sales

// ---------- Mistake 5: weak passwords ----------
Passwords must have 8 characters

// ---------- Mistake 6: computers left on the old settings ----------
// Only two of the seven rules are set.
Workstations must log PowerShell
Workstations must block USB

Turn on audit logging
`;

const SMALL_AZURE = `// A small office on Azure.
// Everything is safe: the checks find nothing.
Azure contoso.com

// ---------- Who works here ----------
Finance: sara, tom
Sales: emma, liam
Admins: lena-admin

// ---------- What they use ----------
finance-files is storage
sales-files is storage
website is a resource group

// ---------- Who can reach what ----------
Finance can edit finance-files
Finance can read sales-files
Sales can edit sales-files
Sales can read website

// ---------- Admin work: only switched on when needed ----------
Admins act as Global Administrator just in time
Admins act as Contributor on website just in time

// ---------- Safe sign-in ----------
Everyone must use MFA except break-glass-1, break-glass-2
break-glass-1 is an emergency account
break-glass-2 is an emergency account
Block legacy sign-in
Require compliant devices

// ---------- Safe files ----------
finance-files blocks public access
finance-files requires secure transfer
sales-files blocks public access
sales-files requires secure transfer

// ---------- No surprises ----------
website has a monthly budget of $200, alert finance@contoso.com at 80%
lock website from deletion
Turn on audit logging
`;

const SMALL_AD = String.raw`// A small office with its own server.
// Everything is safe: the checks find nothing.
On-premises corp.example.com

// ---------- Who works here ----------
Finance in Office: sara, tom
Sales in Shop: emma, liam
Helpdesk in IT: dana-it
Admins in IT: lena-admin

// ---------- Who can reach which folder ----------
Finance can edit \\fs01\finance
Finance can read \\fs01\sales
Sales can edit \\fs01\sales

// ---------- Who helps whom ----------
// Only Sales. People who handle money go to the admin.
Helpdesk can reset passwords in Shop

// ---------- Admin work ----------
Admins act as Domain Admins
Admins must be protected users

// ---------- Strong passwords ----------
Passwords must have 14 characters
Passwords must lock after 10 tries
Passwords must differ from the last 24

// ---------- Safe computers ----------
Office must lock screen after 10 minutes
Shop must lock screen after 5 minutes
Workstations must use LAPS
Workstations must block USB
Workstations must turn off LLMNR
Workstations must log PowerShell
Workstations must require SMB signing
Workstations must restrict NTLM
Workstations must disable SMBv1

Turn on audit logging
`;

const BIG_AZURE = `// A web shop on Azure, from the office to the live website.
// Everything is safe: the checks find nothing.
Azure northwind.com

// ============================================================
// 1. PEOPLE. "in Office" is the administrative unit they belong to.
// ============================================================

// The office
Finance in Office: sara, tom, priya, rik, sofie, theo
People Team in Office: olivia, hugo
Legal in Office: ines

// The shop
Shop Managers in Office: emma, liam
Customer Care in Service: yara, joel

// The builders
Web Team in Engineering: raj, mia, noah, lea, max, nils, oona
Data Team in Engineering: ava, kofi, tara, ugo, vic, wim
Test Team in Engineering: lucas
Engineers in Engineering: freya

// IT. Separate accounts, used for admin work only.
Cloud Admins in IT: lena-admin, mark-admin
Security Team in IT: victor-admin, zoe-admin
Platform Team in IT: ali-ops, nora-ops
Database Team in IT: pavel-ops
Helpdesk in IT: dana-it, omar-it

// ============================================================
// 2. GROUPS INSIDE GROUPS. Give access once, to all engineers.
// ============================================================
Web Team is a member of Engineers
Data Team is a member of Engineers
Test Team is a member of Engineers

// ============================================================
// 3. WHAT IS IN AZURE
// ============================================================

// Files
finance-files is storage
people-files is storage
product-photos is storage
sales-reports is storage
app-logs is storage

// Environments
shop-live is a resource group
shop-test is a resource group
data-platform is a resource group
company-azure is a subscription

// ============================================================
// 4. WHO CAN REACH WHAT. Always the least that works.
// ============================================================
Finance can edit finance-files
Finance can read sales-reports
People Team can edit people-files
Legal can read people-files
Shop Managers can read sales-reports
Shop Managers can edit product-photos
Customer Care can read product-photos
Web Team can edit product-photos
Web Team can edit shop-test
Data Team can edit sales-reports
Test Team can read shop-test
Engineers can read app-logs

// ============================================================
// 5. ADMIN WORK. Switched on for a short time, then off again.
// ============================================================
Cloud Admins act as Global Administrator just in time
Security Team act as Security Administrator just in time
Security Team act as Reader on company-azure just in time
Platform Team act as Contributor on shop-live just in time
Platform Team act as Contributor on shop-test just in time
Database Team act as Contributor on data-platform just in time

// The helpdesk helps customer care, and nobody else.
Helpdesk can reset passwords in Service

// ============================================================
// 6. SAFE SIGN-IN
// ============================================================
Everyone must use MFA except break-glass-1, break-glass-2
break-glass-1 is an emergency account
break-glass-2 is an emergency account
Block legacy sign-in
Require compliant devices
Turn on audit logging

// ============================================================
// 7. SAFE FILES
// ============================================================
finance-files blocks public access
finance-files requires secure transfer
people-files blocks public access
people-files requires secure transfer
product-photos blocks public access
product-photos requires secure transfer
sales-reports blocks public access
sales-reports requires secure transfer
app-logs blocks public access
app-logs requires secure transfer

// ============================================================
// 8. COST AND RULES
// ============================================================
company-azure has a yearly budget of $90000, alert finance@northwind.com at 90%
shop-live has a monthly budget of $5000, alert finance@northwind.com at 80%
shop-test has a monthly budget of $500, alert finance@northwind.com at 80%
data-platform has a quarterly budget of $6000, alert finance@northwind.com at 80%

lock shop-live from deletion
lock shop-test from deletion
lock data-platform from deletion

tag shop-live owner=Platform, cost-center=CC100
tag shop-test owner=Web, cost-center=CC200
tag data-platform owner=Data, cost-center=CC300

Only allow resources in West Europe, North Europe
Only allow VM sizes Standard_B2s, Standard_D2s_v5
Require an owner tag
`;

const BIG_AD = String.raw`// A hospital with its own servers, from the wards to the server room.
// Everything is safe: the checks find nothing.
On-premises hospital.example.com

// ============================================================
// 1. PEOPLE. "in Care" is the unit (OU) they belong to.
// ============================================================

// Care
Doctors in Care: amina, bram, chloe, dirk, esra, fleur, guus
Nurses in Care: daan, elif, femke, gijs, hugo, iris, joris, kim, luuk, maud
Pharmacy in Care: hana, ivo

// Office
Reception in Office: jana, karim, lars, merel, noor, otto
Finance in Office: lotte, milan
HR in Office: nele

// Students who stay for a few months
Trainees in Students: oscar, puck

// Everyone who works here
All Staff in General: welcome

// ============================================================
// 2. IT IN THREE LEVELS. The higher the level, the fewer people.
// ============================================================

// Level 0: the whole domain
Domain Team in Tier0: rosa-t0, sem-t0
// Level 1: servers
Server Team in Tier1: tess-t1, umar-t1
Backup Team in Tier1: vera-t1
// Level 2: people and their computers
Helpdesk in Tier2: wout-t2, yara-t2
Workplace Team in Tier2: zeno-t2

// ============================================================
// 3. GROUPS INSIDE GROUPS. Give access once, to all staff.
// ============================================================
Doctors is a member of All Staff
Nurses is a member of All Staff
Pharmacy is a member of All Staff
Reception is a member of All Staff
Finance is a member of All Staff
HR is a member of All Staff

// ============================================================
// 4. WHO CAN REACH WHICH FOLDER
// ============================================================

// Patients
Doctors can edit \\med01\patients
Nurses can edit \\med01\care-plans
Nurses can read \\med01\patients
Pharmacy can edit \\med01\medicines
Doctors can read \\med01\medicines
Reception can edit \\med01\appointments
Trainees can read \\med01\care-plans

// Office
Finance can edit \\fs01\finance
HR can edit \\fs01\personnel
All Staff can read \\fs01\news
Backup Team can read \\bak01\backups

// ============================================================
// 5. WHO HELPS WHOM
// ============================================================
Helpdesk can reset passwords in Students
Helpdesk can remote into computers in Workstations
Workplace Team can read local admin passwords in Workstations
Workplace Team can administer computers in WardPCs
Server Team can administer computers in Servers
Backup Team can remote into computers in Servers
Domain Team can administer computers in AdminPCs

// ============================================================
// 6. ADMIN WORK
// ============================================================
Domain Team act as Domain Admins
Domain Team must be protected users

// ============================================================
// 7. STRONG PASSWORDS
// ============================================================
Passwords must have 14 characters
Passwords must lock after 10 tries
Passwords must differ from the last 24

// ============================================================
// 8. SAFE SCREENS AND COMPUTERS
// ============================================================

// Patients walk past these screens, so they lock fast.
Care must lock screen after 3 minutes
Office must lock screen after 10 minutes
Tier0 must lock screen after 5 minutes

// Office computers
Workstations must use LAPS
Workstations must turn off LLMNR
Workstations must log PowerShell
Workstations must require SMB signing
Workstations must disable SMBv1

// Computers on the wards
WardPCs must use LAPS
WardPCs must block USB
WardPCs must turn off LLMNR
WardPCs must disable SMBv1

// Servers
Servers must log PowerShell
Servers must require SMB signing
Servers must disable SMBv1
Servers must restrict NTLM

// The computers of the Domain Team: the strictest rules
AdminPCs must block USB
AdminPCs must log PowerShell
AdminPCs must restrict NTLM

Turn on audit logging
`;

export const EXAMPLES: Example[] = [
  { id: 'mistakes', title: 'Find the mistakes', about: 'Start here: six common mistakes to fix', target: 'onprem', view: 'paths', text: MISTAKES },
  { id: 'azure-small', title: 'Small office on Azure', about: '5 people, 3 groups', target: 'azure', view: 'all', text: SMALL_AZURE },
  { id: 'ad-small', title: 'Small office on-premises', about: '6 people, 4 groups', target: 'onprem', view: 'all', text: SMALL_AD },
  { id: 'azure-big', title: 'Web shop on Azure', about: 'Big: 14 groups, budgets, short-time admins', target: 'azure', view: 'all', text: BIG_AZURE },
  { id: 'ad-big', title: 'Hospital on-premises', about: 'Big: 13 groups, wards, servers, IT levels', target: 'onprem', view: 'all', text: BIG_AD }
];

/** What a new visitor sees first. */
export const DEFAULT_EXAMPLE = EXAMPLES[0]!;
