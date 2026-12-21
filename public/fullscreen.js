// Full-screen menu: just the menu, no site header, footer, reviews or share box.
// Exit with the button, Esc or the browser's back button. Where the browser can go truly full screen (desktop, Android) it does.
(function () {
  const open = document.getElementById('fsOpen');
  if (!open) return;
  const root = document.documentElement;
  const exitText = open.dataset.exit || 'Exit full screen';
  let exitBtn = null, savedY = 0, nativeFs = false;
  const reflow = () => dispatchEvent(new Event('resize'));   // lets the section tabs re-measure

  function enter(push) {
    if (root.classList.contains('fs')) return;
    savedY = scrollY;
    root.classList.add('fs');
    open.setAttribute('aria-pressed', 'true');
    exitBtn = document.createElement('div'); exitBtn.className = 'fs-top';
    const nm = document.createElement('b'); nm.textContent = (document.querySelector('.m-head h2') || {}).textContent || '';
    const x = document.createElement('button'); x.type = 'button'; x.className = 'fs-exit'; x.textContent = '✕ ' + exitText;
    x.addEventListener('click', () => leave(true));
    exitBtn.append(nm, x);
    document.body.appendChild(exitBtn);
    if (push) history.pushState({ fs: 1 }, '');
    try { if (root.requestFullscreen) { root.requestFullscreen({ navigationUI: 'hide' }).then(() => { nativeFs = true; }).catch(() => {}); } } catch {}
    scrollTo(0, 0); reflow();
    exitBtn.querySelector('button').focus({ preventScroll: true });
  }

  function leave(pop) {
    if (!root.classList.contains('fs')) return;
    root.classList.remove('fs');
    open.setAttribute('aria-pressed', 'false');
    exitBtn && exitBtn.remove(); exitBtn = null;
    if (nativeFs && document.fullscreenElement) document.exitFullscreen().catch(() => {});
    nativeFs = false;
    if (pop && history.state && history.state.fs) history.back();
    reflow(); scrollTo(0, savedY);
    open.focus({ preventScroll: true });
  }

  open.addEventListener('click', () => enter(true));
  addEventListener('keydown', e => { if (e.key === 'Escape' && root.classList.contains('fs') && !document.fullscreenElement) leave(true); });
  addEventListener('popstate', () => { if (root.classList.contains('fs')) leave(false); });
  // Leaving real full screen with Esc also leaves the mode
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && nativeFs && root.classList.contains('fs')) { nativeFs = false; leave(true); } });
})();
