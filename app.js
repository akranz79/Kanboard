/**
 * app.js — KanbanFlow
 * Lógica principal: fetch, CRUD, Drag & Drop, Modal, Toast
 *
 * Fluxo:
 *  1. init() → loadCards() via GET ao Apps Script
 *  2. renderBoard() distribui cards por coluna
 *  3. Drag & Drop nativo HTML5 move cards e faz PATCH (updateCardStatus)
 *  4. Modal abre para criar (POST) ou editar (PUT) via saveCard()
 *  5. deleteCard() envia DELETE request
 */

'use strict';

/* ─────────────────────────────────────────────────────────────
   CONFIGURAÇÃO — substitua pelo URL do seu Web App publicado
   ──────────────────────────────────────────────────────────── */
const CONFIG = {
  /**
   * URL do Web App do Google Apps Script após deploy.
   * Exemplo: 'https://script.google.com/macros/s/AKfycb.../exec'
   *
   * MODO DEMO: quando APPS_SCRIPT_URL estiver vazio ou null,
   * o app roda em modo offline com dados locais (localStorage).
   */
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbzbq-Ek7oyBgl2IR9vOm4taPC6z7CXEK2eeg_UhcpBV-ifK2axODDfjk3_t7u4dWDrqWg/exec',   // ← cole aqui seu URL após o deploy

  /** Quantidade máxima de tentativas em falha de rede */
  MAX_RETRIES: 2,

  /** Delay base entre tentativas (ms) */
  RETRY_DELAY: 1000,
};

/* ─────────────────────────────────────────────────────────────
   ESTADO GLOBAL
   ──────────────────────────────────────────────────────────── */
let state = {
  cards: [],          // Array de objetos card
  draggedCard: null,  // Card sendo arrastado
  isOnline: !!CONFIG.APPS_SCRIPT_URL,
};

/* ─────────────────────────────────────────────────────────────
   REFERÊNCIAS DOM
   ──────────────────────────────────────────────────────────── */
const DOM = {
  loadingOverlay: document.getElementById('loading-overlay'),
  syncStatus:     document.getElementById('sync-status'),
  syncLabel:      document.querySelector('.sync-label'),
  toastContainer: document.getElementById('toast-container'),
  modalBackdrop:  document.getElementById('modal-backdrop'),
  modalTitle:     document.getElementById('modal-title'),
  btnRefresh:     document.getElementById('btn-refresh'),

  // Listas de cards por status
  lists: {
    'To Do':       document.getElementById('list-todo'),
    'In Progress': document.getElementById('list-inprogress'),
    'Done':        document.getElementById('list-done'),
  },

  // Contadores de badge por coluna
  counts: {
    'To Do':       document.getElementById('count-todo'),
    'In Progress': document.getElementById('count-inprogress'),
    'Done':        document.getElementById('count-done'),
  },

  // Modal form fields
  cardId:          document.getElementById('card-id'),
  cardStatus:      document.getElementById('card-status'),
  cardInitStatus:  document.getElementById('card-initial-status'),
  cardTitulo:      document.getElementById('card-titulo'),
  cardDesc:        document.getElementById('card-descricao'),
  tituloChar:      document.getElementById('titulo-char'),
  descChar:        document.getElementById('desc-char'),

  // Modal buttons
  btnSave:         document.getElementById('btn-save-card'),
  btnDelete:       document.getElementById('btn-delete-card'),
  btnClose:        document.getElementById('modal-close'),
  btnCancel:       document.getElementById('btn-cancel-modal'),
};

/* ─────────────────────────────────────────────────────────────
   INICIALIZAÇÃO
   ──────────────────────────────────────────────────────────── */
async function init() {
  setupEventListeners();
  await loadCards();
}

/* ─────────────────────────────────────────────────────────────
   EVENT LISTENERS
   ──────────────────────────────────────────────────────────── */
