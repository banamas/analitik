'use strict';
/* Аналитик — экраны. */
const CAN = r => ME && r.includes(ME.role);
const btn = (a, t, c, d) => `<button type="button" class="btn sm ${c || ''}" data-a="${a}" ${d || ''}>${t}</button>`;
const nf = new Intl.NumberFormat('ru-RU'), fm = (v, k) => v == null ? '—' : k === 'n' ? nf.format(v) : k === 'p' ? nf.format(Math.round(v * 1000) / 10) + '%' : k === 'f' ? nf.format(Math.round(v * 100) / 100) : k === 'd' ? (v > 0 ? '+' : '') + nf.format(v) : k === 'dp' ? (v > 0 ? '+' : '') + nf.format(Math.round(v * 1000) / 10) + '%' : String(v);
const RU = { by: 'Разрез', compare: 'Сравнить', threshold: 'Порог пропусков, %', n: 'Долгов не меньше', who: 'Фамилия и имя' }, FN = { faculty: 'Факультет', program: 'Программа', course: 'Курс', grp: 'Группа', funding: 'Основа', lang: 'Язык' };
let CAT = null, CUR = null, AIM = [], aiCtl = null;
async function start() {
  const s = await api('GET', 'state'); if (s.setup) return gate(s.local ? 'setup' : 'remote'); if (!s.user) return gate('login');
  ME = s.user; CFG = s.settings; ROLES = s.roles; gate(''); $('#meName').textContent = ME.name; $('#meRole').textContent = ROLES[ME.role]; if (ME.mustChange) return passDlg(true);
  await soon(api('GET', 'ai').then(r => { AIM = r.models; }, () => { AIM = []; })); route();
}
const model = () => CFG.model || AIM.find(m => /^gemma3:(27|12)b/.test(m)) || AIM.find(m => /^gemma3:4b/.test(m)) || AIM[0] || '';
const draw = h => { $('#view').innerHTML = h; };
const route = safe(async () => {
  if (!ME || ME.mustChange) return; if (aiCtl) aiCtl.abort(); CAT = await api('GET', 'catalog');
  const [, a, b] = location.hash.split('/'), here = a || (ME.role === 'operator' && !location.hash ? 'data' : ''), tabs = [['', 'Задать вопрос'], ['digest', 'Сводка'], ['reports', 'Все отчёты'], ['data', 'Загрузка данных'], ['defs', 'Как считаем'], ...(CAN(['admin']) ? [['admin', 'Управление']] : [])];
  $('#nav').innerHTML = tabs.map(([k, t]) => `<a href="#/${k}" class="${here === k || (k === 'reports' && here === 'r') ? 'on' : ''}">${t}</a>`).join('');
  await ({ '': vAsk, reports: vReports, r: () => vReport(b), digest: () => vDigest(b), data: vData, defs: vDefs, admin: vAdmin }[here] || vAsk)(); scrollTo(0, 0);
});

