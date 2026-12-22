// Аналитик — сервер.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCore, HttpError, bad, str, now, isDate, lc } from './core.mjs';
import { REPORTS, ORDER, DIMS, DATASETS, readParams, readReport, findPerson, remarks, ruDate } from './reports.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROLES = { admin: 'Администратор', rector: 'Ректорат: весь университет', dean: 'Декан: свои факультеты', operator: 'Загрузка данных, без фамилий' };
export const DEFAULTS = { orgName: 'Кокшетауский университет имени Абая Мырзахметова', threshold: 20, n: 2, countExcused: false, approved: '', model: '' };
const COL = ['code', 'fio', 'faculty', 'program', 'course', 'grp', 'funding', 'lang', 'status', 'total', 'missed', 'excused', 'gpa', 'debts'];
const SCHEMA = `
CREATE TABLE IF NOT EXISTS snaps(id INTEGER PRIMARY KEY, ds TEXT NOT NULL, date TEXT NOT NULL, file TEXT NOT NULL, n INTEGER NOT NULL, who TEXT NOT NULL, created TEXT NOT NULL, UNIQUE(ds, date));
CREATE TABLE IF NOT EXISTS facts(snap INTEGER NOT NULL REFERENCES snaps(id) ON DELETE CASCADE, code TEXT NOT NULL, fio TEXT NOT NULL, faculty TEXT NOT NULL, program TEXT NOT NULL, course TEXT NOT NULL, grp TEXT NOT NULL, funding TEXT NOT NULL, lang TEXT NOT NULL, status TEXT NOT NULL,
  total REAL NOT NULL, missed REAL NOT NULL, excused REAL NOT NULL, gpa REAL NOT NULL, debts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS facts_s ON facts(snap);
CREATE TABLE IF NOT EXISTS digests(week TEXT PRIMARY KEY, data TEXT NOT NULL, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS asked(id INTEGER PRIMARY KEY, ts TEXT NOT NULL, who TEXT NOT NULL, q TEXT NOT NULL, report TEXT NOT NULL, how TEXT NOT NULL);
`;
const num = v => { const s = String(v ?? '').replace(/[\s\u00a0%]/g, '').replace(',', '.'); if (s === '' || s === '-' || s === '—') return 0; const n = Number(s); return Number.isFinite(n) ? n : NaN; };