function setupEventListeners() {
  // Botões "Adicionar" em cada coluna
  document.querySelectorAll('.btn-add-card').forEach(btn => {
    btn.addEventListener('click', () => openModal(null, btn.dataset.column));
  });

  // Botão Refresh
  DOM.btnRefresh.addEventListener('click', () => loadCards());

  // Drag & drop nas listas (drop zones)
  Object.entries(DOM.lists).forEach(([status, listEl]) => {
    listEl.addEventListener('dragover',  onDragOver);
    listEl.addEventListener('dragleave', onDragLeave);
    listEl.addEventListener('drop',      (e) => onDrop(e, status));
  });

  // Modal: fechar
  DOM.btnClose.addEventListener('click',   closeModal);
  DOM.btnCancel.addEventListener('click',  closeModal);
  DOM.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === DOM.modalBackdrop) closeModal();
  });

  // Modal: salvar
  DOM.btnSave.addEventListener('click', saveCard);

  // Modal: deletar
  DOM.btnDelete.addEventListener('click', () => {
    const id = DOM.cardId.value;
    if (id) deleteCard(id);
  });

  // Contadores de caracteres
  DOM.cardTitulo.addEventListener('input', () =>
    updateCharCount(DOM.cardTitulo, DOM.tituloChar, 120)
  );
  DOM.cardDesc.addEventListener('input', () =>
    updateCharCount(DOM.cardDesc, DOM.descChar, 500)
  );

  // ESC fecha modal
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
    if (e.key === 'Enter' && e.ctrlKey && !DOM.modalBackdrop.hidden) saveCard();
  });
}

/* ─────────────────────────────────────────────────────────────
   NETWORK — FETCH COM RETRY
   ──────────────────────────────────────────────────────────── */

/**
 * Wrapper de fetch com retry automático.
 * @param {string} url
 * @param {RequestInit} options
 * @param {number} retries
 * @returns {Promise<any>} JSON parseado
 */
async function fetchWithRetry(url, options = {}, retries = CONFIG.MAX_RETRIES) {
  try {
    const response = await fetch(url, options);
    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(`HTTP ${response.status}: ${response.statusText}. Resposta do servidor: ${errorBody.substring(0, 200)}...`);
    }
    const text = await response.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      // Se o parse do JSON falhar, a resposta do Apps Script provavelmente é uma página de erro HTML.
      throw new Error(`A resposta do servidor não é um JSON válido. Início da resposta: ${text.substring(0, 200)}...`);
    }
  } catch (err) {
    if (retries > 0) {
      await sleep(CONFIG.RETRY_DELAY);
      return fetchWithRetry(url, options, retries - 1);
    }
    throw err;
  }
}

/* ─────────────────────────────────────────────────────────────
   CRUD — CARREGAR CARDS (GET)
   ──────────────────────────────────────────────────────────── */

/**
 * Busca todos os cards do Apps Script (GET) ou localStorage (offline).
 */
async function loadCards() {
  setLoading(true);
  setSyncStatus('syncing', 'Sincronizando...');

  try {
    if (state.isOnline && CONFIG.APPS_SCRIPT_URL) {
      // ── MODO ONLINE: busca do Google Sheets ─────────────────
      const data = await fetchWithRetry(
        `${CONFIG.APPS_SCRIPT_URL}?action=getCards`,
        { method: 'GET', mode: 'cors' }
      );

      if (data && Array.isArray(data.cards)) {
        state.cards = data.cards;
        persistLocal(state.cards);           // salva backup local
        setSyncStatus('synced', 'Sincronizado');
      } else {
        throw new Error('Formato de resposta inesperado');
      }
    } else {
      // ── MODO OFFLINE / DEMO: usa localStorage ───────────────
      state.cards = loadLocal();
      setSyncStatus('offline', 'Modo demo');
    }

    renderBoard();
  } catch (err) {
    console.error('[KanbanFlow] Erro ao carregar cards:', err);
    // Tenta recuperar do localStorage
    const cached = loadLocal();
    if (cached.length > 0) {
      state.cards = cached;
      renderBoard();
      showToast('⚠️ Usando dados em cache. Verifique a conexão.', 'warning');
    } else {
      showToast('❌ Falha ao carregar dados: ' + err.message, 'error');
    }
    setSyncStatus('error', 'Erro de conexão');
  } finally {
    setLoading(false);
  }
}

/* ─────────────────────────────────────────────────────────────
   CRUD — SALVAR CARD (POST para criar, PUT para editar)
   ──────────────────────────────────────────────────────────── */

/**
 * Lê o modal e envia payload para criar ou editar um card.
 */
