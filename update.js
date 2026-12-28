// Shows the version, registers the service worker and offers new versions. Local copies ("dev") run without one.
(() => {
  document.getElementById('version').textContent = 'v' + VERSION;
  if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol) || VERSION.endsWith('dev')) return;
  const button = document.getElementById('update');
  const offer = worker => {
    button.style.display = '';
    button.onclick = () => {
      worker.addEventListener('statechange', () => { if (worker.state === 'activated') location.reload(); });
      worker.postMessage('update');
    };
  };
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    const watch = worker => worker && worker.addEventListener('statechange', () => { if (worker.state === 'installed' && reg.active) offer(worker); });
    if (reg.waiting && reg.active) offer(reg.waiting);
    watch(reg.installing);
    reg.addEventListener('updatefound', () => watch(reg.installing));
    // a tab left open for days still hears about new versions
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(e => console.warn('No offline play:', e));
})();
