// Builds the Unit 8 simplified notes packet (student + answer key) as HTML and PDF.
// Usage: node build.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

// ---------- small helpers ----------
const fr = (n, d) => `<span class="fr"><span>${n}</span><span>${d}</span></span>`;
const ans = (h) => `<span class="ans">${h}</span>`;
const step = (n, label, math) =>
  `<div class="step"><span class="sn">${n}</span><span class="sl">${label}</span><span class="sm">${math}</span></div>`;

const yn2 = (sf, name) => `${sf}, ${name}`;
// answers collected for the "Check your answers" strip shown under each Your Turn in the student copy
let CHK = [];
const chk = (num, a) => { CHK.push(`<span><b>${num}.</b> ${a}</span>`); return ''; };
function checkStrip() {
  const long = CHK.join(' ').replace(/<[^>]+>/g, '').length > 120;
  const out = CHK.length ? `<div class="chkans studentonly${long ? ' long' : ''}"><b>Check your answers:</b> ${CHK.join('')}</div>` : '';
  CHK = [];
  return out;
}
function prob(num, q, a, { h = 110, wide = false, w = '' } = {}) {
  chk(num, a);
  return `<div class="prob${wide ? ' wide' : ''}" style="min-height:${h}px">
    <div class="pq"><b>${num}.</b> ${q}</div>${w ? `<div class="work keyonly">${w}</div>` : ''}
    <div class="pa">${ans(a)}</div>
  </div>`;
}

function header(code, title) {
  return `<div class="hdr"><span class="code">${code}</span><span class="ttl">${title}</span></div>`;
}

function rule(big, formula, extra = '') {
  return `<div class="rule"><div class="rbig">${big}</div>${formula ? `<div class="rf">${formula}</div>` : ''}${extra}</div>`;
}

const watch = (inner) => `<div class="watch"><div class="tag">Watch Me</div>${inner}</div>`;
const turn = (inner, cols = 3) => `<div class="turn"><div class="tag">Your Turn</div><div class="grid c${cols}">${inner}</div>${checkStrip()}</div>`;
const result = (h) => `<div class="result">Answer: <span class="boxed">${h}</span></div>`;

// circle-the-choice, with the right one circled in the key
const choices = (opts, correct) =>
  `<span class="choices">${opts.map((o) => `<span class="ch${o === correct ? ' ok' : ''}">${o}</span>`).join(' ')}</span>`;

// ---------- graph (SVG) ----------
// curves: [{ f, color, dash }]; pts: [[x, y]]; sols: [[x, y]] ringed intersection points;
// aos: x-value of a dashed axis of symmetry; keyOnly: everything drawn on the grid shows only in the answer key
function graph({ xmin = -10, xmax = 10, ymin = -10, ymax = 10, w = 250, h = 250, curves = [], pts = [], sols = [], aos = null,
  color = '#0b3d91', keyOnly = false, labels = true, every = 2 }) {
  const sx = (x) => ((x - xmin) / (xmax - xmin)) * w;
  const sy = (y) => h - ((y - ymin) / (ymax - ymin)) * h;
  let g = '';
  for (let x = xmin; x <= xmax; x++) g += `<line x1="${sx(x)}" y1="0" x2="${sx(x)}" y2="${h}" class="gl"/>`;
  for (let y = ymin; y <= ymax; y++) g += `<line x1="0" y1="${sy(y)}" x2="${w}" y2="${sy(y)}" class="gl"/>`;
  g += `<line x1="0" y1="${sy(0)}" x2="${w}" y2="${sy(0)}" class="ax"/>`;
  g += `<line x1="${sx(0)}" y1="0" x2="${sx(0)}" y2="${h}" class="ax"/>`;
  if (labels) {
    for (let x = xmin; x <= xmax; x++) if (x !== 0 && x % every === 0) g += `<text x="${sx(x)}" y="${sy(0) + 11}" class="tk" text-anchor="middle">${x}</text>`;
    for (let y = ymin; y <= ymax; y++) if (y !== 0 && y % every === 0) g += `<text x="${sx(0) - 4}" y="${sy(y) + 3}" class="tk" text-anchor="end">${y}</text>`;
  }
  let c = '';
  if (aos !== null) c += `<line x1="${sx(aos)}" y1="0" x2="${sx(aos)}" y2="${h}" stroke="#b71c1c" stroke-width="2.4" stroke-dasharray="6 4"/>`;
  for (const cv of curves) {
    let d = '';
    let pen = false;
    for (let i = 0; i <= 600; i++) {
      const x = xmin + ((xmax - xmin) * i) / 600;
      const y = cv.f(x);
      if (y > ymax + 0.3 || y < ymin - 0.3 || !isFinite(y)) { pen = false; continue; }
      d += `${pen ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(y).toFixed(1)} `;
      pen = true;
    }
    c += `<path d="${d}" fill="none" stroke="${cv.color || color}" stroke-width="3.4"/>`;
  }
  for (const [x, y] of pts) c += `<circle cx="${sx(x)}" cy="${sy(y)}" r="4.4" fill="${color}"/>`;
  for (const [x, y] of sols) c += `<circle cx="${sx(x)}" cy="${sy(y)}" r="7.5" fill="none" stroke="#b71c1c" stroke-width="3"/>`;
  return `<svg class="graph" width="${w}" height="${h}" viewBox="-2 -2 ${w + 4} ${h + 4}">${g}<g class="${keyOnly ? 'keyonly' : ''}">${c}</g></svg>`;
}

// x/y table; ys may be hidden (answers)
function table(xs, ys, { hide = false, notes = null } = {}) {
  const rows = xs.map((x, i) => `<tr><td>${x}</td><td>${hide ? ans(ys[i]) : ys[i]}</td>${notes ? `<td class="nt">${notes[i] ?? ''}</td>` : ''}</tr>`).join('');
  return `<table class="xy"><tr><th>x</th><th>y</th>${notes ? '<th class="nt"></th>' : ''}</tr>${rows}</table>`;
}

