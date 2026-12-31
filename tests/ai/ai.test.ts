import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSystemPrompt,
  chatBody,
  dslReference,
  editDesign,
  judge,
  buildRequest,
  listModels,
  readModels,
  replyText,
  stripFences,
  testConnection
} from '../../src/lib/ai/ai';
import { applyEdits, numbered, readEdits } from '../../src/lib/ai/edits';
import { SENTENCES } from '../../src/lib/docs/content';
import { parse } from '../../src/lib/lang';
import { RESERVED_WORDS } from '../../src/lib/lang/config';
import { RIGHTS } from '../../src/lib/lang/rights';
import {
  DEFAULT_MODEL,
  MODEL_CATALOG,
  chatUrl,
  formatContext,
  makeProfile,
  modelsUrl,
  parseHeaders,
  profileHeaders,
  profileValid
} from '../../src/lib/ai/profiles';

describe('stripFences', () => {
  it('removes a wrapping code fence', () => {
    expect(stripFences('```\nFinance: sara\n```')).toBe('Finance: sara');
    expect(stripFences('```text\nA: b\nC: d\n```')).toBe('A: b\nC: d');
  });
  it('leaves plain text untouched', () => {
    expect(stripFences('Finance: sara')).toBe('Finance: sara');
  });
});

describe('dslReference', () => {
  it('is target-specific', () => {
    const az = dslReference('azure');
    const on = dslReference('onprem');
    expect(az).toContain('Azure');
    expect(az).toContain('Global Administrator');
    expect(on).toContain('Domain Admins');
    expect(on).toContain('LLMNR');
    expect(az).not.toBe(on);
  });
  it('lists real catalogue right forms', () => {
    const on = dslReference('onprem');
    expect(on).toContain('can reset passwords in');
    expect(on).toContain('can copy all passwords of the domain');
  });
});

describe('buildSystemPrompt', () => {
  it('teaches every sentence of its own target, and none of the other', () => {
    for (const target of ['azure', 'onprem'] as const) {
      const p = buildSystemPrompt(target);
      for (const g of SENTENCES) {
        const own = g.target === 'both' || g.target === target;
        for (const r of g.rows) expect(p.includes(`\n  ${r.line}\n`), r.line).toBe(own);
      }
      for (const r of RIGHTS) if (r.target === target) expect(p).toContain(r.verb);
      for (const w of RESERVED_WORDS) expect(p).toMatch(new RegExp(`cannot contain these words:.*\\b${w}\\b`));
    }
  });
  it('only says things about the language that are true', () => {
    const errors = (t: string) => parse(t).errors.length;
    const az = 'Azure contoso.com\nIT: ana\n';
    const ad = 'On-premises corp.example.com\nIT: ana\n';
    expect(buildSystemPrompt('onprem')).toContain('A can manage groups in B');
    expect(errors(`${ad}IT can manage groups in Staff`)).toBe(0);
    expect(errors(`${ad}IT can fully control groups in Staff`)).toBe(0);
    expect(errors(`${ad}Interns: bo\nInterns can own \\\\fs01\\reports`)).toBe(0); // the example
    expect(errors(`${az}Interns: bo\nfinance-reports is storage\nInterns can own finance-reports`)).toBe(0);
    expect(errors(`${az}IT can read files`)).toBe(1); // a resource needs its own line
    expect(errors(`${ad}HR can read \\\\fs01\\hr`)).toBe(1); // so does a group
    expect(errors(`${ad}HR can read \\\\fs01\\hr\nHR: bo`)).toBe(0); // before or after
    expect(errors(`${ad}Team in Paris in Staff: bo`)).toBe(1);
    expect(errors(`${ad}Sign-in Team: bo`)).toBe(0);
    expect(errors(`${ad}bo lee: x\nHR: bo lee`)).toBe(1);
    expect(errors(`${az}HR: bo\nIT act as User Administrator\nHR is a member of IT`)).toBe(1);
    expect(errors(`${ad}ana is in Staff\nana is in Lab`)).toBe(1);
  });
});

describe('model catalog', () => {
  it('offers a default that is in the Anthropic catalog', () => {
    expect(MODEL_CATALOG.anthropic.map((m) => m.id)).toContain(DEFAULT_MODEL);
    expect(DEFAULT_MODEL).toBe('claude-sonnet-5-6');
  });
});