/* ---------- Графики: одна мера, один цвет, подпись у каждого столбца, рядом таблица ---------- */
function hbars(rows, key, kind, label) {
  const r = rows.slice(0, 20), max = Math.max(...r.map(x => x[key] || 0), 0); if (!max || r.length < 2) return '';
  return `<div class="hb" role="img" aria-label="${esc(label)}">${r.map(x => `<div class="l">${esc(x.k)}</div><div class="b" data-tip="${esc(x.k)}: ${esc(fm(x[key], kind))}"><i style="width:${((x[key] || 0) / max * 82).toFixed(1)}%"></i><span>${esc(fm(x[key], kind))}</span></div>`).join('')}</div>${rows.length > 20 ? '<p class="note" style="margin-top:8px">На графике первые 20, остальные в таблице.</p>' : ''}`;
}
function line(rows, key, kind, label) {
  if (rows.length < 2) return ''; const W = 760, H = 230, L = 56, R = 60, T = 18, B = 34, max = Math.max(...rows.map(r => r[key])) * 1.15 || 1, X = i => L + i / (rows.length - 1) * (W - L - R), Y = v => T + (1 - v / max) * (H - T - B), step = Math.ceil(rows.length / 7);
  return `<svg class="ln" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${[0, .5, 1].map(f => `<line x1="${L}" x2="${W - R}" y1="${Y(max * f)}" y2="${Y(max * f)}" stroke="var(--grid)"/><text x="${L - 8}" y="${Y(max * f) + 4}" text-anchor="end" font-size="11.5" fill="var(--muted)">${fm(max * f, kind)}</text>`).join('')}<polyline fill="none" stroke="var(--series)" stroke-width="2" stroke-linejoin="round" points="${rows.map((r, i) => X(i) + ',' + Y(r[key])).join(' ')}"/>${rows.map((r, i) => `<g data-tip="${esc(r.k)}: ${fm(r[key], kind)}"><circle cx="${X(i)}" cy="${Y(r[key])}" r="14" fill="transparent"/><circle cx="${X(i)}" cy="${Y(r[key])}" r="4" fill="var(--series)" stroke="var(--panel)" stroke-width="2"/></g>${i % step === 0 || i === rows.length - 1 ? `<text x="${X(i)}" y="${H - 10}" text-anchor="middle" font-size="11.5" fill="var(--muted)">${esc(r.k.slice(0, 5))}</text>` : ''}`).join('')}<text x="${X(rows.length - 1) + 10}" y="${Y(rows.at(-1)[key]) + 4}" font-size="12.5" font-weight="600" fill="var(--ink)">${fm(rows.at(-1)[key], kind)}</text></svg>`;
}
const chart = r => !r.chart ? '' : (r.chart[0] === 'line' ? line : hbars)(r.rows, r.chart[1], r.chart[2], r.title);
document.addEventListener('mousemove', e => { const t = e.target.closest && e.target.closest('[data-tip]'), b = $('#tip'); b.hidden = !t; if (t) { b.textContent = t.dataset.tip; b.style.left = Math.min(e.clientX + 14, innerWidth - b.offsetWidth - 8) + 'px'; b.style.top = e.clientY + 16 + 'px'; } });
const table = (r, limit = 500) => r.rows.length ? `<div class="tw"><table><thead><tr>${r.columns.map(c => `<th class="${c[2] ? 'num' : ''}">${esc(c[1])}</th>`).join('')}</tr></thead><tbody>${r.rows.slice(0, limit).map(x => `<tr>${r.columns.map(c => `<td class="${c[2] ? 'num' : ''}">${esc(fm(x[c[0]], c[2]))}</td>`).join('')}</tr>`).join('')}${r.total ? `<tr class="tot">${r.columns.map(c => `<td class="${c[2] ? 'num' : ''}">${esc(r.total[c[0]] === undefined ? '' : fm(r.total[c[0]], c[2]))}</td>`).join('')}</tr>` : ''}</tbody></table></div>${r.count > limit ? `<p class="note">Показано ${limit} из ${r.count}. Все строки в файле.</p>` : ''}` : '';
function controls(r) {
  const o = (id, l, v, opts) => fld(id, l, v, { g: ' ', opts, attr: `data-p="${id}"` }), kn = CAT.known, any = [['', 'все']], v = { ...r.filters, ...r.params };
  const h = `${r.needs.includes('who') ? fld('who', RU.who, v.who, { g: ' ', attr: 'data-p="who"' }) : ''}${r.needs.includes('by') ? o('by', RU.by, v.by, Object.entries(CAT.dims)) : ''}${r.needs.includes('compare') ? o('compare', RU.compare, v.compare, [['prev', 'с прошлой выгрузкой'], ['month', 'с прошлым месяцем'], ['year', 'с прошлым годом']]) : ''}${r.needs.includes('threshold') ? fld('threshold', RU.threshold, v.threshold, { g: ' ', type: 'number', attr: 'data-p="threshold" min="0" max="100"' }) : ''}${r.needs.includes('n') ? fld('n', RU.n, v.n, { g: ' ', type: 'number', attr: 'data-p="n" min="1" max="50"' }) : ''}${['faculty', 'program', 'course', 'grp', 'funding'].filter(k => kn[k].length > 1 || v[k]).map(k => o(k, FN[k], v[k] || '', [...any, ...kn[k].map(x => [x, x])])).join('')}`;
  return h ? `<div class="noprint">${det('ctl', 'Уточнить <span class="mut">курс, группа, порог</span>', `<div class="filters">${h}</div>`)}</div>` : '';
}
function result(r) {
  CUR = r; if (r.none) return `<div class="panel" style="border-color:var(--ink)"><p class="ans">Не могу ответить точно</p><p class="ans">${esc(r.text)}</p><p style="margin-top:14px"><a href="#/reports">Посмотреть, на что я отвечаю</a></p></div>`;
  // Отчёт угадал ИИ: сначала спрашиваем, потом показываем цифры.
  if (r.how === 'ИИ' && !r.sure) return `<div class="panel" style="border-color:var(--ink)"><p class="ans">Точного ответа не нашёл. Похоже на отчёт «${esc(r.title)}».</p><p class="note">${esc(r.def)}</p><div class="acts">${btn('guess', 'Показать этот отчёт', 'pri')}<a href="#/reports">Все отчёты</a></div></div>`;
  const cond = [...(r.params.who ? [r.params.who] : []), ...Object.entries(r.filters).map(([k, v]) => `${FN[k].toLowerCase()}: ${v}`), ...(r.params.threshold !== undefined ? [`порог ${r.params.threshold}%`] : []), ...(r.params.n !== undefined ? [`долгов от ${r.params.n}`] : [])].join(', '), g = chart(r), t = table(r);
  return `<div class="panel" style="border-color:var(--ink)"><div class="head" style="margin-bottom:8px;flex-wrap:nowrap;align-items:flex-start"><div class="note" style="padding-top:8px">${/^#\/r\//.test(location.hash) ? esc(cap(cond)) : esc(r.title) + (cond ? ', ' + esc(cond) : '')}${r.how === 'ИИ' ? '. Отчёт выбрал ИИ, проверьте, тот ли это вопрос' : ''}</div><span class="sp"></span>${r.rows.length ? more([btn('word', 'Справка в Word'), btn('csv', 'Таблица в Excel')], 'Скачать') : ''}</div>${r.text.map(t => `<p class="ans">${esc(t)}</p>`).join('')}
    ${r.note ? `<div class="msg warn">${esc(r.note)}</div>` : ''}${r.old ? `<div class="msg warn">Данным ${r.old} дней. Возможно, картина уже другая.</div>` : ''}${g ? `<div style="margin-top:26px">${g}</div>` : ''}<p class="src-line">${r.date ? `Данные «${esc(r.ds)}» на ${dRu(r.date)}. ` : ''}${esc(r.def)}</p></div>${controls(r)}${g && t ? det('tbl', `Таблица <span class="mut">строк: ${r.count || r.rows.length}</span>`, t) : t ? `<div style="margin-top:18px">${t}</div>` : ''}`;
}

