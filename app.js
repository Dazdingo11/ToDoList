// CONFIG //
const STORAGE_KEY = 'todo_tasks_v3';
const PREVIEW_LEN = 120;           
const LONG_TEXT_THRESHOLD = 140;   
const HISTORY_LIMIT = 3;           

// STATE //

const tasks = [];

let currentFilter = 'all';        
let currentSort = 'created';      
let searchQuery = '';            

const undoStack = [];
const redoStack = [];


const expandedTasks = new Set();

// DOM //
const form = document.getElementById('add-task-form');
const inputTitle = document.getElementById('task-title-input');
const inputDesc = document.getElementById('task-desc-input');
const inputPriority = document.getElementById('priority-input');
const inputDue = document.getElementById('due-input');

const statusMessage = document.getElementById('status-message');
const taskList = document.getElementById('task-list');
const emptyState = document.getElementById('empty-state');

const countEl = document.getElementById('task-count');
const searchInput = document.getElementById('search-input');
const sortSelect = document.getElementById('sort-select');
const clearCompletedBtn = document.getElementById('clear-completed');

// Confirm modal //
const confirmOverlay = document.getElementById('confirm-overlay');
const confirmTitleEl = document.getElementById('confirm-title');
const confirmMsgEl = document.getElementById('confirm-message');
const confirmDetailEl = document.getElementById('confirm-detail');
const confirmCancelBtn = document.getElementById('confirm-cancel');
const confirmOkBtn = document.getElementById('confirm-ok');
const confirmCloseBtn = document.getElementById('confirm-close');

// History Undo/Redo bar //
const historyBar = document.getElementById('history-bar');
const historyText = document.getElementById('history-text');
const undoBtn = document.getElementById('undo-button');
const redoBtn = document.getElementById('redo-button');

// HELPERS //
const normalize = s => (s ?? '').trim().replace(/\s+/g, ' ');
const keyOf = s => normalize(s).toLowerCase();
const ellipsize = (s, n = PREVIEW_LEN) => (s && s.length > n ? s.slice(0, n) + '…' : s);
const uuid = () => (crypto?.randomUUID ? crypto.randomUUID() : 'id-' + Math.random().toString(36).slice(2));
const isValidDateString = s => !!s && !Number.isNaN(new Date(s).valueOf());
const isTodayOrFuture = s => {
  if (!isValidDateString(s)) return false;
  const d = new Date(s); d.setHours(0,0,0,0);
  const t = new Date(); t.setHours(0,0,0,0);
  return d >= t;
};

// STORAGE //
let saveScheduled = false;
function saveTasks() {
  if (saveScheduled) return;
  saveScheduled = true;
  setTimeout(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks)); } catch {}
    saveScheduled = false;
  }, 50);
}
function loadTasks() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (Array.isArray(arr)) {
      arr.forEach(t => {
        tasks.push({
          id: t.id || uuid(),
          title: typeof t.title === 'string' ? t.title : '',
          description: typeof t.description === 'string' ? t.description : '',
          done: !!t.done,
          createdAt: typeof t.createdAt === 'number' ? t.createdAt : Date.now(),
          priority: ['low', 'normal', 'high'].includes(t.priority) ? t.priority : 'normal',
          due: t.due && isValidDateString(t.due) ? t.due : null
        });
      });
    }
  } catch {}
}

function setStatus(msg = '', isError = false) {
  statusMessage.textContent = ellipsize(msg);
  statusMessage.style.color = isError ? 'var(--danger)' : 'var(--muted)';
}

// CONFIRM MODAL //
let isConfirmOpen = false;

