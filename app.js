/* StudyFlow — App de gestão de estudos
 * Focado em reduzir procrastinação:
 * - Captura rápida
 * - Sugerir próximo passo (2 minutos)
 * - Pomodoro integrado por tarefa, com modo foco
 * - Metas diária/semana + streak
 * - Persistência (localStorage) + export/import
 */

const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));
const on = (sel, evt, fn) => { const el = document.querySelector(sel); if (el) el.addEventListener(evt, fn); else console.warn('Elemento não encontrado:', sel); };

// ------------------ Estado ------------------
const initialState = {
  schemaVersion: 2,
  subjects: [
    { id: uid(), name: 'Metodologia de Pesquisa', color: '#7c3aed' },
    { id: uid(), name: 'Seminários 2', color: '#0ea5e9' },
    { id: uid(), name: 'Projeto de Mestrado - APS para Produção', color: '#22c55e' }
  ],
  tasks: [
    { id: uid(), title: 'Revisar capítulo 3', subjectId: null, due: addDaysISO(1), estimateMin: 30, priority: 'Média', eisenhower: 'Q2', status: 'todo', pomodoros: 0, createdAt: nowISO() },
  ],
  sessions: [],
  blocks: [],
  settings: {
    subjectGoals: {},
    lockNavWhileFocus: false,
    ghToken: '',
    ghGistId: '',
    ghFilename: 'studyflow_state.json',
    ghAutoSync: false,
    ghIntervalMin: 15,
    dailyGoalMin: 60,
    weeklyGoalMin: 300,
    pomodoroLen: 25,
    shortBreakLen: 5,
    longBreakLen: 15,
    longBreakEvery: 4,
    theme: 'light'
  },
  streak: { lastDay: null, count: 0 },
  ui: {
    activeView: 'dashboard',
    activeTaskId: null,
    timer: { mode: 'focus', remainingSec: 25*60, running: false, startedAt: null, pomodoroCounter: 0 }
  }
};

let state = loadState();

function loadState() {
  try {
    const raw = localStorage.getItem(stateKeyFor((activeProfile() || {}).id));
    if (!raw) return { ...initialState };

    const parsed = JSON.parse(raw);

    // Mescla com defaults e garante compatibilidade
    const merged = { ...initialState, ...parsed };
    if (!merged.schemaVersion) merged.schemaVersion = 2;
    if (!merged.ui) merged.ui = { ...initialState.ui };

    // Timer nunca inicia rodando ao abrir o app
    merged.ui.timer = {
      ...initialState.ui.timer,
      ...(parsed.ui?.timer || {}),
      running: false,
      startedAt: null
    };

    return merged;
  } catch (e) {
    console.error('Falha ao carregar estado', e);
    return { ...initialState };
  }
}



let _saveDebounce; 
function saveState() {
  localStorage.setItem(stateKeyFor((activeProfile()||{}).id), JSON.stringify(state));
  clearTimeout(_saveDebounce);
  _saveDebounce = setTimeout(()=>{ if (state.settings.ghAutoSync) gistSyncNow(false); }, 1500);
}

// ------------------ Utils ------------------
function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
function nowISO() { return new Date().toISOString(); }
function addDaysISO(n) { const d = new Date(); d.setDate(d.getDate()+n); d.setHours(0,0,0,0); return d.toISOString().slice(0,10); }
function fmtDate(d) { const dt = new Date(d); return dt.toLocaleDateString('pt-BR', { day: '2-digit', month:'2-digit' }); }
function fmtTime(min) { return `${Math.floor(min)}m`; }
function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

function minutesBetween(isoStart, isoEnd) {
  const a = new Date(isoStart), b = new Date(isoEnd);
  return Math.max(0, Math.round((b - a) / 60000));
}

function todayISO() {
  const d = new Date();
  d.setHours(0,0,0,0);
  return d.toISOString().slice(0,10);
}

function weekStartISO(date = new Date()) {
  const d = new Date(date);
  const day = d.getDay(); // 0=domingo
  const diff = (day + 6) % 7; // semana começa na segunda
  d.setDate(d.getDate() - diff);
  d.setHours(0,0,0,0);
  return d.toISOString().slice(0,10);
}

function parseDate(str) { return new Date(str); }

function subjectById(id) { return state.subjects.find(s => s.id === id) || null; }

// ------------------ Render base ------------------
function init() {
  // Theme
  document.body.setAttribute('data-theme', state.settings.theme || 'light');

  // Nav
  $$('.nav-link').forEach(btn => btn.addEventListener('click', () => {
    if (state.settings.lockNavWhileFocus && state.ui.timer.running && state.ui.timer.mode==='focus') {
      notify('Navegação bloqueada durante foco. Pause para trocar de tela.');
      return;
    }
    $$('.nav-link').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    switchView(btn.dataset.target);
  }));

  // Quick add subjects
  renderSubjectOptions();

  // Quick add form
  on('#quickAddForm', 'submit', onQuickAdd);
  on('#qaDoNow', 'click', onDoNow2Min);

  // Tasks filters
  on('#taskSearch', 'input', renderTasks);
  on('#filterSubject', 'change', renderTasks);
  on('#filterPriority', 'change', renderTasks);
  on('#filterStatus', 'change', renderTasks);
  on('#sortBy', 'change', renderTasks);
  on('#suggestNext', 'click', suggestNextTask);

  // Subject form
  // Calendar
  renderCalendarSubjects();
  on('#blockForm', 'submit', onAddBlock);
  renderCalendar();

  // Subject form
  on('#subjectForm', 'submit', onAddSubject);

  // Settings
  fillSettingsForm();
  renderSubjectGoals();
  on('#settingsForm', 'submit', onSaveSettings);

  // Timer
  bindTimerControls();

  // Export/Import
  on('#exportBtn', 'click', onExport);
  on('#importFile', 'change', onImport);

  // Theme toggle
  $('#themeToggle').addEventListener('click', () => {
    state.settings.theme = (state.settings.theme === 'dark') ? 'light' : 'dark';
    document.body.setAttribute('data-theme', state.settings.theme);
    saveState();
  });

  // Focus mode
  window.addEventListener('keydown', (e)=>{ if(e.key==='Escape') closeFocusOverlay(); });
  on('#focusModeBtn', 'click', openFocusOverlay);
  $('#fullscreenFocus').addEventListener('click', () => document.documentElement.requestFullscreen?.());
  on('#focusExit', 'click', closeFocusOverlay);
  $('#focusPlay').addEventListener('click', () => $('#startTimer').click());
  $('#focusPause').addEventListener('click', () => $('#pauseTimer').click());

  switchView(state.ui.activeView);
  setupAutoSync();
  renderAll();
}