// ---------- Unit 8 helpers ----------
const fill = (a, w = 150) => `<span class="ln" style="min-width:${w}px">${ans(a)}</span>`;
const sq = '<sup>2</sup>';
const vx = (h, k) => `(${h}, ${k})`;
const LR = ['Left', 'Right'];
// the eight features of a parabola, as fill-ins (answers show in the key)
function features({ v, aos, mm, inc, dec, refl, hs, vsh }, show = false) {
  const f = (a, w) => (show ? `<b>${a}</b>` : fill(a, w));
  const c = (opts, ok) => (show ? `<b>${ok}</b>` : choices(opts, ok));
  return `<div class="feat">
    <span>Vertex:</span><span>${f(v, 90)}</span>
    <span>Axis of symmetry:</span><span>${f(aos, 90)}</span>
    <span>Min or max?</span><span>${c(['Min', 'Max'], mm)}</span>
    <span>Increasing:</span><span>${c(LR, inc)} <span class="small">of the vertex</span></span>
    <span>Decreasing:</span><span>${c(LR, dec)} <span class="small">of the vertex</span></span>
    <span>Reflection?</span><span>${c(['Yes', 'No'], refl)}</span>
    <span>Horizontal shift:</span><span>${f(hs, 110)}</span>
    <span>Vertical shift:</span><span>${f(vsh, 110)}</span>
  </div>`;
}
const featChk = (F) => `vertex ${F.v}, ${F.aos}, ${F.mm.toLowerCase()}, inc. ${F.inc.toLowerCase()}, dec. ${F.dec.toLowerCase()}, reflection ${F.refl.toLowerCase()}, ${F.hs}, ${F.vsh}`;
// a graph problem: question + features on the left, graph on the right
function gProb(num, q, F, g, { w = '' } = {}) {
  chk(num, featChk(F));
  return `<div class="prob gp"><div><div class="pq"><b>${num}.</b> ${q}</div>${w ? `<div class="work keyonly">${w}</div>` : ''}${features(F)}</div><div class="gcell">${g}</div></div>`;
}
// vertex-form reading problem: a, vertex, opens up/down
function vfProb(num, eq, a, v, opens) {
  chk(num, `a = ${a}, vertex ${v}, opens ${opens.toLowerCase()}`);
  return `<div class="prob vfp"><div class="pq"><b>${num}.</b> ${eq}</div>
    <div class="vfrows"><span>a =</span><span>${fill(a, 60)}</span><span>Vertex:</span><span>${fill(v, 90)}</span><span>Opens:</span><span>${choices(['Up', 'Down'], opens)}</span></div></div>`;
}
// system problem: two equations, a grid, solutions
function sysProb(num, e1, e2, sol, g, { w = '' } = {}) {
  chk(num, sol);
  return `<div class="prob gp"><div><div class="pq"><b>${num}.</b> <span class="sys">${e1}<br>${e2}</span></div>${w ? `<div class="work keyonly">${w}</div>` : ''}
    <div class="solrow">Solution(s):<br>${fill(sol, 200)}</div></div><div class="gcell">${g}</div></div>`;
}
// identify-the-solutions problem (graph given)
function idProb(num, g, sol, count) {
  chk(num, `${sol}`);
  return `<div class="prob idp"><div class="pq"><b>${num}.</b></div><div class="gcell">${g}</div>
    <div class="idrow"><span># of solutions: ${fill(count, 40)}</span><span>Solution(s): ${fill(sol, 160)}</span></div></div>`;
}
// perfect squares pattern: over 1 up 1, over 2 up 4, over 3 up 9
const pattern = (sc = 1) => {
  // three separate L-shaped moves, each starting at a vertex dot
  const cols = ['#0b3d91', '#1b5e20', '#b71c1c'];
  let s = '';
  [[1, 1], [2, 4], [3, 9]].forEach(([o, u], i) => {
    const x0 = 8 + [0, 50, 118][i], y0 = 150, x1 = x0 + o * 18, y1 = y0 - u * 13, c = cols[i];
    s += `<circle cx="${x0}" cy="${y0}" r="4" fill="#1f3a5f"/>`;
    s += `<path d="M${x0},${y0} H${x1} V${y1}" fill="none" stroke="${c}" stroke-width="3"/><circle cx="${x1}" cy="${y1}" r="3.5" fill="${c}"/>`;
    s += `<text x="${(x0 + x1) / 2}" y="${y0 + 15}" font-size="11.5" text-anchor="middle" fill="${c}">over ${o}</text>`;
    s += `<text x="${x1 + 4}" y="${(y0 + y1) / 2 + 4}" font-size="11.5" fill="${c}">up ${u}</text>`;
  });
  return `<svg width="${215 * sc}" height="${172 * sc}" viewBox="0 0 215 172" font-family="Lexend, sans-serif">${s}</svg>`;
};
// summary: the pattern drawn from a vertex, steps on the right, mirrored dots on the left
const sumPattern = () => {
  const cols = ['#0b3d91', '#1b5e20', '#b71c1c'];
  const X = (x) => 80 + x * 22, Y = (y) => 112 - y * 11;
  let s = `<path d="M${X(-3.2)},${Y(10.24)} ${Array.from({ length: 65 }, (_, i) => { const x = -3.2 + i * 0.1; return `L${X(x).toFixed(1)},${Y(x * x).toFixed(1)}`; }).join(' ')}" fill="none" stroke="#999" stroke-width="1.6" stroke-dasharray="4 3"/>`;
  let g = '';
  for (let x = -3; x <= 3; x++) g += `<line x1="${X(x)}" y1="${Y(10)}" x2="${X(x)}" y2="${Y(0)}" stroke="#bbb" stroke-width="1"/>`;
  for (let y = 0; y <= 10; y++) g += `<line x1="${X(-3.4)}" y1="${Y(y)}" x2="${X(3.4)}" y2="${Y(y)}" stroke="#bbb" stroke-width="1"/>`;
  s = g + s;
  [[3, 9], [2, 4], [1, 1]].forEach(([o, u]) => {
    const c = cols[o - 1];
    s += `<path d="M${X(0)},${Y(0)} H${X(o)} V${Y(u)}" fill="none" stroke="${c}" stroke-width="3"/>`;
    s += `<circle cx="${X(o)}" cy="${Y(u)}" r="4" fill="${c}"/><circle cx="${X(-o)}" cy="${Y(u)}" r="4" fill="${c}"/>`;
  });
  s += `<circle cx="${X(0)}" cy="${Y(0)}" r="5" fill="#000"/><text x="${X(0)}" y="${Y(0) + 15}" font-size="11" text-anchor="middle">vertex</text>`;
  return `<svg width="160" height="132" viewBox="0 0 160 132" font-family="Lexend, sans-serif" style="flex:none">${s}</svg>`;
};
// little up / down parabolas with inc/dec labels
const updown = () => `<svg width="440" height="104" viewBox="0 0 440 104" font-family="Lexend, sans-serif" font-size="12.5">
  <path d="M70,8 Q110,136 150,8" fill="none" stroke="#0b3d91" stroke-width="3.2"/><circle cx="110" cy="72" r="4" fill="#1f3a5f"/>
  <text x="118" y="88">min</text><text x="62" y="56" text-anchor="end" fill="#c62828">Dec. ↘</text><text x="158" y="56" fill="#2e7d32">↗ Inc.</text>
  <path d="M290,96 Q330,-32 370,96" fill="none" stroke="#b71c1c" stroke-width="3.2"/><circle cx="330" cy="32" r="4" fill="#1f3a5f"/>
  <text x="338" y="24">max</text><text x="282" y="60" text-anchor="end" fill="#2e7d32">Inc. ↗</text><text x="378" y="60" fill="#c62828">↘ Dec.</text></svg>`;

// ---------- pages ----------
// mascot: announces each quiz and test
const MASCOT = `data:image/png;base64,${fs.readFileSync(path.join(__dirname, '..', 'mascot.png')).toString('base64')}`;
const quiz = (code, name, kind = 'Quiz') => `<div class="quiz"><img src="${MASCOT}" alt=""><div class="bub"><div class="bt">${kind} time!</div><div class="bn">${code} &nbsp;${name}</div><div>Stop here. Ask your teacher for the ${kind.toLowerCase()}.</div><div class="by">– Larry the Linear Lemur</div></div></div>`;

const pages = [];

// Cover
pages.push(`
<div class="topline"><span>Foundations Alg 1 Sem 2</span><span>Name: ______________________ &nbsp; Period: ____</span></div>
<div class="cover">
  <div class="unit">Unit 8</div>
  <div class="utitle">Graphing Quadratics</div>
</div>
<div class="two">
  <div>
    <h3>What's in this unit</h3>
    <table class="toc">
      <tr><td>8.1</td><td>Graphing in Vertex Form</td><td>p. 2</td></tr>
      <tr><td>8.2</td><td>Systems of Equations with Quadratics</td><td>p. 8</td></tr>
      <tr><td>★</td><td>Unit 8 Summary</td><td>p. 13</td></tr>
      <tr class="dim"><td>8.3</td><td>Review for Unit 8 Quiz</td><td></td></tr>
      <tr class="star"><td>8.4</td><td>Checkpoint &amp; Unit 8 Quiz</td><td></td></tr>
    </table>
  </div>
  <div>
    <h3>Is my answer done?</h3>
    <ul class="check">
      <li>Vertex written as a <b>point (h, k)</b></li>
      <li><b>h</b> uses the <b>opposite</b> sign</li>
      <li>Axis of symmetry written as <b>x = h</b></li>
      <li>Plotted <b>5 points</b> before drawing</li>
      <li>Solutions written as <b>points (x, y)</b></li>
    </ul>
    <div class="quiz mini"><img src="${MASCOT}" alt=""><div class="bub"><b>I'm Larry the Linear Lemur!</b><br>See me? It's quiz time!</div></div>
  </div>
</div>
<h3 class="cs">Unit 8 Cheat Sheet</h3>
<div class="cards">
  <div class="card"><div class="cn">Vertex form</div><div class="cw">The vertex is<br><b>(h, k)</b></div><div class="cm">y = a(x − h)${sq} + k</div></div>
  <div class="card"><div class="cn">a</div><div class="cw"><b>+</b> opens up (min)<br><b>−</b> opens down (max)</div><div class="cm">y = −x${sq}<br>opens down</div></div>
  <div class="card"><div class="cn">h &amp; k</div><div class="cw">h: <b>opposite</b> sign<br>k: <b>same</b> sign</div><div class="cm">(x − 3)${sq} + 2<br>vertex (3, 2)</div></div>
  <div class="card"><div class="cn">Axis</div><div class="cw">Dashed line<br>through the vertex</div><div class="cm">x = h</div></div>
  <div class="card"><div class="cn">Systems</div><div class="cw">Solutions = where<br>the graphs <b>cross</b></div><div class="cm">(x, y)</div></div>
</div>
`);

