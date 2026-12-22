'use strict';

// Tiempos locales del balance de Teletrece, desde el 19 dic a las 00:15.
const firstEnd = 13 * 3600 + 45 * 60;
const secondEnd = firstEnd + 4 * 3600;
const balanceDuration = secondEnd + 20 * 3600;
// El promedio del último tramo del 19 y 20 se obtiene solo del balance de Teletrece.
const openingBalance = 241_574_400;
const teletreceVolume = 71_600_000;
const firstRate = 608;
const secondRate = 594;
const firstVolume = firstEnd * firstRate;
const secondVolume = firstVolume + (secondEnd - firstEnd) * secondRate;
const lastRate = (teletreceVolume - secondVolume) / (balanceDuration - secondEnd);
const historyStart = Date.parse('2026-12-19T00:15:00-03:00');
// Publicación de ADN Radio, no la hora de inicio de la descarga.
const projectionEpoch = Date.parse('2026-12-22T11:47:17-03:00');
const observedRate = 10;
// Dos posiciones consecutivas distinguen el cierre del balance y el inicio de la proyección.
const day = 86400;
const initialEpoch = Date.parse('2026-11-30T14:00:00-03:00');
const initialDuration = 9 * day;
const trampaStart = initialDuration + 1;
const trampaDuration = 8.5 * 3600;
const trampaRate = 50;
const decemberStart = trampaStart + trampaDuration + 1;
const projectionStart = decemberStart + balanceDuration + 1;

// Balances diarios con corte a las 14 h. Repartimos el remanente únicamente
// entre los dos días cuyo promedio no detalla el reportaje.
const dailyRates = [
  ['30 nov – 1 dic', null],
  ['1 – 2 dic', 329],
  ['2 – 3 dic', 384],
  ['3 – 4 dic', 596],
  ['4 – 5 dic', 648],
  ['5 – 6 dic', 584],
  ['6 – 7 dic', null]
];
const overflowDuration = 12.5 * 3600;
const overflowRate = 50;
const knownVolume = dailyRates.reduce((v, [, rate]) => v + (rate ?? 0) * day, 0)
  + overflowDuration * overflowRate;
const residualRate = (openingBalance - knownVolume) / (2 * day);
const initialSegments = dailyRates.map(([label, rate]) => ({
  label, duration: day, rate: rate ?? residualRate, inferred: rate === null
}));
initialSegments.push(
  { label: '7 dic 14:00 – 8 dic 23:00', duration: 33 * 3600, rate: 0 },
  { label: '8 dic 23:00 – 9 dic 11:30', duration: overflowDuration, rate: overflowRate, approximate: true },
  { label: '9 dic 11:30 – 14:00', duration: 2.5 * 3600, rate: 0, inferred: true }
);

const stages = [];
const rateTable = document.querySelector('#initial-rates');
let offset = 0;
for (const segment of initialSegments) {
  const prefix = segment.approximate || segment.inferred && segment.rate ? '≈ ' : '';
  const flow = prefix + Math.round(segment.rate) + ' L/s';
  stages.push({
    start: offset, epoch: initialEpoch + offset * 1000, duration: segment.duration,
    rate: segment.rate, flow, source: 'biobio',
    type: segment.inferred ? 'Caudal supuesto' : 'Caudal publicado'
  });
  const row = rateTable.insertRow();
  row.insertCell().textContent = segment.label;
  row.insertCell().textContent = flow + (segment.inferred ? ' (supuesto)' : ' (BioBioChile)');
  offset += segment.duration;
}

stages.push({
  start: trampaStart, epoch: Date.parse('2026-12-14T09:30:00-03:00'),
  duration: trampaDuration, rate: trampaRate, flow: trampaRate + ' L/s',
  source: 'biobio-14', type: 'Caudal estimado'
});

// Cada cambio de caudal determina tanto el cálculo como su botón de navegación.
for (const [start, end, rate, type] of [
  [0, firstEnd, firstRate, 'Caudal estimado'],
  [firstEnd, secondEnd, secondRate, 'Caudal estimado'],
  [secondEnd, balanceDuration, lastRate, 'Caudal calculado']
]) {
  stages.push({
    start: decemberStart + start, epoch: historyStart + start * 1000,
    duration: end - start, rate, type, source: 'teletrece',
    flow: (Number.isInteger(rate) ? '' : '≈ ') + Math.round(rate) + ' L/s'
  });
}
stages.push({
  start: projectionStart, epoch: projectionEpoch, duration: Infinity, rate: observedRate,
  type: 'Caudal supuesto', source: 'adn', flow: observedRate + ' L/s', projection: true
});
let accumulated = 0;
for (const stage of stages) {
  stage.volume = accumulated;
  if (!stage.projection) accumulated += stage.duration * stage.rate;
}

