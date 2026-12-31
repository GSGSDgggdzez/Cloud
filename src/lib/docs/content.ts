/**
 * The parts of the docs page that must stay true to the app: every sentence is
 * parsed and every check id is compared with the real checks in tests/docs.
 * The access rights are not listed here; the page reads them from the catalogue.
 */
import type { Target } from '../lang/design';
import type { Severity } from '../checks/types';

export interface Sentence {
  line: string;
  means: string;
}
export interface SentenceGroup {
  title: string;
  target: Target | 'both';
  rows: Sentence[];
}

export const START_EXAMPLE = `Azure contoso.com

Finance: sara, tom
finance-files is storage
Finance can read finance-files
Finance must use MFA`;

export const SENTENCES: SentenceGroup[] = [
  {
    title: 'Groups and people',
    target: 'both',
    rows: [
      { line: 'Finance: sara, tom', means: 'A group and the people in it.' },
      { line: 'Finance in Staff: sara, tom', means: 'The same, and the group is in the unit Staff (an OU, or an administrative unit on Azure).' },
      { line: 'sara, tom are in Staff', means: 'Which unit these people are in, when their group does not say it.' },
      { line: 'sara is in no unit', means: 'This person is in no unit.' },
      { line: 'sara is Sara Haddad', means: "A person's full name." },
      { line: 'Helpdesk is a member of IT', means: 'A group inside another group.' },
      { line: 'IT is critical', means: 'Mark a group you must protect. The map then shows every path to it.' },
      { line: 'Turn on audit logging', means: 'Keep a record of who did what.' },
      { line: '// ask Sara about this', means: 'A note for yourself. The app ignores it.' }
    ]
  },
  {
    title: 'Azure: things people can reach',
    target: 'azure',
    rows: [
      { line: 'finance-files is storage', means: 'A storage account.' },
      { line: 'prod-rg is a resource group', means: 'A resource group.' },
      { line: 'main-sub is a subscription', means: 'A subscription.' },
      { line: 'Finance can read finance-files', means: 'Read only. Use edit to change things, or own for full control.' },
      { line: 'finance-files blocks public access', means: 'Nobody can open it without signing in.' },
      { line: 'finance-files requires secure transfer', means: 'Only encrypted (HTTPS) connections.' }
    ]
  },
  {
    title: 'Azure: admins and sign-in',
    target: 'azure',
    rows: [
      { line: 'IT act as User Administrator', means: 'Give the group an Entra admin role.' },
      { line: 'IT act as User Administrator just in time', means: 'The role is off until someone turns it on for a short time (PIM).' },
      { line: 'IT act as Contributor on prod-rg', means: 'An Azure role on one resource only.' },
      { line: 'Finance must use MFA', means: 'This group must confirm sign-ins with a second step.' },
      { line: 'Everyone must use MFA except break-glass-1, break-glass-2', means: 'MFA for all, except your emergency accounts.' },
      { line: 'break-glass-1 is an emergency account', means: 'An account kept for the day normal sign-in breaks.' },
      { line: 'Block legacy sign-in', means: 'Stop old sign-in methods that skip MFA.' },
      { line: 'Require compliant devices', means: 'Only managed, healthy devices can sign in.' }
    ]
  },
  {
    title: 'Azure: cost and rules',
    target: 'azure',
    rows: [
      { line: 'prod-rg has a monthly budget of $5000, alert finance@contoso.com at 80%', means: 'An email when spending reaches 80%. Also quarterly or yearly.' },
      { line: 'lock prod-rg from deletion', means: 'Nobody can delete it by accident.' },
      { line: 'lock prod-rg read-only', means: 'Nobody can change it.' },
      { line: 'tag prod-rg owner=Finance, cost-center=CC1042', means: 'Labels for reports.' },
      { line: 'Only allow resources in West Europe, North Europe', means: 'New resources only in these regions.' },
      { line: 'Only allow VM sizes Standard_B2s, Standard_D2s_v5', means: 'Only these virtual machine sizes.' },
      { line: 'Require an owner tag', means: 'New resources must have this label.' }
    ]
  },
  {
    title: 'On-premises: folders and admins',
    target: 'onprem',
    rows: [
      { line: String.raw`Finance can edit \\fs01\finance`, means: 'Access to a shared folder. Use read, edit or own. No need to declare the folder first.' },
      { line: 'IT act as Domain Admins', means: 'Put the group in a built-in admin group.' },
      { line: 'IT must be protected users', means: 'Stronger sign-in protection for admin accounts.' }
    ]
  },
  {
    title: 'On-premises: computers and passwords',
    target: 'onprem',
    rows: [
      { line: 'Staff must lock screen after 10 minutes', means: 'Lock the screen when nobody uses it.' },
      { line: 'Workstations must block USB', means: 'No USB drives. "Workstations" is the unit your computers are in; use your own name for it.' },
      { line: 'Workstations must turn off LLMNR', means: 'Stop a name lookup attackers use to steal password hashes.' },
      { line: 'Workstations must log PowerShell', means: 'Record what PowerShell runs.' },
      { line: 'Workstations must require SMB signing', means: 'Protect file sharing against tampering.' },
      { line: 'Workstations must use LAPS', means: 'A different local admin password on every computer.' },
      { line: 'Workstations must restrict NTLM', means: 'Move away from an old, weak sign-in method.' },
      { line: 'Workstations must disable SMBv1', means: 'Remove an old, unsafe file sharing protocol.' },
      { line: 'Passwords must have 14 characters', means: 'Minimum password length.' },
      { line: 'Passwords must lock after 10 tries', means: 'Lock the account after wrong guesses.' },
      { line: 'Passwords must differ from the last 24', means: 'No reuse of old passwords.' }
    ]
  }
];