// 8.1 A: parent function
const sqT = [-2, -1, 0, 1, 2];
pages.push(`
${header('8.1', 'The Parent Function: y = x' + sq)}
${rule('A quadratic makes a U-shaped graph called a <b>parabola</b>.', '',
  `<div class="why">The <b>vertex</b> is the point where the parabola turns around. &nbsp; New function? Make a table, plot the points, connect them.</div>`)}
${watch(`
  <div class="prob-title">y = x${sq}</div>
  <div class="wgrid2">
    <div>
      ${step(1, 'Pick x from −2 to 2', 'x = −2, −1, 0, 1, 2')}
      ${step(2, 'Square each x', '(−2)' + sq + ' = 4, &nbsp;(−1)' + sq + ' = 1')}
      ${step(3, 'Plot the points, draw a smooth U', 'vertex (0, 0), opens up')}
      <div class="center" style="margin-top:8px">${table(sqT, [4, 1, 0, 1, 4])}</div>
    </div>
    ${graph({ xmin: -5, xmax: 5, ymin: -5, ymax: 5, w: 210, h: 210, every: 1, curves: [{ f: (x) => x * x }], pts: sqT.map((x) => [x, x * x]) })}
  </div>
`)}
<div class="note"><b>Careful:</b> −x${sq} means −1 · x${sq}. Square first, <b>then</b> make it negative: &nbsp; −(−2)${sq} = −(4) = −4</div>
${turn(`
  ${(() => { chk(1, 'y: −4, −1, 0, −1, −4 · vertex (0, 0) · opens down'); return ''; })()}
  <div class="prob gp"><div>
    <div class="pq"><b>1.</b> y = −x${sq} &nbsp;<span class="small">Fill in the table, then plot and draw.</span></div>
    <div class="row-ans" style="justify-content:flex-start;gap:24px;align-items:center">${table(sqT, [-4, -1, 0, -1, -4], { hide: true, notes: sqT.map((x) => `−(${x})${sq}`) })}</div>
    <div class="vfrows" style="margin-top:10px"><span>Vertex:</span><span>${fill('(0, 0)', 90)}</span><span>Opens:</span><span>${choices(['Up', 'Down'], 'Down')}</span></div>
  </div><div class="gcell">${graph({ xmin: -5, xmax: 5, ymin: -5, ymax: 5, w: 230, h: 230, every: 1, curves: [{ f: (x) => -x * x }], pts: sqT.map((x) => [x, -x * x]), keyOnly: true })}</div></div>
`, 1)}
`);

// 8.1 B: vertex form
pages.push(`
${header('8.1', 'Vertex Form')}
${rule('y = a(x − h)' + sq + ' + k', '', `<div class="why">Vertex form shows you the <b>vertex (h, k)</b>, the turning point, right away.</div>`)}
<div class="three">
  <div class="cmp lin"><div class="ch1">a</div><div class="small"><b>+</b> &rarr; opens <b>up</b> (smiley). Vertex is a <b>minimum</b>.<br><b>−</b> &rarr; opens <b>down</b> (frowny). Vertex is a <b>maximum</b>.<br>No number in front? a = 1</div></div>
  <div class="cmp exp"><div class="ch1">h &nbsp;<span class="small">(left / right)</span></div><div class="small">Use the <b>opposite</b> sign!<br>(x − 3) &rarr; h = 3<br>(x + 5) &rarr; h = −5 &nbsp;·&nbsp; just x &rarr; h = 0</div></div>
  <div class="cmp dec"><div class="ch1">k &nbsp;<span class="small">(up / down)</span></div><div class="small">Use the <b>same</b> sign.<br>+ 2 &rarr; k = 2 &nbsp;·&nbsp; − 8 &rarr; k = −8<br>Nothing added? k = 0</div></div>
</div>
${watch(`
  <div class="prob-title">y = (x − 3)${sq} + 2</div>
  ${step(1, 'a? Nothing in front', 'a = 1, positive, so it opens <b>up</b>')}
  ${step(2, 'h? (x − 3): opposite sign', 'h = 3')}
  ${step(3, 'k? + 2: same sign', 'k = 2')}
  ${result('vertex (3, 2), opens up')}
`)}
${turn(`
  ${vfProb(1, 'y = −(x + 5)' + sq, '−1', '(−5, 0)', 'Down')}
  ${vfProb(2, 'y = x' + sq + ' − 8', '1', '(0, −8)', 'Up')}
  ${vfProb(3, 'y = 2(x − 1)' + sq + ' − 6', '2', '(1, −6)', 'Up')}
  ${vfProb(4, 'y = −(x − 4)' + sq + ' + 3', '−1', '(4, 3)', 'Down')}
  ${vfProb(5, 'y = (x + 2)' + sq + ' + 7', '1', '(−2, 7)', 'Up')}
  ${vfProb(6, 'y = −3(x + 6)' + sq + ' − 1', '−3', '(−6, −1)', 'Down')}
`)}
`);

// 8.1 C: reading a parabola
const W1 = { v: '(−2, 4)', aos: 'x = −2', mm: 'Max', inc: 'Left', dec: 'Right', refl: 'Yes', hs: 'left 2', vsh: 'up 4' };
pages.push(`
${header('8.1', 'Reading a Parabola')}
<table class="vocab">
  <tr><td>Vertex</td><td>The turning point, <b>(h, k)</b></td></tr>
  <tr><td>Axis of symmetry</td><td>The dashed vertical line through the vertex. It splits the parabola into two matching halves. Always <b>x = h</b>.</td></tr>
  <tr><td>Min or max</td><td>Opens <b>up</b> &rarr; the vertex is a <b>minimum</b>. Opens <b>down</b> &rarr; the vertex is a <b>maximum</b>.</td></tr>
  <tr><td>Increasing / decreasing</td><td>Read the graph <b>left to right</b>. Going up = increasing. Going down = decreasing. Answer with <b>left</b> or <b>right</b> of the vertex.</td></tr>
  <tr><td>Reflection</td><td><b>a is negative</b> &rarr; the parabola was flipped, so it opens down.</td></tr>
  <tr><td>Shifts</td><td>How did y = x${sq} move from (0, 0) to the vertex? <b>h</b>: left or right. <b>k</b>: up or down.</td></tr>
</table>
<div class="center" style="margin:6px 0 2px">${updown()}</div>
${watch(`
  <div class="wgrid2">
    <div>
      <div class="prob-title">Read this graph.</div>
      ${step(1, 'Turning point', 'vertex (−2, 4)')}
      ${step(2, 'Line through the vertex', 'axis of symmetry x = −2')}
      ${step(3, 'Opens down', 'max · reflection: yes')}
      ${step(4, 'Left to right', 'increasing left, decreasing right of the vertex')}
      ${step(5, '(0, 0) &rarr; (−2, 4)', 'left 2, up 4')}
    </div>
    ${graph({ xmin: -6, xmax: 4, ymin: -5, ymax: 5, w: 230, h: 230, every: 1, aos: -2, curves: [{ f: (x) => -((x + 2) ** 2) + 4 }], pts: [[-2, 4]] })}
  </div>
`)}
`);

// 8.1 D: your turn, reading
const Y1 = { v: '(1, −3)', aos: 'x = 1', mm: 'Min', inc: 'Right', dec: 'Left', refl: 'No', hs: 'right 1', vsh: 'down 3' };
const Y2 = { v: '(3, 2)', aos: 'x = 3', mm: 'Max', inc: 'Left', dec: 'Right', refl: 'Yes', hs: 'right 3', vsh: 'up 2' };
pages.push(`
${header('8.1', 'Reading a Parabola: Practice')}
${turn(`
  ${gProb(1, 'Read this graph.', Y1, graph({ xmin: -4, xmax: 6, ymin: -5, ymax: 5, w: 250, h: 250, every: 1, curves: [{ f: (x) => (x - 1) ** 2 - 3 }] }))}
  ${gProb(2, 'Read this graph.', Y2, graph({ xmin: -2, xmax: 8, ymin: -5, ymax: 5, w: 250, h: 250, every: 1, curves: [{ f: (x) => -((x - 3) ** 2) + 2 }] }))}
`, 1)}
<div class="note center">Tip: draw in the axis of symmetry as a dashed line first. The vertex sits right on it.</div>
`);

