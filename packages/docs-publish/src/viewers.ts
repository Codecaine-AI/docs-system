import {loadPublishedFonts} from './browser-fonts';
// Diagram viewers lay out text: start loading the measured fonts with the page.
void loadPublishedFonts();
// Static images stay visible. Load the existing Docs expansion UI on click.
for (const host of document.querySelectorAll<HTMLElement>('[data-docs-diagram]')) {
  const preview = host.querySelector<HTMLAnchorElement>('.docs-diagram-preview')!;
  let opening = false;
  // Links already handle Enter. Space opens the same viewer without scrolling the article.
  preview.addEventListener('keydown', event => {
    if (event.key !== ' ' || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (!event.repeat) preview.click();
  });
  preview.addEventListener('click', async event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (opening) return;
    opening = true;
    preview.setAttribute('aria-busy','true');
    let opened = false;
    try {
      const [response, {openDiagram}] = await Promise.all([fetch(host.dataset.src!), import('./docs-expansion')]);
      if (response.ok) {
        openDiagram(await response.json(),host.dataset.docsDiagram!,host.dataset.title,host.dataset.view,()=>preview.focus(),preview);
        opened = true;
      }
    } catch {
      // Handled below: the diagram is unavailable.
    } finally { opening=false;preview.removeAttribute('aria-busy'); }
    // The rendered image remains a useful browser-native fallback.
    if (!opened) window.location.assign(preview.href);
  });
}

// Image blocks render a static button; open the shared image viewer on click.
for (const preview of document.querySelectorAll<HTMLElement>('[data-docs-image-expand]')) {
  preview.addEventListener('click', async () => {
    const {openImage} = await import('./docs-expansion');
    openImage(preview);
  });
}
