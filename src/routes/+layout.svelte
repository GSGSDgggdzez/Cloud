<script lang="ts">
  // Self-hosted fonts (bundled, satisfies the CSP font-src 'self').
  import '@fontsource/ibm-plex-sans/400.css';
  import '@fontsource/ibm-plex-sans/500.css';
  import '@fontsource/ibm-plex-sans/600.css';
  import '@fontsource/ibm-plex-mono/400.css';
  import '@fontsource/ibm-plex-mono/500.css';
  import '../app.css';

  let { children } = $props();
</script>

{@render children?.()}