function confirmDialog({ title = 'Please confirm', message = '', detail = '', okText = 'Confirm', cancelText = 'Cancel' }) {
  return new Promise(resolve => {
    if (isConfirmOpen) {
      return resolve(false);
    }

    isConfirmOpen = true;

    const prevFocus = document.activeElement;

    // Populate modal content //
    confirmTitleEl.textContent = title;
    confirmMsgEl.textContent = message;
    confirmDetailEl.textContent = detail || '';
    confirmOkBtn.textContent = okText;
    confirmCancelBtn.textContent = cancelText;

    confirmOverlay.hidden = false;

    const modal = confirmOverlay.querySelector('.confirm-modal');
    const stop = (e) => e.stopPropagation();
    modal.addEventListener('click', stop);

    // Handlers //
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    const onKey = (e) => {
      if (e.key === 'Escape') cleanup(false);
      else if (e.key === 'Enter') cleanup(true);
    };
    const onOverlayClick = () => cleanup(false);

    // Wire up listeners //
    confirmOkBtn.addEventListener('click', onOk);
    confirmCancelBtn.addEventListener('click', onCancel);
    confirmCloseBtn?.addEventListener('click', onCancel);
    window.addEventListener('keydown', onKey);
    confirmOverlay.addEventListener('click', onOverlayClick);

    confirmOkBtn.focus();

    function cleanup(result) {
      if (!isConfirmOpen) return;
      isConfirmOpen = false;

      // Remove listeners //
      confirmOkBtn.removeEventListener('click', onOk);
      confirmCancelBtn.removeEventListener('click', onCancel);
      confirmCloseBtn?.removeEventListener('click', onCancel);
      window.removeEventListener('keydown', onKey);
      confirmOverlay.removeEventListener('click', onOverlayClick);
      modal.removeEventListener('click', stop);


      confirmOverlay.hidden = true;

  
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();

      resolve(result);
    }
  });
}

// FILTERS & SORT //
function sortWeightPriority(p) { return p === 'low' ? 0 : p === 'normal' ? 1 : 2; } // low->normal->high

function bySort(a, b) {
  switch (currentSort) {
    case 'alpha':
      return a.title.localeCompare(b.title);
    case 'due': {
      const ad = a.due ? new Date(a.due).getTime() : Infinity;
      const bd = b.due ? new Date(b.due).getTime() : Infinity;
      return ad - bd;
    }
    case 'priority':
      return sortWeightPriority(a.priority) - sortWeightPriority(b.priority);
    case 'created':
    default:
      return a.createdAt - b.createdAt;
  }
}

function filteredTasks() {
  let out = tasks.slice();
  if (currentFilter === 'active') out = out.filter(t => !t.done);
  if (currentFilter === 'completed') out = out.filter(t => t.done);
  if (searchQuery) out = out.filter(t => keyOf(t.title).startsWith(searchQuery));
  out.sort(bySort);
  return out;
}

function updateCount() {
  const active = tasks.filter(t => !t.done).length;
  const total = tasks.length;
  countEl.textContent = total ? `${active} remaining of ${total}` : '';
}

// VALIDATION & DUPLICATES //
function titleExists(title, exceptId = null) {
  const k = keyOf(title);
  return tasks.some(t => keyOf(t.title) === k && t.id !== exceptId);
}

// HISTORY UNDO/REDO //
function updateHistoryBar(message = '') {
  const hasAny = undoStack.length || redoStack.length;
  historyBar.hidden = !hasAny;
  historyText.textContent = message ? ellipsize(message) : '';
  undoBtn.disabled = undoStack.length === 0;
  redoBtn.disabled = redoStack.length === 0;
}
function pushUndo(action, message = '') {
  undoStack.push(action);
  if (undoStack.length > HISTORY_LIMIT) undoStack.shift();

  redoStack.length = 0;
  updateHistoryBar(message || 'Action saved. You can undo.');
}
function doUndo() {
  if (!undoStack.length) return;
  const action = undoStack.pop();
  const inverse = performAction(action);
  if (inverse) {
    redoStack.push(inverse);
    if (redoStack.length > HISTORY_LIMIT) redoStack.shift();
  }
  updateHistoryBar('Undone.');
  render(); saveTasks();
}
function doRedo() {
  if (!redoStack.length) return;
  const action = redoStack.pop();
  const inverse = performAction(action);
  if (inverse) {
    undoStack.push(inverse);
    if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
  }
  updateHistoryBar('Redone.');
  render(); saveTasks();
}

// Action performer //
function performAction(action) {
  switch (action.type) {
    case 'restore': {

      const ids = [];
      action.list.forEach(({ task, index }) => {
        const insertAt = clamp(index, 0, tasks.length);
        tasks.splice(insertAt, 0, task);
        ids.push(task.id);
      });

      return { type: 'delete', list: action.list.map(({ task }) => ({ task, index: -1 })) };
    }
    case 'delete': {

      const idsSet = new Set(action.list.map(x => x.task.id));
      const captured = [];
      for (let i = tasks.length - 1; i >= 0; i--) {
        if (idsSet.has(tasks[i].id)) {
          captured.push({ task: tasks[i], index: i });
          tasks.splice(i, 1);
        }
      }
      captured.reverse();

      return { type: 'restore', list: captured };
    }
    case 'applyEdit': {
      const t = tasks.find(x => x.id === action.id);
      if (!t) return null;
      const prev = { title: t.title, description: t.description, priority: t.priority, due: t.due };
      t.title = action.data.title;
      t.description = action.data.description;
      t.priority = action.data.priority;
      t.due = action.data.due || null;
      return { type: 'applyEdit', id: t.id, data: prev };
    }
    default:
      return null;
  }
}
function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }

