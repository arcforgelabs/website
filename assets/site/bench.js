const bench = document.querySelector('.bench');
const trigger = bench?.querySelector('.try');
trigger?.addEventListener('click', () => {
  trigger.setAttribute('aria-pressed', String(bench.classList.toggle('done')));
});
bench?.addEventListener('pointermove', e => {
  const box = bench.getBoundingClientRect();
  bench.style.setProperty('--x', (e.clientX - box.left) + 'px');
  bench.style.setProperty('--y', (e.clientY - box.top) + 'px');
});

const call = document.getElementById('call');
const dialog = document.getElementById('booking');
const box = document.getElementById('cal-box');
dialog.querySelector('button').onclick = () => dialog.close();
dialog.addEventListener('click', e => {
  if (e.target !== dialog) return;
  if (e.target === dialog && !dialog.matches(':hover')) dialog.close();
});
call.addEventListener('click', e => {
  if (!dialog.showModal || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  dialog.showModal();
  dialog.scrollTop = 0;
  if (box.querySelector('iframe') || box.dataset.pending) return;
  box.dataset.pending = 'true';
  window.Cal = Object.assign(function () { window.Cal.q.push(arguments); }, {q:[], ns:{}, loaded:true});
  const sdk = document.createElement('script');
  sdk.src = 'https://app.cal.com/embed/embed.js';
  sdk.onerror = () => {
    delete box.dataset.pending;
    box.textContent = 'Calendar unavailable. Use either link above.';
  };
  sdk.onload = () => {
    box.replaceChildren();
    Cal('init', {origin:'https://cal.com'});
    Cal('inline', {elementOrSelector:'#cal-box',calLink:'arcforge/free-call',
      config:{theme:'dark',layout:'month_view'}});
    Cal('ui', {theme:'dark',hideEventTypeDetails:true,cssVarsPerTheme:{dark:{
      'cal-brand':'#FF5530','cal-brand-text':'#160d09','cal-bg':'#121314',
      'cal-text':'#f6f4ee','cal-brand-emphasis':'#ff7655'
    }}});
  };
  document.head.appendChild(sdk);
});