/* ---------- Вопрос ---------- */
const EX = ['Сколько у нас студентов?', 'Какие группы пропускают больше 20% занятий?', 'Покажи студентов в зоне риска'];
async function vAsk() {
  draw(`<h1>Что вы хотите узнать?</h1><form class="ask" id="askF"><input type="text" id="q" aria-label="Вопрос" placeholder="Спросите о студентах, пропусках или долгах" autocomplete="off"><button class="btn pri">Спросить</button></form><div class="ex" id="exs">${EX.map(x => `<button type="button" class="link" data-a="ex">${esc(x)}</button>`).join('')}</div><div id="out">${CAT.snaps.length ? '' : `<div class="msg">Данных ещё нет. ${CAN(['admin', 'operator']) ? '<a href="#/data">Загрузите выгрузки из Excel</a>.' : 'Их загружает ответственный сотрудник.'}</div>`}</div>`);
  $('#askF').onsubmit = e => { e.preventDefault(); ask1(V('q')); }; $('#q').focus();
  // Пока ничего не спросили, на экране главные цифры.
  if (CAT.snaps.length && (ME.role !== 'dean' || (ME.extra.faculties || []).length)) { const d = await api('GET', 'digest'), o = $('#out'); if (o && !o.innerHTML) o.innerHTML = `${tiles(d)}<a href="#/digest">Вся сводка</a>`; }
}
const ask1 = safe(async q => {
  if (q.length < 4) return; if ($('#exs')) $('#exs').style.display = 'none'; $('#askF').style.marginBottom = '34px'; if (aiCtl) aiCtl.abort(); const me = aiCtl = new AbortController(), t0 = Date.now(), t = setInterval(() => { const o = $('#out'); if (o && Date.now() - t0 > 700) o.innerHTML = `<div class="msg">ИИ разбирается с вопросом: ${Math.round((Date.now() - t0) / 1000)} с</div>`; }, 500);
  try { const r = await api('POST', 'ask', { q, model: model() }, { signal: me.signal }); clearInterval(t); if ($('#out')) $('#out').innerHTML = result(r); } catch (e) { if (e.name !== 'AbortError' && $('#out')) $('#out').innerHTML = ''; throw e; } finally { clearInterval(t); if (aiCtl === me) aiCtl = null; }
});
const rerun = safe(async () => { const p = {}; $$('[data-p]').forEach(x => { p[x.dataset.p] = x.value; }); const r = await api('POST', 'report/' + CUR.id, p); ($('#out') || $('#view')).innerHTML = ($('#out') ? '' : head(r)) + result(r); });