function switchView(view) {
  state.ui.activeView = view;
  $$('.view').forEach(v => v.classList.remove('active'));
  $('#' + view).classList.add('active');
  saveState();
}

// ------------------ Quick Add ------------------
function renderSubjectOptions() {
  // for quick add and filters
  const select = $('#qaSubject');
  const filterSubject = $('#filterSubject');
  select.innerHTML = `<option value="">Sem disciplina</option>` + state.subjects.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
  filterSubject.innerHTML = `<option value="">Todas as disciplinas</option>` + state.subjects.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
  renderCalendarSubjects();
}

function onQuickAdd(e) {
  e.preventDefault();
  const title = $('#qaTitle').value.trim();
  if (!title) return;

  const task = {
    id: uid(),
    title,
    subjectId: $('#qaSubject').value || null,
    priority: $('#qaPriority').value,
    estimateMin: Number($('#qaEstimate').value) || 25,
    due: $('#qaDue').value || null,
    eisenhower: $('#qaEisenhower').value,
    status: 'todo',
    pomodoros: 0,
    createdAt: nowISO()
  };
  state.tasks.unshift(task);
  $('#quickAddForm').reset();
  renderTasks();
  renderDashboard();
  try { renderReports(); } catch(e) { console.error(e); }
  saveState();
}

function onDoNow2Min() {
  const title = $('#qaTitle').value.trim();
  if (!title) return alert('Digite uma tarefa para começar por 2 minutos.');
  // cria tarefa com estimativa curta e inicia timer de 2 min
  if (!$('#qaEstimate').value) $('#qaEstimate').value = 10;
  onQuickAdd(new Event('submit'));
  startStarter2Min(state.tasks[0].id);
}

// ------------------ Tasks ------------------
function renderTasks() {
  const list = $('#taskList');
  const q = ($('#taskSearch').value || '').toLowerCase();
  const fSub = $('#filterSubject').value || '';
  const fPri = $('#filterPriority').value || '';
  const fSta = $('#filterStatus').value || '';
  const sortBy = $('#sortBy').value;

  let tasks = state.tasks.slice();
  tasks = tasks.filter(t => (!q || t.title.toLowerCase().includes(q)));
  if (fSub) tasks = tasks.filter(t => (t.subjectId === fSub));
  if (fPri) tasks = tasks.filter(t => (t.priority === fPri));
  if (fSta) tasks = tasks.filter(t => (t.status === fSta));

  tasks.sort((a,b) => {
    if (sortBy === 'due') return (a.due || '9999-12-31').localeCompare(b.due || '9999-12-31');
    if (sortBy === 'priority') return priRank(b.priority) - priRank(a.priority);
    if (sortBy === 'estimate') return (a.estimateMin||0) - (b.estimateMin||0);
    if (sortBy === 'createdAt') return (new Date(b.createdAt) - new Date(a.createdAt));
    return 0;
  });

  list.innerHTML = '';
  for (const t of tasks) {
    const subject = subjectById(t.subjectId);
    const dueStr = t.due ? fmtDate(t.due) : 'sem prazo';
    const meta = [`${t.estimateMin||25} min`, `Prazo: ${dueStr}`, `Pomodoros: ${t.pomodoros}`].join(' • ');
    const tagPri = `<span class="badge">${t.priority}</span>`;
    const tagEis = `<span class="badge">${t.eisenhower}</span>`;
    const subDot = `<span class="subject-dot" style="background:${subject?.color || '#9ca3af'}"></span>`;
    const statusSel = `<select data-tt="status" data-id="${t.id}">
        <option value="todo"${sel(t.status,'todo')}>A fazer</option>
        <option value="doing"${sel(t.status,'doing')}>Em andamento</option>
        <option value="done"${sel(t.status,'done')}>Concluída</option>
      </select>`;
    const actions = `<div class="row-actions">
        <button data-tt="play" data-id="${t.id}">▶️</button>
        <button data-tt="incPom" data-id="${t.id}" title="Adicionar pomodoro">➕🍅</button>
        <button data-tt="del" data-id="${t.id}" title="Excluir">🗑️</button>
      </div>`;

    const el = document.createElement('div');
    el.className = 'task';
    el.innerHTML = `
      ${subDot}
      <div>
        <div class="title">${t.title}</div>
        <div class="meta">${meta}</div>
        <div class="tags">${tagPri} ${tagEis}</div>
      </div>
      <div>${statusSel}</div>
      <div class="muted small">${subject?subject.name:'Sem disciplina'}</div>
      ${actions}
    `;
    list.appendChild(el);
  }

  // actions
  list.addEventListener('click', onTaskClick);
  list.addEventListener('change', onTaskChange);
}

function onTaskClick(e) {
  const t = e.target;
  const id = t.dataset.id;
  if (!id) return;
  if (t.dataset.tt === 'del') {
    state.tasks = state.tasks.filter(x => x.id !== id);
    renderTasks(); renderDashboard(); saveState(); return;
  }
  if (t.dataset.tt === 'play') {
    setActiveTask(id);
    switchView('dashboard');
    $('#startTimer').click();
    return;
  }
  if (t.dataset.tt === 'incPom') {
    const task = state.tasks.find(x => x.id === id);
    if (task) { task.pomodoros++; renderTasks(); saveState(); }
  }
}
function onTaskChange(e) {
  const t = e.target;
  if (t.dataset.tt === 'status') {
    const task = state.tasks.find(x => x.id === t.dataset.id);
    if (!task) return;
    task.status = t.value;
    saveState();
    renderTasks();
    renderDashboard();
  }
}

function priRank(p) { return p==='Alta'?3 : p==='Média'?2 : 1; }
function sel(a,b){ return a===b ? ' selected' : ''; }

// ------------------ Subjects ------------------
function onAddSubject(e) {
  e.preventDefault();
  const name = $('#subjectName').value.trim();
  if (!name) return;
  const color = $('#subjectColor').value || '#7c3aed';
  state.subjects.push({ id: uid(), name, color });
  $('#subjectForm').reset();
  renderSubjectOptions();
  renderSubjects();
  renderSubjectGoals();
  try { renderReports(); } catch(e) { console.error(e); }
  saveState();
}

function renderSubjects() {
  const box = $('#subjectList');
  box.innerHTML = '';
  for (const s of state.subjects) {
    const chip = document.createElement('div');
    chip.className = 'chip';
    chip.innerHTML = `<span class="color" style="background:${s.color}"></span>
      <span>${s.name}</span>
      <span class="count">${state.tasks.filter(t=>t.subjectId===s.id).length}</span>
      <button data-act="del" data-id="${s.id}">🗑️</button>`;
    box.appendChild(chip);
  }
  box.addEventListener('click', e => {
    const id = e.target.dataset.id;
    if (e.target.dataset.act === 'del' && id) {
      if (state.tasks.some(t => t.subjectId===id)) {
        alert('Há tarefas vinculadas a esta disciplina. Remova ou edite-as antes.');
        return;
      }
      state.subjects = state.subjects.filter(s => s.id !== id);
      renderSubjectOptions();
      renderSubjects();
      saveState();
    }
  });
}