// 8.1 E: graphing in vertex form
const WG = { v: '(3, −5)', aos: 'x = 3', mm: 'Min', inc: 'Right', dec: 'Left', refl: 'No', hs: 'right 3', vsh: 'down 5' };
pages.push(`
${header('8.1', 'Graphing in Vertex Form')}
<div class="wgrid2" style="align-items:center">
  <ol class="steps5">
    <li>Find and plot the <b>vertex (h, k)</b>.</li>
    <li>Draw the <b>axis of symmetry</b> as a dashed line, x = h.</li>
    <li>Look at <b>a</b>: opens up or down?</li>
    <li>Use the <b>perfect squares pattern</b> to plot more points: from the vertex, go over 1, up 1; over 2, up 4; over 3, up 9. Do both sides. (a negative? Go <b>down</b>.)</li>
    <li>Plot at least <b>5 points</b>, then draw the parabola.</li>
  </ol>
  <div class="patbox"><div class="small"><b>Perfect squares pattern</b></div>${pattern()}</div>
</div>
${watch(`
  <div class="prob-title">y = (x − 3)${sq} − 5</div>
  <div class="wgrid2">
    <div>
      ${step(1, 'Vertex: h opposite, k same', '(3, −5)')}
      ${step(2, 'Axis of symmetry', 'x = 3')}
      ${step(3, 'a = 1, positive', 'opens up, so a min')}
      ${step(4, 'Over 1 up 1, over 2 up 4', '(2, −4) (4, −4) (1, −1) (5, −1)')}
      ${step(5, 'Plot 5 points, draw the U', 'increasing right, decreasing left of the vertex')}
      ${result('vertex (3, −5), min, right 3, down 5')}
    </div>
    ${graph({ w: 250, h: 250, aos: 3, curves: [{ f: (x) => (x - 3) ** 2 - 5 }], pts: [[1, -1], [2, -4], [3, -5], [4, -4], [5, -1]] })}
  </div>
`)}
`);

// 8.1 F: your turn, graphing
const G1 = { v: '(−4, 1)', aos: 'x = −4', mm: 'Max', inc: 'Left', dec: 'Right', refl: 'Yes', hs: 'left 4', vsh: 'up 1' };
const G2 = { v: '(−2, −3)', aos: 'x = −2', mm: 'Min', inc: 'Right', dec: 'Left', refl: 'No', hs: 'left 2', vsh: 'down 3' };
pages.push(`
${header('8.1', 'Graphing in Vertex Form: Practice')}
${turn(`
  ${gProb(1, 'y = −(x + 4)' + sq + ' + 1', G1, graph({ w: 250, h: 250, aos: -4, curves: [{ f: (x) => -((x + 4) ** 2) + 1 }], pts: [[-6, -3], [-5, 0], [-4, 1], [-3, 0], [-2, -3]], keyOnly: true }),
    { w: 'a = −1: over 1 <b>down</b> 1, over 2 <b>down</b> 4' })}
  ${gProb(2, 'y = (x + 2)' + sq + ' − 3', G2, graph({ w: 250, h: 250, aos: -2, curves: [{ f: (x) => (x + 2) ** 2 - 3 }], pts: [[-4, 1], [-3, -2], [-2, -3], [-1, -2], [0, 1]], keyOnly: true }),
    { w: 'a = 1: over 1 up 1, over 2 up 4' })}
`, 1)}
`);

// 8.2 A: systems review + identifying solutions
const sm = (o) => graph({ xmin: -5, xmax: 5, ymin: -5, ymax: 5, w: 250, h: 250, every: 1, ...o });
pages.push(`
${header('8.2', 'Systems of Equations with Quadratics')}
<table class="vocab">
    <tr><td>Slope-intercept</td><td>y = mx + b &nbsp;<span class="small">m = slope = rise/run, b = y-intercept (0, b)</span></td></tr>
    <tr><td>HOY</td><td>y = # &nbsp;<span class="small">Horizontal line, slope 0</span></td></tr>
    <tr><td>VUX</td><td>x = # &nbsp;<span class="small">Vertical line, undefined slope</span></td></tr>
    <tr><td>Quadratic</td><td>y = a(x − h)${sq} + k &nbsp;<span class="small">parabola, vertex (h, k)</span></td></tr>
</table>
<div class="mxb">
  <div>
    <div class="mini-h">Quick reminder: graphing y = mx + b</div>
    <div class="mxbsteps">
      <div><span class="on">1</span>Plot <b>b</b> on the y-axis. That is your start point (0, b).</div>
      <div><span class="on">2</span>Use the slope <b>m = rise/run</b>: rise (up if +, down if −), then run right.</div>
      <div><span class="on">3</span>Repeat to get another point. Draw the line with a ruler.</div>
    </div>
    <div class="small">Example: y = 2x − 1 &rarr; start at (0, −1), up 2, right 1.</div>
  </div>
  ${graph({ xmin: -4, xmax: 4, ymin: -4, ymax: 4, w: 130, h: 130, every: 2, curves: [{ f: (x) => 2 * x - 1, color: '#1b5e20' }], pts: [[0, -1], [1, 1], [2, 3]] })}
</div>
${rule('A <b>solution</b> is a point (x, y) on <u>both</u> graphs.', '', `<div class="why">Look for where the graphs <b>cross</b> (intersect). There can be 0, 1, or 2 solutions.</div>`)}
${watch(`
  <div class="wgrid2">
    <div>
      <div class="prob-title">y = x${sq} − 5 &nbsp;and&nbsp; y = x − 3</div>
      ${step(1, 'Graph the line', 'b = −3, slope 1: up 1, right 1')}
      ${step(2, 'Find where they cross', '2 crossing points')}
      ${step(3, 'Read each point', '(−1, −4) and (2, −1)')}
      ${result('2 solutions: (−1, −4), (2, −1)')}
    </div>
    ${graph({ xmin: -5, xmax: 5, ymin: -7, ymax: 5, w: 210, h: 230, every: 1, curves: [{ f: (x) => x * x - 5 }, { f: (x) => x - 3, color: '#1b5e20' }], pts: [[0, -3], [1, -2]], sols: [[-1, -4], [2, -1]] })}
  </div>
`)}
`);

pages.push(`
${header('8.2', 'Finding Solutions on a Graph')}
<div class="note center">Find every point where the two graphs cross. Write each one as (x, y).</div>
${turn(`
  ${idProb(1, sm({ curves: [{ f: (x) => (x - 1) ** 2 + 2 }, { f: () => 2, color: '#1b5e20' }] }), '(1, 2)', '1')}
  ${idProb(2, sm({ curves: [{ f: (x) => -x * x + 3 }, { f: (x) => x + 1, color: '#1b5e20' }] }), '(−2, −1), (1, 2)', '2')}
  ${idProb(3, sm({ xmin: -2, xmax: 6, curves: [{ f: (x) => x * x - 6 * x + 5 }, { f: (x) => -x + 1, color: '#1b5e20' }] }), '(1, 0), (4, −3)', '2')}
  ${idProb(4, sm({ curves: [{ f: (x) => x * x + 2 }, { f: () => -2, color: '#1b5e20' }] }), 'no solution', '0')}
`, 4)}
`);