// MAIN FUNCTIONS //
async function addTask(title, description, priority, dueStr) {
  const cleanTitle = normalize(title);
  const cleanDesc = (description ?? '').trimEnd(); 
  if (!cleanTitle) return setStatus('Please enter a non-empty title.', true);
  if (titleExists(cleanTitle)) return setStatus('That title already exists.', true);
  if (dueStr && !isTodayOrFuture(dueStr)) return setStatus('Due date cannot be in the past.', true);

  const due = isValidDateString(dueStr) ? new Date(dueStr) : null;
  tasks.push({
    id: uuid(),
    title: cleanTitle,
    description: cleanDesc,
    done: false,
    createdAt: Date.now(),
    priority: ['low','normal','high'].includes(priority) ? priority : 'normal',
    due: due ? due.toISOString().slice(0,10) : null
  });

  render(); saveTasks(); setStatus('Task added.');
}

async function requestDeleteTask(id) {
  const t = tasks.find(x => x.id === id);
  if (!t) return;

  const ok = await confirmDialog({
    title: 'Delete task',
    message: 'Are you sure you want to delete this task?',
    detail: `Title: "${ellipsize(t.title, 60)}"`,
    okText: 'Delete',
    cancelText: 'Cancel'
  });
  if (!ok) return;

  // Build action "delete" for this task //
  const action = { type: 'delete', list: [{ task: t, index: -1 }] };
  const inverse = performAction(action); 
  if (inverse) pushUndo(inverse, 'Task deleted. You can undo.');
  render(); saveTasks();
  setStatus('Task deleted.');
}

async function requestClearCompleted() {
  const completed = tasks
    .map((t, i) => ({ task: t, index: i }))
    .filter(({ task }) => task.done);
  if (!completed.length) {
    setStatus('No completed tasks to clear.');
    return;
  }

  const ok = await confirmDialog({
    title: 'Clear completed tasks',
    message: 'Are you sure you want to remove all completed tasks?',
    detail: `This will remove ${completed.length} completed task(s).`,
    okText: 'Clear',
    cancelText: 'Cancel'
  });
  if (!ok) return;

  // Build action "delete" for all completed tasks //
  const action = { type: 'delete', list: completed };
  const inverse = performAction(action); 
  if (inverse) pushUndo(inverse, 'Completed tasks cleared. You can undo.');
  render(); saveTasks();
  setStatus('Completed tasks cleared.');
}

async function requestSaveEdit(task, nextData) {
  // Validate //
  if (!normalize(nextData.title)) return setStatus('Title cannot be empty.', true);
  if (titleExists(nextData.title, task.id)) return setStatus('Another task with that title exists.', true);
  if (nextData.due && !isTodayOrFuture(nextData.due)) return setStatus('Due date cannot be in the past.', true);

  const changed =
    keyOf(nextData.title) !== keyOf(task.title) ||
    (nextData.description ?? '') !== (task.description ?? '') ||
    nextData.priority !== task.priority ||
    (nextData.due || null) !== (task.due || null);

  if (!changed) {
    setStatus('No changes made.');
    render(); 
    return;
  }

  const ok = await confirmDialog({
    title: 'Save changes',
    message: 'Are you sure you want to save these changes?',
    detail: `Title: "${ellipsize(task.title, 60)}" → "${ellipsize(nextData.title, 60)}"`,
    okText: 'Save',
    cancelText: 'Cancel'
  });
  if (!ok) { setStatus('Edit canceled.'); render(); return; }

  // Apply edit via action //
  const action = { type: 'applyEdit', id: task.id, data: {
    title: normalize(nextData.title),
    description: (nextData.description ?? '').trimEnd(),
    priority: nextData.priority,
    due: nextData.due || null
  }};
  const inverse = performAction(action);
  if (inverse) pushUndo(inverse, 'Changes saved. You can undo.');
  render(); saveTasks();
  setStatus('Task updated.');
}

