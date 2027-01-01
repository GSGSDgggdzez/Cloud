<script lang="ts">
  import { AI_ADDRESSES, CHECK_DOCS, SENTENCES, START_EXAMPLE } from '../../lib/docs/content';
  import { RIGHTS } from '../../lib/lang/rights';
  import { LIMITS, RESERVED_WORDS } from '../../lib/lang/config';

  const NAV = [
    ['start', 'Start here'],
    ['write', 'How to write'],
    ['sentences', 'All the sentences'],
    ['rights', 'Who can control whom'],
    ['map', 'The map'],
    ['checks', 'The checks'],
    ['script', 'Script and document'],
    ['import', 'Import what you have'],
    ['ai', 'Ask AI'],
    ['saved', 'Saving and privacy'],
    ['help', 'If something is wrong']
  ] as const;

  const WHERE = { both: 'Both', azure: 'Azure', onprem: 'On-premises' } as const;
  const SEVERITY = { high: 'High', medium: 'Medium', low: 'Low' } as const;
  const LEVEL = { normal: 'Normal', sensitive: 'Sensitive', dangerous: 'Dangerous' } as const;
  const rights = (['onprem', 'azure'] as const).map((target) => ({
    target,
    rows: RIGHTS.filter((r) => r.target === target).map((r) => ({
      id: r.id,
      line: r.line(r.id === 'az-owns' ? 'dana' : 'Helpdesk', r.toKind === 'group' ? 'Sales' : 'Staff'),
      meaning: r.meaning,
      level: r.level
    }))
  }));
</script>

<svelte:head>
  <title>Docs: Mendraft</title>
  <meta name="description" content="How to describe, check and build an Azure, Entra ID or Active Directory access setup in plain English." />
</svelte:head>

<header class="top">
  <a class="back" href="/">← Back to the designer</a>
  <span class="name">Docs</span>
</header>