describe('model profiles', () => {
  it('requires name, model and a base URL for OpenAI-compatible profiles', () => {
    const openai = makeProfile({ name: 'Local', model: 'gpt-4o', key: 'sk-x' });
    expect(profileValid(openai)).toBe(false); // no base URL
    openai.baseUrl = 'http://localhost:1234/v1';
    expect(profileValid(openai)).toBe(true);

    const anthropic = makeProfile({ format: 'anthropic', name: 'A', model: 'claude-x', key: 'sk-ant' });
    expect(profileValid(anthropic)).toBe(true); // base URL optional
  });

  it('builds the right endpoints and auth per format', () => {
    const openai = makeProfile({ format: 'openai', baseUrl: 'https://gw.example/v1/', model: 'm', key: 'sk-o' });
    expect(chatUrl(openai)).toBe('https://gw.example/v1/chat/completions');
    expect(modelsUrl(openai)).toBe('https://gw.example/v1/models');
    expect(profileHeaders(openai).authorization).toBe('Bearer sk-o');
    expect(profileHeaders(openai)['x-api-key']).toBeUndefined();

    const anthropic = makeProfile({ format: 'anthropic', baseUrl: '', model: 'm', key: 'sk-a' });
    expect(chatUrl(anthropic)).toBe('https://api.anthropic.com/v1/messages');
    expect(profileHeaders(anthropic)['x-api-key']).toBe('sk-a');
    expect(profileHeaders(anthropic)['anthropic-dangerous-direct-browser-access']).toBe('true');
  });

  it('parses custom headers and carries them through', () => {
    const p = makeProfile({
      format: 'openai',
      baseUrl: 'https://x/v1',
      model: 'm',
      key: 'k',
      advanced: { headers: parseHeaders('HTTP-Referer: https://a\nX-Title: Cloud') }
    });
    const h = profileHeaders(p);
    expect(h['HTTP-Referer']).toBe('https://a');
    expect(h['X-Title']).toBe('Cloud');
  });
});

