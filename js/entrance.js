(() => {
  const intro = document.getElementById('wb-intro');
  const replay = document.getElementById('wb-replay');
  if (!intro?.showModal || !replay) return;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let end;
  function play() {
    if (intro.open) return;
    const image = intro.querySelector('img');
    image.src = motion.matches ? 'images/weby-ask.webp' : 'images/weby-spin.webp';
    intro.showModal();
    end = setTimeout(() => intro.close(), 3100);
  }
  intro.querySelector('button').onclick = () => intro.close();
  intro.onclose = () => {
    clearTimeout(end);
    intro.querySelector('img').removeAttribute('src');
  };
  replay.hidden = false;
  replay.onclick = play;
  if (motion.matches || location.hash || document.hidden) return;
  try {
    if (sessionStorage.getItem('webuy:entrance:v1')) return;
    sessionStorage.setItem('webuy:entrance:v1', '1');
  } catch { return; }
  play();
})();