// ------------------ Settings ------------------
function fillSettingsForm() {
  $('#goalDaily').value = state.settings.dailyGoalMin;
  $('#goalWeekly').value = state.settings.weeklyGoalMin;
  $('#pomodoroLen').value = state.settings.pomodoroLen;
  $('#shortBreakLen').value = state.settings.shortBreakLen;
  $('#longBreakLen').value = state.settings.longBreakLen;
  $('#longBreakEvery').value = state.settings.longBreakEvery;
  $('#lockNavWhileFocus').checked = !!state.settings.lockNavWhileFocus;
  $('#ghToken').value = state.settings.ghToken || '';
  $('#ghGistId').value = state.settings.ghGistId || '';
  $('#ghFilename').value = state.settings.ghFilename || 'studyflow_state.json';
  $('#ghAutoSync').checked = !!state.settings.ghAutoSync;
  $('#ghIntervalMin').value = state.settings.ghIntervalMin || 15;
}
function onSaveSettings(e) {
  e.preventDefault();
  state.settings.dailyGoalMin = Number($('#goalDaily').value)||60;
  state.settings.weeklyGoalMin = Number($('#goalWeekly').value)||300;
  state.settings.pomodoroLen = Number($('#pomodoroLen').value)||25;
  state.settings.shortBreakLen = Number($('#shortBreakLen').value)||5;
  state.settings.longBreakLen = Number($('#longBreakLen').value)||15;
  state.settings.longBreakEvery = Number($('#longBreakEvery').value)||4;
  state.settings.lockNavWhileFocus = $('#lockNavWhileFocus').checked;
  state.settings.ghToken = $('#ghToken').value.trim();
  state.settings.ghGistId = $('#ghGistId').value.trim();
  state.settings.ghFilename = $('#ghFilename').value.trim() || 'studyflow_state.json';
  state.settings.ghAutoSync = $('#ghAutoSync').checked;
  state.settings.ghIntervalMin = Number($('#ghIntervalMin').value)||15;
  setupAutoSync();
  // reset timer remaining if focus
  if (state.ui.timer.mode==='focus') state.ui.timer.remainingSec = state.settings.pomodoroLen*60;
  saveState();
  renderDashboard();
  updateTimerDisplay();
  renderReports();
  alert('Configurações salvas.');
}

// ------------------ Dashboard ------------------
function renderDashboard() {
  // KPIs
  const today = todayISO();
  const sessionsToday = state.sessions.filter(s => s.type==='focus' && s.start.slice(0,10)===today);
  const minToday = sessionsToday.reduce((a,s)=>a+s.durationMin,0);
  const thisWeekStart = weekStartISO();
  const minWeek = state.sessions.filter(s => s.type==='focus' && s.start >= thisWeekStart).reduce((a,s)=>a+s.durationMin,0);

  $('#kpiToday').textContent = minToday;
  $('#kpiWeek').textContent = minWeek;
  $('#kpiTodayGoal').textContent = `/ ${state.settings.dailyGoalMin}`;
  $('#kpiWeekGoal').textContent = `/ ${state.settings.weeklyGoalMin}`;

  const pToday = Math.min(100, Math.round(100*minToday/state.settings.dailyGoalMin));
  const pWeek = Math.min(100, Math.round(100*minWeek/state.settings.weeklyGoalMin));
  $('#progToday').style.width = pToday + '%';
  $('#progWeek').style.width = pWeek + '%';

  // streak
  $('#kpiStreak').textContent = state.streak.count || 0;

  // Próximas tarefas (3)
  const soon = state.tasks
    .filter(t => t.status!=='done')
    .sort((a,b) => (a.due || '9999').localeCompare(b.due || '9999'))
    .slice(0, 4);
  const upc = $('#upcomingTasks');
  upc.innerHTML = soon.map(t => {
    const s = subjectById(t.subjectId);
    const color = s?.color || '#9ca3af';
    const due = t.due ? fmtDate(t.due) : 'sem prazo';
    return `<div class="task">
      <span class="subject-dot" style="background:${color}"></span>
      <div>
        <div class="title">${t.title}</div>
        <div class="meta">${t.estimateMin||25} min • Prazo: ${due}</div>
      </div>
      <div class="muted small">${s?s.name:'Sem disciplina'}</div>
      <div class="tags"><span class="badge">${t.priority}</span> <span class="badge">${t.eisenhower}</span></div>
      <div><button data-tt="play" data-id="${t.id}">▶️</button></div>
    </div>`;
  }).join('');

  // Heatmap 7 dias
  renderHeatmap();
  // Thermometers
  renderThermometers();
}

// Heatmap simples por intensidade de minutos
function renderHeatmap() {
  const container = $('#heatmap');
  container.innerHTML = '';
  // últimos 7 dias (inclui hoje)
  for (let i = 6; i >= 0; i--) {
    const d = new Date(); d.setDate(d.getDate()-i); d.setHours(0,0,0,0);
    const iso = d.toISOString().slice(0,10);
    const total = state.sessions.filter(s => s.type==='focus' && s.start.slice(0,10)===iso).reduce((a,s)=>a+s.durationMin, 0);
    const pct = clamp(total / state.settings.dailyGoalMin, 0, 1);
    const bg = shadeColor(getComputedStyle(document.body).getPropertyValue('--primary').trim(), pct*0.6);
    const box = document.createElement('div');
    box.className = 'heat-box';
    box.style.background = `linear-gradient(180deg, ${bg} 0%, transparent 100%)`;
    box.innerHTML = `<div><strong>${total}</strong><div class="muted small">${d.toLocaleDateString('pt-BR',{weekday:'short'})}</div></div>`;
    container.appendChild(box);
  }
}

function shadeColor(hex, lum=0) {
  // Accept #rrggbb
  hex = String(hex).replace(/[^0-9a-f]/gi, '');
  if (hex.length < 6) hex = hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2];
  let rgb = '#', c;
  for (let i = 0; i < 3; i++) {
    c = parseInt(hex.substr(i*2,2), 16);
    c = Math.round(Math.min(Math.max(0, c + (c * lum)), 255)).toString(16);
    rgb += ('00'+c).substr(c.length);
  }
  return rgb;
}

// ------------------ Timer / Sessions ------------------
let tickHandle = null;