// 8.2 B: graphing systems
pages.push(`
${header('8.2', 'Graphing Systems with Mixed Equations')}
<ol class="steps5">
  <li><b>Identify</b> each equation: slope-intercept, HOY / VUX, or quadratic.</li>
  <li><b>Graph the first</b> equation. &nbsp;<span class="small">Lines: start at b, then rise over run. Use a ruler!</span></li>
  <li><b>Graph the second</b> on the same grid. &nbsp;<span class="small">Parabolas: vertex, then the pattern.</span></li>
  <li><b>List the solutions</b>: the points where they cross. No crossing = <b>no solution</b>. Same graph = <b>infinitely many</b>.</li>
</ol>
${watch(`
  <div class="prob-title">A. &nbsp;y = 2x + 1 &nbsp;and&nbsp; y = x${sq} − 7</div>
  <div class="wgrid2">
    <div>
      ${step(1, 'Line: m = 2, b = 1', 'start at (0, 1), up 2, right 1')}
      ${step(2, 'Parabola: a = 1', 'vertex (0, −7), opens up')}
      ${step(3, 'Pattern from the vertex', '(±1, −6) (±2, −3) (±3, 2) (±4, 9)')}
      ${step(4, 'Where do they cross?', 'circle the points')}
      ${result('(−2, −3) and (4, 9)')}
    </div>
    ${graph({ w: 260, h: 260, curves: [{ f: (x) => x * x - 7 }, { f: (x) => 2 * x + 1, color: '#1b5e20' }], pts: [[0, -7], [-1, -6], [1, -6], [-2, -3], [2, -3], [-3, 2], [3, 2]], sols: [[-2, -3], [4, 9]] })}
  </div>
`)}
`);

// 8.2 C: second example + your turn
pages.push(`
${header('8.2', 'Graphing Systems: Practice')}
${watch(`
  <div class="wgrid2">
    <div>
      <div class="prob-title">B. &nbsp;y = (x − 1)${sq} − 4 &nbsp;and&nbsp; y = −3</div>
      ${step(1, 'Parabola', 'vertex (1, −4), a = 1, opens up')}
      ${step(2, 'y = −3 is a HOY', 'horizontal line through −3')}
      ${result('(0, −3) and (2, −3)')}
    </div>
    ${graph({ w: 220, h: 220, aos: null, curves: [{ f: (x) => (x - 1) ** 2 - 4 }, { f: () => -3, color: '#1b5e20' }], pts: [[1, -4], [-1, 0], [3, 0]], sols: [[0, -3], [2, -3]] })}
  </div>
`)}
${turn(`
  ${sysProb(1, 'y = −(x − 1)' + sq + ' + 7', 'y = −x + 2', '(−1, 3), (4, −2)',
    graph({ w: 250, h: 250, curves: [{ f: (x) => -((x - 1) ** 2) + 7 }, { f: (x) => -x + 2, color: '#1b5e20' }], sols: [[-1, 3], [4, -2]], keyOnly: true }),
    { w: 'Parabola: vertex (1, 7), opens down<br>Line: b = 2, slope −1 (down 1, right 1)' })}
`, 1)}
`);

// 8.2 D: more practice
pages.push(`
${header('8.2', 'Graphing Systems: More Practice')}
${turn(`
  ${sysProb(2, 'y = x' + sq + ' − 4', 'y = x + 2', '(−2, 0), (3, 5)',
    graph({ w: 250, h: 250, curves: [{ f: (x) => x * x - 4 }, { f: (x) => x + 2, color: '#1b5e20' }], sols: [[-2, 0], [3, 5]], keyOnly: true }),
    { w: 'Parabola: vertex (0, −4), opens up<br>Line: b = 2, slope 1' })}
  ${sysProb(3, 'y = −x' + sq + ' + 5', 'y = 1', '(−2, 1), (2, 1)',
    graph({ w: 250, h: 250, curves: [{ f: (x) => -x * x + 5 }, { f: () => 1, color: '#1b5e20' }], sols: [[-2, 1], [2, 1]], keyOnly: true }),
    { w: 'Parabola: vertex (0, 5), opens down<br>y = 1: HOY, horizontal line' })}
`, 1)}
`);

// Summary
pages.push(`
${header('8', 'Unit 8 Summary')}
<div class="sumgrid">
  <div class="sbox">
    <div class="sh">Vertex form</div>
    <p class="sbig">y = a(x − h)${sq} + k</p>
    <p><b>Vertex</b> = (h, k). &nbsp;h: <b>opposite</b> sign. k: <b>same</b> sign.</p>
    <p class="small">y = −(x + 4)${sq} + 1 &rarr; vertex (−4, 1)</p>
  </div>
  <div class="sbox">
    <div class="sh">The a value</div>
    <p><b>a +</b> &rarr; opens up &rarr; vertex is a <b>min</b></p>
    <p><b>a −</b> &rarr; opens down &rarr; vertex is a <b>max</b> (reflected)</p>
    <p class="small">Parent function y = x${sq}: vertex (0, 0), opens up</p>
  </div>
  <div class="sbox">
    <div class="sh">Reading a parabola</div>
    <p><b>Axis of symmetry:</b> x = h (dashed line)</p>
    <p><b>Increasing / decreasing:</b> read left to right; answer left or right of the vertex</p>
    <p><b>Shifts:</b> h moves left/right, k moves up/down</p>
  </div>
  <div class="sbox">
    <div class="sh">Graphing</div>
    <p>Vertex &rarr; axis &rarr; up or down &rarr; pattern</p>
    <div class="sumpat">${sumPattern()}<div><p><b style="color:#0b3d91">Over 1, up 1</b><br><b style="color:#1b5e20">Over 2, up 4</b><br><b style="color:#b71c1c">Over 3, up 9</b></p><p class="small">From the vertex, both sides. (a negative? Go down.) Then draw a smooth U.</p></div></div>
  </div>
  <div class="sbox full">
    <div class="sh">Systems with quadratics</div>
    <div class="flow">
      <div><span class="on">1</span><b>Identify</b> each equation<br><span class="small">line, HOY / VUX, or parabola</span></div>
      <div class="arr">&rarr;</div>
      <div><span class="on">2</span><b>Graph both</b> on one grid<br><span class="small">use a ruler for lines</span></div>
      <div class="arr">&rarr;</div>
      <div><span class="on">3</span><b>Solutions</b> = where they cross<br><span class="small">write them as (x, y)</span></div>
    </div>
    <p class="small center" style="margin-top:8px">0, 1, or 2 crossing points. No crossing = no solution.</p>
  </div>
</div>
${quiz('8.4', 'Unit 8 Quiz')}
`);