/* ---------- Отчёты ---------- */
function vReports() { const g = [...new Set(CAT.reports.map(r => r.ds))]; draw(`<div class="head"><h1>Все отчёты</h1></div>${g.map(d => `<h2 style="margin:0 0 10px">${esc(d)}</h2><div class="rows" style="margin-bottom:36px">${CAT.reports.filter(r => r.ds === d).map(r => `<a class="row" href="#/r/${r.id}"><div><b>${esc(r.title)}</b><div class="note">${esc(r.def)}</div></div></a>`).join('')}</div>`).join('')}`); }
const head = r => `${back('#/reports', 'Все отчёты')}<div class="head"><h1>${esc(r.title)}</h1></div>`;
async function vReport(id) { const r = await api('POST', 'report/' + id, {}); draw(head(r) + result(r)); }
const vDefs = () => draw(`<div class="head"><h1>Как считаем</h1></div><div class="msg ${CFG.approved ? 'ok' : 'warn'}" style="margin-bottom:24px">${CFG.approved ? 'Определения утвердил(а): ' + esc(CFG.approved) : 'Определения ещё никто не утвердил. Сверьте их с учебным отделом, иначе цифры могут расходиться.'}</div><div class="rows">${CAT.reports.map(r => `<div class="row"><div><b>${esc(r.title)}</b><div class="note">${esc(r.def)}</div></div></div>`).join('')}</div>`);