function bindTimerControls() {
  on('#startTimer', 'click', startTimer);
  on('#pauseTimer', 'click', pauseTimer);
  on('#resetTimer', 'click', resetTimer);
  $$('.timer-modes .pill').forEach(btn => btn.addEventListener('click', () => setMode(btn.dataset.mode)));
  $('#starter2min').addEventListener('click', () => startStarter2Min(state.ui.activeTaskId));
}

function setMode(mode) {
  state.ui.timer.mode = mode; 
  $$('.timer-modes .pill').forEach(b => b.classList.toggle('active', b.dataset.mode===mode));
  let minutes = state.settings.pomodoroLen;
  if (mode==='short') minutes = state.settings.shortBreakLen;
  if (mode==='long') minutes = state.settings.longBreakLen;
  state.ui.timer.remainingSec = minutes * 60;
  updateTimerDisplay();
  renderReports();
  saveState();
}

function setActiveTask(taskId) {
  state.ui.activeTaskId = taskId;
  const t = state.tasks.find(x => x.id===taskId);
  $('#currentTaskTitle').textContent = t ? t.title : 'Nenhuma tarefa selecionada';
  $('#focusTask').textContent = t ? `Foco: ${t.title}` : 'Foco';
  saveState();
}

function startTimer() {
  if (state.ui.timer.running) return;
  if (!state.ui.timer.startedAt) state.ui.timer.startedAt = nowISO();
  state.ui.timer.running = true;
  $('#startTimer').disabled = true; $('#pauseTimer').disabled = false; $('#resetTimer').disabled = false;
  $('#focusPlay').disabled = true; $('#focusPause').disabled = false;

  clearInterval(tickHandle);
  tickHandle = setInterval(tick, 1000);
  saveState();
}

function pauseTimer() {
  if (!state.ui.timer.running) return;
  state.ui.timer.running = false;
  clearInterval(tickHandle);
  $('#startTimer').disabled = false; $('#pauseTimer').disabled = true;
  $('#focusPlay').disabled = false; $('#focusPause').disabled = true;
  saveState();
}

function resetTimer() {
  clearInterval(tickHandle);
  state.ui.timer.running = false;
  state.ui.timer.startedAt = null;
  setMode(state.ui.timer.mode); // reset remaining
  $('#startTimer').disabled = false; $('#pauseTimer').disabled = true; $('#resetTimer').disabled = true;
  $('#focusPlay').disabled = false; $('#focusPause').disabled = true;
  saveState();
}

function tick() {
  state.ui.timer.remainingSec -= 1;
  if (state.ui.timer.remainingSec <= 0) {
    // finaliza sessão
    clearInterval(tickHandle);
    state.ui.timer.running = false;
    $('#startTimer').disabled = false; $('#pauseTimer').disabled = true; $('#resetTimer').disabled = false;
    $('#focusPlay').disabled = false; $('#focusPause').disabled = true;

    // log de sessão
    const duration = durationForMode(state.ui.timer.mode);
    logSession(duration, state.ui.timer.mode==='focus' ? 'focus' : 'break');
    if (state.ui.timer.mode==='focus') {
      // incrementar pomodoro da task
      const t = state.tasks.find(x => x.id===state.ui.activeTaskId);
      if (t) t.pomodoros++;
      // atualizar streak
      bumpStreak();
      // auto escolher próxima pausa
      state.ui.timer.pomodoroCounter = (state.ui.timer.pomodoroCounter || 0) + 1;
      const nextMode = (state.ui.timer.pomodoroCounter % state.settings.longBreakEvery === 0) ? 'long' : 'short';
      setMode(nextMode);
    } else {
      setMode('focus');
    }
    renderAll();
    notify('Tempo esgotado!');
    saveState();
    return;
  }
  updateTimerDisplay();
  renderReports();
}

function durationForMode(mode) {
  if (mode==='focus') return state.settings.pomodoroLen;
  if (mode==='short') return state.settings.shortBreakLen;
  if (mode==='long') return state.settings.longBreakLen;
  return 0;
}

function updateTimerDisplay() {
  const m = Math.floor(state.ui.timer.remainingSec/60).toString().padStart(2,'0');
  const s = Math.floor(state.ui.timer.remainingSec%60).toString().padStart(2,'0');
  $('#timerDisplay').textContent = `${m}:${s}`;
  $('#focusTime').textContent = `${m}:${s}`;
}

function logSession(durationMin, type='focus') {
  const now = nowISO();
  const subjId = state.ui.activeTaskId ? (state.tasks.find(t=>t.id===state.ui.activeTaskId)?.subjectId || null) : null;
  state.sessions.unshift({
    id: uid(),
    taskId: state.ui.activeTaskId || null,
    subjectId: subjId,
    start: state.ui.timer.startedAt || now,
    end: now,
    durationMin: durationMin,
    type
  });
  state.ui.timer.startedAt = null;
  saveState();
  renderSessions();
  try { renderReports(); } catch(e) { console.error(e); }
  renderDashboard();
}

function bumpStreak() {
  const today = todayISO();
  if (!state.streak.lastDay) {
    state.streak.lastDay = today;
    state.streak.count = 1;
  } else {
    const last = new Date(state.streak.lastDay);
    const d = new Date(today);
    const diff = Math.round((d - last)/ (1000*60*60*24));
    if (diff === 0) {
      // já contou hoje
    } else if (diff === 1) {
      state.streak.count += 1;
      state.streak.lastDay = today;
    } else {
      // quebrou
      state.streak.count = 1;
      state.streak.lastDay = today;
    }
  }
}

// 2-min starter
function startStarter2Min(taskId) {
  if (taskId) setActiveTask(taskId);
  state.ui.timer.mode = 'focus';
  state.ui.timer.remainingSec = 2 * 60;
  updateTimerDisplay();
  renderReports();
  openFocusOverlay('Regra dos 2 minutos: comece sem pensar.');
  startTimer();
}

// ------------------ Sessions ------------------
function renderSessions() {
  const list = $('#sessionList');
  const totalWeek = state.sessions.filter(s => s.type==='focus' && s.start >= weekStartISO()).reduce((a,s)=>a+s.durationMin,0);
  $('#sessionSummary').textContent = `Total de foco nesta semana: ${totalWeek} min`;

  list.innerHTML = state.sessions.slice(0, 50).map(s => {
    const t = s.taskId ? state.tasks.find(x => x.id===s.taskId) : null;
    const subj = subjectById(s.subjectId);
    return `<div class="session-item">
      <div class="left">
        <span class="badge">${s.type==='focus'?'Foco':'Pausa'}</span>
        <strong>${s.durationMin} min</strong>
        <span class="muted">${new Date(s.start).toLocaleString('pt-BR')}</span>
      </div>
      <div class="muted">${subj?subj.name:'Sem disciplina'} • ${t?t.title:'Sem tarefa'}</div>
    </div>`;
  }).join('');
}

