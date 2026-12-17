// Presentation only. The existing forms and their listeners stay mounted.
(() => {
  const links = [...document.querySelectorAll('.wb-switch a')];
  if (links.length) {
    const panels = links.map(link => document.querySelector(link.hash));
    function selectPanel(hash) {
      const index = Math.max(0, links.findIndex(link => link.hash === hash));
      links.forEach((link, i) => {
        panels[i].hidden = i !== index;
        if (i === index) link.setAttribute('aria-current', 'true');
        else link.removeAttribute('aria-current');
      });
    }
    selectPanel(location.hash);
    links.forEach(link => link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      selectPanel(link.hash);
      history.replaceState(null, '', link.hash);
    }));
    window.addEventListener('hashchange', () => {
      if (links.some(link => link.hash === location.hash)) {
        selectPanel(location.hash);
        document.querySelector(location.hash).scrollIntoView();
      }
    });
  }

  const stage = document.querySelector('.wb-stage');
  if (!stage) return;
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  const art = stage.querySelector('.wb-space');
  stage.addEventListener('pointermove', event => {
    if (!motion.matches || event.pointerType !== 'mouse') return;
    const rect = stage.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    art.style.transform = 'perspective(750px) rotateY(' + x*26 + 'deg) rotateX(' + -y*22 + 'deg)';
  });
  stage.addEventListener('pointerleave', () => { art.style.transform = ''; });
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(([entry]) => {
      stage.classList.toggle('in-view', entry.isIntersecting);
    });
    observer.observe(stage);
  }
})();