/* ---------- Сводка ---------- */
const tiles = d => `<div class="nums">${d.tiles.map(t => { const df = t.now != null && t.was != null ? t.now - t.was : null, eps = t.f === 'p' ? .0005 : .5; return `<div><div class="mut">${esc(t.t)}</div><div class="v">${fm(t.now, t.f)}</div>${df == null ? '' : Math.abs(df) < eps ? '<div class="note">без изменений</div>' : `<div class="d ${df * t.good > 0 ? 'good' : 'bad'}">${df > 0 ? '▲' : '▼'} ${t.f === 'p' ? nf.format(Math.abs(Math.round(df * 1000) / 10)) + ' п. п.' : nf.format(Math.abs(df))} ${df * t.good > 0 ? 'лучше' : 'хуже'}</div>${t.good === 1 && t.was >= 50 && Math.abs(df) / t.was > .2 ? '<div class="note"><b>Проверьте, полная ли выгрузка</b></div>' : ''}`}<div class="note">${t.date ? 'на ' + dRu(t.date) : 'нет данных'}</div></div>`; }).join('')}</div>`;
async function vDigest(w) {
  const all = CAN(['admin', 'rector']), l = all ? await api('GET', 'digests') : [], d = await api('GET', w ? 'digests/' + w : 'digest');
  draw(`<div class="head"><h1>Сводка${w ? ' за неделю с ' + dRu(w) : ' на сегодня'}</h1><span class="sp"></span>${all && l.length ? `<select id="dW" class="noprint" style="width:auto" aria-label="Сохранённые сводки"><option value="">на сегодня</option>${l.map(x => `<option value="${x.week}"${x.week === w ? ' selected' : ''}>неделя с ${dRu(x.week)}</option>`).join('')}</select>` : ''}${more([btn('dWord', 'Word'), btn('dPrint', 'Печать')], 'Скачать')}</div>${d.scope ? `<p class="note" style="margin-bottom:14px">${esc(d.scope)}</p>` : ''}
    ${tiles(d)}
    ${d.parts.map(p => `<div class="panel"><h2 style="margin-bottom:8px">${esc(p.title)}</h2>${p.text.map(t => `<p>${esc(t)}</p>`).join('')}${p.chart && p.rows.length > 1 ? `<div style="margin-top:18px">${chart({ ...p, rows: p.rows.slice(0, 8) })}</div>` : p.id === 'contingent_change' && p.rows.length ? `<div style="margin-top:18px">${table(p, 15)}</div>` : ''}<p class="src-line">${esc(p.def)}</p></div>`).join('') || '<div class="panel empty">Данных ещё нет</div>'}
    <p class="note noprint">${all ? 'Каждый понедельник после 7:00 сводка сохраняется сама.' : ''}</p>`);
  vDigest.d = d; if ($('#dW')) $('#dW').onchange = e => { location.hash = '#/digest' + (e.target.value ? '/' + e.target.value : ''); };
}
const rows2 = r => [r.columns.map(c => c[1]), ...r.rows.map(x => r.columns.map(c => fm(x[c[0]], c[2]))), ...(r.total ? [r.columns.map(c => r.total[c[0]] === undefined ? '' : fm(r.total[c[0]], c[2]))] : [])];
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const blocks = r => [['h2', r.title], ...r.text.map(t => ['p', t]), ['note', `${r.date ? `Данные «${r.ds}» на ${dRu(r.date)}. ` : ''}${r.def}`], ...(r.rows.length ? [['table', rows2(r), r.columns.map((c, i) => i ? 16 : 40)]] : [])];
function wordOne() { saveBytes(wordFile([['h1', 'Аналитическая справка'], ['p', CFG.orgName], ['note', 'Составлена ' + new Date().toLocaleDateString('ru-RU')], ...blocks(CUR)]), `Справка ${CUR.title}.docx`, DOCX); toast('Файл сохранён в «Загрузки»'); }
function wordDigest() { const d = vDigest.d; saveBytes(wordFile([['h1', 'Еженедельная сводка'], ['p', d.org + (d.scope ? '. ' + d.scope : '')], ['note', 'На ' + (d.week ? 'неделю с ' + dRu(d.week) : new Date().toLocaleDateString('ru-RU'))], ['table', [['Показатель', 'Сейчас', 'Было', 'На дату'], ...d.tiles.map(t => [t.t, fm(t.now, t.f), fm(t.was, t.f), dRu(t.date) || '—'])], [46, 18, 18, 18]], ...d.parts.flatMap(blocks)]), 'Сводка.docx', DOCX); toast('Файл сохранён в «Загрузки»'); }
function csvOne() { const q = s => { s = String(s); return '"' + (/^[=+@\t]|^-(?!\d)/.test(s) ? "'" + s : s).replace(/"/g, '""') + '"'; }; saveBytes(new TextEncoder().encode('\ufeff' + rows2(CUR).map(r => r.map(q).join(';')).join('\r\n')), CUR.title + '.csv', 'text/csv'); }

/* ---------- Данные ---------- */
const W1 = [['fio', 'ФИО', /ф\.?\s*и\.?\s*о|фамилия|аты-жөні/i], ['im', 'Имя, если отдельно', /^(имя|аты)$/i], ['ot', 'Отчество, если отдельно', /^(отчество|әкесінің аты)$/i], ['code', 'Код или ИИН', /иин|жсн|^код$|студенческ|зач[её]тн|^id$/i], ['faculty', 'Факультет', /факульт|школа|институт/i], ['program', 'Программа', /программ|специальн/i], ['course', 'Курс', /^курс/i], ['grp', 'Группа', /групп/i]];
const DS = { contingent: ['Контингент', 'Список студентов на дату: ФИО, код, факультет, программа, курс, группа, основа, состояние.', [...W1, ['funding', 'Основа обучения', /основа|финанс|оплат|грант/i], ['lang', 'Язык', /язык|отделение/i], ['status', 'Состояние', /статус|состояние/i]]],
  attendance: ['Посещаемость', 'По каждому студенту: сколько было занятий, сколько пропущено, из них по уважительной причине.', [...W1, ['total', 'Всего занятий', /всего|занятий|часов по плану/i], ['missed', 'Пропущено', /^(?!.*уваж).*(пропу|неяв)/i], ['excused', 'Из них уважительных', /уваж/i]]],
  performance: ['Успеваемость', 'По каждому студенту: средний балл и число академических задолженностей.', [...W1, ['gpa', 'Средний балл', /gpa|балл/i], ['debts', 'Задолженностей', /долг|задолж|хвост/i]]] };
async function vData() {
  const l = await api('GET', 'snaps'), can = CAN(['admin', 'operator']), last = t => l.filter(s => s.title === t).sort((a, b) => a.date < b.date ? 1 : -1)[0];
  draw(`<div class="head"><h1>Загрузка данных</h1></div><div class="rows" style="margin-bottom:40px">${Object.entries(DS).map(([k, d]) => { const s = last(d[0]); return `<div class="row"><div><b>${d[0]}</b><div class="note">${s ? `Последняя выгрузка на ${dRu(s.date)}, строк: ${s.n}` : d[1]}</div></div>${can ? btn('load', 'Загрузить', '', `data-d="${k}"`) : ''}</div>`; }).join('')}</div>
    ${l.length ? det('snaps', `Все выгрузки <span class="mut">${l.length}</span>`, `<div class="tw"><table><thead><tr><th>Данные</th><th>На дату</th><th class="num">Строк</th><th class="hm">Загрузил</th><th></th></tr></thead><tbody>${l.map(s => `<tr><td>${esc(s.title)}<div class="note">${esc(s.file)}</div></td><td>${dRu(s.date)}</td><td class="num">${s.n}</td><td class="hm mut">${esc(s.who)}, ${when(s.created)}</td><td class="num">${can ? `<button type="button" class="link" data-a="dsDel" data-id="${s.id}" data-t="${esc(s.title)} на ${dRu(s.date)}">Удалить</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`) : '<p class="note">Начните с контингента: из него в другие файлы подставляются факультет, программа и курс.</p>'}`);
}
async function loadDs(ds) {
  const today = new Date().toLocaleDateString('sv-SE'); let date = null;
  if (!(await dlg({ title: DS[ds][0], ok: 'Выбрать файл', html: `<div class="grid">${fld('ld', 'На какую дату эти данные', today, { type: 'date', attr: `required max="${today}"` })}</div>`, onOk: () => { date = V('ld'); } }))) return;
  const join = rows => rows.map(({ im, ot, ...r }) => ({ ...r, fio: [r.fio, im, ot].filter(Boolean).join(' ') }));
  const show = r => `<div class="msg ok">Правильных строк: ${r.n}${r.filled ? `. Дополнено из контингента: ${r.filled}` : ''}</div>${r.warn.map(w => `<div class="msg warn">${esc(w)}</div>`).join('')}${r.bad ? `<div class="msg err">Не загрузятся ${r.bad}: ${r.errors.slice(0, 5).map(e => `${esc(e.fio || 'строка ' + e.line)} — ${esc(e.text)}`).join('; ')}</div>` : ''}`;
  const r = await importTable({ title: `${DS[ds][0]} на ${dRu(date)}`, cols: DS[ds][2], check: async rows => show(await api('POST', 'load', { ds, date, rows: join(rows), dry: true })), save: rows => api('POST', 'load', { ds, date, rows: join(rows), file: $('#dlgT').textContent.split(': ').slice(1).join(': ') }) }); if (r) { toast(`Загружено строк: ${r.n}`); route(); }
}

/* ---------- Управление ---------- */
let USERS = [];
async function vAdmin() {
  const [u, log, asked] = await Promise.all([api('GET', 'users'), api('GET', 'audit'), api('GET', 'asked')]); USERS = u; const none = asked.filter(a => !a.report);
  draw(`<div class="head"><h1>Сотрудники</h1><span class="sp"></span>${btn('uNew', 'Добавить', 'pri')}${more([btn('cfg', 'Настройки программы'), '<a class="btn" href="/api/backup">Скачать копию базы</a>'])}</div><div class="tw"><table><thead><tr><th>Сотрудник</th><th class="hm">Логин</th><th>Роль</th></tr></thead><tbody>${u.map(x => `<tr class="go" data-a="uEd" data-id="${x.id}"${x.active ? '' : ' style="opacity:.55"'}><td><b>${esc(x.name)}</b><div class="note">${x.active ? x.mustChange ? 'ещё не сменил пароль' : '' : 'отключён'}</div></td><td class="hm">${esc(x.login)}</td><td>${esc(ROLES[x.role])}${x.role === 'dean' ? `<div class="note">${esc((x.extra.faculties || []).join(', ') || 'факультет не назначен')}</div>` : ''}</td></tr>`).join('')}</tbody></table></div>
    ${det('none', `Вопросы, на которые нет отчёта <span class="mut">${none.length}</span>`, none.slice(0, 30).map(a => `<p style="padding:4px 0"><span class="note">${when(a.ts)}, ${esc(a.who)}</span> ${esc(a.q)}</p>`).join('') || '<p class="note">Таких пока не было.</p>')}${det('log', 'Последние действия', `<div style="max-height:420px;overflow:auto">${log.map(x => `<p style="padding:6px 0;border-bottom:1px solid var(--line)"><span class="note">${when(x.ts)}</span> ${esc(x.action)}, ${esc(x.who)}${x.info ? ` <span class="note">${esc(x.info)}</span>` : ''}</p>`).join('')}</div>`)}`);
}
async function userDlg(id) {
  const u = USERS.find(x => x.id === id), on = new Set(u ? u.extra.faculties || [] : []), fs = [...new Set([...CAT.known.faculty, ...on])];
  if (await dlg({ title: u ? u.name : 'Новый сотрудник', html: `<div class="grid">${fld('u_n', 'Фамилия и имя', u && u.name, { g: 'g3', attr: 'required' })}${fld('u_l', 'Логин', u && u.login, { g: 'g3', attr: u ? 'disabled' : 'required autocomplete="off"' })}${fld('u_r', 'Роль', u ? u.role : 'dean', { g: 'g3', opts: Object.entries(ROLES) })}${fld('u_p', u ? 'Новый временный пароль' : 'Временный пароль', '', { g: 'g3', attr: 'autocomplete="off"', ph: 'от 8 символов' })}</div><p style="margin:12px 0 2px"><b>Факультеты декана</b></p>${fs.map(f => `<label class="opt"><input type="checkbox" data-f="${esc(f)}"${on.has(f) ? ' checked' : ''}>${esc(f)}</label>`).join('') || '<p class="note">Список появится после загрузки контингента.</p>'}${u ? `<label class="opt" style="margin-top:8px"><input type="checkbox" id="u_a"${u.active ? ' checked' : ''}>Может входить</label>` : ''}`,
    onOk: () => api(u ? 'PUT' : 'POST', u ? 'users/' + id : 'users', { name: V('u_n'), login: V('u_l'), role: V('u_r'), password: $('#u_p').value, active: u ? $('#u_a').checked : true, extra: { faculties: $$('[data-f]:checked').map(x => x.dataset.f) } }) })) route();
}
async function cfgDlg() { if (await dlg({ title: 'Настройки', html: `<div class="grid">${fld('f_o', 'Название университета', CFG.orgName)}${fld('f_t', 'Порог пропусков по умолчанию, %', CFG.threshold, { g: 'g3', type: 'number' })}${fld('f_n', 'Зона риска: долгов не меньше', CFG.n, { g: 'g3', type: 'number' })}${fld('f_a', 'Кто утвердил определения показателей', CFG.approved, { ph: 'Проректор по академическим вопросам, дата' })}${fld('f_m', 'Модель ИИ', CFG.model, { opts: [['', 'выбрать автоматически'], ...[...new Set([...AIM, CFG.model])].filter(Boolean).map(m => [m, m])] })}</div><label class="opt" style="margin-top:10px"><input type="checkbox" id="f_e"${CFG.countExcused ? ' checked' : ''}>Считать пропуски и по уважительной причине</label>`, onOk: async () => { CFG = await api('PUT', 'settings', { orgName: V('f_o'), threshold: V('f_t'), n: V('f_n'), approved: V('f_a'), model: V('f_m'), countExcused: $('#f_e').checked }); } })) { toast('Сохранено'); route(); } }

const A = { guess: () => { CUR.sure = true; $('#out').innerHTML = result(CUR); }, ex: e => { $('#q').value = e.textContent; ask1(e.textContent); }, word: wordOne, csv: csvOne, dWord: wordDigest, dPrint: () => print(), load: e => loadDs(e.dataset.d), uNew: () => userDlg(0), uEd: e => userDlg(+e.dataset.id), cfg: cfgDlg, dsDel: async e => { if (await ask('Удалить выгрузку?', e.dataset.t + '. Отчёты за эту дату исчезнут.', 'Удалить', true)) { await api('DELETE', 'snaps/' + e.dataset.id); route(); } } };
document.addEventListener('click', e => { const a = e.target.closest('[data-a]'); if (a) safe(async () => A[a.dataset.a](a))(); });
document.addEventListener('change', e => { if (e.target.dataset.p) rerun(); });
addEventListener('hashchange', route);
$('#passBtn').onclick = () => passDlg(false); $('#outBtn').onclick = safe(async () => { await api('POST', 'logout', {}); location.hash = ''; location.reload(); });
start().catch(e => gate('login', cap(e.message)));