describe('any provider', () => {
  const open = (extra = {}) =>
    makeProfile({ name: 'P', format: 'openai', baseUrl: 'https://gw.example/v1', model: 'm', key: 'k', ...extra });
  const claude = (extra = {}) => makeProfile({ name: 'C', format: 'anthropic', model: 'c', key: 'k', ...extra });

  it('needs no key for a local server, and then sends no authorization header', () => {
    const local = open({ baseUrl: 'http://localhost:11434/v1', key: '' });
    expect(profileValid(local)).toBe(true);
    expect(profileHeaders(local)).not.toHaveProperty('authorization');
    expect(profileValid(claude({ key: '' }))).toBe(false);
  });

  it('refuses an address that is not a full http(s) URL', () => {
    for (const baseUrl of ['api.openai.com/v1', '/v1', 'localhost:1234/v1', 'javascript:alert(1)', 'file:///v1']) {
      expect(profileValid(open({ baseUrl })), baseUrl).toBe(false);
    }
  });

  it('forgives a pasted full endpoint', () => {
    expect(chatUrl(open({ baseUrl: 'https://gw.example/v1/chat/completions' }))).toBe('https://gw.example/v1/chat/completions');
    expect(chatUrl(claude({ baseUrl: 'https://api.anthropic.com/v1/' }))).toBe('https://api.anthropic.com/v1/messages');
  });

  it('never sends a temperature to Anthropic, and no limit to others unless asked', () => {
    const c = chatBody(claude({ advanced: { temperature: 0.2 } }), 's', 'u');
    expect(c).not.toHaveProperty('temperature');
    expect(c.max_tokens).toBe(16000);
    expect(chatBody(open(), 's', 'u')).not.toHaveProperty('max_tokens');
    expect(chatBody(open({ advanced: { temperature: 0, maxTokens: 9 } }), 's', 'u')).toMatchObject({ temperature: 0, max_tokens: 9 });
  });

  it('reads the context size under each provider name, and never makes one up', () => {
    const data = [
      { id: 'e', max_input_tokens: 1000000 },
      { id: 'd', context_length: 131072 },
      { id: 'c', context_window: 8192 },
      { id: 'b', max_model_len: 4096 },
      { id: 'a' },
      { id: 'a' },
      null,
      { name: 'no id' }
    ];
    expect(readModels({ data })).toEqual([
      { id: 'a' },
      { id: 'b', context: 4096 },
      { id: 'c', context: 8192 },
      { id: 'd', context: 131072 },
      { id: 'e', context: 1000000 }
    ]);
    expect(readModels(null)).toEqual([]);
    expect(readModels({ data: 'x' })).toEqual([]);
  });

  it('writes context sizes the usual way', () => {
    expect([200000, 128000, 131072, 8192, 1000000, 1048576, 512].map(formatContext)).toEqual(['200K', '128K', '128K', '8K', '1M', '1M', '512']);
  });

  it('adds nothing from a cut-off, refused or empty reply', () => {
    const reply = (content: string | null, finish_reason: string) => ({ choices: [{ message: { content }, finish_reason }] });
    expect(() => replyText(open(), reply('Finance: sa', 'length'))).toThrow(/cut off/);
    expect(() => replyText(open(), reply(null, 'stop'))).toThrow(/empty/);
    expect(() => replyText(open(), null)).toThrow(/empty/);
    expect(() => replyText(claude(), { content: [], stop_reason: 'refusal' })).toThrow(/declined/);
    expect(replyText(open(), reply('<think>hm\nok</think>\nFinance: sara', 'stop'))).toBe('Finance: sara');
    expect(replyText(claude(), { content: [{ type: 'thinking' }, { type: 'text', text: 'A: b' }], stop_reason: 'end_turn' })).toBe('A: b');
  });

  describe('over the network', () => {
    afterEach(() => vi.unstubAllGlobals());
    const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const ok = { choices: [{ message: { content: 'ADD: HR: ana\nNOTE: Added HR.' }, finish_reason: 'stop' }] };

    it('tries again with max_completion_tokens when the model asks for it', async () => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(answer({ error: { message: "Use 'max_completion_tokens' instead." } }, 400))
        .mockResolvedValueOnce(answer(ok));
      vi.stubGlobal('fetch', fetch);
      const made = await editDesign(open({ advanced: { maxTokens: 50 } }), '', 'add HR');
      expect(made).toEqual({ text: 'HR: ana\n', note: 'Added HR.', risks: [] });
      const sent = JSON.parse(fetch.mock.calls[1]![1].body);
      expect(sent.max_completion_tokens).toBe(50);
      expect(sent).not.toHaveProperty('max_tokens');
    });

    it('tests with a real question, so a public models list cannot hide a wrong key', async () => {
      const fetch = vi.fn().mockResolvedValue(answer({ error: { message: 'bad key' } }, 401));
      vi.stubGlobal('fetch', fetch);
      await expect(testConnection(open())).rejects.toThrow(/key was rejected/);
      expect(fetch.mock.calls[0]![0]).toBe('https://gw.example/v1/chat/completions');
    });

    it('explains a web page answering instead of a provider', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>')));
      await expect(listModels(open())).rejects.toThrow(/Check the base URL/);
    });
  });
});

describe('reading the edits', () => {
  const text = 'On-premises corp.example.com\nIT: ana\n// folders\nIT can own \\\\fs01\\it\nIT can read \\\\fs01\\all\n';
  const apply = (reply: string, t = text) => applyEdits(t, readEdits(reply));

  it('numbers the lines from 1', () => {
    expect(numbered('a\n\nb\n')).toBe('1: a\n2: \n3: b');
  });
  it('changes, adds and removes lines, and leaves the rest alone', () => {
    const r = apply('REMOVE 4: IT can own \\\\fs01\\it\nADD AFTER 4: IT can edit \\\\fs01\\it\nADD AFTER 2: HR: bo\nADD: HR can read \\\\fs01\\hr\nNOTE: ok');
    expect(r.problems).toEqual([]);
    expect(r.text).toBe(
      'On-premises corp.example.com\nIT: ana\nHR: bo\n// folders\nIT can edit \\\\fs01\\it\nIT can read \\\\fs01\\all\nHR can read \\\\fs01\\hr\n'
    );
  });
  it('goes by the words when the number is wrong, and never removes another line', () => {
    expect(apply('REMOVE 2: IT can own \\\\fs01\\it').text).not.toContain('can own');
    const wrong = apply('REMOVE 2: Finance: tom');
    expect(wrong.problems[0]).toContain('It says "IT: ana"');
    expect(apply('REMOVE 99: nothing').problems[0]).toContain('no such line');
    // Twice the same line and a wrong number: it cannot know which one.
    expect(apply('REMOVE 1: a', 'x\na\na').problems).toHaveLength(1);
    expect(apply('REMOVE 3: a', 'x\na\na\ny').text).toBe('x\na\ny');
  });
  it('does not add a line that is there already', () => {
    expect(apply('ADD: it: ana').text).toBe(text);
    expect(apply('REMOVE 2: IT: ana\nADD: IT: ana').text).toMatch(/all\nIT: ana\n$/);
  });
  it('keeps the end of the file as it was', () => {
    expect(apply('ADD: HR: bo', 'IT: ana').text).toBe('IT: ana\nHR: bo');
    expect(apply('ADD: HR: bo', 'IT: ana\n\n').text).toBe('IT: ana\nHR: bo\n\n');
    expect(apply('ADD: HR: bo', '').text).toBe('HR: bo\n');
  });
  it('reports anything that is not an edit', () => {
    expect(readEdits('Sure! Here you go:\nADD: HR: bo').problems).toHaveLength(1);
    expect(readEdits('- ADD: HR: bo\n\n```\n').problems).toEqual([]);
  });
});