export interface CheckDoc {
  id: string;
  severity: Severity;
  target: Target | 'both';
  finds: string;
}

export const CHECK_DOCS: CheckDoc[] = [
  { id: 'PATH-1', severity: 'high', target: 'both', finds: 'Someone can reach a critical group or role through a chain of rights.' },
  { id: 'ROLE-3', severity: 'high', target: 'both', finds: 'A person is in an admin group and an everyday group.' },
  { id: 'DANG-1', severity: 'medium', target: 'both', finds: 'A very powerful right is used, such as full control or copying all passwords.' },
  { id: 'OWN-1', severity: 'medium', target: 'both', finds: 'Someone owns a group, or can make themselves its owner.' },
  { id: 'CTRL-1', severity: 'medium', target: 'both', finds: 'A group with real access can be taken over by someone else.' },
  { id: 'GA-1', severity: 'medium', target: 'both', finds: 'One person or group can control 6 or more others.' },
  { id: 'NEST-1', severity: 'medium', target: 'both', finds: 'Groups contain each other in a circle.' },
  { id: 'GEN-1', severity: 'low', target: 'both', finds: 'A group has no people, or no access.' },
  { id: 'LOG-1', severity: 'low', target: 'both', finds: 'Audit logging is off.' },
  { id: 'MFA-1', severity: 'high', target: 'azure', finds: 'A group has access without MFA.' },
  { id: 'ROLE-1', severity: 'high', target: 'azure', finds: 'A group can change or own a whole subscription.' },
  { id: 'ROLE-2', severity: 'high', target: 'azure', finds: '5 or more people are Global Administrator.' },
  { id: 'BG-1', severity: 'high', target: 'azure', finds: 'There is no emergency account.' },
  { id: 'CA-1', severity: 'high', target: 'azure', finds: 'Old sign-in methods are not blocked.' },
  { id: 'STOR-1', severity: 'high', target: 'azure', finds: 'A storage account is open to the public.' },
  { id: 'MFA-2', severity: 'medium', target: 'azure', finds: 'An MFA rule has no emergency account left out of it.' },
  { id: 'BG-2', severity: 'medium', target: 'azure', finds: 'There is only one emergency account.' },
  { id: 'PIM-1', severity: 'medium', target: 'azure', finds: 'An admin role is always on instead of just in time.' },
  { id: 'STOR-2', severity: 'medium', target: 'azure', finds: 'A storage account does not say that public access is blocked.' },
  { id: 'STOR-3', severity: 'medium', target: 'azure', finds: 'A storage account does not require secure transfer.' },
  { id: 'CA-2', severity: 'low', target: 'azure', finds: 'Any device can sign in, managed or not.' },
  { id: 'COST-1', severity: 'low', target: 'azure', finds: 'A resource group or subscription has no budget.' },
  { id: 'LOCK-1', severity: 'low', target: 'azure', finds: 'A resource group can be deleted by accident.' },
  { id: 'AD-1', severity: 'high', target: 'onprem', finds: 'Passwords are shorter than 14 characters, or accounts never lock.' },
  { id: 'AD-2', severity: 'high', target: 'onprem', finds: 'A folder is open to everyone, or a group owns it.' },
  { id: 'AD-3', severity: 'medium', target: 'onprem', finds: 'LLMNR is still on.' },
  { id: 'AD-4', severity: 'medium', target: 'onprem', finds: 'A computer rule is set on a unit of people, where it does nothing.' },
  { id: 'AD-6', severity: 'medium', target: 'onprem', finds: 'SMB signing is not required.' },
  { id: 'AD-7', severity: 'medium', target: 'onprem', finds: 'Local admin passwords are not managed by LAPS.' },
  { id: 'AD-10', severity: 'medium', target: 'onprem', finds: 'An admin group is not in Protected Users.' },
  { id: 'AD-5', severity: 'low', target: 'onprem', finds: 'PowerShell is not logged.' },
  { id: 'AD-8', severity: 'low', target: 'onprem', finds: 'NTLM is not restricted.' },
  { id: 'AD-9', severity: 'low', target: 'onprem', finds: 'SMBv1 is not disabled.' }
];

/** Base URLs from each provider's own documentation. */
export const AI_ADDRESSES: { name: string; url: string; note: string }[] = [
  { name: 'OpenAI', url: 'https://api.openai.com/v1', note: 'Needs a key.' },
  { name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', note: 'Many models with one key.' },
  { name: 'Groq', url: 'https://api.groq.com/openai/v1', note: 'Needs a key.' },
  { name: 'Ollama', url: 'http://localhost:11434/v1', note: 'On your computer, no key.' },
  { name: 'LM Studio', url: 'http://localhost:1234/v1', note: 'On your computer. Leave the key empty unless you set one.' }
];