async function saveCard() {
  const titulo = DOM.cardTitulo.value.trim();
  const descricao = DOM.cardDesc.value.trim();
  const status = DOM.cardStatus.value;
  const id = DOM.cardId.value;

  // Validação básica
  if (!titulo) {
    DOM.cardTitulo.focus();
    DOM.cardTitulo.classList.add('shake');
    setTimeout(() => DOM.cardTitulo.classList.remove('shake'), 500);
    showToast('⚠️ Título é obrigatório!', 'warning');
    return;
  }

  const isEditing = !!id;

  // Monta payload conforme especificado
  const payload = {
    action:    isEditing ? 'updateCard' : 'createCard',
    id:        isEditing ? id : generateId(),
    status,
    titulo,
    descricao,
    ordem:     isEditing
      ? (state.cards.find(c => c.id === id)?.ordem ?? 0)
      : state.cards.filter(c => c.status === status).length + 1,
    criadoEm:  isEditing
      ? (state.cards.find(c => c.id === id)?.criadoEm ?? new Date().toISOString())
      : new Date().toISOString(),
  };

  // Feedback visual imediato (optimistic update)
  if (isEditing) {
    const idx = state.cards.findIndex(c => c.id === id);
    if (idx !== -1) state.cards[idx] = { ...state.cards[idx], ...payload };
  } else {
    state.cards.push(payload);
  }

  renderBoard();
  closeModal();
  showToast(isEditing ? '✏️ Card atualizado!' : '✅ Card criado!', 'success');

  // Persiste localmente
  persistLocal(state.cards);

  // Envia ao backend (não bloqueia a UI)
  if (state.isOnline && CONFIG.APPS_SCRIPT_URL) {
    try {
      await fetchWithRetry(CONFIG.APPS_SCRIPT_URL, {
        method:  'POST',
        mode:    'cors',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
      });
    } catch (err) {
      console.error('[KanbanFlow] Erro ao salvar card:', err);
      showToast('⚠️ Salvo localmente. Falha ao sincronizar.', 'warning');
    }
  }
}

/* ─────────────────────────────────────────────────────────────
   CRUD — ATUALIZAR STATUS (drag & drop)
   ──────────────────────────────────────────────────────────── */

/**
 * Atualiza o status de um card após drag & drop.
 * @param {string} cardId
 * @param {string} newStatus
 */
async function updateCardStatus(cardId, newStatus) {
  const card = state.cards.find(c => c.id === cardId);
  if (!card || card.status === newStatus) return;

  const oldStatus = card.status;
  card.status = newStatus;

  // Recalcula ordens na coluna destino
  const cardsInTarget = state.cards.filter(c => c.status === newStatus);
  cardsInTarget.forEach((c, i) => { c.ordem = i + 1; });

  renderBoard();
  persistLocal(state.cards);
  showToast(`🔄 Movido para "${statusLabel(newStatus)}"`, 'info');

  if (state.isOnline && CONFIG.APPS_SCRIPT_URL) {
    const payload = {
      action: 'updateCard',
      id:     cardId,
      status: newStatus,
      titulo: card.titulo,
      descricao: card.descricao,
      ordem:  card.ordem,
    };

    try {
      await fetchWithRetry(CONFIG.APPS_SCRIPT_URL, {
        method:  'POST',
        mode:    'cors',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(payload),
      });
    } catch (err) {
      // Rollback em caso de falha na rede
      console.error('[KanbanFlow] Erro ao atualizar status:', err);
      card.status = oldStatus;
      renderBoard();
      showToast('❌ Falha ao sincronizar. Revertendo.', 'error');
    }
  }
}

/* ─────────────────────────────────────────────────────────────
   CRUD — DELETAR CARD
   ──────────────────────────────────────────────────────────── */

/**
 * Remove um card pelo ID.
 * @param {string} cardId
 */
async function deleteCard(cardId) {
  const card = state.cards.find(c => c.id === cardId);
  if (!card) return;

  if (!confirm(`Excluir o card "${card.titulo}"? Esta ação não pode ser desfeita.`)) return;

  // Remove da state (optimistic)
  state.cards = state.cards.filter(c => c.id !== cardId);
  renderBoard();
  closeModal();
  persistLocal(state.cards);
  showToast('🗑️ Card excluído!', 'success');

  if (state.isOnline && CONFIG.APPS_SCRIPT_URL) {
    try {
      await fetchWithRetry(CONFIG.APPS_SCRIPT_URL, {
        method:  'POST',
        mode:    'cors',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ action: 'deleteCard', id: cardId }),
      });
    } catch (err) {
      console.error('[KanbanFlow] Erro ao deletar card:', err);
      showToast('⚠️ Falha ao sincronizar exclusão.', 'warning');
    }
  }
}

/* ─────────────────────────────────────────────────────────────
   RENDERIZAÇÃO DO BOARD
   ──────────────────────────────────────────────────────────── */

/**
 * Distribui todos os cards no board por status e atualiza badges.
 */