describe('asking for a change', () => {
  afterEach(() => vi.unstubAllGlobals());
  const p = makeProfile({ name: 'P', format: 'openai', baseUrl: 'https://gw.example/v1', model: 'm', key: 'k' });
  const text = 'On-premises corp.example.com\nIT: ana\nDesk: bo\nTier0: root\nTier0 is critical\nDesk can read \\\\fs01\\it\n';
  /** A model that gives these answers one after the other. Returns what it was asked. */
  function model(...answers: string[]) {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
      asked.push(JSON.parse(init.body as string).messages[1].content);
      const content = answers[asked.length - 1];
      if (content === undefined) return new Response('{}', { status: 500 });
      return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] }));
    });
    return asked;
  }

  it('sends the numbered text with what is wrong with it', () => {
    const ok = buildRequest(text + 'Desk can add members to Tier0\n', 'fix it');
    expect(ok).toContain('7: Desk can add members to Tier0');
    expect(ok).toContain('[high] line 7: Desk can take control of Tier0');
    const bad = buildRequest(text + 'Dsk can read \\\\fs01\\it\n', 'fix it');
    expect(bad).toContain('line 7: There is no group called Dsk. Did you mean Desk?');
    expect(bad).toMatch(/# The request\nfix it$/);
  });

  it('sends mistakes back and uses only the corrected answer', async () => {
    const asked = model('ADD: Dsk can edit \\\\fs01\\it', 'ADD: Desk can edit \\\\fs01\\it\nNOTE: Desk can edit now.');
    const made = await editDesign(p, text, 'desk can edit it');
    expect(made.text).toBe(text + 'Desk can edit \\\\fs01\\it\n');
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain('There is no group called Dsk');
  });

  it('gives up without a change when the mistakes stay', async () => {
    const asked = model('Sure!', 'ADD: nonsense here', 'ADD: nonsense here');
    await expect(editDesign(p, text, 'x')).rejects.toThrow(/nothing was changed/);
    expect(asked).toHaveLength(3);
  });

  it('warns once about a new high risk, then lets the person decide', async () => {
    const risky = 'ADD: Desk can add members to Tier0\nNOTE: Risky.';
    const asked = model(risky, risky);
    const made = await editDesign(p, text, 'let desk add members to tier0');
    expect(asked[1]).toContain('Desk can take control of Tier0');
    expect(made.risks.map((f) => f.id)).toEqual(['PATH-1']);
    // The provider failing on the second question does not lose the first answer.
    model(risky);
    expect((await editDesign(p, text, 'x')).risks).toHaveLength(1);
  });

  it('never lets the target or the domain change', () => {
    const other = text.replace('On-premises corp.example.com', 'On-premises evil.example.com');
    expect(judge(text, other).errors).toHaveLength(1);
    expect(judge(text, text).errors).toEqual([]);
  });

  it('does not blame a change for errors that were there already', () => {
    const broken = 'On-premises corp.example.com\nIT: ana\nblah blah\n';
    expect(judge(broken, broken.replace('IT: ana', '// moved\nIT: ana')).errors).toEqual([]);
    expect(judge(broken, broken + 'more blah\n').errors).toHaveLength(1);
  });

  it('passes on an answer without edits', async () => {
    model('NOTE: That cannot be written here.');
    expect(await editDesign(p, text, 'x')).toEqual({ text, note: 'That cannot be written here.', risks: [] });
  });
});
