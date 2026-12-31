import { describe, expect, it } from 'vitest';
import { parse } from '../../src/lib/lang';
import {
  buildGraph,
  compare,
  findCycles,
  nodeId,
  pathsToCritical,
  rightsOf,
  shortestPath,
  whoControls
} from '../../src/lib/graph';

function graphOf(text: string) {
  const { design, errors } = parse(text);
  expect(errors, errors.map((e) => `${e.line} ${e.message}`).join('\n')).toHaveLength(0);
  return buildGraph(design);
}
const names = (rs: { node: { name: string } }[]) => rs.map((r) => r.node.name);

const BASE = [
  'On-premises corp.example.com',
  'Helpdesk: tom',
  'Tier0: alice',
  'Tier0 is critical',
  'Sync Team: svc',
  'Helpdesk can fully control Tier0',
  'Sync Team can copy all passwords of the domain'
].join('\n');

describe('buildGraph', () => {
  it('turns membership, rights, grants and roles into edges', () => {
    const g = graphOf(BASE);
    expect(g.nodes.has(nodeId('group', 'Tier0'))).toBe(true);
    expect(g.nodes.get(nodeId('group', 'Tier0'))!.critical).toBe(true);
    // the "fully control" edge is a control edge; membership is not
    const control = g.edges.find((e) => e.kind === 'generic-all');
    expect(control?.control).toBe(true);
    expect(g.edges.find((e) => e.kind === 'member')?.control).toBe(false);
  });
});

describe('rightsOf / whoControls', () => {
  it('rightsOf follows the chain to what a node can reach', () => {
    const g = graphOf(BASE);
    expect(names(rightsOf(g, nodeId('group', 'Helpdesk')))).toContain('Tier0');
  });

  it('whoControls lists takeovers, including members, but not the group’s own members', () => {
    const g = graphOf(BASE);
    const controllers = names(whoControls(g, nodeId('group', 'Tier0')));
    expect(controllers).toContain('Helpdesk'); // direct control
    expect(controllers).toContain('tom'); // member of Helpdesk wields its rights
    expect(controllers).not.toContain('alice'); // a member of Tier0 does not control it
  });
});

describe('pathsToCritical', () => {
  it('reaches a critical group and reports the explaining chain', () => {
    const g = graphOf(BASE);
    const paths = pathsToCritical(g, nodeId('group', 'Helpdesk'));
    const tier0 = paths.find((p) => p.node.name === 'Tier0');
    expect(tier0).toBeTruthy();
    expect(tier0!.path.map((e) => e.label)).toContain('Helpdesk can fully control Tier0');
  });

  it('DCSync reaches the domain', () => {
    const g = graphOf(BASE);
    const paths = pathsToCritical(g, nodeId('group', 'Sync Team'));
    expect(paths.some((p) => p.node.kind === 'domain')).toBe(true);
  });
});

describe('unit expansion', () => {
  it('a password reset over a unit reaches that unit’s people and their groups’ rights', () => {
    const g = graphOf(
      [
        'On-premises corp.example.com',
        'Helpdesk: tom',
        'Finance in Staff: priya',
        'Finance can own \\\\fs01\\share',
        'Helpdesk can reset passwords in Staff'
      ].join('\n')
    );
    const reach = names(rightsOf(g, nodeId('group', 'Helpdesk')));
    expect(reach).toContain('priya');
    expect(reach).toContain('\\\\fs01\\share');
    const path = shortestPath(g, nodeId('group', 'Helpdesk'), nodeId('resource', '\\\\fs01\\share'));
    expect(path).not.toBeNull();
    expect(path!.length).toBe(4); // Helpdesk → Staff → priya → Finance → share
  });
});

describe('compare', () => {
  it('splits what each side can reach', () => {
    const g = graphOf(
      [
        'On-premises corp.example.com',
        'A Team: x',
        'B Team: y',
        'A Team can own \\\\fs01\\a',
        'B Team can own \\\\fs01\\b'
      ].join('\n')
    );
    const c = compare(g, nodeId('group', 'A Team'), nodeId('group', 'B Team'));
    expect(c.onlyA.map((n) => n.name)).toContain('\\\\fs01\\a');
    expect(c.onlyB.map((n) => n.name)).toContain('\\\\fs01\\b');
    expect(c.shared).toHaveLength(0);
  });
});

describe('findCycles', () => {
  it('catches a membership loop', () => {
    const g = graphOf(
      [
        'On-premises corp.example.com',
        'A Team: x',
        'B Team: y',
        'A Team is a member of B Team',
        'B Team is a member of A Team'
      ].join('\n')
    );
    const cycles = findCycles(g);
    expect(cycles).toHaveLength(1);
    expect(cycles[0]!.length).toBe(2);
  });

  it('a clean design has no cycles', () => {
    expect(findCycles(graphOf(BASE))).toHaveLength(0);
  });
});