function renderBoard() {
  const statuses = ['To Do', 'In Progress', 'Done'];

  statuses.forEach(status => {
    const listEl  = DOM.lists[status];
    const countEl = DOM.counts[status];

    // Filtra e ordena por ordem
    const cardsInCol = state.cards
      .filter(c => c.status === status)
      .sort((a, b) => (a.ordem ?? 0) - (b.ordem ?? 0));

    // Limpa a lista
    listEl.innerHTML = '';

    if (cardsInCol.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <span class="empty-state-icon">${emptyIcon(status)}</span>
          <span>Nenhum card aqui.<br>Clique em "+ Adicionar".</span>
        </div>`;
    } else {
      cardsInCol.forEach(card => {
        listEl.appendChild(createCardElement(card));
      });
    }

    // Atualiza badge contador
    countEl.textContent = cardsInCol.length;
  });
}

/**
 * Cria o elemento DOM de um card.
 * @param {Object} card
 * @returns {HTMLElement}
 */
function createCardElement(card) {
  const article = document.createElement('article');
  article.className = 'card';
  article.setAttribute('draggable', 'true');
  article.setAttribute('data-id', card.id);
  article.setAttribute('data-status', card.status);
  article.setAttribute('role', 'listitem');
  article.setAttribute('aria-label', `Card: ${card.titulo}`);
  article.setAttribute('tabindex', '0');

  const dateStr = formatDate(card.criadoEm);

  article.innerHTML = `
    <h3 class="card-title">${escapeHtml(card.titulo)}</h3>
    ${card.descricao
      ? `<p class="card-desc">${escapeHtml(card.descricao)}</p>`
      : ''}
    <div class="card-footer">
      <span class="card-date" title="Criado em">📅 ${dateStr}</span>
      <div class="card-actions">
        <button class="card-btn edit"   data-id="${card.id}" title="Editar">✏️</button>
        <button class="card-btn delete" data-id="${card.id}" title="Excluir">🗑️</button>
      </div>
    </div>`;

  // Drag events
  article.addEventListener('dragstart', onDragStart);
  article.addEventListener('dragend',   onDragEnd);

  // Editar via botão
  article.querySelector('.card-btn.edit').addEventListener('click', (e) => {
    e.stopPropagation();
    openModal(card);
  });

  // Deletar via botão inline
  article.querySelector('.card-btn.delete').addEventListener('click', (e) => {
    e.stopPropagation();
    deleteCard(card.id);
  });

  // Clique no card abre edição
  article.addEventListener('click', (e) => {
    if (!e.target.closest('.card-btn')) openModal(card);
  });

  // Acessibilidade: Enter/Space abre edição
  article.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openModal(card);
    }
  });

  return article;
}

/* ─────────────────────────────────────────────────────────────
   DRAG & DROP — Handlers nativos HTML5
   ──────────────────────────────────────────────────────────── */

function onDragStart(e) {
  state.draggedCard = this;
  this.classList.add('dragging');
  // Codifica o ID no dataTransfer para compatibilidade
  e.dataTransfer.setData('text/plain', this.dataset.id);
  e.dataTransfer.effectAllowed = 'move';
}

function onDragEnd() {
  this.classList.remove('dragging');
  state.draggedCard = null;
  // Remove todos os highlights de drop
  document.querySelectorAll('.card-list').forEach(l => l.classList.remove('drag-over'));
}

function onDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  this.classList.add('drag-over');
}

function onDragLeave(e) {
  // Evita flickering ao passar sobre elementos filhos
  if (!this.contains(e.relatedTarget)) {
    this.classList.remove('drag-over');
  }
}

async function onDrop(e, targetStatus) {
  e.preventDefault();
  this.classList.remove('drag-over');

  const cardId = e.dataTransfer.getData('text/plain');
  if (!cardId) return;

  await updateCardStatus(cardId, targetStatus);
}

/* ─────────────────────────────────────────────────────────────
   MODAL
   ──────────────────────────────────────────────────────────── */

/**
 * Abre o modal em modo criação ou edição.
 * @param {Object|null} card  - null para criação
 * @param {string} [colStatus] - status padrão ao criar via botão da coluna
 */
function openModal(card = null, colStatus = 'To Do') {
  const isEditing = !!card;

  DOM.modalTitle.textContent    = isEditing ? '✏️ Editar Card' : '✨ Novo Card';
  DOM.cardId.value              = card?.id       ?? '';
  DOM.cardTitulo.value          = card?.titulo   ?? '';
  DOM.cardDesc.value            = card?.descricao ?? '';
  DOM.cardStatus.value          = card?.status   ?? colStatus;
  DOM.cardInitStatus.value      = card?.status   ?? colStatus;
  DOM.btnDelete.hidden          = !isEditing;

  updateCharCount(DOM.cardTitulo, DOM.tituloChar, 120);
  updateCharCount(DOM.cardDesc,   DOM.descChar,   500);

  DOM.modalBackdrop.hidden = false;
  setTimeout(() => DOM.cardTitulo.focus(), 50);
}

function closeModal() {
  DOM.modalBackdrop.hidden = true;
  DOM.cardTitulo.value     = '';
  DOM.cardDesc.value       = '';
  DOM.cardId.value         = '';
}

/* ─────────────────────────────────────────────────────────────
   PERSISTÊNCIA LOCAL (localStorage — modo demo/cache)
   ──────────────────────────────────────────────────────────── */

const LS_KEY = 'kanbanflow_cards';

function persistLocal(cards) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(cards));
  } catch (e) {
    console.warn('[KanbanFlow] localStorage indisponível:', e);
  }
}

function loadLocal() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.warn('[KanbanFlow] Erro ao ler localStorage:', e);
  }
  // Dados demo para primeira execução
  return getDemoCards();
}

/**
 * Gera cards de demonstração para o modo offline.
 */
function getDemoCards() {
  const now = new Date().toISOString();
  return [
    { id: uid(), status: 'To Do',       titulo: 'Configurar o Apps Script',    descricao: 'Criar planilha, publicar Web App e colar a URL em CONFIG.APPS_SCRIPT_URL no app.js.', ordem: 1, criadoEm: now },
    { id: uid(), status: 'To Do',       titulo: 'Fazer deploy no GitHub Pages', descricao: 'Pushear os arquivos para um repositório público e ativar Pages em Settings.', ordem: 2, criadoEm: now },
    { id: uid(), status: 'In Progress', titulo: 'Testar Drag & Drop',          descricao: 'Arrastar cards entre as colunas e verificar persistência.', ordem: 1, criadoEm: now },
    { id: uid(), status: 'Done',        titulo: 'Estrutura do projeto criada',  descricao: 'index.html + style.css + app.js + apps-script.gs prontos.', ordem: 1, criadoEm: now },
  ];
}

/* ─────────────────────────────────────────────────────────────
   UTILITÁRIOS
   ──────────────────────────────────────────────────────────── */

/** Gera um ID único UUID v4 */
function generateId() {
  return uid();
}

function uid() {
  // Usa crypto.randomUUID se disponível, fallback manual
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  // Fallback: timestamp + random
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Escapa HTML para evitar XSS */
function escapeHtml(str = '') {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Formata ISO date para exibição */
function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit', month: '2-digit', year: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/** Rótulo legível do status */
function statusLabel(status) {
  return { 'To Do': 'A Fazer', 'In Progress': 'Em Progresso', 'Done': 'Concluído' }[status] ?? status;
}

/** Ícone para coluna vazia */
function emptyIcon(status) {
  return { 'To Do': '📋', 'In Progress': '🔄', 'Done': '✅' }[status] ?? '📭';
}

/** Atualiza contador de caracteres de um campo */
function updateCharCount(input, counter, max) {
  const len = input.value.length;
  counter.textContent = `${len}/${max}`;
  counter.style.color = len > max * 0.85 ? 'var(--color-todo)' : '';
}

/** Promise.sleep */
function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

/* ─────────────────────────────────────────────────────────────
   UI HELPERS
   ──────────────────────────────────────────────────────────── */

/** Mostra/oculta o overlay de loading */
function setLoading(visible) {
  DOM.loadingOverlay.classList.toggle('hidden', !visible);
}

/**
 * Atualiza o indicador de sync no header.
 * @param {'synced'|'syncing'|'error'|'offline'} type
 * @param {string} label
 */
function setSyncStatus(type, label) {
  DOM.syncStatus.className = `sync-status ${type}`;
  DOM.syncLabel.textContent = label;
}

/**
 * Exibe uma toast notification.
 * @param {string} message
 * @param {'success'|'error'|'info'|'warning'} type
 * @param {number} duration - ms antes de fechar
 */
function showToast(message, type = 'info', duration = 3500) {
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  toast.setAttribute('role', 'alert');

  DOM.toastContainer.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('hiding');
    toast.addEventListener('animationend', () => toast.remove(), { once: true });
  }, duration);
}

/* ─────────────────────────────────────────────────────────────
   BOOT
   ──────────────────────────────────────────────────────────── */
document.addEventListener('DOMContentLoaded', init);