// RENDER //
function render() {
  taskList.innerHTML = '';

  const view = filteredTasks();
  if (!view.length) {
    taskList.append(emptyState.content.cloneNode(true));
    updateCount();
    updateHistoryBar('');
    return;
  }

  const frag = document.createDocumentFragment();

  for (const task of view) {
    const li = document.createElement('li');
    li.className = 'task-item' + (task.done ? ' task-done' : '');
    li.dataset.id = task.id;

    // Left side //
    const left = document.createElement('div');
    left.className = 'task-left';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!task.done;
    checkbox.addEventListener('change', () => {
      task.done = !task.done;
      render(); saveTasks();
    });

    const textWrap = document.createElement('div');

    const titleEl = document.createElement('div');
    titleEl.className = 'task-title';
    titleEl.textContent = task.title;

    const descEl = document.createElement('div');
    descEl.className = 'task-text';
    descEl.textContent = task.description || '';
    const needsClamp = (task.description || '').length > LONG_TEXT_THRESHOLD;
    const isExpanded = expandedTasks.has(task.id);
    if (needsClamp && !isExpanded) descEl.classList.add('is-clamped');

    textWrap.append(titleEl);
    // Show Description label //
    if (task.description) {
      const label = document.createElement('div');
      label.className = 'task-meta';
      const labelSpan = document.createElement('span');
      labelSpan.className = 'badge';
      labelSpan.textContent = 'Description';
      label.append(labelSpan);
      textWrap.append(label, descEl);

      if (needsClamp) {
        const toggleBtn = document.createElement('button');
        toggleBtn.className = 'button button-neutral text-toggle';
        toggleBtn.type = 'button';
        toggleBtn.textContent = isExpanded ? 'Show less' : 'Show more';
        toggleBtn.addEventListener('click', () => {
          if (expandedTasks.has(task.id)) expandedTasks.delete(task.id);
          else expandedTasks.add(task.id);
          render();
        });
        textWrap.append(toggleBtn);
      }
    }

    const meta = document.createElement('div');
    meta.className = 'task-meta';

    const priBadge = document.createElement('span');
    priBadge.className = 'badge badge-priority-' + task.priority;
    priBadge.textContent = `Priority: ${task.priority[0].toUpperCase()}${task.priority.slice(1)}`;
    meta.appendChild(priBadge);

    if (task.due) {
      const dueBadge = document.createElement('span');
      dueBadge.className = 'badge';
      const today = new Date(); today.setHours(0,0,0,0);
      const dueDate = new Date(task.due);
      const overdue = dueDate < today && !task.done;
      if (overdue) dueBadge.classList.add('badge-overdue');
      dueBadge.textContent = `Due: ${task.due}`;
      meta.appendChild(dueBadge);
    }

    textWrap.append(meta);
    left.append(checkbox, textWrap);

    // Actions //
    const actions = document.createElement('div');
    actions.className = 'task-actions';

    const editBtn = document.createElement('button');
    editBtn.className = 'button button-neutral';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', () => enterEditMode(li, task));

    const delBtn = document.createElement('button');
    delBtn.className = 'button button-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => requestDeleteTask(task.id));

    actions.append(editBtn, delBtn);

    li.append(left, actions);
    frag.append(li);
  }

  taskList.append(frag);
  applyDragHandlers(); 
  updateCount();
  updateHistoryBar('');
}

// EDIT MODE //
function enterEditMode(listItem, task) {
  listItem.innerHTML = '';

  // Title //
  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.value = task.title;
  titleInput.className = 'task-input-edit';

  // Description //
  const descInput = document.createElement('textarea');
  descInput.rows = 4;
  descInput.value = task.description || '';
  descInput.className = 'task-input-edit';

  // Priority //
  const priSelect = document.createElement('select');
  priSelect.innerHTML = `
    <option value="low">Priority: Low</option>
    <option value="normal">Priority: Normal</option>
    <option value="high">Priority: High</option>`;
  priSelect.value = task.priority;

  // Due date //
  const dueInput = document.createElement('input');
  dueInput.type = 'date';
  if (task.due) dueInput.value = task.due;

  // Group labels //
  const wrap = document.createElement('div');
  wrap.style.display = 'grid';
  wrap.style.gap = '8px';

  wrap.append(makeLabeled('Title', titleInput));
  wrap.append(makeLabeled('Description', descInput));
  wrap.append(makeLabeled('Priority', priSelect));
  wrap.append(makeLabeled('Due date', dueInput));

  const actions = document.createElement('div');
  actions.className = 'task-actions';

  const saveBtn = document.createElement('button');
  saveBtn.className = 'button button-primary';
  saveBtn.textContent = 'Save';

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'button button-warning';
  cancelBtn.textContent = 'Cancel';

  actions.append(saveBtn, cancelBtn);
  listItem.append(wrap, actions);
  titleInput.select();

  const save = async () => {
    await requestSaveEdit(task, {
      title: titleInput.value,
      description: descInput.value,
      priority: priSelect.value,
      due: dueInput.value || null
    });
  };

  saveBtn.addEventListener('click', save);
  cancelBtn.addEventListener('click', () => { render(); setStatus('Edit canceled.'); });
  titleInput.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } });
  descInput.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } });
}