// ---------- styles ----------
const css = `
.mxb { display: flex; gap: 14px; align-items: center; border: 1.5px solid #1b5e20; background: #f1f8f1; border-radius: 10px; padding: 8px 12px; margin: 10px 0; }
.mxb > div:first-child { flex: 1; }
.mxbsteps { display: grid; gap: 3px; font-size: 14px; margin-bottom: 4px; }
.sumpat { display: flex; gap: 8px; align-items: center; }
.sumpat p { margin: 2px 0; }

@import url('https://fonts.googleapis.com/css2?family=Lexend:wght@300;400;600;700&family=Patrick+Hand&display=swap');
@page { size: Letter; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: 'Lexend', sans-serif; color: #1d1d1f; font-size: 15.5px; line-height: 1.35; }
.page { width: 8.5in; height: 11in; padding: 0.45in 0.55in 0.5in; position: relative; page-break-after: always; overflow: hidden; }
.foot { position: absolute; bottom: 0.25in; left: 0.55in; right: 0.55in; display: flex; justify-content: space-between; font-size: 11.5px; color: #888; align-items: flex-end; }
.foot span:last-child { font-size: 20px; line-height: 1; font-weight: 800; color: #1f3a5f; }
sup { font-size: 0.68em; line-height: 0; }
s { text-decoration-thickness: 1.5px; text-decoration-color: #c62828; }

.hdr { display: flex; align-items: center; gap: 12px; border-bottom: 3px solid #1f3a5f; padding-bottom: 6px; margin-bottom: 12px; }
.hdr .code { background: #1f3a5f; color: #fff; font-weight: 700; padding: 3px 10px; border-radius: 6px; font-size: 18.4px; }
.hdr .ttl { font-size: 25.3px; font-weight: 700; color: #1f3a5f; }

.rule { border: 2.5px solid #1f3a5f; background: #eef3f9; border-radius: 10px; padding: 9px 14px; margin: 10px 0; text-align: center; }
.rbig { font-size: 19.5px; font-weight: 600; }
.rf { font-size: 23.0px; margin-top: 4px; }
.why { font-size: 14.4px; color: #444; margin-top: 5px; }
.rule u { text-decoration-thickness: 2px; }

.watch, .turn { position: relative; border-radius: 10px; padding: 16px 14px 8px; margin: 14px 0 8px; }
.watch { background: #f5f5f5; border: 1.5px solid #ccc; }
.turn { border: 2px dashed #1f3a5f; }
.tag { position: absolute; top: -11px; left: 12px; background: #1f3a5f; color: #fff; font-size: 13.2px; font-weight: 600; padding: 2px 10px; border-radius: 20px; letter-spacing: .5px; text-transform: uppercase; }
.watch .tag { background: #555; }
.prob-title { font-size: 21.8px; font-weight: 600; margin-bottom: 6px; }
.step { display: grid; grid-template-columns: 24px 250px 1fr; align-items: center; gap: 8px; padding: 4px 0; border-bottom: 1px dotted #ccc; }
.sn { width: 20px; height: 20px; border-radius: 50%; background: #1f3a5f; color: #fff; font-size: 12.6px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
.sl { font-size: 14.4px; color: #444; }
.sm { font-size: 18.4px; }
.hint { font-size: 13.2px; color: #777; }
.result { margin-top: 7px; font-size: 16.1px; text-align: right; }
.boxed { display: inline-block; border: 2.5px solid #1f3a5f; border-radius: 6px; padding: 2px 10px; font-size: 20.7px; font-weight: 600; background: #fff; }

.grid { display: grid; gap: 10px; }
.grid.c3 { grid-template-columns: 1fr 1fr 1fr; }
.grid.c2 { grid-template-columns: 1fr 1fr; }
.prob { border: 1px solid #ddd; border-radius: 8px; padding: 6px 9px; position: relative; display: flex; flex-direction: column; justify-content: space-between; }
.pq { font-size: 18.4px; }
.pa { text-align: right; }
.work { font-family: 'Patrick Hand', cursive; color: #1565c0; font-size: 18px; line-height: 1.25; margin-top: 4px; flex: 1; }
.student .turn:has(.chkans) { padding-bottom: 11px; }
.student .turn:has(.chkans.long) { padding-bottom: 28px; }
.chkans { position: absolute; bottom: -11px; right: 14px; max-width: 88%; background: #fff; border: 1.5px solid #1f3a5f; border-radius: 12px; padding: 2px 10px; font-size: 11.5px; color: #333; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0 14px; }
.chkans b:first-child { color: #1f3a5f; }
.chkans span { white-space: nowrap; }
.key .studentonly { display: none; }
.idp { align-items: center; gap: 6px; }
.idp .pq { align-self: flex-start; }

.ans { font-family: 'Patrick Hand', cursive; color: #1565c0; font-size: 24.1px; }
.pa .ans { border: 2px solid #1565c0; border-radius: 6px; padding: 0 8px; display: inline-block; }
.student .ans { visibility: hidden; }
.choices { display: inline-flex; gap: 6px; flex-wrap: wrap; justify-content: center; }
.ch { border: 1px solid #bbb; border-radius: 20px; padding: 1px 7px; font-size: 13.2px; }
.key .ch.ok { border: 2.5px solid #1565c0; color: #1565c0; font-weight: 600; }
.student .keyonly { display: none; }

.fr { display: inline-flex; flex-direction: column; vertical-align: middle; text-align: center; line-height: 1.15; margin: 0 2px; }
.fr > span:first-child { border-bottom: 1.5px solid currentColor; padding: 0 3px 1px; }
.fr > span:last-child { padding-top: 1px; }

.warn { background: #fff7e0; border-left: 5px solid #f2a900; padding: 8px 12px; border-radius: 6px; font-size: 14.9px; }
.vs { display: flex; justify-content: center; gap: 22px; font-size: 18.4px; margin-top: 4px; }
.vs .or { color: #888; }
.vs2 { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
.vs2 .step { grid-template-columns: 24px 150px 1fr; }
.mini { font-size: 14.4px; color: #444; margin-bottom: 6px; }
.mini-h { font-weight: 600; color: #1f3a5f; margin-bottom: 4px; }
.conv { font-size: 18.4px; margin-top: 4px; }
.note { font-size: 14.4px; background: #f0f0f0; border-radius: 6px; padding: 6px 10px; margin: 6px 0; }
.center { text-align: center; }
.small { font-size: 13.8px; color: #555; }
h3.sub { margin: 14px 0 0; font-size: 17.2px; color: #1f3a5f; }

.basics { display: flex; align-items: center; gap: 26px; margin: 4px 0 10px; }
.bigex { position: relative; font-size: 62.1px; font-weight: 600; padding: 18px 60px 4px 50px; }
.bigex .e { font-size: 34.5px; color: #1565c0; }
.bigex .lbl { position: absolute; font-size: 12.6px; font-weight: 600; text-transform: uppercase; letter-spacing: .5px; }
.bigex .lb { left: 0; bottom: 12px; color: #444; }
.bigex .le { right: 0; top: 6px; color: #1565c0; }
.bx .eq { font-size: 25.3px; }

.order { display: flex; align-items: center; justify-content: space-between; gap: 6px; background: #eef3f9; border: 2px solid #1f3a5f; border-radius: 10px; padding: 10px 14px; font-size: 14.9px; text-align: center; }
.order > div:not(.arr) { flex: 1; }
.order .arr { font-size: 25.3px; color: #1f3a5f; }
.on { display: inline-flex; width: 22px; height: 22px; border-radius: 50%; background: #1f3a5f; color: #fff; align-items: center; justify-content: center; font-weight: 700; margin-right: 4px; font-size: 13.8px; }

.compare { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 8px; }
.cmp { border-radius: 10px; padding: 10px 12px; text-align: center; border: 2px solid; }
.cmp.lin { border-color: #2e7d32; background: #f1f8f1; }
.cmp.exp { border-color: #1a73e8; background: #eef4fd; }
.cmp.dec { border-color: #c62828; background: #fdf1f1; }
.ch1 { font-weight: 700; letter-spacing: 1px; font-size: 17.2px; }
.cbig { font-size: 18.4px; margin: 4px 0 6px; }
.cmrow { display: flex; justify-content: center; align-items: center; gap: 14px; }
.cfoot { font-size: 14.9px; margin-top: 4px; font-weight: 600; }
.kw { font-size: 14.4px; color: #444; }
.vars { display: flex; justify-content: space-between; font-size: 14.4px; background: #f5f5f5; border-radius: 6px; padding: 6px 12px; }

table.xy { border-collapse: collapse; font-size: 16.1px; }
table.xy th, table.xy td { border: 1.5px solid #555; padding: 2px 10px; text-align: center; min-width: 34px; height: 26px; }
table.xy th { background: #e8e8e8; }
table.xy .nt { border: none; text-align: left; font-size: 14.4px; color: #1f3a5f; min-width: 30px; }
table.xy .nt .ans { font-size: 19.5px; }
table.xy th.nt { background: none; }

svg.graph .gl { stroke: #8f8f8f; stroke-width: 1; }
svg.graph .ax { stroke: #000; stroke-width: 2.2; }
svg.graph .tk { font-size: 10.3px; fill: #111; font-weight: 600; font-family: 'Lexend', sans-serif; }

.sn-rules { display: flex; justify-content: center; gap: 22px; font-size: 14.9px; margin-top: 6px; }
.steps3 { display: flex; justify-content: space-between; font-size: 14.9px; background: #f5f5f5; border-radius: 6px; padding: 6px 12px; }
.steps3 b { display: inline-flex; width: 20px; height: 20px; border-radius: 50%; background: #1f3a5f; color: #fff; align-items: center; justify-content: center; font-size: 12.6px; margin-right: 4px; }
.wgrid { display: grid; grid-template-columns: 1fr auto; gap: 16px; align-items: center; }
.pill { font-size: 13.8px; font-weight: 600; background: #e3f0e3; color: #2e7d32; border-radius: 20px; padding: 2px 8px; vertical-align: middle; }
.gdq { margin-top: 10px; font-size: 16.1px; }
.gdrow { display: grid; grid-template-columns: repeat(4, 1fr); text-align: center; gap: 8px; margin-top: 6px; font-size: 18.4px; }
.gdrow .choices { margin-top: 4px; }

.cmpq { display: flex; justify-content: space-around; font-size: 19.5px; margin: 22px 0 8px; }
.blank { display: inline-block; width: 44px; border-bottom: 1.5px solid #333; text-align: center; }

.ci { border: 1px solid #ddd; border-radius: 8px; padding: 6px 12px; margin-bottom: 8px; }
.cigrid { display: grid; grid-template-columns: 210px 1fr; gap: 14px; margin-top: 8px; font-size: 16.1px; }
.civars > div, .ciwork > div { margin-bottom: 7px; }
.ln { display: inline-block; min-width: 110px; border-bottom: 1.5px solid #333; text-align: center; }
.ln.wide { min-width: 250px; }
.ln .ans { font-size: 20.7px; }

.topline { display: flex; justify-content: space-between; font-weight: 600; font-size: 16.1px; }
.cover { text-align: center; margin: 40px 0 26px; }
.unit { font-size: 34.5px; color: #1f3a5f; font-weight: 600; letter-spacing: 2px; text-transform: uppercase; }
.utitle { font-size: 73.6px; font-weight: 700; color: #1f3a5f; line-height: 1.1; }
.two { display: grid; grid-template-columns: 1.4fr 1fr; gap: 24px; }
h3 { color: #1f3a5f; font-size: 18.4px; margin: 0 0 8px; }
table.toc { border-collapse: collapse; width: 100%; font-size: 14.9px; }
table.toc td { padding: 4px 6px; border-bottom: 1px solid #e3e3e3; }
table.toc td:first-child { font-weight: 700; color: #1f3a5f; width: 38px; }
table.toc td:last-child { color: #1f3a5f; font-weight: 700; font-size: 16.5px; text-align: right; white-space: nowrap; }
table.toc tr.dim td { color: #999; }
table.toc tr.star td { font-weight: 700; }
ul.check { list-style: none; padding: 0; margin: 0; font-size: 15.5px; }
ul.check li { padding: 6px 0 6px 28px; position: relative; border-bottom: 1px solid #eee; }
ul.check li:before { content: ''; position: absolute; left: 2px; top: 7px; width: 14px; height: 14px; border: 2px solid #1f3a5f; border-radius: 3px; }
h3.cs { margin-top: 30px; }
.cards { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
.card { border: 2px solid #1f3a5f; border-radius: 10px; padding: 8px 6px; text-align: center; display: flex; flex-direction: column; justify-content: space-between; min-height: 140px; }
.cn { font-weight: 700; color: #fff; background: #1f3a5f; border-radius: 6px; padding: 2px 0; font-size: 14.9px; }
.cw { font-size: 13.8px; margin: 8px 0; }
.cm { font-size: 19.5px; }

.sumgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.sbox { border: 2px solid #1f3a5f; border-radius: 10px; padding: 10px 14px; }
.sbox.full { grid-column: 1 / -1; }
.sbox .sh { font-weight: 700; color: #fff; background: #1f3a5f; display: inline-block; padding: 2px 12px; border-radius: 6px; margin-bottom: 8px; font-size: 16.1px; }
.sbox p { margin: 6px 0; font-size: 15.5px; }
.sbox .sbig { font-size: 20.7px; }
table.srules { width: 100%; border-collapse: collapse; font-size: 16.1px; }
table.srules td { padding: 7px 8px; border-bottom: 1px solid #e3e3e3; }
table.srules td:last-child { font-size: 19.5px; text-align: right; white-space: nowrap; }
.sorder { margin-top: 8px; font-size: 15.5px; background: #eef3f9; border-radius: 6px; padding: 6px 10px; }
.keybanner { position: absolute; top: 0.18in; right: 0.55in; color: #c62828; font-weight: 700; font-size: 12.6px; letter-spacing: 1px; }

/* ---- Unit 7 additions ---- */
.red { color: #c62828; }
.hl { color: #1565c0; }
table.mbox { border-collapse: collapse; font-size: 18.4px; }
table.mbox th { font-weight: 600; color: #1f3a5f; padding: 4px 10px; text-align: center; }
table.mbox th.corner { border: none; }
table.mbox td { border: 2px solid #333; min-width: 70px; height: 36px; text-align: center; padding: 2px 8px; background: #fff; }
table.mbox.sm td { min-width: 56px; height: 34px; font-size: 16px; }
table.mbox.sm .ans { font-size: 19px; }
table.mbox td.k1 { background: #fff1c4; }
table.mbox td.k2 { background: #d9ecff; }
span.k1 { background: #fff1c4; border-radius: 4px; padding: 0 2px; }
.wgrid2 { display: grid; grid-template-columns: 1fr auto; gap: 16px; align-items: center; }
.wgrid2 .step { grid-template-columns: 24px 200px 1fr; }
.vs2 .step { grid-template-columns: 24px 104px 1fr; }
.vs2 .sm { font-size: 16.5px; }
.sbox p { font-size: 16.5px; }
.vs3 { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; text-align: center; }
.vs3 .boxed { margin-top: 4px; }
.row-ans { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; margin-top: 4px; }

.polyex { text-align: center; margin: 4px 0 8px; }
.pbig { font-size: 34px; font-weight: 600; display: inline-flex; gap: 10px; }
.pbig .t { border-bottom: 3px solid #9bb3cf; padding: 0 4px; }
.pbig .lc { color: #1565c0; }
.pbig .dg { color: #1565c0; }
.pbig .const { color: #2e7d32; }
table.vocab { width: 100%; border-collapse: collapse; font-size: 15px; margin-bottom: 4px; }
table.vocab td { padding: 5px 8px; border-bottom: 1px solid #e3e3e3; }
table.vocab td:first-child { font-weight: 700; color: #1f3a5f; white-space: nowrap; }
table.vocab td:last-child { font-size: 16.5px; white-space: nowrap; }
.sfp { border: 1px solid #ddd; border-radius: 8px; padding: 6px 10px; margin-bottom: 8px; }
.sfrow { display: flex; gap: 22px; align-items: center; margin-top: 10px; font-size: 15.5px; flex-wrap: wrap; }
.cl { font-size: 15px; }
.cl > div { margin-top: 10px; }
.cl .ans { font-size: 19px; }

.nametabs { display: grid; grid-template-columns: 1.15fr 1fr; gap: 14px; align-items: start; }
table.ntab { border-collapse: collapse; width: 100%; font-size: 14.9px; }
table.ntab th { background: #1f3a5f; color: #fff; padding: 4px; font-size: 14px; letter-spacing: .5px; }
table.ntab td { border: 1px solid #ccc; padding: 3px 8px; }
table.ntab td:first-child { text-align: center; font-weight: 700; width: 36px; color: #1f3a5f; }
table.ntab td:last-child { white-space: nowrap; }

.split { display: flex; justify-content: space-around; text-align: center; font-size: 16.5px; }
.split.three > div { flex: 1; }
.graphnote { display: flex; align-items: center; gap: 14px; font-size: 14.9px; background: #f5f5f5; border-radius: 8px; padding: 6px 12px; margin: 6px 0; }
.notes2 { gap: 10px; }
.notes2 .note { margin: 0; }
.steps3.inrule { background: none; margin-top: 6px; justify-content: center; gap: 24px; }

.rectrow { display: flex; gap: 16px; align-items: center; margin-top: 16px; }
.rect { position: relative; width: 150px; height: 80px; background: #e8eef6; border: 2px solid #1f3a5f; margin: 0 84px 26px 0; flex: none; }
.rectrow .step { grid-template-columns: 24px 170px 1fr; }
.rect .rw { position: absolute; bottom: -24px; left: 0; right: 0; text-align: center; font-size: 15px; }
.rect .rh { position: absolute; left: 158px; top: 34px; font-size: 15px; white-space: nowrap; }
.pa-watch .pa2 { display: grid; grid-template-columns: 190px 1fr 1fr; gap: 12px; align-items: center; }
.pa-watch .pa2 > div + div + div { border-left: 1.5px dotted #bbb; padding-left: 12px; }
.pa-watch .step { grid-template-columns: 24px 1fr; }
.pa-watch .boxed { font-size: 18px; }
.pa-watch .result { text-align: left; }
.pa-turn { display: flex; align-items: flex-end; gap: 24px; margin-top: 8px; }
.pa-turn .pa { flex: 1; font-size: 15px; color: #555; text-align: left; }
.pa-turn .pa + .pa { flex: 1.5; }
.pa-watch .pq { white-space: nowrap; }
.rect.sm { width: 120px; height: 62px; margin: 0 70px 24px 0; }
.rect.sm .rh { left: 128px; top: 24px; }

.acsteps { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; background: #eef3f9; border: 2px solid #1f3a5f; border-radius: 10px; padding: 8px 10px; font-size: 14px; text-align: center; }
table.ftab { border-collapse: collapse; font-size: 15px; }
table.ftab th, table.ftab td { border: 1px solid #999; padding: 2px 10px; text-align: center; }
table.ftab th { background: #e8e8e8; }
table.ftab tr.win td { background: #fff1c4; font-weight: 700; }
.step .sn { flex: none; }
.flow { display: flex; align-items: center; gap: 6px; text-align: center; font-size: 15px; }
.flow > div:not(.arr) { flex: 1; }
.flow .arr { font-size: 24px; color: #1f3a5f; }

.methods { display: grid; grid-template-columns: 1.25fr 1fr; gap: 12px; margin-bottom: 6px; }
.meth { background: #fff; border: 1.5px solid #ccc; border-radius: 8px; padding: 6px 10px 8px; }
.mh { font-weight: 700; color: #1f3a5f; font-size: 16px; margin-bottom: 2px; }
.mrow { display: flex; align-items: center; gap: 10px; }
.mlist { font-size: 15.5px; line-height: 1.75; }
.mlist .sn { display: inline-flex; width: 18px; height: 18px; font-size: 11px; vertical-align: middle; margin-right: 4px; }
.mres { text-align: center; font-size: 17px; margin-top: 2px; }

.diffh { font-weight: 600; font-size: 17px; color: #1f3a5f; text-align: center; margin-top: 12px; }
.diff { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 10px; background: #fff7e0; border-left: 5px solid #f2a900; border-radius: 6px; padding: 6px 12px; margin: 4px 0 0; font-size: 16px; text-align: center; line-height: 1.45; }
.diff .ne { font-size: 34px; font-weight: 700; color: #c62828; }
.blu { color: #1a73e8; }

.exs { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.exbox { background: #fff; border: 1.5px solid #bbb; border-radius: 8px; padding: 6px 10px 8px; }
.exl { display: inline-block; background: #555; color: #fff; font-size: 12.5px; font-weight: 600; border-radius: 12px; padding: 1px 10px; margin-bottom: 4px; letter-spacing: .5px; text-transform: uppercase; }
.exa { text-align: center; font-weight: 700; font-size: 18px; margin-top: 6px; border-top: 1px dotted #bbb; padding-top: 4px; }
.exrow { display: flex; gap: 14px; align-items: center; justify-content: center; }
.signs { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; text-align: center; font-size: 15px; }
.signs > div { background: #f5f5f5; border-radius: 6px; padding: 5px; }
/* ---------- Unit 8 ---------- */
.wgrid2 .step { grid-template-columns: 24px 150px 1fr; }
.wgrid2 .sm { font-size: 16px; }
.grid.c1 { grid-template-columns: 1fr; }
.grid.c4 { grid-template-columns: 1fr 1fr; }
table.vocab td:last-child { white-space: normal; font-size: 14.4px; }
table.vocab.sm td { padding: 3px 6px; font-size: 13.5px; }
table.vocab.sm td:last-child { font-size: 14.4px; }
.three { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; margin-bottom: 4px; }
.three .cmp { text-align: left; padding: 7px 10px; }
.three .ch1 { font-size: 18px; font-weight: 700; text-align: center; margin-bottom: 2px; }
.steps5 { margin: 4px 0 6px; padding-left: 22px; font-size: 15.5px; line-height: 1.45; }
.patbox { border: 1.5px solid #bbb; border-radius: 8px; padding: 6px 8px; text-align: center; background: #fff; }
.feat { display: grid; grid-template-columns: auto 1fr; gap: 5px 10px; align-items: center; font-size: 15px; margin-top: 8px; }
.feat .ln { min-height: 24px; }
.feat .ans { font-size: 19px; }
.watch .feat { font-size: 14px; gap: 1px 10px; margin-top: 6px; }
.prob.gp { display: grid; grid-template-columns: 1fr auto; gap: 14px; align-items: start; padding: 10px 12px; }
.gcell { display: flex; justify-content: center; }
.vfp .vfrows, .vfrows { display: grid; grid-template-columns: auto 1fr; gap: 8px 8px; align-items: center; font-size: 15px; margin-top: 8px; }
.prob.vfp { min-height: 150px; justify-content: flex-start; }
.idp { display: grid !important; grid-template-columns: auto 1fr; }
.idp .gcell { justify-content: flex-start; }
.idrow { grid-column: 1 / -1; display: flex; justify-content: space-between; gap: 8px; font-size: 14.4px; flex-wrap: wrap; }
.sys { display: inline-block; vertical-align: top; line-height: 1.5; }
.solrow { margin-top: 18px; font-size: 15.5px; }
.solrow .ans { font-size: 21px; }
ul.check li { margin-bottom: 3px; }
.quiz { display: flex; align-items: center; justify-content: center; gap: 26px; margin-top: 14px; }
.quiz img { width: 150px; height: auto; }
.bub { position: relative; background: #fff; border: 3px solid #c8102e; border-radius: 18px; padding: 12px 22px; font-size: 17px; }
.bub .bt { font-size: 32px; font-weight: 800; color: #c8102e; line-height: 1.15; }
.bub .bn { font-size: 19px; font-weight: 700; margin: 2px 0; }
.bub::before { content: ""; position: absolute; left: -11px; top: 50%; width: 16px; height: 16px; margin-top: -10px; background: #fff; border: solid #c8102e; border-width: 0 0 3px 3px; transform: rotate(45deg); }
.sumgrid + .quiz { margin-top: 8px; }
.sumgrid + .quiz img { width: 118px; }
.bub .by { font-size: 14px; color: #555; margin-top: 3px; }
.quiz.mini { gap: 18px; margin-top: 12px; }
.quiz.mini img { width: 100px; }
.quiz.mini .bub { padding: 8px 12px; font-size: 14.5px; }
`;