function livePosition() {
  return projectionStart + Math.max(0, (Date.now() - projectionEpoch) / 1000);
}

function estimate(seconds) {
  const phase = stages.findLastIndex(stage => seconds >= stage.start);
  const stage = stages[phase];
  const delta = Math.min(stage.duration, seconds - stage.start);
  return {
    phase, rate: stage.rate, litres: stage.volume + delta * stage.rate,
    instant: stage.epoch + Math.floor(delta) * 1000
  };
}

const litres = document.querySelector('#litres');
const unitLabel = document.querySelector('.unit').textContent;
const rate = document.querySelector('#rate');
const seek = document.querySelector('#seek');
const live = document.querySelector('#live');
const clock = document.querySelector('#clock');
const state = document.querySelector('#state');
const play = document.querySelector('#play');
const restart = document.querySelector('#restart');
const speed = document.querySelector('#speed');
const speedLabel = document.querySelector('#speed-label');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const number = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 0 });
const strip = document.querySelector('.phases');
const previous = document.querySelector('#previous-stage');
const next = document.querySelector('#next-stage');
const preview = document.querySelector('#preview');

let activePhase;
let elapsed = livePosition();
let following = true;
let running = true;
const santiago = new Intl.DateTimeFormat('es-CL', {
  timeZone: 'America/Santiago', day: 'numeric', month: 'short', year: 'numeric',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});
let lastFrame = performance.now();
let frame;
let dragging = false;

const phases = stages.map((stage, index) => {
  const parts = Object.fromEntries(santiago.formatToParts(stage.epoch).map(p => [p.type, p.value]));
  const date = parts.day + ' ' + parts.month + ' ' + parts.hour + ':' + parts.minute;
  const button = document.createElement('button');
  button.type = 'button';
  button.title = date + ' · ' + stage.type + ' · ' + stage.flow;
  button.setAttribute('aria-label', button.title);
  const subtitle = document.createElement('span');
  subtitle.textContent = date;
  button.append(stage.flow, subtitle);
  button.addEventListener('click', () => selectPhase(index));
  strip.append(button);
  return button;
});

function centerStage() {
  const selected = phases[activePhase];
  strip.scrollLeft = selected.offsetLeft + (selected.offsetWidth - strip.clientWidth) / 2;
}
window.addEventListener('resize', centerStage);
document.fonts.ready.then(centerStage);

function showPhase(phase) {
  activePhase = phase;
  const stage = stages[phase];
  const projection = stage.projection;
  previous.disabled = phase === 0;
  next.disabled = phase === stages.length - 1;
  phases.forEach((button, i) => button.setAttribute('aria-pressed', i === phase));
  centerStage();
  state.textContent = projection ? 'Proyección' : 'Reconstrucción';
  document.querySelector('#description').textContent = projection ? 'Total estimado con proyección, ' : 'Volumen estimado, ';
  const source = document.getElementById(stage.source);
  if (preview.dataset.source !== source.id) {
    const article = source.closest('.news').cloneNode(true);
    article.querySelector('a').id = 'phase-source';
    const byline = article.querySelector('.byline');
    byline.textContent = byline.textContent.replace(/^.*? · (Reportajes )?/, 'Fuente · ');
    preview.replaceChildren(article);
    preview.dataset.source = source.id;
  }
  document.querySelector('.flow-label').textContent = stage.type;
}

function render(edge) {
  const sample = estimate(elapsed);
  const projection = stages[sample.phase].projection;
  if (activePhase !== sample.phase) showPhase(sample.phase);
  const volume = number.format(sample.litres);
  if (litres.textContent !== volume) {
    litres.textContent = volume;
    litres.classList.toggle('long', volume.length > 10);
  }
  const flow = number.format(sample.rate);
  if (rate.textContent !== flow) rate.textContent = flow;
  const maximum = Math.floor(edge);
  if (Number(seek.max) !== maximum) seek.max = maximum;
  seek.value = Math.floor(elapsed);
  seek.style.setProperty('--position', (elapsed / edge * 100) + '%');

  const date = new Date(sample.instant);
  if (clock.dateTime !== date.toISOString()) {
    const parts = Object.fromEntries(santiago.formatToParts(date).map(p => [p.type, p.value]));
    const label = parts.day + ' ' + parts.month + ' ' + parts.year + ' · ' +
      [parts.hour, parts.minute, parts.second].join(':');
    clock.textContent = label;
    clock.dateTime = date.toISOString();
    seek.setAttribute('aria-valuetext', label + ', ' + volume + ' ' + unitLabel + (projection ? ' (proyección)' : ' (estimación)'));
  }
}

