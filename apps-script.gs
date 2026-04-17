/**
 * apps-script.gs — KanbanFlow
 * Google Apps Script Web App
 *
 * Estrutura da planilha (aba "Kanban"):
 *   A: ID | B: Status | C: Titulo | D: Descricao | E: Ordem | F: CriadoEm
 *
 * Como fazer o deploy:
 *   1. Acesse https://script.google.com/
 *   2. Crie um novo projeto e cole este código
 *   3. Clique em "Implantar" > "Nova implantação"
 *   4. Tipo: "App da Web"
 *   5. Executar como: "Eu (seu e-mail)"
 *   6. Quem tem acesso: "Qualquer pessoa" (sem login) = importante para CORS funcionar
 *   7. Clique em "Implantar" e copie a URL gerada
 *   8. Cole a URL em CONFIG.APPS_SCRIPT_URL no app.js
 */

// ── CONFIGURAÇÃO ──────────────────────────────────────────────
/** ID da sua planilha do Google Sheets.
 *  Extraia da URL: docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit
 */
var SPREADSHEET_ID = 'https://docs.google.com/spreadsheets/d/1xPvuPvNo9GtWspd2lTWlZsKlbJ7H30mE_DhsX81b7Fk/edit?gid=0#gid=0';

/** Nome da aba que contém os dados */
var SHEET_NAME = 'Kanban';

/** Cabeçalhos esperados (linha 1 da planilha) */
var HEADERS = ['ID', 'Status', 'Titulo', 'Descricao', 'Ordem', 'CriadoEm'];

// ── HELPERS DE CORS ───────────────────────────────────────────
/**
 * Retorna um ContentService com headers CORS configurados.
 * Necessário para chamadas fetch() do browser.
 */
function buildCorsResponse(data) {
  var json = JSON.stringify(data);
  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
  // Nota: Apps Script não permite setar headers personalizados no ContentService.
  // O CORS é liberado automaticamente quando o App é publicado para "Qualquer pessoa".
}

// ── doGet — Retorna todos os cards como JSON ──────────────────
/**
 * Endpoint GET: chamado com ?action=getCards
 * Retorna { cards: [ {...}, ... ] }
 */
function doGet(e) {
  try {
    var ss    = SpreadsheetApp.openById(SPREADSHEET_ID);
    var sheet = getOrCreateSheet(ss);
    var cards = getAllCards(sheet);
    return buildCorsResponse({ success: true, cards: cards });
  } catch (err) {
    return buildCorsResponse({ success: false, error: err.message });
  }
}

// ── doPost — Recebe ações CRUD ────────────────────────────────
/**
 * Endpoint POST: recebe { action, id, status, titulo, descricao, ordem, criadoEm }
 * action pode ser: 'createCard' | 'updateCard' | 'deleteCard'
 */
function doPost(e) {
  try {
    var payload;

    // Tenta parsear o corpo como JSON (fetch com Content-Type: application/json)
    if (e.postData && e.postData.type === 'application/json') {
      payload = JSON.parse(e.postData.contents);
    } else if (e.parameter) {
      // Fallback: form data
      payload = e.parameter;
    } else {
      throw new Error('Payload inválido ou ausente.');
    }

    var action = payload.action;
    var ss     = SpreadsheetApp.openById(SPREADSHEET_ID);
    var sheet  = getOrCreateSheet(ss);

    var result;
    switch (action) {
      case 'createCard':
        result = createCard(sheet, payload);
        break;
      case 'updateCard':
        result = updateCard(sheet, payload);
        break;
      case 'deleteCard':
        result = deleteCard(sheet, payload.id);
        break;
      default:
        throw new Error('Ação desconhecida: ' + action);
    }

    return buildCorsResponse({ success: true, result: result });
  } catch (err) {
    return buildCorsResponse({ success: false, error: err.message });
  }
}

// ── FUNÇÕES DE PLANILHA ───────────────────────────────────────