export function createApp({ dataDir, ollama, today = () => new Date() }) {
  const core = createCore({ dataDir, ollama, name: 'analitik', cookie: 'anl', schema: SCHEMA, roles: ROLES, defaults: DEFAULTS, publicDir: path.join(HERE, '..', 'public'),
    cleanExtra: b => ({ faculties: (Array.isArray(b.faculties) ? b.faculties : []).map(f => str(f, 200)).filter(Boolean).slice(0, 50) }),
    cleanSettings: b => ({ orgName: str(b.orgName, 300), threshold: Math.min(100, Math.max(1, Math.round(+b.threshold) || 20)), n: Math.min(20, Math.max(1, Math.round(+b.n) || 2)), countExcused: !!b.countExcused, approved: str(b.approved, 200), model: str(b.model, 100) }) });
  const { db, on, audit, llm, getSettings } = core;
  const iso = d => d.toLocaleDateString('sv-SE');

  /* ---------- Доступ к данным с учётом прав ---------- */
  const names = u => u.role !== 'operator';
  function access(u, f = {}) {
    const s = getSettings(), w = [], a = {}, noexc = s.countExcused ? 0 : 1;
    if (u.role === 'dean') { const l = u.extra.faculties || []; w.push(l.length ? `faculty IN (${l.map((v, i) => (a[':d' + i] = v, ':d' + i)).join(',')})` : '0'); }
    for (const k of ['faculty', 'program', 'course', 'grp', 'funding', 'lang']) if (f[k]) { w.push(`${k} = :f_${k}`); a[':f_' + k] = f[k]; }
    const where = w.length ? ' AND ' + w.join(' AND ') : '';
    const snap = (ds, which = 'cur', date) => {
      const cur = date ? db.get('SELECT * FROM snaps WHERE ds = ? AND date <= ? ORDER BY date DESC LIMIT 1', ds, date) : db.get('SELECT * FROM snaps WHERE ds = ? ORDER BY date DESC LIMIT 1', ds);
      if (which === 'cur' || !cur) return cur;
      if (which === 'prev') return db.get('SELECT * FROM snaps WHERE ds = ? AND date < ? ORDER BY date DESC LIMIT 1', ds, cur.date);
      const [back, tol] = which === 'month' ? [30, 20] : [365, 60], t = Date.parse(cur.date) - back * 864e5, l = db.all('SELECT * FROM snaps WHERE ds = ? AND date < ?', ds, cur.date).map(x => ({ x, d: Math.abs(Date.parse(x.date) - t) })).filter(x => x.d < tol * 864e5).sort((p, q) => p.d - q.d); return l.length ? l[0].x : null;
    };
    const args = (sql, id) => ({ ...a, ':snap': id, ...(sql.includes(':noexc') ? { ':noexc': noexc } : {}) });
    const q = { noexc: !!noexc, snap, dates: ds => db.all('SELECT date FROM snaps WHERE ds = ? ORDER BY date', ds).map(r => r.date).slice(-30),
      agg(ds, date, by, expr, having) { if (!DIMS[by]) throw bad('Неизвестный разрез'); const s = snap(ds, 'cur', date); if (!s) return []; const sql = `SELECT CASE WHEN ${by} = '' THEN 'не указано' ELSE ${by} END k, ${expr} FROM facts WHERE snap = :snap${where} GROUP BY ${by}${having ? ' HAVING ' + having : ''} ORDER BY ${by}`; return db.all(sql, args(sql, s.id)); },
      one(ds, date, expr) { const s = snap(ds, 'cur', date); const sql = `SELECT ${expr} FROM facts WHERE snap = :snap${where}`; return s ? db.get(sql, args(sql, s.id)) : { r: null }; },
      rows(ds, date, cond) { if (!names(u)) throw new HttpError(403, 'Список фамилий вам недоступен'); const s = snap(ds, 'cur', date); return s ? db.all(`SELECT code, fio, faculty, program, course, grp, status, total, missed, excused, gpa, debts FROM facts WHERE snap = :snap AND ${cond}${where} ORDER BY fio`, { ...a, ':snap': s.id }) : []; } };
    return q;
  }
  function known(u) { const q = access(u), out = {}; for (const k of Object.keys(DIMS)) { const s = new Set(); for (const ds of Object.keys(DATASETS)) if (q.snap(ds)) for (const r of q.agg(ds, null, k, '1 x')) if (r.k !== 'не указано') s.add(r.k); out[k] = [...s].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true })); } return out; }

  function runReport(u, id, raw) {
    const r = Object.hasOwn(REPORTS, id) ? REPORTS[id] : null, s = getSettings(); if (!r) throw bad('Нет такого отчёта');
    if (r.names && !names(u)) throw new HttpError(403, 'Отчёты с фамилиями вам недоступны');
    if (u.role === 'dean' && !(u.extra.faculties || []).length) throw new HttpError(403, 'Вам ещё не назначили факультет. Обратитесь к администратору');
    const p = { by: DIMS[raw.by] ? raw.by : r.by || 'faculty', compare: ['year', 'month'].includes(raw.compare) ? raw.compare : 'prev', who: str(raw.who, 200), threshold: raw.threshold !== undefined && raw.threshold !== '' ? Math.min(100, Math.max(0, +raw.threshold || 0)) : s.threshold, n: Math.min(50, Math.max(1, Math.round(+raw.n) || s.n)), date: isDate(str(raw.date)) ? str(raw.date) : null };
    const f = {}; for (const k of ['faculty', 'program', 'course', 'grp', 'funding', 'lang']) if (raw[k]) f[k] = str(raw[k], 200);
    // Разрез по тому, по чему уже отфильтровано, бессмысленен: берём следующий.
    if (r.params.includes('by') && f[p.by]) p.by = f.grp ? 'grp' : ['course', 'program', 'grp', 'faculty'].find(k => !f[k]);
    const q = access(u, f), snap = q.snap(r.ds, 'cur', p.date), use = Object.fromEntries(r.params.map(k => [k, p[k]]));
    const def = r.def.replace('{exc}', s.countExcused ? 'Пропуски по уважительной причине учитываются.' : 'Пропуски по уважительной причине не учитываются.');
    const base = { id, title: r.title, ds: DATASETS[r.ds], params: use, filters: f, def, approved: s.approved, needs: r.params, names: !!r.names };
    if (!snap) return { ...base, empty: true, rows: [], columns: [], text: [`Нет данных: выгрузка «${DATASETS[r.ds]}» ещё не загружена.`] };
    const o = r.run(q, p), total = o.rows.length;
    const age = Math.floor((Date.parse(iso(today())) - Date.parse(snap.date)) / 864e5);
    return { ...base, ...o, rows: o.rows.slice(0, 2000), total: o.total, count: total, date: snap.date, uploaded: snap.created, old: age > 14 ? age : 0, text: total || o.text.length ? o.text : ['По этим условиям ничего нет.'] };
  }

  /* ---------- Вопрос обычными словами ---------- */
  let busy = false;
  on('POST ask', null, async ({ u, body, res }) => {
    const q = str(body.q, 500); if (q.length < 4) throw bad('Напишите вопрос');
    const k = known(u), p = readParams(q, k); let id = readReport(q), how = 'правила';
    if (id !== 'none' && names(u)) { const a = access(u), who = findPerson(q, a.snap('contingent') ? a.rows('contingent', null, '1 = 1').map(r => r.fio) : []); if (who) { id = 'student'; p.who = who; } }
    if (!id) {
      const model = getSettings().model || str(body.model, 100);
      if (!model) return { none: true, text: 'Не понял вопрос, а ИИ не подключён. Выберите отчёт в каталоге.' };
      if (busy) throw new HttpError(429, 'ИИ занят другим вопросом. Попробуйте через минуту');
      busy = true;
      try {
        const can = ORDER.filter(x => x !== 'student'), list = can.map(x => `${x} — ${REPORTS[x].ask}`).join('\n');
        const j = await llm('/api/chat', { model, stream: false, options: { temperature: 0, num_ctx: 2048, num_predict: 40 }, format: { type: 'object', properties: { report: { type: 'string', enum: [...can, 'none'] } }, required: ['report'] },
          messages: [{ role: 'system', content: `Ты выбираешь один готовый отчёт университета по вопросу руководителя. Ответь JSON с идентификатором.\nОтчёты:\n${list}\nnone — если вопрос не о численности студентов, пропусках занятий, баллах или долгах: например, о деньгах, преподавателях, ремонте, расписании, погоде.\nСомневаешься — none.\nПримеры: «какой балл у первокурсников» — gpa; «стало ли нас меньше» — contingent_change; «когда каникулы» — none; «кто декан» — none; «сколько стоит обучение» — none.` }, { role: 'user', content: q }] }, res);
        try { id = JSON.parse(j.message.content).report; } catch { id = 'none'; } how = 'ИИ';
      } finally { busy = false; }
    }
    if (!Object.hasOwn(REPORTS, id)) { db.run('INSERT INTO asked(ts, who, q, report, how) VALUES(?,?,?,?,?)', now(), u.name, q, '', how); return { none: true, text: 'Готового отчёта на такой вопрос нет. Я не придумываю цифры. Вопрос записан: по таким вопросам администратор видит, каких отчётов не хватает.' }; }
    db.run('INSERT INTO asked(ts, who, q, report, how) VALUES(?,?,?,?,?)', now(), u.name, q, id, how);
    return { how, note: remarks(q, id, p), ...runReport(u, id, p) };
  });
  on('GET catalog', null, ({ u }) => ({ reports: ORDER.filter(k => !REPORTS[k].names || names(u)).map(k => ({ id: k, title: REPORTS[k].title, ds: DATASETS[REPORTS[k].ds], def: REPORTS[k].def.replace('{exc}', getSettings().countExcused ? 'Пропуски по уважительной причине учитываются.' : 'Пропуски по уважительной причине не учитываются.') })), dims: DIMS, known: known(u), snaps: db.all('SELECT ds, MAX(date) date FROM snaps GROUP BY ds') }));
  on('POST report/:id', null, ({ u, p, body }) => runReport(u, p.id, body));
  on('GET asked', ['admin'], () => db.all('SELECT * FROM asked ORDER BY id DESC LIMIT 200'));

  /* ---------- Загрузка данных ---------- */
  const LOAD = ['admin', 'operator'];
  const STATUS = v => /отчисл|исключ/i.test(v) ? 'expelled' : /академ|отпуск/i.test(v) ? 'leave' : /выпу|законч|заверш/i.test(v) ? 'graduated' : 'active';
  const FUND = v => !v ? '' : /грант|гос|бюдж/i.test(v) ? 'грант' : /плат|догов|контракт/i.test(v) ? 'платная' : v;
  function clean(ds, raw) {
    const r = Object.fromEntries(COL.map(k => [k, str(raw[k], 300).replace(/\s+/g, ' ')])); r.course = (/[1-7]/.exec(r.course) || [''])[0]; r.status = ds === 'contingent' ? STATUS(r.status) : 'active'; r.funding = FUND(r.funding); r.lang = r.lang.toLowerCase();
    for (const k of ['total', 'missed', 'excused', 'gpa', 'debts']) { r[k] = num(raw[k]); if (Number.isNaN(r[k]) || r[k] < 0) throw bad(`«${str(raw[k], 20)}» — не число`); }
    if (!r.fio && !r.code) throw bad('нет ФИО и кода');
    if (ds === 'attendance') { if (!r.total) throw bad('не указано, сколько было занятий'); if (r.missed > r.total) throw bad('пропусков больше, чем занятий'); if (r.excused > r.missed) throw bad('уважительных пропусков больше, чем всех'); }
    if (r.gpa > 100) throw bad('балл больше 100'); r.debts = Math.round(r.debts); return r;
  }
  function load(u, b, dry) {
    const ds = Object.hasOwn(DATASETS, b.ds) ? b.ds : null, date = str(b.date, 10); if (!ds) throw bad('Выберите вид данных'); if (!isDate(date)) throw bad('Укажите, на какую дату эти данные'); if (date > iso(today())) throw bad('Дата данных ещё не наступила');
    if (!Array.isArray(b.rows) || !b.rows.length) throw bad('Нет строк'); if (b.rows.length > 50000) throw bad('Не больше 50 000 строк за раз');
    const good = [], errors = [], seen = new Set();
    b.rows.forEach((x, i) => { try { const r = clean(ds, x), k = r.code || lc(r.fio) + '|' + lc(r.grp); if (seen.has(k)) throw bad('повтор'); seen.add(k); good.push(r); } catch (e) { if (!(e instanceof HttpError)) throw e; if (errors.length < 500) errors.push({ line: i + 1, fio: str(x.fio, 80), text: e.message }); } });
    if (!good.length) throw bad('Ни одной правильной строки. Первая ошибка: ' + errors[0].text);
    // Недостающие факультет, курс и программа берутся из контингента: по коду, иначе по группе.
    let filled = 0; const c = ds === 'contingent' ? null : db.get("SELECT id FROM snaps WHERE ds = 'contingent' ORDER BY date <= ? DESC, ABS(julianday(date) - julianday(?)) LIMIT 1", date, date);
    if (c) { const by = new Map(), gr = new Map(); for (const r of db.all('SELECT * FROM facts WHERE snap = ?', c.id)) { if (r.code) by.set(r.code, r); if (r.grp && !gr.has(lc(r.grp))) gr.set(lc(r.grp), r); } for (const r of good) { const s = by.get(r.code), g = s || gr.get(lc(r.grp)); if (!g) continue; let f = 0; for (const k of ['faculty', 'program', 'course', ...(s ? ['grp', 'funding', 'lang'] : [])]) if (!r[k] && g[k]) { r[k] = g[k]; f = 1; } filled += f; } }
    const prev = db.get('SELECT * FROM snaps WHERE ds = ? AND date < ? ORDER BY date DESC LIMIT 1', ds, date), same = db.get('SELECT * FROM snaps WHERE ds = ? AND date = ?', ds, date), warn = [], nofac = good.filter(r => !r.faculty).length;
    if (same) warn.push(`Данные на ${ruDate(date)} уже есть (${same.n} строк), они заменятся`); if (prev && Math.abs(good.length - prev.n) / prev.n > 0.2) warn.push(`Строк ${good.length}, а в прошлой выгрузке на ${ruDate(prev.date)} было ${prev.n}. Проверьте, полный ли файл`); if (nofac) warn.push(`Без факультета ${nofac} строк: деканы их не увидят`);
    if (!dry) db.tx(() => { if (same) db.run('DELETE FROM snaps WHERE id = ?', same.id); const id = Number(db.run('INSERT INTO snaps(ds, date, file, n, who, created) VALUES(?,?,?,?,?,?)', ds, date, str(b.file, 200), good.length, u.name, now()).lastInsertRowid); for (const r of good) db.run(`INSERT INTO facts(snap, ${COL.join(', ')}) VALUES(?${',?'.repeat(COL.length)})`, id, ...COL.map(k => r[k])); audit(u, 'Загружены данные', ds, `${DATASETS[ds]} на ${ruDate(date)}: ${good.length} строк, ошибок ${errors.length}`); });
    return { n: good.length, filled, warn, errors: errors.slice(0, 50), bad: errors.length };
  }
  on('POST load', LOAD, ({ u, body }) => load(u, body, !!body.dry), { limit: 60e6 });
  on('GET snaps', null, () => db.all('SELECT * FROM snaps ORDER BY date DESC, ds').map(s => ({ ...s, title: DATASETS[s.ds] })));
  on('DELETE snaps/:id', LOAD, ({ u, p }) => { const s = db.get('SELECT * FROM snaps WHERE id = ?', +p.id); if (!s) throw new HttpError(404, 'Выгрузка не найдена'); db.run('DELETE FROM snaps WHERE id = ?', s.id); audit(u, 'Удалена выгрузка', s.ds, `${DATASETS[s.ds]} на ${ruDate(s.date)}`); return { ok: true }; });

  /* ---------- Сводка ---------- */
  function digest(u) {
    const q = access(u), s = getSettings(), part = (ds, id, p) => q.snap(ds) ? runReport(u, id, p || {}) : null, cur = (ds, e) => { const c = q.snap(ds), v = q.snap(ds, 'prev'); return c ? { now: q.one(ds, c.date, e).r, was: v ? q.one(ds, v.date, e).r : null, date: c.date, prev: v && v.date } : null; };
    const miss = "SUM(missed - CASE WHEN :noexc THEN excused ELSE 0 END) / NULLIF(SUM(total), 0) r", riskAt = d => { const x = q.snap('attendance', 'cur', d); return x ? q.one('attendance', x.date, `SUM(total > 0 AND (missed - CASE WHEN :noexc THEN excused ELSE 0 END) / NULLIF(total,0) > ${s.threshold / 100}) r`).r : null; }, a = q.snap('attendance'), ap = q.snap('attendance', 'prev');
    return { org: s.orgName, threshold: s.threshold, scope: u.role === 'dean' ? (u.extra.faculties || []).join(', ') : '', tiles: [
      { t: 'Обучается студентов', f: 'n', good: 1, ...cur('contingent', "SUM(status='active') r") }, { t: 'Пропущено занятий', f: 'p', good: -1, ...cur('attendance', miss) },
      { t: `Пропусков больше ${s.threshold}%, студентов`, f: 'n', good: -1, ...(a ? { now: riskAt(a.date), was: ap ? riskAt(ap.date) : null, date: a.date, prev: ap && ap.date } : {}) }, { t: 'Студентов с долгами', f: 'n', good: -1, ...cur('performance', 'SUM(debts > 0) r') }],
      parts: [part('contingent', 'contingent_change'), part('attendance', 'groups_over'), part('performance', 'debts')].filter(Boolean) };
  }
  const monday = d => { const x = new Date(d); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return iso(x); };
  // Понедельник, после 7 утра: сводка по университету сохраняется сама. Пропустили понедельник — сохранится при первом запуске на неделе.
  function weekly() { const d = today(), w = monday(d); if ((d.getDay() === 1 && d.getHours() < 7) || !db.get('SELECT 1 FROM snaps LIMIT 1') || db.get('SELECT 1 FROM digests WHERE week = ?', w)) return false; db.run('INSERT INTO digests(week, data, created) VALUES(?,?,?)', w, JSON.stringify(digest({ role: 'rector', extra: {} })), now()); return true; }
  const timer = setInterval(() => { try { weekly(); } catch (e) { console.error('Сводка не создана:', e.message); } }, 15 * 60e3); timer.unref(); weekly();
  const ALL = ['admin', 'rector'];
  on('GET digest', null, ({ u }) => digest(u));
  on('GET digests', ALL, () => db.all('SELECT week, created FROM digests ORDER BY week DESC LIMIT 60'));
  on('GET digests/:w', ALL, ({ p }) => { const d = db.get('SELECT * FROM digests WHERE week = ?', p.w); if (!d) throw new HttpError(404, 'Сводка не найдена'); return { ...JSON.parse(d.data), week: d.week, created: d.created }; });
  const close = core.close; return { ...core, weekly, close: () => { clearInterval(timer); return close(); } };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : ''; }, port = +arg('port') || 8739, lan = process.argv.includes('--lan');
  const app = createApp({ dataDir: path.resolve(arg('data') || path.join(HERE, '..', 'data')) });
  app.server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Порт ${port} уже занят` : e.message); process.exit(1); });
  app.server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => console.log(`Аналитик: http://localhost:${port}/${lan ? ' (доступен в сети)' : ''}`));
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => app.close().then(() => process.exit(0)));
}