// ------------------ Suggestion ------------------
function suggestNextTask() {
  // Heurística: tarefas não concluídas, com prazo mais próximo e estimativa <= 30m, priorizando alta e Q1/Q2
  const pool = state.tasks.filter(t => t.status!=='done');
  if (pool.length===0) return alert('Sem tarefas pendentes.');

  const score = t => {
    let s = 0;
    if (t.due) {
      const days = (parseDate(t.due) - new Date()) / (1000*60*60*24);
      s += clamp(30 - days, -10, 30);
    }
    s += (t.estimateMin<=30?10:0);
    s += (priRank(t.priority)*5);
    s += (t.eisenhower==='Q1'?10 : t.eisenhower==='Q2'?7 : t.eisenhower==='Q3'?3 : 0);
    s -= (t.status==='doing'?2:0);
    return s;
  };

  pool.sort((a,b) => score(b)-score(a));
  const pick = pool[0];
  setActiveTask(pick.id);
  switchView('dashboard');
  // dica de micro-ação
  notify(`Sugestão: ${pick.title}. Comece pelo menor passo de 2 minutos.`);
}

// ------------------ Focus Overlay ------------------
function openFocusOverlay(tip) {
  const el = $('#focusOverlay');
  el.classList.add('show');
  el.removeAttribute('hidden');
  if (tip) $('#focusTip').textContent = tip;
}
function closeFocusOverlay() {
  const el = $('#focusOverlay');
  el.classList.remove('show');
  el.setAttribute('hidden','');
}

