import type { Design } from '../lang/design';
import { azureScript } from './azure';
import { onpremScript } from './onprem';
import { azureDocument, onpremDocument } from './document';

export { azureScript } from './azure';
export { onpremScript } from './onprem';
export { azureDocument, onpremDocument } from './document';

export interface Artifacts {
  script: string;
  scriptName: string;
  document: string;
  documentName: string;
}

/** The setup script + explaining document for a design. */
export function artifactsFor(design: Design, title: string): Artifacts {
  const base = (title || 'setup').replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/^-+|-+$/g, '') || 'setup';
  if (design.target === 'azure') {
    return {
      script: azureScript(design),
      scriptName: `${base}-azure-setup.ps1`,
      document: azureDocument(design),
      documentName: `${base}-explained.md`
    };
  }
  return {
    script: onpremScript(design),
    scriptName: `${base}-ad-setup.ps1`,
    document: onpremDocument(design),
    documentName: `${base}-explained.md`
  };
}