function html(mode) {
  const body = pages.map((p, i) => `<section class="page">${mode === 'key' ? '<div class="keybanner">ANSWER KEY</div>' : ''}${p}
    <div class="foot"><span>Foundations Alg 1 Sem 2 · Unit 8 Notes</span><span>${i + 1}</span></div></section>`).join('\n');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Unit 8 Notes${mode === 'key' ? ' — Answer Key' : ''}</title><style>${css}</style></head><body class="${mode}">${body}</body></html>`;
}

(async () => {
  const out = __dirname;
  const browser = await chromium.launch();
  for (const mode of ['student', 'key']) {
    const file = path.join(out, `Unit8_Notes_${mode === 'key' ? 'ANSWER_KEY' : 'Student'}.html`);
    fs.writeFileSync(file, html(mode));
    const page = await browser.newPage();
    await page.goto('file://' + file, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    // the student copy carries a "Check your answers" strip under each Your Turn; where that pushes a page
    // past the bottom, trim the blank work space in that page's problem boxes until it fits
    await page.evaluate(() => {
      for (const pg of document.querySelectorAll('.page')) {
        const boxes = [...pg.querySelectorAll('.prob, .sfp')];
        for (let k = 0; k < 60 && pg.scrollHeight > pg.clientHeight; k++)
          boxes.forEach((b) => { b.style.minHeight = Math.max(0, b.getBoundingClientRect().height - 3) + 'px'; });
      }
    });
    await page.pdf({ path: file.replace('.html', '.pdf'), format: 'Letter', printBackground: true });
    // overflow check
    const over = await page.evaluate(() => [...document.querySelectorAll('.page')].map((p, i) => [i + 1, p.scrollHeight - p.clientHeight]).filter(([, d]) => d > 0));
    if (over.length) console.log(mode, 'OVERFLOW pages:', JSON.stringify(over));
    await page.close();
  }
  await browser.close();
  console.log('done');
})();
