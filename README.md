# KanbanFlow — Guia de Setup e Deploy

## 📁 Estrutura de Arquivos

```
kanban-trello/
├── index.html       → Estrutura HTML (3 colunas + modal)
├── style.css        → Design system completo (dark mode, animações)
├── app.js           → Lógica JS (CRUD, Drag & Drop, Modal, Toast)
└── apps-script.gs   → Backend Google Apps Script (Web App)
```

---

## 1️⃣ Configurar a Planilha Google Sheets

1. Acesse [sheets.google.com](https://sheets.google.com) e crie uma nova planilha
2. Renomeie a aba padrão para **`Kanban`**
3. Adicione os cabeçalhos na **linha 1** (exatamente assim):

| A | B | C | D | E | F |
|---|---|---|---|---|---|
| **ID** | **Status** | **Titulo** | **Descricao** | **Ordem** | **CriadoEm** |

> O Apps Script cria a aba e os cabeçalhos automaticamente se não existirem.

4. Copie o **ID da planilha** da URL:
   ```
   https://docs.google.com/spreadsheets/d/1ABC...XYZ/edit
                                            ^^^^^^^^^^^
                                            este é o ID
   ```

---

## 2️⃣ Configurar o Google Apps Script

1. No Google Sheets, vá em **Extensões → Apps Script**
2. Apague o código padrão e cole o conteúdo de `apps-script.gs`
3. Substitua `COLE_O_ID_DA_SUA_PLANILHA_AQUI` pelo ID copiado no passo anterior:
   ```javascript
   var SPREADSHEET_ID = '1ABC...XYZ';
   ```
4. Salve o projeto (Ctrl+S) e dê um nome (ex: `KanbanFlow API`)

---

## 3️⃣ Publicar o Apps Script como Web App

1. Clique em **Implantar → Nova implantação**
2. Clique no ícone de engrenagem ⚙️ e selecione **App da Web**
3. Configure:
   - **Descrição**: KanbanFlow API v1
   - **Executar como**: `Eu (seu@email.com)`
   - **Quem tem acesso**: `Qualquer pessoa` ← **essencial para CORS funcionar**
4. Clique em **Implantar**
5. **Autorize os escopos** quando solicitado (Planilhas e Scripts)
6. Copie a **URL do Web App** gerada:
   ```
   https://script.google.com/macros/s/AKfycb.../exec
   ```

---

## 4️⃣ Conectar o Frontend ao Backend

Abra `app.js` e substitua a URL na linha 24:

```javascript
const CONFIG = {
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycb.../exec',
  // ...
};
```

> **Modo Demo:** Se `APPS_SCRIPT_URL` ficar vazio, o app roda offline usando `localStorage` com cards de exemplo — útil para testar sem backend.

---

## 5️⃣ Deploy no GitHub Pages

```bash
# 1. Crie um repositório público no GitHub

# 2. Na pasta do projeto, inicialize o Git
git init
git add .
git commit -m "feat: KanbanFlow initial commit"

# 3. Conecte ao repositório remoto
git remote add origin https://github.com/SEU_USUARIO/kanban-trello.git
git branch -M main
git push -u origin main

# 4. Ative o GitHub Pages
# → GitHub → Settings → Pages
# → Source: "Deploy from a branch"
# → Branch: main / (root)
# → Save

# Seu site estará em:
# https://SEU_USUARIO.github.io/kanban-trello/
```

---

## 🔄 Atualizar o Deploy do Apps Script

> **Importante:** Toda vez que editar o código `.gs`, você deve criar uma **nova implantação** (não re-implantar a atual) para que as mudanças entrem em vigor.

1. **Extensões → Apps Script → Implantar → Gerenciar implantações**
2. Clique no lápis ✏️ → **Versão: Nova versão**
3. Clique em **Implantar**
4. A URL permanece a mesma — não precisa atualizar o `app.js`

---

## 🔑 Como os IDs Únicos são Gerados

- **Frontend (`app.js`)**: usa `crypto.randomUUID()` (padrão moderno) com fallback para `Date.now().toString(36) + Math.random().toString(36)`
- **Backend (`apps-script.gs`)**: usa `Utilities.getUuid()` como fallback se o frontend não enviar

---

## 🚨 Solução de Problemas Comuns

| Problema | Causa | Solução |
|---|---|---|
| `CORS error` | App publicado como "Apenas eu" | Mude para "Qualquer pessoa" e redesploy |
| Cards não carregam | URL incorreta no `CONFIG` | Verifique a URL do Web App |
| `Script function not found` | Deploy desatualizado | Crie nova implantação |
| Planilha não encontrada | ID errado | Copie o ID exato da URL |
| Cards duplicados | Double-click no botão | Resolvido com `optimistic update` |

---

## ✅ Funcionalidades Implementadas

- [x] 3 colunas: **A Fazer**, **Em Progresso**, **Concluído**
- [x] **Drag & Drop** nativo HTML5 entre colunas
- [x] **CRUD completo**: criar, editar, mover (status), deletar
- [x] **Modal** de criação/edição com contador de caracteres
- [x] **Toast notifications** para feedback visual
- [x] **Loading overlay** durante requisições
- [x] **Sync status** no header
- [x] **Modo demo offline** com localStorage
- [x] **Optimistic updates** (UI atualiza antes da resposta HTTP)
- [x] **Retry automático** em falhas de rede (2 tentativas)
- [x] **Rollback** automático em caso de erro
- [x] **Responsivo** para mobile
- [x] **Acessibilidade**: ARIA labels, navegação por teclado
- [x] **Proteção XSS** via `escapeHtml()`
# Kanboard
# Kanboard
