import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';

const units = (text: string) => Object.fromEntries(parse(text).design.people.map((p) => [p.name, p.ou ?? null]));

describe('saying where people are', () => {
  it('works for people in no group, one or several at a time', () => {
    expect(units('On-premises\nsara is in Staff\ntom, eva are in IT Team')).toEqual({ sara: 'Staff', tom: 'IT Team', eva: 'IT Team' });
  });
  it('wins from the unit of their group, wherever the line is', () => {
    expect(units('On-premises\nSales in Groups: sara, tom\nsara is in Staff')).toEqual({ sara: 'Staff', tom: 'Groups' });
    expect(units('On-premises\nsara is in no unit\nSales in Groups: sara')).toEqual({ sara: null });
  });
  it('can place a group too, and marks a unit that holds people', () => {
    const { design } = parse('On-premises\nSales: sara\nSales is in Groups\nsara is in Staff');
    expect(design.groups[0]!.ou).toBe('Groups');
    expect(design.ous.map((o) => [o.name, o.holdsPeople])).toEqual([['Staff', true], ['Groups', false]].sort());
  });
  it('explains mistakes', () => {
    const first = (t: string) => parse('On-premises\n' + t).errors[0]?.message;
    expect(first('sara is in')).toMatch(/which unit/);
    expect(first('Big Team is in Staff')).toMatch(/no group called Big Team/);
    expect(first('sara is in Staff\nsara is in Sales')).toMatch(/already in Staff/);
    expect(first('sara is in Staff\nsara is in staff')).toBeUndefined();
  });
  it('remembers that a setup was imported', () => {
    expect(parse('Azure\nThis setup was imported').design.imported?.line).toBe(2);
    expect(parse('Azure').design.imported).toBeUndefined();
  });
});
