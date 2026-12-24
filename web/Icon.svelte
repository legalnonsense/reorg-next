<script lang="ts">
  const paths = {
    left:"M14 6l-6 6 6 6", right:"M10 6l6 6-6 6", down:"M6 9l6 6 6-6",
    find:"M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0",
    reload:"M20 4v6h-6M20 10a8 8 0 1 0-.6 6",
    sources:"M3 5h7l2 3h9v11H3z",
    light:"M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
    dark:"M21 13a9 9 0 0 1-10-10A9 9 0 1 0 21 13Z",
    help:"M2 5h20v14H2zM6 9h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M6 12h.2m3.8 0h.2m3.8 0h.2m3.8 0h.2M8 15h8",
    close:"M6 6l12 12M18 6L6 18", check:"M4 12l5 5L20 6",
    collapse:"M6 3l6 6 6-6M6 21l6-6 6 6",expand:"M6 9l6-6 6 6M6 15l6 6 6-6"
  }
  let {name}:{name:keyof typeof paths}=$props()
</script>
<svg viewBox="0 0 24 24" width="17" height="17" fill="none" aria-hidden="true" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7"><path d={paths[name]}/></svg>
