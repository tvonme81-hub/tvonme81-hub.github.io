'use strict';
(function () {
  var key = 'tvonme.web.activation.v1';
  var gate = document.getElementById('activationGate');
  var dots = document.getElementById('activationDots');
  var status = document.getElementById('activationStatus');
  var grid = document.getElementById('activationKeypad');
  var keys = [], entry = '', blocked = false, starting = false;
  // This is only an offline, local access gate, not a cryptographic licence.
  function digest(value) {
    var h = 2166136261;
    var input = 'TvOnME-Fire-activation-2026:' + value;
    for (var i = 0; i < input.length; i++) { h = Math.imul(h ^ input.charCodeAt(i), 16777619); }
    return (h >>> 0).toString(16);
  }
  function activated() { try { return localStorage.getItem(key) === 'activated'; } catch (e) { return false; } }
  function draw() { dots.textContent = Array(5).join('○').split('').map(function (d,i) { return i < entry.length ? '●' : d; }).join('  '); }
  function loadScript(name, next) {
    var s = document.createElement('script'); s.src = name;
    s.onload = next;
    s.onerror = function () { starting = false; document.body.classList.add('activation-locked'); gate.hidden = false; status.textContent = 'Unable to start TvOnME. Refresh the TvOnME page.'; };
    document.head.appendChild(s);
  }
  function start() {
    if (starting) return;
    starting = true;
    document.removeEventListener('keydown', handle, true);
    document.body.classList.remove('activation-locked'); gate.hidden = true;
    loadScript('provider.js', function () { loadScript('app.js', function () {}); });
  }
  function input(value) {
    if (blocked || starting) return;
    status.textContent = '';
    if (value === 'clear') { entry = ''; draw(); return; }
    if (value === 'delete') { entry = entry.slice(0, -1); draw(); return; }
    if (!/^[0-9]$/.test(value)) return;
    entry += value; draw();
    if (entry.length !== 4) return;
    if (digest(entry) === 'dc1077c9') {
      try { localStorage.setItem(key, 'activated'); } catch (e) { status.textContent = 'Unable to save activation. Please try again.'; entry = ''; draw(); return; }
      entry = ''; start(); return;
    }
    entry = ''; draw(); blocked = true;
    status.textContent = 'Incorrect PIN. Please try again.';
    setTimeout(function () { blocked = false; }, 1500);
  }
  function handle(e) {
    var k = e.key, active = keys.indexOf(document.activeElement), next = active;
    if (/^[0-9]$/.test(k)) { e.preventDefault(); e.stopImmediatePropagation(); input(k); return; }
    if (k === 'Backspace') { e.preventDefault(); input('delete'); return; }
    if (k === 'Escape' || (e.keyCode === 10009 || e.keyCode === 461)) { e.preventDefault(); e.stopImmediatePropagation(); if (window.DGAndroid && window.DGAndroid.exit) window.DGAndroid.exit(); return; }
    if (k === 'Enter' && active >= 0) { e.preventDefault(); e.stopImmediatePropagation(); input(keys[active].dataset.value); return; }
    if (!/^Arrow/.test(k)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (active < 0) next = 0;
    else if (k === 'ArrowLeft' && active % 3 > 0) next--;
    else if (k === 'ArrowRight' && active % 3 < 2) next++;
    else if (k === 'ArrowUp' && active >= 3) next -= 3;
    else if (k === 'ArrowDown' && active < 9) next += 3;
    if (keys[next]) keys[next].focus();
  }
  if (activated()) { start(); return; }
  ['1','2','3','4','5','6','7','8','9','clear','0','delete'].forEach(function (value) {
    var button = document.createElement('button'); button.type = 'button'; button.dataset.value = value;
    button.textContent = value === 'delete' ? '⌫' : value === 'clear' ? 'Clear' : value;
    button.setAttribute('aria-label', value === 'delete' ? 'Delete last digit' : value);
    button.addEventListener('click', function () { input(value); }); grid.appendChild(button); keys.push(button);
  });
  window.dgRemote = function (k, code) {
    var e = new KeyboardEvent('keydown', {key:k, bubbles:true, cancelable:true});
    Object.defineProperty(e, 'keyCode', {value:code});
    (document.activeElement || document).dispatchEvent(e);
  };
  window.dgBackground = function () {};
  document.addEventListener('keydown', handle, true);
  draw(); keys[0].focus();
}());