function makeLabeled(labelText, controlEl) {
  const box = document.createElement('div');
  const label = document.createElement('div');
  label.className = 'field-label';
  label.textContent = labelText;
  box.append(label, controlEl);
  return box;
}

// DRAG-AND-DROP //
function canDrag() {
  return currentFilter === 'all' && !searchQuery && currentSort === 'created';
}
function applyDragHandlers() {
  // remove any previous bindings //
  taskList.removeEventListener('dragstart', onListDragStart);
  taskList.removeEventListener('dragover', onListDragOver);
  taskList.removeEventListener('drop', onListDrop);

  // set draggable flags //
  Array.from(taskList.children).forEach(li => (li.draggable = false));
  if (!canDrag()) return;

  Array.from(taskList.children).forEach(li => (li.draggable = true));
  taskList.addEventListener('dragstart', onListDragStart);
  taskList.addEventListener('dragover', onListDragOver);
  taskList.addEventListener('drop', onListDrop);
}
let dragId = null;
function onListDragStart(e) {
  const li = e.target.closest('li.task-item');
  if (!li) return;
  dragId = li.dataset.id;
  e.dataTransfer.setData('text/plain', dragId); 
  e.dataTransfer.effectAllowed = 'move';
}
function onListDragOver(e) {
  if (!canDrag()) return;

  // Clear any leftover //
  Array.from(taskList.children).forEach(el => {
    el.style.borderTop = '';
    el.style.borderBottom = '';
  });

  const li = e.target.closest('li.task-item');
  if (!li) return;

  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';

  // Draw hint //
  const rect = li.getBoundingClientRect();
  const before = e.clientY < rect.top + rect.height / 2;
  li.style.borderTop = before ? '2px solid var(--ring)' : '';
  li.style.borderBottom = !before ? '2px solid var(--ring)' : '';
}
function onListDrop(e) {
  if (!canDrag()) return;
  e.preventDefault();
  const targetLi = e.target.closest('li.task-item');
  if (!targetLi || !dragId) return;

  // clear borders //
  Array.from(taskList.children).forEach(el => { el.style.borderTop = ''; el.style.borderBottom = ''; });

  const targetId = targetLi.dataset.id;
  if (targetId === dragId) { dragId = null; return; }

  const fromIndex = tasks.findIndex(t => t.id === dragId);
  const toIndexBase = tasks.findIndex(t => t.id === targetId);
  if (fromIndex < 0 || toIndexBase < 0) { dragId = null; return; }

  const rect = targetLi.getBoundingClientRect();
  const insertBefore = e.clientY < rect.top + rect.height / 2;

  let toIndex = toIndexBase + (insertBefore ? 0 : 1);
  const [moved] = tasks.splice(fromIndex, 1);
  if (toIndex > fromIndex) toIndex--;
  tasks.splice(toIndex, 0, moved);


  tasks.forEach((t, i) => { t.createdAt = i; });

  dragId = null;
  render(); saveTasks();
  setStatus('Tasks reordered.');
}

// EVENTS //
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  await addTask(inputTitle.value, inputDesc.value, inputPriority.value, inputDue.value);
  form.reset();
  inputTitle.focus();
});

searchInput.addEventListener('input', () => {
  searchQuery = keyOf(searchInput.value);
  render();
});

sortSelect.addEventListener('change', () => { currentSort = sortSelect.value; render(); });

document.querySelectorAll('[data-filter]').forEach(btn => {
  btn.addEventListener('click', () => {
    currentFilter = btn.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach(b => b.classList.remove('is-current'));
    btn.classList.add('is-current');
    render();
  });
});

clearCompletedBtn.addEventListener('click', () => { requestClearCompleted(); });

undoBtn.addEventListener('click', () => doUndo());
redoBtn.addEventListener('click', () => doRedo());


const mo = new MutationObserver(() => {
  taskList.setAttribute('aria-busy', 'true');
  requestAnimationFrame(() => taskList.removeAttribute('aria-busy'));
});
mo.observe(taskList, { childList: true });

// INIT //
loadTasks();
render();


