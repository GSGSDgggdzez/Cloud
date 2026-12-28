import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import { lineAnnotations } from '../../src/lib/lang/annotations';
import { AZURE_EXAMPLE, ONPREM_EXAMPLE } from '../../src/lib/examples';

describe('line annotations', () => {
  it('annotates the Azure example with roles and effects', () => {
    const { design } = parse(AZURE_EXAMPLE);
    const notes = lineAnnotations(design);
    const byText = [...notes.values()];
    expect(byText).toContain('Storage Blob Data Reader');
    expect(byText).toContain('The script asks for its Azure ID');
    expect(byText).toContain('Report-only until you switch it on');
  });

  it('annotates the on-premises example with folder rights and OU effects', () => {
    const { design } = parse(ONPREM_EXAMPLE);
    const byText = [...lineAnnotations(design).values()];
    expect(byText).toContain('Folder permission: Modify');
    expect(byText).toContain('Joins the existing group');
    expect(byText).toContain('Applies to people');
    expect(byText).toContain('Applies to computers');
    expect(byText).toContain('Stops a common password theft');
  });
});