// ------------------ Export / Import ------------------
function onExport() {
  const data = JSON.stringify(state, null, 2);
  const blob = new Blob([data], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `studyflow_backup_${new Date().toISOString().slice(0,10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function onImport(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const obj = JSON.parse(reader.result);
      if (!obj || !obj.settings || !('tasks' in obj)) throw new Error('Arquivo inválido.');
      state = obj;
      saveState();
      renderAll();
      alert('Dados importados com sucesso.');
    } catch (err) {
      alert('Falha ao importar: ' + err.message);
    }
  };
  reader.readAsText(file);
}

// ------------------ Notifications ------------------
function notify(msg) {
  try {
    if (Notification?.permission === 'granted') new Notification('StudyFlow', { body: msg });
    else if (Notification && Notification.permission !== 'denied') Notification.requestPermission();
  } catch(e) {}
  // fallback toast
  const toast = document.createElement('div');
  toast.textContent = msg;
  toast.style.position='fixed'; toast.style.bottom='20px'; toast.style.right='20px';
  toast.style.background='var(--card)'; toast.style.border='1px solid var(--border)';
  toast.style.padding='10px 12px'; toast.style.borderRadius='10px'; toast.style.boxShadow='var(--shadow)';
  document.body.appendChild(toast);
  setTimeout(()=>toast.remove(), 2500);
}

// ------------------ Initial render ------------------

// ------------------ Reports (Charts) ------------------
let charts = {};

function renderReports() {
  const summaryBox = document.getElementById('reportSummary');
  if (!summaryBox) return;

  const sessions = state.sessions.filter(s => s.type==='focus');
  if (sessions.length === 0) {
    summaryBox.textContent = 'Nesta semana não foram registradas sessões de estudo. Mantenha a regularidade para alcançar suas metas.';
  } else {
    // Aggregate current week vs last week
    const weekStart = weekStartISO();
    const lastWeekStart = weekStartISO(new Date(Date.now() - 7*24*3600*1000));
    const minThisWeek = sessions.filter(s=>s.start>=weekStart).reduce((a,s)=>a+s.durationMin,0);
    const minLastWeek = sessions.filter(s=>s.start>=lastWeekStart && s.start<weekStart).reduce((a,s)=>a+s.durationMin,0);
    // By discipline
    const bySubj = {};
    for (const s of sessions.filter(s=>s.start>=weekStart)) {
      const subj = subjectById(s.subjectId);
      const name = subj?subj.name:'Sem disciplina';
      bySubj[name] = (bySubj[name]||0)+s.durationMin;
    }
    const sorted = Object.entries(bySubj).sort((a,b)=>b[1]-a[1]);
    let text = `Nesta semana você dedicou ${Math.round(minThisWeek/60)} horas ao estudo.`;
    if (sorted.length>0) {
      const [topName, topVal] = sorted[0];
      const pct = Math.round(100*topVal/minThisWeek);
      text += ` A disciplina com maior tempo foi ${topName} (${Math.round(topVal/60)} horas, ${pct}%).`;
    }
    if (minLastWeek>0) {
      const diff = minThisWeek - minLastWeek;
      text += ` Em comparação à semana anterior, houve ${diff>=0?'um aumento':'uma redução'} de ${Math.abs(Math.round(diff/60))} horas.`;
    }
    summaryBox.textContent = text;
  }

  // Prepare data for charts
  const ctxDonut = document.getElementById('chartDonut');
  const ctxWeekly = document.getElementById('chartWeekly');
  const ctxTrend = document.getElementById('chartTrend');
  const ctxStacked = document.getElementById('chartStacked');
  const ctxTasks = document.getElementById('chartTasks');

  // destroy old
  for (const k in charts) { charts[k].destroy(); }
  charts = {};

  // Donut current week
  const weekStart = weekStartISO();
  const bySubjWeek = {};
  for (const s of sessions.filter(s=>s.start>=weekStart)) {
    const subj = subjectById(s.subjectId);
    const name = subj?subj.name:'Sem disciplina';
    bySubjWeek[name] = (bySubjWeek[name]||0)+s.durationMin;
  }
  charts.donut = new Chart(ctxDonut, {
    type:'doughnut',
    data: { labels:Object.keys(bySubjWeek), datasets:[{data:Object.values(bySubjWeek)}] },
    options:{ plugins:{title:{display:true,text:'Distribuição por disciplina (semana)'}} }
  });

  // Weekly bars last 6 weeks
  const weeks = [];
  const now = new Date();
  for (let i=5;i>=0;i--){
    const d=new Date(); d.setDate(now.getDate()-i*7);
    weeks.push(weekStartISO(d));
  }
  const subjNames = state.subjects.map(s=>s.name);
  const datasets=[];
  for (const subj of subjNames){
    const data=[];
    for (const ws of weeks){
      const total = sessions.filter(s=>s.start>=ws && s.start<new Date(new Date(ws).getTime()+7*24*3600*1000).toISOString())
        .filter(s=>subjectById(s.subjectId)?.name===subj)
        .reduce((a,s)=>a+s.durationMin,0);
      data.push(total/60);
    }
    datasets.push({label:subj,data});
  }
  charts.weekly=new Chart(ctxWeekly,{type:'bar',data:{labels:weeks,datasets},options:{plugins:{title:{display:true,text:'Horas por semana e disciplina'}},responsive:true}});

  // Trend line last 30 days
  const labels=[]; const data=[];
  for(let i=29;i>=0;i--){
    const d=new Date(); d.setDate(now.getDate()-i);
    const iso=d.toISOString().slice(0,10);
    labels.push(iso);
    data.push(sessions.filter(s=>s.start.slice(0,10)===iso).reduce((a,s)=>a+s.durationMin,0)/60);
  }
  charts.trend=new Chart(ctxTrend,{type:'line',data:{labels,datasets:[{label:'Horas por dia',data}]},options:{plugins:{title:{display:true,text:'Tendência diária (30 dias)'}}}});

  // Stacked bars 14 dias por disciplina
  const days=[];
  for(let i=13;i>=0;i--){
    const d=new Date(); d.setDate(now.getDate()-i);
    days.push(d.toISOString().slice(0,10));
  }
  const ds=[];
  for (const subj of subjNames){
    ds.push({label:subj,data:days.map(day=>sessions.filter(s=>s.start.slice(0,10)===day && subjectById(s.subjectId)?.name===subj).reduce((a,s)=>a+s.durationMin,0)/60),stack:'stack1'});
  }
  charts.stacked=new Chart(ctxStacked,{type:'bar',data:{labels:days,datasets:ds},options:{plugins:{title:{display:true,text:'Tempo diário por disciplina (14 dias)'}},scales:{x:{stacked:true},y:{stacked:true}}}});

  // Tasks ranking
  const bySubjTasks={};
  for(const t of state.tasks.filter(t=>t.status==='done')){
    const subj=subjectById(t.subjectId);
    const name=subj?subj.name:'Sem disciplina';
    bySubjTasks[name]=(bySubjTasks[name]||0)+1;
  }
  charts.tasks=new Chart(ctxTasks,{type:'bar',data:{labels:Object.keys(bySubjTasks),datasets:[{label:'Tarefas concluídas',data:Object.values(bySubjTasks)}]},options:{plugins:{title:{display:true,text:'Ranking de tarefas concluídas'}}}});
}

function renderAll() {
  renderTasks();
  renderSubjects();
  renderDashboard();
  renderSessions();
  try { renderReports(); } catch(e) { console.error(e); }
  setActiveTask(state.ui.activeTaskId);
  setMode(state.ui.timer.mode);
  updateTimerDisplay();
  renderReports();
}

// boot
window.addEventListener('load', init);


// ------------------ Calendar (timeboxing) ------------------
function renderCalendarSubjects() {
  const el = $('#blockSubject');
  if (!el) return;
  el.innerHTML = `<option value="">Sem disciplina</option>` + state.subjects.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
}
function onAddBlock(e) {
  e.preventDefault();
  const day = Number($('#blockDay').value);
  const start = $('#blockStart').value;
  const end = $('#blockEnd').value;
  const title = $('#blockTitle').value.trim();
  const subjectId = $('#blockSubject').value || null;
  if (!title || !start || !end) return;
  state.blocks.push({ id: uid(), day, start, end, title, subjectId });
  saveState();
  $('#blockForm').reset();
  renderCalendar();
}
function renderCalendar() {
  const grid = $('#weekGrid');
  if (!grid) return;
  const names = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  grid.innerHTML = '';
  for (let d=1; d<=7; d++) {
    const dow = d % 7; // start monday column
    const col = document.createElement('div');
    col.className = 'day-col';
    col.innerHTML = `<h4>${names[dow]}</h4>`;
    const blocks = state.blocks.filter(b => b.day===dow).sort((a,b)=> a.start.localeCompare(b.start));
    blocks.forEach(b => {
      const subj = subjectById(b.subjectId);
      const el = document.createElement('div');
      el.className = 'block';
      el.innerHTML = `<div class="when">${b.start}–${b.end}</div>
        <div class="title">${b.title}</div>
        <div class="foot"><span class="dot" style="background:${subj?.color || '#9ca3af'}"></span><button data-del="${b.id}">Remover</button></div>`;
      col.appendChild(el);
    });
    grid.appendChild(col);
  }
  grid.addEventListener('click', e => {
    const id = e.target?.dataset?.del;
    if (!id) return;
    state.blocks = state.blocks.filter(b => b.id !== id);
    saveState();
    renderCalendar();
  });
}

// ------------------ Reports (CSV) ------------------
function toCSV(rows) {
  return rows.map(r => r.map(v => {
    if (v==null) return '';
    const s = String(v).replaceAll('"','""');
    if (/[",\n]/.test(s)) return '"' + s + '"';
    return s;
  }).join(','))
  .join('\n');
}

function exportCSV(filename, rows) {
  const blob = new Blob([toCSV(rows)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

$('#exportTasksCSV')?.addEventListener('click', () => {
  const rows = [['id','title','subject','priority','estimateMin','due','eisenhower','status','pomodoros','createdAt']];
  state.tasks.forEach(t => rows.push([t.id, t.title, subjectById(t.subjectId)?.name || '', t.priority, t.estimateMin, t.due, t.eisenhower, t.status, t.pomodoros, t.createdAt]));
  exportCSV('tarefas.csv', rows);
});

$('#exportSessionsCSV')?.addEventListener('click', () => {
  const rows = [['id','type','durationMin','start','end','task','subject']];
  state.sessions.forEach(s => {
    const t = s.taskId ? state.tasks.find(x=>x.id===s.taskId) : null;
    rows.push([s.id, s.type, s.durationMin, s.start, s.end, t?.title || '', subjectById(s.subjectId)?.name || '']);
  });
  exportCSV('sessoes.csv', rows);
});


// ------------------ GitHub Gist Sync ------------------
let syncTimer = null;

async function gistSyncNow(showToast = true) {
  const { ghToken, ghGistId, ghFilename } = state.settings;
  if (!ghToken || !ghGistId || !ghFilename) { if (showToast) notify('Configuração do Gist incompleta.'); return; }
  try {
    const res = await fetch('https://api.github.com/gists/' + ghGistId, {
      method: 'PATCH',
      headers: { 'Authorization': 'token ' + ghToken, 'Accept': 'application/vnd.github+json' },
      body: JSON.stringify({ files: { [ghFilename]: { content: JSON.stringify(state) } } })
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    if (showToast) notify('Sincronizado com o Gist.');
  } catch (e) {
    notify('Falha ao sincronizar: ' + e.message);
  }
}

async function gistLoadNow() {
  const { ghToken, ghGistId, ghFilename } = state.settings;
  if (!ghToken || !ghGistId || !ghFilename) { notify('Configuração do Gist incompleta.'); return; }
  try {
    const res = await fetch('https://api.github.com/gists/' + ghGistId, {
      headers: { 'Authorization': 'token ' + ghToken, 'Accept': 'application/vnd.github+json' }
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const file = data.files?.[ghFilename];
    if (!file) throw new Error('Arquivo não encontrado no Gist.');

    let content = file.content;
    if (content.startsWith('{') && content.includes('"alg":"AES-GCM"')) {
      const pw = await promptPassword('Digite a senha do seu perfil para descriptografar:');
      try { content = await decryptJSON(content, pw); } catch(e){ throw new Error('Senha incorreta ou dados inválidos.'); }
    }
    const obj = JSON.parse(content);

    state = obj;
    saveState();
    renderAll();
    notify('Dados carregados do Gist.');
  } catch (e) {
    notify('Falha ao carregar: ' + e.message);
  }
}

function setupAutoSync() {
  if (syncTimer) clearInterval(syncTimer);
  if (state.settings.ghAutoSync) {
    const ms = Math.max(1, Number(state.settings.ghIntervalMin)||15) * 60 * 1000;
    syncTimer = setInterval(()=> gistSyncNow(false), ms);
  }
}

// hook buttons and settings
$('#ghSyncNow')?.addEventListener('click', gistSyncNow);
$('#ghLoadNow')?.addEventListener('click', gistLoadNow);

// Safety: ensure overlay closed on startup
window.addEventListener('load', ()=> { try { document.getElementById('focusOverlay').hidden = true; } catch(e){} });

// Extra safety on very early DOM load
document.addEventListener('DOMContentLoaded', ()=>{ const el=document.getElementById('focusOverlay'); if(el){ el.classList.remove('show'); el.setAttribute('hidden',''); }});

window.addEventListener('error', e => { console.error(e.error||e.message); try{ notify('Erro: ' + (e.message||'ver console')); }catch(_){} });
window.addEventListener('unhandledrejection', e => { console.error(e.reason); try{ notify('Falha: ' + (e.reason?.message||'ver console')); }catch(_){} });
on('#refreshReports','click', ()=> { try { renderReports(); notify('Gráficos atualizados.'); } catch(e){ console.error(e); notify('Falha ao atualizar'); } });


// ----- Subject weekly goals UI -----
function renderSubjectGoals() {
  const box = document.getElementById('subjectGoalsBox');
  if (!box) return;
  const goals = state.settings.subjectGoals || {};
  // header
  box.innerHTML = `
    <div class="head">Disciplina</div>
    <div class="head">Meta semanal (min)</div>
    <div class="head">Ação</div>
  `;
  state.subjects.forEach(s => {
    const row = document.createElement('div');
    row.className = 'subject-goals-row';
    row.innerHTML = `
      <div class="name"><span class="chip"><span class="color" style="background:${s.color}"></span> ${s.name}</span></div>
      <div><input type="number" min="0" step="10" value="${goals[s.id]||0}" data-goal="${s.id}" /></div>
      <div><button class="secondary" data-clear="${s.id}">Limpar</button></div>
    `;
    box.appendChild(row);
  });
  // events
  box.addEventListener('input', (e) => {
    const id = e.target?.dataset?.goal;
    if (!id) return;
    const val = Math.max(0, Number(e.target.value)||0);
    state.settings.subjectGoals = { ...(state.settings.subjectGoals||{}), [id]: val };
    saveState();
    // refresh thermometer instantly
    try { renderDashboard(); renderReports(); } catch(e){}
  });
  box.addEventListener('click', (e) => {
    const id = e.target?.dataset?.clear;
    if (!id) return;
    state.settings.subjectGoals = { ...(state.settings.subjectGoals||{}), [id]: 0 };
    renderSubjectGoals();
    saveState();
    try { renderDashboard(); renderReports(); } catch(e){}
  });
}


// ----- Dashboard: subject thermometers -----
function renderThermometers() {
  const box = document.getElementById('subjThermo');
  if (!box) return;
  const ws = weekStart(new Date()).toISOString().slice(0,10);
  const goals = state.settings.subjectGoals || {};
  box.innerHTML = '';
  state.subjects.forEach(s => {
    const min = minutesInWeek(ws, s.id);
    const goal = Math.max(0, Number(goals[s.id]||0));
    const pct = goal ? Math.min(100, Math.round(100*min/goal)) : 0;
    const item = document.createElement('div');
    item.className = 'thermo-item';
    item.innerHTML = `
      <span class="dot" style="background:${s.color}"></span>
      <div class="track"><div class="fill" style="width:${pct}%; background:${s.color}"></div></div>
      <div class="meta">${min} / ${goal||'defina meta'} min</div>
    `;
    box.appendChild(item);
  });
}


// ----- Reports: goal completion chart & narrative enrichment -----
function goalCompletionData(wsISO) {
  const goals = state.settings.subjectGoals || {};
  const labels = state.subjects.map(s=>s.name);
  const colors = state.subjects.map(s=>s.color);
  const data = state.subjects.map(s => {
    const g = Math.max(0, Number(goals[s.id]||0));
    if (!g) return 0;
    const m = minutesInWeek(wsISO, s.id);
    return Math.min(100, Math.round(100*m/g));
  });
  return { labels, data, colors };
}


// ------------------ Profiles ------------------
const PROF_KEY = 'studyflow_profiles';
const ACTIVE_PROF_KEY = 'studyflow_active_profile';
function uuid() { return (crypto.randomUUID?.() || uid()); }

async function digest(text) {
  const enc = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('');
}

async function pbkdf2Key(password, saltHex, iterations=120000) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const salt = new Uint8Array(saltHex.match(/.{1,2}/g).map(b=>parseInt(b,16)));
  return crypto.subtle.deriveKey({ name:'PBKDF2', salt, iterations, hash:'SHA-256' }, base, { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
}
function toHex(buf){ return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join(''); }
function fromHex(hex){ return new Uint8Array(hex.match(/.{1,2}/g).map(b=>parseInt(b,16))); }
function b64(b){ return btoa(String.fromCharCode(...new Uint8Array(b))); }
function ub64(s){ return new Uint8Array(atob(s).split('').map(c=>c.charCodeAt(0))); }

async function encryptJSON(jsonStr, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await pbkdf2Key(password, toHex(salt));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({name:'AES-GCM', iv}, key, new TextEncoder().encode(jsonStr));
  return JSON.stringify({ v:1, alg:'AES-GCM', salt: toHex(salt), iv: toHex(iv), data: b64(ct) });
}
async function decryptJSON(payload, password) {
  const obj = JSON.parse(payload);
  if (!obj || !obj.data || !obj.salt || !obj.iv) throw new Error('Formato inválido');
  const key = await pbkdf2Key(password, obj.salt);
  const pt = await crypto.subtle.decrypt({name:'AES-GCM', iv: fromHex(obj.iv)}, key, ub64(obj.data));
  return new TextDecoder().decode(pt);
}

function loadProfiles() {
  try { return JSON.parse(localStorage.getItem(PROF_KEY) || '[]'); } catch(_){ return []; }
}
function saveProfiles(list) { localStorage.setItem(PROF_KEY, JSON.stringify(list)); }

function activeProfile() {
  try { const id = localStorage.getItem(ACTIVE_PROF_KEY); return loadProfiles().find(p=>p.id===id) || null; } catch(_){ return null; }
}

function stateKeyFor(profileId) { return `studyflow_state::${profileId||'default'}`; }

async function showProfileOverlay() {
  const ov = $('#profileOverlay');
  if (!ov) return;
  // populate select
  const sel = $('#signinProfile'); sel.innerHTML = '';
  const list = loadProfiles();
  list.forEach(p => {
    const opt = document.createElement('option');
    opt.value = p.id; opt.textContent = p.name;
    sel.appendChild(opt);
  });
  ov.classList.add('show');
}

function hideProfileOverlay() { $('#profileOverlay')?.classList.remove('show'); }

function updateProfileBadge(p) {
  $('#currentProfileName').textContent = p?.name || 'Visitante';
  const av = $('#currentProfileAvatar');
  if (av) { av.src = p?.avatar || ''; av.style.background = p?.avatar ? 'none':'#ddd'; }
}

async function signUpProfile(name, password, avatarFile) {
  if (!name || !password || password.length < 4) throw new Error('Informe nome e senha (≥4).');
  const id = uuid();
  const salt = (await digest(id + Date.now())).slice(0,32); // 16 bytes
  const passHash = await digest(password + salt);
  let avatarData = '';
  if (avatarFile) {
    avatarData = await new Promise(res => {
      const r = new FileReader(); r.onload = ()=> res(r.result); r.readAsDataURL(avatarFile);
    });
  }
  const profile = { id, name, avatar: avatarData, salt, passHash };
  const list = loadProfiles(); list.push(profile); saveProfiles(list);
  localStorage.setItem(ACTIVE_PROF_KEY, id);
  // set default gist filename namespaced
  state.settings.ghFilename = `studyflow_${name.toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'')||'perfil'}.json`;
  // move current state into namespaced key
  persistStateToProfile(profile);
  updateProfileBadge(profile);
  return profile;
}

async function signInProfile(id, password) {
  const prof = loadProfiles().find(p=>p.id===id);
  if (!prof) throw new Error('Perfil não encontrado');
  const h = await digest(password + prof.salt);
  if (h !== prof.passHash) throw new Error('Senha incorreta');
  localStorage.setItem(ACTIVE_PROF_KEY, id);
  updateProfileBadge(prof);
  // load state for this profile (if exists) or start fresh
  state = loadStateForProfile(prof.id);
  saveState();
  renderAll();
  return prof;
}

function signOutLock() {
  localStorage.removeItem(ACTIVE_PROF_KEY);
  showProfileOverlay();
}

function persistStateToProfile(profile) {
  try { localStorage.setItem(stateKeyFor(profile.id), JSON.stringify(state)); } catch(_){}
}

function loadStateForProfile(profileId) {
  try {
    const raw = localStorage.getItem(stateKeyFor(profileId));
    if (!raw) return { ...initialState };
    const parsed = JSON.parse(raw);
    const merged = { ...initialState, ...parsed };
    merged.ui.timer = { ...initialState.ui.timer, ...(parsed.ui?.timer || {}), running:false, startedAt:null };
    return merged;
  } catch(e) { return { ...initialState }; }
}

// Bind profile overlay buttons
on('#switchProfile','click', ()=> { showProfileOverlay(); });
on('#signinBtn','click', async ()=> {
  try {
    const id = $('#signinProfile').value;
    const pw = $('#signinPassword').value;
    await signInProfile(id, pw);
    hideProfileOverlay();
    notify('Sessão iniciada.');
  } catch(e){ notify(e.message||'Falha ao entrar'); }
});
on('#signupBtn','click', async ()=> {
  try {
    const name = $('#signupName').value.trim();
    const pw = $('#signupPassword').value;
    const file = $('#signupAvatar').files?.[0] || null;
    const p = await signUpProfile(name, pw, file);
    hideProfileOverlay();
    notify('Perfil criado.');
    state = loadStateForProfile(p.id);
    saveState();
    renderAll();
  } catch(e){ notify(e.message||'Falha ao criar perfil'); }
});

// On startup: require profile if none
window.addEventListener('load', ()=>{
  const ap = activeProfile();
  if (!ap) { showProfileOverlay(); } else { updateProfileBadge(ap); }
});

window.addEventListener('beforeunload', ()=>{ const ap=activeProfile(); if(ap){ localStorage.setItem(stateKeyFor(ap.id), JSON.stringify(state)); }});

// ----- Master password for Advanced (Gist) -----
const MASTER_HASH_KEY = 'studyflow_master_hash';
let __advancedUnlocked = false;

async function sha256Hex(txt){
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function setMasterPasswordInteractive(){
  const a = window.prompt('Defina uma senha mestre (guarde-a com segurança):');
  if (!a || a.length < 4) { alert('Senha muito curta.'); return false; }
  const b = window.prompt('Confirme a senha mestre:');
  if (b !== a) { alert('As senhas não coincidem.'); return false; }
  localStorage.setItem(MASTER_HASH_KEY, await sha256Hex(a));
  window.__lastMaster = a;
  return true;
}
async function unlockAdvancedInteractive(){
  const saved = localStorage.getItem(MASTER_HASH_KEY);
  if (!saved) {
    const ok = await setMasterPasswordInteractive();
    if (!ok) return false;
    __advancedUnlocked = true;
  } else {
    const pw = window.prompt('Digite a senha mestre:');
    if (!pw) return false;
    const h = await sha256Hex(pw);
    if (h !== saved) { alert('Senha incorreta.'); return false; }
    window.__lastMaster = pw;
    __advancedUnlocked = true;
  }
  const box = document.getElementById('advancedSync');
  if (box) { box.classList.remove('advanced-locked'); box.style.filter='none'; box.style.pointerEvents='auto'; }
  return true;
}
on('#unlockAdvanced','click', ()=> { unlockAdvancedInteractive(); });

// ----- Profile overlay close handlers -----
on('#profileClose','click', ()=> { hideProfileOverlay(); });
const _profOv = document.getElementById('profileOverlay');
if (_profOv){
  _profOv.addEventListener('click', (e)=> { if (e.target === _profOv) hideProfileOverlay(); });
  const card = _profOv.querySelector('.profile-card');
  if (card) card.addEventListener('click', (e)=> e.stopPropagation());
}
