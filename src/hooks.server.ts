import type { Handle } from '@sveltejs/kit/hooks';

/**
 * Runs at build time only; the site has no server. The designer page is drawn in the
 * browser, so its title and description are written into the HTML here, for search
 * engines and link previews. Other pages bring their own.
 */
const HEAD = `<title>Mendraft</title>
    <meta name="description" content="Design your access. Find the mistakes. Fix them." />
  </head>`;

export const handle: Handle = ({ event, resolve }) =>
  resolve(event, {
    transformPageChunk: ({ html }) => (event.route.id === '/' ? html.replace('</head>', HEAD) : html)
  });