/**
 * Retorna a aba "Kanban", criando-a com cabeçalhos se não existir.
 */
function getOrCreateSheet(ss) {
  var sheet = ss.getSheetByName(SHEET_NAME);

  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    // Cria linha de cabeçalho
    sheet.appendRow(HEADERS);
    // Formata cabeçalhos
    var headerRange = sheet.getRange(1, 1, 1, HEADERS.length);
    headerRange.setFontWeight('bold');
    headerRange.setBackground('#4a5568');
    headerRange.setFontColor('#ffffff');
    sheet.setFrozenRows(1);
  }

  return sheet;
}

/**
 * Lê todos os cards da planilha e retorna array de objetos.
 * Ignora a linha de cabeçalho (linha 1).
 */
function getAllCards(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return []; // Sem dados além do cabeçalho

  var range  = sheet.getRange(2, 1, lastRow - 1, HEADERS.length);
  var values = range.getValues();

  var cards = [];
  values.forEach(function(row) {
    // Ignora linhas completamente vazias
    if (!row[0]) return;
    cards.push(rowToCard(row));
  });

  return cards;
}

/**
 * Converte uma linha da planilha em objeto card.
 * Índices: 0=ID, 1=Status, 2=Titulo, 3=Descricao, 4=Ordem, 5=CriadoEm
 */
function rowToCard(row) {
  return {
    id:        String(row[0] || ''),
    status:    String(row[1] || 'To Do'),
    titulo:    String(row[2] || ''),
    descricao: String(row[3] || ''),
    ordem:     Number(row[4] || 0),
    criadoEm:  row[5] ? String(row[5]) : new Date().toISOString(),
  };
}

/**
 * Cria um novo card (appenda linha na planilha).
 */
function createCard(sheet, card) {
  var row = [
    card.id        || generateUUID(),
    card.status    || 'To Do',
    card.titulo    || '',
    card.descricao || '',
    card.ordem     || 1,
    card.criadoEm  || new Date().toISOString(),
  ];
  sheet.appendRow(row);
  return { id: row[0] };
}

/**
 * Atualiza um card existente pelo ID.
 * Substitui apenas os campos enviados.
 */
function updateCard(sheet, card) {
  var rowIndex = findRowById(sheet, card.id);
  if (rowIndex === -1) {
    // Card não encontrado: cria um novo (upsert)
    return createCard(sheet, card);
  }

  var range = sheet.getRange(rowIndex, 1, 1, HEADERS.length);
  var current = range.getValues()[0];

  // Mescla dados atuais com os novos (campos não enviados mantêm valor)
  var updated = [
    card.id        || current[0],
    card.status    !== undefined ? card.status    : current[1],
    card.titulo    !== undefined ? card.titulo    : current[2],
    card.descricao !== undefined ? card.descricao : current[3],
    card.ordem     !== undefined ? card.ordem     : current[4],
    current[5],  // criadoEm não muda
  ];

  range.setValues([updated]);
  return { id: card.id, rowIndex: rowIndex };
}

/**
 * Remove um card pelo ID (deleta a linha correspondente).
 */
function deleteCard(sheet, id) {
  var rowIndex = findRowById(sheet, id);
  if (rowIndex === -1) {
    throw new Error('Card não encontrado: ' + id);
  }
  sheet.deleteRow(rowIndex);
  return { id: id, deleted: true };
}

/**
 * Encontra o índice da linha (1-based) pelo ID do card.
 * Retorna -1 se não encontrar.
 */
function findRowById(sheet, id) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;

  // Lê apenas a coluna A (IDs) para eficiência
  var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) {
      return i + 2; // +2: começa da linha 2 (pula cabeçalho) + índice base 0
    }
  }
  return -1;
}

/**
 * Gera UUID v4 no lado do Apps Script (fallback se o frontend não gerar).
 */
function generateUUID() {
  return Utilities.getUuid();
}