<div class="page">
  <nav aria-label="On this page">
    {#each NAV as [id, label] (id)}<a href="#{id}">{label}</a>{/each}
  </nav>

  <main>
    <h1>How it works</h1>
    <p class="lead">
      You write who can reach what, in plain English. You get a map, a list of risks, a PowerShell script and a
      document that explains it. It works for Azure with Entra ID, and for Active Directory.
    </p>

    <section id="start">
      <h2>Start here</h2>
      <ol>
        <li>Open <b>Examples</b> at the top and pick one. It replaces your text, so copy your own text first.</li>
        <li>Change the text on the left. The map changes while you type.</li>
        <li>Look at <b>Checks</b> at the bottom. Many problems have a button that adds the missing line for you.</li>
        <li>Click <b>Download</b> to get the script and the document.</li>
      </ol>
      <p>A small setup looks like this:</p>
      <pre>{START_EXAMPLE}</pre>
      <p>
        <b>More room:</b> click the line between the text and the map to hide the text, and click it again to bring it
        back. Drag it to change the width. Click anywhere on the bar at the bottom to hide or show the checks.
      </p>
    </section>

    <section id="write">
      <h2>How to write</h2>
      <ul>
        <li>One sentence on each line. Capital letters do not matter.</li>
        <li>
          The first line says where: <code>Azure contoso.com</code> or <code>On-premises corp.example.com</code>.
          Without it, the app uses Azure.
        </li>
        <li>
          A person is one word, up to {LIMITS.USERNAME_MAX} characters: <code>sara</code> or <code>sara.haddad</code>.
        </li>
        <li>A group, unit or resource can have spaces, up to {LIMITS.NAME_MAX} characters: <code>Server Team</code>.</li>
        <li>Names can use letters without accents, digits, dots, hyphens and underscores. They end up in a script, so nothing else is allowed.</li>
        <li>
          These words cannot be in a group, unit or resource name:
          {#each RESERVED_WORDS as w, i (w)}{i ? ', ' : ''}<code>{w}</code>{/each}.
        </li>
        <li>On Azure, say what a resource is before you give access to it: <code>finance-files is storage</code>.</li>
      </ul>
    </section>

    <section id="sentences">
      <h2>All the sentences</h2>
      <p>Copy one and change the names.</p>
      {#each SENTENCES as g (g.title)}
        <h3>{g.title}</h3>
        <div class="table">
          <table>
            <thead><tr><th>Write</th><th>It means</th></tr></thead>
            <tbody>
              {#each g.rows as r (r.line)}<tr><td><code>{r.line}</code></td><td>{r.means}</td></tr>{/each}
            </tbody>
          </table>
        </div>
      {/each}
    </section>

    <section id="rights">
      <h2>Who can control whom</h2>
      <p>
        Some rights let one group take over another. Each one can look harmless, but together they can lead to your
        most important accounts. Write them down and the map shows where they lead.
      </p>
      {#each rights as t (t.target)}
        <h3>{WHERE[t.target]}</h3>
        <div class="table">
          <table>
            <thead><tr><th>Write</th><th>It means</th><th>Level</th></tr></thead>
            <tbody>
              {#each t.rows as r (r.id)}
                <tr><td><code>{r.line}</code></td><td>{r.meaning}</td><td>{LEVEL[r.level]}</td></tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/each}
      <p>
        On-premises, the "add members", "manage" and "fully control" rights also work for every group in a unit:
        <code>Helpdesk can manage groups in Staff</code>. On Azure, only a person can own a group.
      </p>
    </section>

    <section id="map">
      <h2>The map</h2>
      <ul>
        <li><b>Point at a box or a line</b> to see what it is connected to.</li>
        <li>
          <b>Find it in your text:</b> the lines of text behind it are coloured at the same time. A strong colour is
          about the thing itself, and a light colour connects it to something else.
        </li>
        <li><b>Click a box</b> to keep it selected. A panel shows what it can reach and who can control it. Press Esc to close it.</li>
        <li><b>Drag one box onto another</b> to give a right. Pick it from the list and the line is added to your text.</li>
        <li><b>Paths to critical</b> shows only what leads to your critical groups. <b>Everything</b> shows the rest too.</li>
        <li><b>Click a colour</b> in the legend to hide or show those lines.</li>
        <li><b>Click the title of a unit</b> to fold it into one box, and the arrow on that box to open it.</li>
        <li>
          <b>People:</b> a group of up to 5 people shows them. A bigger group only says how many it has. Click <b>Show people</b> to
          see everyone, or <b>Hide people</b> to see only groups.
        </li>
        <li>Scroll to zoom, drag the background to move, and click <b>Fit</b> to see it all.</li>
        <li>
          <b>Save image</b> downloads the whole map as a PNG, as it is drawn now: same view, people and theme, with a title and
          what the colours mean. Select a box first to save only what it is connected to. A very big map is saved as an SVG, which stays sharp.
        </li>
      </ul>
      <p>
        Domain Admins, Global Administrator and a few other top groups and roles are always critical. Add your own with
        <code>IT is critical</code>.
      </p>
    </section>

    <section id="checks">
      <h2>The checks</h2>
      <p>
        They run while you type. Point at a problem to colour its line in your text, or click <b>Line 12</b> to jump there. No problems found means that
        these checks found none. It does not prove that a setup is safe.
      </p>
      <div class="table">
        <table>
          <thead><tr><th>Level</th><th>It finds</th><th>For</th><th>Code</th></tr></thead>
          <tbody>
            {#each CHECK_DOCS as c (c.id)}
              <tr>
                <td class="sev-{c.severity}">{SEVERITY[c.severity]}</td><td>{c.finds}</td><td>{WHERE[c.target]}</td>
                <td><code>{c.id}</code></td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </section>

    <section id="script">
      <h2>Script and document</h2>
      <p>
        <b>Download</b> gives you a PowerShell script that builds the setup, and a document that explains it. You can
        read both first in the <b>Script</b> and <b>Document</b> tabs at the bottom.
      </p>
      <div class="warn">
        <b>Before you run a script</b>
        <ul>
          <li>Read it. Try it in a test tenant or a lab first, never in production.</li>
          <li>The user accounts must already exist.</li>
          <li>Fill in the places marked <code>REPLACE</code>, and do the steps it leaves as notes.</li>
          <li>
            <b>Not in the script or the document yet:</b> the rights in "Who can control whom" (groups inside groups
            too), and administrative units on Azure. The map and the checks use them, but you must set them up yourself.
          </li>
        </ul>
      </div>
      <ul>
        <li><b>Azure</b> needs the Microsoft Graph and Az PowerShell modules. MFA and sign-in rules need Entra ID P1, and just in time needs P2.</li>
        <li><b>On-premises</b> runs on a domain controller, or a computer with RSAT, as a Domain Admin.</li>
      </ul>
    </section>

    <section id="import">
      <h2>Import what you have</h2>
      <ol>
        <li>Click <b>Import</b> and choose Active Directory or Entra ID.</li>
        <li>Download the script, read it, and run it yourself. It only reads. It makes one file.</li>
        <li>Drop the file in the window, read the report, and click <b>Import</b>.</li>
      </ol>
      <ul>
        <li>The report lists what was imported, what was renamed, and what could not be written. Nothing is guessed.</li>
        <li><b>Anonymize names</b> replaces every name before you show the map to someone.</li>
        <li><b>Undo import</b>, above the text, brings back what you had.</li>
        <li>Settings that are not in the file, such as MFA, are not checked.</li>
        <li>The file shows who controls what. Keep it private and delete it when you are done.</li>
        <li>Do not run the downloaded setup script on the directory you imported from.</li>
      </ul>
    </section>

    <section id="ai">
      <h2>Ask AI</h2>
      <p>This is optional. You bring your own AI, and it adds, changes or fixes lines for you.</p>
      <ol>
        <li>Click <b>Ask AI to write or fix lines</b> under the text, then <b>New profile</b>.</li>
        <li>Fill in the address (Base URL) and your key, then pick a model from <b>Catalog</b>.</li>
        <li>Click <b>Test connection</b>, then <b>Create</b>, then <b>Set as active</b>.</li>
        <li>Say what you want, such as "Give Finance read access and require MFA" or "Fix the high risks".</li>
      </ol>
      <h3>What the AI changed</h3>
      <ul>
        <li>New lines are green. Lines it took out are red. The bar above the text counts them and shows what happened to your risks.</li>
        <li><b>Undo this</b> takes back one change. <b>Undo all</b> takes back every coloured change. <b>Keep</b> only removes the colours.</li>
        <li>A line the app cannot read never gets in. The AI must correct it, and after three tries the app gives up and changes nothing.</li>
        <li>The app checks that lines are correct, not that they are what you meant. Read them.</li>
      </ul>
      <h3>Versions</h3>
      <ul>
        <li>Every AI change, example and import is saved as a version, and so are your own edits in between.</li>
        <li>The arrows above the text go one version back or forward. <b>Versions</b> shows the list; click one to go there.</li>
        <li>Going back never deletes the newer versions. The app keeps the last 60, or fewer if your design is big.</li>
      </ul>
      <div class="table">
        <table>
          <thead><tr><th>Provider</th><th>Base URL</th><th></th></tr></thead>
          <tbody>
            {#each AI_ADDRESSES as a (a.name)}<tr><td>{a.name}</td><td><code>{a.url}</code></td><td>{a.note}</td></tr>{/each}
          </tbody>
        </table>
      </div>
      <p>
        Any other address that works like OpenAI's is fine too. For Anthropic, choose <b>Anthropic (native)</b> and leave
        the address empty. Some providers do not accept requests from a web page. The app tells you when it cannot reach one.
      </p>
    </section>

    <section id="saved">
      <h2>Saving and privacy</h2>
      <ul>
        <li>Your text and its versions are saved in this browser only. There is no account and no server. Another browser or computer will not have it.</li>
        <li>If you clear your browser data, it is gone. Copy the text somewhere safe to keep it.</li>
        <li>The app never connects to your tenant or domain.</li>
        <li>Your text leaves this computer only when you ask AI. Then all of it goes to the provider you set as active.</li>
        <li>Your AI key is saved in this browser and sent only to the address you typed.</li>
      </ul>
    </section>

    <section id="help">
      <h2>If something is wrong</h2>
      <dl>
        <dt>"There is no group called ..."</dt>
        <dd>Check the spelling, or add the group: <code>Finance: sara, tom</code>.</dd>
        <dt>"There is no resource called ..."</dt>
        <dd>Say what it is first: <code>finance-files is storage</code>.</dd>
        <dt>"I do not recognise this line."</dt>
        <dd>Find the closest one in <a href="#sentences">All the sentences</a>.</dd>
        <dt>Download is grey.</dt>
        <dd>A line has an error. Open the bar at the bottom to see which one.</dd>
        <dt>"Not saved: too big"</dt>
        <dd>The browser has no room left for this design. Copy the text and keep it in a file.</dd>
        <dt>The text is gone from the left.</dt>
        <dd>It is only hidden. Click the thin bar on the left edge.</dd>
      </dl>
    </section>
  </main>
</div>

<style>
  .top {
    position: sticky;
    top: 0;
    z-index: 5;
    height: var(--topbar-h);
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 16px;
    border-bottom: 1px solid var(--line);
    background: var(--panel);
  }
  .name {
    font-weight: 600;
  }
  .back {
    color: var(--text);
    text-decoration: none;
    padding: 5px 8px;
    border-radius: var(--radius);
  }
  .back:hover {
    background: var(--panel-2);
  }
  .page {
    display: grid;
    grid-template-columns: 200px minmax(0, 760px);
    gap: 48px;
    justify-content: center;
    padding: 32px 20px 96px;
    line-height: 1.6;
  }
  nav {
    position: sticky;
    top: calc(var(--topbar-h) + 32px);
    align-self: start;
    display: flex;
    flex-direction: column;
    border-left: 1px solid var(--line);
  }
  nav a {
    color: var(--quiet);
    text-decoration: none;
    padding: 4px 12px;
  }
  nav a:hover {
    color: var(--text);
    background: var(--panel);
  }
  main {
    font-size: 15px;
  }
  main a {
    color: var(--group);
  }
  h1 {
    margin: 0 0 8px;
    font-size: 28px;
    line-height: 1.25;
  }
  .lead {
    margin: 0;
    font-size: 17px;
    color: var(--quiet);
  }
  section {
    margin-top: 40px;
    scroll-margin-top: calc(var(--topbar-h) + 20px);
  }
  h2 {
    margin: 0 0 10px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--line);
    font-size: 20px;
  }
  h3 {
    margin: 22px 0 8px;
    font-size: 15px;
  }
  ul,
  ol {
    margin: 10px 0;
    padding-left: 22px;
  }
  li {
    margin: 5px 0;
  }
  code,
  pre {
    font-family: var(--font-mono);
    font-size: 13px;
  }
  code {
    padding: 1px 5px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--panel);
    overflow-wrap: anywhere;
  }
  pre {
    margin: 10px 0;
    padding: 14px 16px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--panel);
    line-height: 1.7;
    overflow: auto;
  }
  .table {
    margin: 10px 0;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--panel);
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--fs-14);
  }
  th,
  td {
    padding: 8px 12px;
    text-align: left;
    vertical-align: top;
  }
  th {
    color: var(--quiet);
    font-size: var(--fs-13);
    font-weight: 500;
  }
  tbody tr {
    border-top: 1px solid var(--line);
  }
  td code {
    padding: 0;
    border: none;
    background: none;
  }
  .sev-high {
    color: var(--high);
    font-weight: 600;
  }
  .sev-medium {
    color: var(--medium);
    font-weight: 600;
  }
  .sev-low {
    color: var(--low);
    font-weight: 600;
  }
  .warn {
    margin: 14px 0;
    padding: 12px 16px;
    border: 1px solid var(--medium);
    border-radius: var(--radius-lg);
    background: var(--panel);
  }
  .warn ul {
    margin-bottom: 0;
  }
  dt {
    margin-top: 14px;
    font-weight: 600;
  }
  dd {
    margin: 2px 0 0;
  }
  @media (max-width: 860px) {
    .page {
      grid-template-columns: minmax(0, 1fr);
      gap: 24px;
    }
    nav {
      position: static;
      flex-flow: row wrap;
      border-left: none;
    }
  }
</style>