function updateControls() {
  const action = running ? 'Pausar' : 'Reproducir';
  play.classList.toggle('playing', running);
  play.title = action;
  play.setAttribute('aria-label', action);
  live.setAttribute('aria-pressed', following);
  live.textContent = following ? 'En vivo' : 'Volver al vivo';
  if (following) speed.value = '1';
  speed.disabled = following;
  speedLabel.textContent = number.format(speed.value) + '×';
  speed.title = following ? 'En vivo a 1×. Retrocede para cambiar la velocidad.' : speed.selectedOptions[0].textContent;
}

// En vivo seguimos el reloj del dispositivo, incluso tras suspender la pestaña.
// Al pausar, el extremo de la barra sigue creciendo mientras la lectura queda fija.
function tick() {
  clearTimeout(frame);
  const now = performance.now();
  const edge = livePosition();
  if (following) {
    elapsed = edge;
  } else if (running) {
    elapsed += Math.max(0, now - lastFrame) * Number(speed.value) / 1000;
    if (elapsed >= edge) {
      following = true;
      updateControls();
    }
  }
  lastFrame = now;
  elapsed = Math.min(elapsed, edge);
  render(edge);
  if (!dragging && !document.hidden) {
    const delay = !running || reducedMotion.matches ? 1000 : following ? 100 : 32;
    frame = setTimeout(tick, delay);
  }
}

function setPlayback(shouldRun) {
  running = shouldRun;
  if (!running) following = false;
  lastFrame = performance.now();
  updateControls();
  tick();
}

function goLive() {
  following = true;
  setPlayback(true);
}

function jump(seconds) {
  if (seconds >= Math.floor(livePosition())) return goLive();
  following = false;
  elapsed = Math.max(0, seconds);
  setPlayback(running);
}

function selectPhase(phase) {
  const stage = stages[phase];
  if (stage.projection) return goLive();
  jump(stage.start);
}

previous.addEventListener('click', () => selectPhase(activePhase - 1));
next.addEventListener('click', () => selectPhase(activePhase + 1));
live.addEventListener('click', goLive);
document.querySelector('#simulate').addEventListener('click', () => {
  document.querySelector('#sources').close();
  goLive();
  phases.at(-1).focus({ preventScroll: true });
});

play.addEventListener('click', () => setPlayback(!running));
restart.addEventListener('click', () => jump(0));

seek.addEventListener('pointerdown', event => {
  dragging = true;
  seek.setPointerCapture(event.pointerId);
  clearTimeout(frame);
});
seek.addEventListener('lostpointercapture', () => {
  dragging = false;
  setPlayback(running);
});
seek.addEventListener('input', () => {
  if (seek.value === seek.max) goLive();
  else jump(seek.valueAsNumber);
});
seek.addEventListener('keydown', event => {
  const changes = { ArrowRight: 60, ArrowUp: 60, ArrowLeft: -60, ArrowDown: -60, PageUp: 3600, PageDown: -3600 };
  if (Object.hasOwn(changes, event.key)) {
    event.preventDefault();
    jump(elapsed + changes[event.key]);
  }
});
speed.addEventListener('change', () => setPlayback(running));
document.addEventListener('visibilitychange', tick);
reducedMotion.addEventListener('change', tick);

document.querySelectorAll('[data-dialog]').forEach(button => {
  button.addEventListener('click', () => {
    button.closest('dialog')?.close();
    const panel = document.getElementById(button.dataset.dialog);
    panel.showModal();
    panel.scrollTop = 0;
  });
});
document.querySelectorAll('dialog').forEach(panel => {
  panel.querySelector('.close').addEventListener('click', () => panel.close());
  panel.addEventListener('click', event => {
    if (event.target === panel) panel.close();
  });
});

// Permite enlazar directamente a cada fase sin alterar la reproducción normal.
function openLinkedPhase() {
  if (location.hash === '#14-dic') return jump(trampaStart);
  const match = location.hash.match(/^#fase-([0-4])$/);
  if (match) {
    const legacyStarts = [0, decemberStart, decemberStart + firstEnd, decemberStart + secondEnd, projectionStart];
    selectPhase(stages.findIndex(stage => stage.start === legacyStarts[Number(match[1])]));
  }
}
window.addEventListener('hashchange', openLinkedPhase);
goLive();
openLinkedPhase();
