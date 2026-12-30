import { createClient } from '@supabase/supabase-js';
import { prepareSessionStorage } from './session-storage.js';
import { renderPendingPanel, focusPendingPanel } from './dashboard-view.js';
import { setupNfeBarcode } from './nfe-barcode.js';
import { debounce, groupBy, createReadCache, InvalidatedReadError, renderWindowedBlocks, renderWindowedTable } from './read-performance.js';
const readXlsxSheet = async (...args) => (await import('read-excel-file/browser')).readSheet(...args);

const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, { auth: { storage: prepareSessionStorage() } });
let state = { products: [], movements: [], users: [], usersLoadNote: '', collaborators: [], vehicles: [], locations: [], suppliers: [], serialItems: [], serialMovements: [], toolLoans: [], clientLoans: [], clientLoansLoadError: '', receipts: [], receiptItems: [], inventorySessions: [], inventoryCounts: [], reminders: [], materialRequests: [], technicianPendencies: [], technicianPendingEvents: [], technicianPendingItems: [], technicianPendenciesLoadError: '', vehicleKits: [], vehicleKitRequirements: [], vehicleKitItems: [], vehicleKitEvents: [], vehicleKitsLoadError: '', loadStatus: { clientLoans:'idle', reminders:'idle', materialRequests:'idle', technicianPendencies:'idle' }, loadErrors: {}, productFilter: 'all', clientLoanImport: null };
let movementSubmitting = false;
let receiptSubmitting = false;
let movementOperationId = null;
let movementBatch = [];
let serialSelectedId = null, serialDetailToken = 0;
let productSelectedId = null, clientLoanSelectedId = null, loanSelectedId = null, epiSelectedId = null;
let receiptOperationId = null;
let currentUser = null;
document.querySelector('#open-installed-review').onclick = async () => {
  const admin = () => currentUser?.role === 'admin';
  if (!admin()) return;
  try {
    const { openReview } = await import('./installed-review.js');
    openReview(document.querySelector('#installed-review'), selectAllPages, admin, esc,
      params => supabase.rpc('regularize_installed_loan_v2', params),
      () => Promise.all([loadClientLoansPage(), loadClientLoanMetrics()]));
  } catch {
    alert('Não foi possível abrir a regularização. A lista de comodatos continua disponível.');
  }
};
let inventoryDetailsSessionId = null;
let inventoryDetailsFilter = 'all';
let pendingInventoryEdit = null;
let clientLoanPage = 1;
const clientLoanPageSize = 50;
let clientLoanTotal = 0;
let clientLoanMetrics = { active:0, returned:0, pending:0, total:0 };
let clientLoanAvailableTotal = null;
let clientLoanLocations = [];
let clientLoanLoadSequence = 0;
let clientLoanSearchTimer = null;
let clientLoanAbortController = null;
let passwordRecoveryMode = false;
const passwordRecoveryStorageKey = 'digitus-password-recovery';
const $ = selector => document.querySelector(selector);
const askConfirm = async (message, options) => {
  try {
    if (typeof window.proConfirm === 'function') return await window.proConfirm(message, options);
  } catch (error) {
    console.warn('Confirmação na tela indisponível; usando a do navegador.', error);
  }
  return confirm(message);
};

function addToolNumberFields() {
  const addAfter = (anchorSelector, id) => {
    const anchor = $(anchorSelector);
    if (!anchor || $(`#${id}`)) return;
    const label = document.createElement('label');
    label.textContent = 'Número da ferramenta / Identificação ';
    const input = document.createElement('input');
    input.id = id;
    input.inputMode = 'numeric';
    input.placeholder = 'Ex.: 12';
    label.append(input);
    anchor.closest('label')?.insertAdjacentElement('afterend', label);
  };
  addAfter('#serial-asset-tag', 'serial-tool-number');
  addAfter('#edit-serial-asset-tag', 'edit-serial-tool-number');
}
addToolNumberFields();

function addPackageUnitOption(root = document) {
  root.querySelectorAll('select#new-unit, select#edit-unit, select[data-receipt-new-unit]').forEach(select => {
    if ([...select.options].some(option => option.value === 'pacote')) return;
    const option = document.createElement('option');
    option.value = 'pacote';
    option.textContent = 'Pacote';
    select.append(option);
  });
}
const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => ({ '&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#039;','"':'&quot;' }[char]));
const accountAvatarKey = () => currentUser ? `digitus-account-avatar-${currentUser.id}` : '';

async function invokeAdminFunction(name, method, body) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Sessão inválida. Entre novamente no sistema.');

  const { data, error } = await supabase.functions.invoke(name, {
    method,
    headers: { Authorization: `Bearer ${session.access_token}` },
    body,
  });
  if (!error) return data;

  let message = error.message || 'Não foi possível concluir a operação.';
  try {
    const payload = await error.context?.json();
    message = payload?.error || message;
  } catch (_) {
    // Mantém a mensagem padrão quando a resposta da função não puder ser lida.
  }
  throw new Error(message);
}

function accountInitials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  return (words.slice(0, 2).map(word => word[0]).join('') || 'DN').toUpperCase();
}

function drawAccountAvatar(element, image, name) {
  if (!element) return;
  element.replaceChildren();
  if (image) {
    const avatarImage = document.createElement('img');
    avatarImage.src = image;
    avatarImage.alt = '';
    element.append(avatarImage);
  } else {
    element.textContent = accountInitials(name);
  }
}

function renderAccountMenu() {
  if (!currentUser) return;
  const name = currentUser.name || currentUser.email?.split('@')[0] || 'Minha conta';
  const image = localStorage.getItem(accountAvatarKey());
  $('#account-button-name').textContent = name;
  $('#account-button').title = name;
  $('#account-menu-name').textContent = name;
  $('#account-menu-role').textContent = roleName(currentUser.role);
  drawAccountAvatar($('#account-avatar'), image, name);
  drawAccountAvatar($('#account-menu-avatar'), image, name);
}

function setAccountMenu(open) {
  const popover = $('#account-popover');
  popover.hidden = !open;
  $('#account-button').setAttribute('aria-expanded', String(open));
}

function setNotificationsOpen(open) {
  const popover = $('#notifications-popover');
  popover.hidden = !open;
  $('#notifications-button').setAttribute('aria-expanded', String(open));
}

function setLoginMessage(message = '', type = 'error') {
  const errorText = $('#login-error');
  errorText.textContent = message;
  errorText.hidden = !message;
  errorText.classList.toggle('success', type === 'success');
}

function setPasswordRecoveryMode(enabled) {
  passwordRecoveryMode = enabled;
  if (enabled) sessionStorage.setItem(passwordRecoveryStorageKey, '1');
  else sessionStorage.removeItem(passwordRecoveryStorageKey);
}

function togglePasswordVisibility(inputSelector, button) {
  const input = $(inputSelector);
  const visible = input.type === 'password';
  input.type = visible ? 'text' : 'password';
  button.textContent = visible ? 'Ocultar' : 'Ver';
  button.setAttribute('aria-label', visible ? 'Ocultar senha' : 'Mostrar senha');
  button.setAttribute('aria-pressed', String(visible));
}

function openPasswordReset() {
  $('#auth-gate').hidden = false;
  const dialog = $('#reset-password-dialog');
  if (!dialog.open) dialog.showModal();
}
let indexedProducts = null;
let productsById = new Map();
const product = id => {
  if (indexedProducts !== state.products) {
    indexedProducts = state.products;
    productsById = new Map(state.products.map(item => [String(item.id), item]));
  }
  return productsById.get(String(id));
};
const activeProducts = () => state.products.filter(item => item.is_active !== false);
const isEpiProduct = item => item?.category === 'EPI';
const low = item => item.stock <= item.minimum;
const displayDateFormatter = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const date = value => { const parsed = new Date(value); return Number.isNaN(parsed.getTime()) ? 'Invalid Date' : displayDateFormatter.format(parsed); };
const status = item => item.stock === 0 ? '<span class="badge out">Sem estoque</span>' : low(item) ? '<span class="badge low">Estoque baixo</span>' : '<span class="badge ok">Disponível</span>';
const roleName = role => ({ admin: 'Administrador', operador: 'Operador', tecnico: 'Técnico' }[role] || 'Técnico');
const holderTypeName = type => ({ tecnico: 'Técnico', veiculo: 'Veículo', cliente: 'Cliente', outro: 'Outro' }[type] || 'Outro');
const movementName = item => item.fieldUsage ? 'Uso em OS' : item.type === 'entrada' ? 'Entrada' : 'Saída';
const unitName = unit => ({ unidade: 'un.', metro: 'm', par: 'par', caixa: 'cx.' }[unit] || 'un.');
const quantity = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const currency = value => Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dateOnly = value => value ? new Date(`${value}T00:00:00`).toLocaleDateString('pt-BR') : '—';
const stockLabel = item => `${quantity(item.stock)} ${unitName(item.unit_of_measure)}`;
const READ_PAGE_SIZE = 500;
const lazyReads = createReadCache();
const lazyTables = {
  movements: ['movements', 'created_at'],
  accountNames: ['profiles', 'id'],
  serialItems: ['serial_items', 'created_at'],
  receiptItems: ['receipt_items', 'created_at'],
  technicianPendingEvents: ['technician_pending_events', 'occurred_at'],
  technicianPendingItems: ['technician_pending_items', 'created_at'],
  serialMovements: ['serial_movements', 'created_at'],
  receipts: ['receipts', 'received_at'],
  inventorySessions: ['inventory_sessions', 'started_at'],
  inventoryCounts: ['inventory_counts', 'created_at'],
  vehicleKits: ['vehicle_tool_kits', 'created_at'],
  vehicleKitRequirements: ['vehicle_tool_kit_requirements', 'id'],
  vehicleKitItems: ['vehicle_tool_kit_items', 'added_at'],
  vehicleKitEvents: ['vehicle_tool_kit_events', 'created_at']
};
const viewReads = {
  movement: ['accountNames', 'movements', 'serialItems', 'serialMovements', 'receipts', 'receiptItems', 'technicianPendingEvents', 'technicianPendingItems', 'vehicleKits', 'vehicleKitRequirements', 'vehicleKitItems'],
  epis: ['movements'],
  receipts: ['receipts', 'receiptItems', 'serialItems'],
  statement: ['receipts', 'receiptItems', 'movements'],
  serials: ['serialItems'],
  laboratory: ['serialItems'],
  loans: ['serialItems'],
  'client-loans': [],
  inventory: ['inventorySessions', 'inventoryCounts', 'serialItems'],
};
const mapMovement = item => ({ id:item.id, type:item.movement_type, productId:item.product_id, quantity:item.quantity, person:item.recipient, holderType:item.holder_type || 'cliente', workOrder:item.work_order, fieldUsage:item.field_usage || false, stockImpact:item.stock_impact, stockBefore:item.stock_before, stockAfter:item.stock_after, pendingId:item.pending_id, note:item.note, createdAt:item.created_at, createdBy:item.created_by, date:date(item.created_at) });
async function ensureReadData(keys) {
  const user = currentUser;
  for (let attempt = 0; attempt < 3; attempt++) {
  try {
  await Promise.all(keys.map(key => lazyReads.get(key, async () => {
    const [table, timestamp] = lazyTables[key];
    const orders = [{ column:timestamp }];
    if (key === 'technicianPendingItems') orders.push({ column:'pending_id' }, { column:'serial_item_id' });
    else if (timestamp !== 'id') orders.push({ column:'id' });
    const result = await selectAllPages(table, orders);
    if (result.error) throw result.error;
    return result.data;
  }, rows => { state[key] = key === 'movements' ? rows.map(mapMovement) : rows; })));
  if (keys.every(key => lazyReads.has(key))) return;
  throw new InvalidatedReadError();
  } catch (error) {
    if (!(error instanceof InvalidatedReadError) || currentUser !== user || attempt === 2) throw error;
    await coreReadPromise;
  }
  }
}
function renderActiveView() {
  const id = document.querySelector('.view.active')?.id || 'dashboard';
  if ((viewReads[id] || []).some(key => !lazyReads.has(key))) return;
  const renderer = { products:renderProducts, epis:renderEpis, movement:renderMovement, users:renderUsers, registry:renderRegistry, receipts:renderReceipts, serials:renderSerials, laboratory:renderLaboratory, loans:renderLoans, 'client-loans':renderClientLoans, inventory:renderInventory, statement:renderStatement }[id];
  renderer?.();
}
let viewReadSequence = 0;
let coreReadPromise = Promise.resolve();
let loadInFlight = null;
let reloadRequested = false;
let coreLoadedAt = 0;
async function prepareActiveView() {
  const sequence = ++viewReadSequence;
  const id = document.querySelector('.view.active')?.id || 'dashboard';
  const section = document.getElementById(id);
  let ready = false;
  section?.setAttribute('aria-busy', 'true');
  if (section) section.inert = true;
  try {
    try { await coreReadPromise; } catch (_) { coreLoadedAt = 0; }
    if (sequence !== viewReadSequence) return;
    // Revalidate operational data when returning after a pause; never refresh a
    // form in the background while its user is entering unsaved values.
    if (!loadInFlight && Date.now() - coreLoadedAt > 30000) {
      coreReadPromise = loadSnapshot();
      await coreReadPromise;
      if (sequence !== viewReadSequence) return;
    }
    await ensureReadData(viewReads[id] || []);
    if (id === 'users') await loadUsers();
    if (sequence !== viewReadSequence) return;
    renderActiveView();
    if (id === 'dashboard') {
      // Não bloqueia o Painel: a coluna Identificação das pendências preenche quando as unidades chegarem.
      ensureReadData(['serialItems', 'technicianPendingItems'])
        .then(() => { pendingUnitsLoadedOnce = true; if (sequence === viewReadSequence) renderDashboardOperations(); })
        .catch(error => console.warn('Identificação das pendências indisponível.', error));
    }
    if (id === 'client-loans') $('#client-loan-waiting').hidden = false;
    if (id === 'client-loans') await Promise.all([loadClientLoanLocations().then(renderClientLoans), loadClientLoanMetrics(), loadClientLoansPage(), renderClientLoanWaiting()]);
    ready = true;
  } catch (error) {
    console.error('[Leitura da aba]', error);
    if (sequence === viewReadSequence) alert('Não foi possível carregar esta tela. Tente abri-la novamente.');
  } finally {
    if (section && (sequence === viewReadSequence || !section.classList.contains('active'))) {
      section.inert = section.classList.contains('active') && !ready;
      section.removeAttribute('aria-busy');
    }
  }
}

// Busca blocos menores para não depender do limite máximo configurado no
// PostgREST. A ordenação estável no banco impede saltos ou duplicações entre
// páginas quando vários registros possuem o mesmo horário.
async function selectAllPages(table, orders, columns = '*', filter = query => query) {
  const rows = [];
  for (let from = 0; ; from += READ_PAGE_SIZE) {
    let query = filter(supabase.from(table).select(columns));
    orders.forEach(({ column, ascending = false }) => {
      query = query.order(column, { ascending });
    });
    const result = await query.range(from, from + READ_PAGE_SIZE - 1);
    if (result.error) return { data: rows, error: result.error };
    const page = result.data || [];
    rows.push(...page);
    if (page.length < READ_PAGE_SIZE) return { data: rows, error: null };
  }
}

function loginErrorMessage(error) {
  const code = String(error?.code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  const status = Number(error?.status || 0);
  if (code === 'invalid_credentials' || message.includes('invalid login credentials')) return 'E-mail ou senha inválidos.';
  if (code === 'email_not_confirmed' || message.includes('email not confirmed')) return 'Confirme seu e-mail antes de entrar.';
  if (code.includes('rate_limit') || status === 429 || message.includes('too many requests')) return 'Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.';
  if (code === 'validation_failed' || message.includes('invalid email')) return 'Informe um endereço de e-mail válido.';
  if (status >= 500) return 'O serviço de login está temporariamente indisponível. Tente novamente em alguns minutos.';
  if (!status || message.includes('failed to fetch') || message.includes('network')) return 'Não foi possível conectar ao serviço de login. Verifique sua conexão e tente novamente.';
  return 'Não foi possível realizar o login. Tente novamente.';
}

function setModuleLoadError(module, label, error) {
  state.loadStatus[module] = 'error';
  state.loadErrors[module] = error;
  console.error(`[${label}] Não foi possível carregar os dados.`, {
    code: error?.code,
    message: error?.message,
    details: error?.details,
    hint: error?.hint
  });
}

function setModuleLoadSuccess(module) {
  state.loadStatus[module] = 'success';
  delete state.loadErrors[module];
}
// "Vence em breve" vale para pendências e empréstimos: só nas últimas 12 horas antes do prazo.
const DEADLINE_WARNING_MS = 12 * 60 * 60 * 1000;
function timeLeftLabel(ms) {
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 60) return `faltam ${Math.max(1, minutes)} min`;
  const hours = Math.ceil(ms / 3600000);
  if (hours <= 24) return `faltam ${hours} h`;
  const days = Math.ceil(ms / 86400000);
  return `faltam ${days} ${days === 1 ? 'dia' : 'dias'}`;
}
function pendingDeadlineState(item) {
  if (item.resolution !== 'aberta') return { key:'done', label:'⚪ Finalizado' };
  const remaining = new Date(item.due_at).getTime() - Date.now();
  if (remaining < 0) return { key:'overdue', label:'🔴 Atrasado' };
  if (remaining <= DEADLINE_WARNING_MS) return { key:'warning', label:'🟡 Vence em breve', hint:timeLeftLabel(remaining) };
  return { key:'ok', label:'🟢 No prazo', hint:timeLeftLabel(remaining) };
}

function renderDashboardStockValue(products = state.products, loading = false) {
  const valueCard = $('#dashboard-value-card');
  const canViewStockValue = currentUser?.role === 'admin';
  valueCard.hidden = !canViewStockValue;
  if (!canViewStockValue) return;
  const activeItems = products.filter(item => item.is_active !== false);
  const valueNote = $('#dashboard-value-note');
  if (valueNote) valueNote.textContent = loading ? '' : `Baseado em ${activeItems.filter(item => Number(item.average_cost || 0) > 0).length} de ${activeItems.length} itens com custo cadastrado`;
  $('#dashboard-value-count').textContent = loading ? 'Carregando…' : currency(products.filter(item => item.is_active !== false).reduce((total, item) => total + Number(item.stock || 0) * Number(item.average_cost || 0), 0));
}

async function preloadDashboardStockValue() {
  if (currentUser?.role !== 'admin') return;
  try {
    const { data, error } = await supabase.from('products').select('stock, average_cost, is_active');
    if (error || currentUser?.role !== 'admin') return;
    renderDashboardStockValue(data || []);
  } catch (error) {
    console.warn('Não foi possível antecipar o valor do estoque:', error.message);
  }
}

let scannerStream = null;
let scannerFrame = null;
let scannerSession = 0;
let scannerTarget = 'products';
let barcodeDetector = null;
let importedXmlInvoice = null;
let editingProductImagePath = null;
let pendingProductImport = [];
let pendingSerialImport = [];
const normalizedScanCode = value => String(value || '').trim().replace(/[^a-z0-9]/gi, '').toLocaleLowerCase('pt-BR');
const normalizedSpreadsheetText = value => String(value ?? '').trim();
const normalizedSpreadsheetHeader = value => normalizedSpreadsheetText(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const spreadsheetColumns = {
  name: ['nome', 'nome do item', 'nome do produto', 'produto', 'produtos', 'item', 'material', 'descricao', 'descrição'],
  code: ['codigo', 'código', 'codigo do produto', 'código do produto', 'cod', 'cod produto', 'sku', 'referencia', 'referência'],
  category: ['categoria', 'grupo', 'tipo de produto', 'tipo'],
  stock: ['estoque', 'estoque atual', 'saldo', 'quantidade', 'qtd', 'quantidade atual'],
  minimum: ['estoque minimo', 'estoque mínimo', 'minimo', 'mínimo', 'saldo minimo', 'saldo mínimo'],
  brand: ['marca'],
  model: ['modelo'],
  unit: ['unidade', 'unidade de medida', 'medida', 'und'],
  tracking: ['controle', 'tipo de controle', 'rastreamento'],
  description: ['descricao', 'descrição', 'observacao', 'observação'],
  averageCost: ['custo unitario', 'custo unitário', 'preco de custo', 'preço de custo', 'valor unitario', 'valor unitário', 'custo'],
  requiresCa: ['exige ca', 'controle de ca', 'tem ca'],
  caNumber: ['numero do ca', 'número do ca', 'ca'],
  caExpiry: ['validade do ca', 'vencimento do ca', 'data de validade do ca']
};

const serialSpreadsheetColumns = {
  item: ['item', 'produto', 'nome do item', 'nome do produto'],
  serial: ['numero de serie', 'número de série', 'serial'],
  mac: ['mac address', 'mac'],
  asset: ['codigo patrimonial', 'código patrimonial', 'patrimonio', 'patrimônio'],
  status: ['status inicial', 'status'],
  location: ['local atual', 'local', 'localizacao', 'localização'],
  customer: ['cliente se ja instalado', 'cliente (se já instalado)', 'cliente'],
  customerReference: ['referencia do cliente contrato', 'referência do cliente / contrato', 'contrato', 'referencia', 'referência'],
  notes: ['observacao', 'observação', 'nota', 'notas'],
  addToStock: ['adicionar esta unidade ao saldo do estoque', 'adicionar ao saldo do estoque', 'adicionar ao estoque']
};

function spreadsheetCell(row, aliases) {
  for (const alias of aliases) {
    const match = Object.entries(row).find(([header, value]) => normalizedSpreadsheetHeader(header) === normalizedSpreadsheetHeader(alias) && normalizedSpreadsheetText(value));
    if (match) return match[1];
  }
  return '';
}

function hasSpreadsheetColumn(rows, aliases) {
  return Object.keys(rows[0] || {}).some(header => aliases.some(alias => normalizedSpreadsheetHeader(header) === normalizedSpreadsheetHeader(alias)));
}

function spreadsheetNumber(value, fallback = 0) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : fallback;
  const raw = normalizedSpreadsheetText(value).replace(/\s/g, '');
  if (!raw) return fallback;
  let normalized = raw;
  if (raw.includes('.') && raw.includes(',')) normalized = raw.lastIndexOf(',') > raw.lastIndexOf('.') ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
  else if (raw.includes(',')) normalized = raw.replace(/\./g, '').replace(',', '.');
  const number = Number(normalized.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function spreadsheetUnit(value) {
  const unit = normalizedSpreadsheetHeader(value);
  if (['m', 'metro', 'metros'].includes(unit)) return 'metro';
  if (['par', 'pares'].includes(unit)) return 'par';
  if (['caixa', 'caixas', 'cx'].includes(unit)) return 'caixa';
  return 'unidade';
}

function spreadsheetTracking(value) {
  const tracking = normalizedSpreadsheetHeader(value);
  return tracking.includes('serial') || tracking.includes('mac') || tracking.includes('rastre') ? 'serializado' : 'quantidade';
}

function spreadsheetDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  const text = normalizedSpreadsheetText(value);
  if (!text) return null;
  const brDate = text.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  if (brDate) return `${brDate[3]}-${brDate[2].padStart(2, '0')}-${brDate[1].padStart(2, '0')}`;
  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return isoDate ? isoDate[0] : null;
}

function spreadsheetYes(value) {
  return ['sim', 's', 'true', '1', 'yes'].includes(normalizedSpreadsheetHeader(value));
}

function serialStatusFromSpreadsheet(value) {
  const text = normalizedSpreadsheetHeader(value);
  if (!text || text.includes('dispon')) return 'disponivel';
  if (text.includes('instal') || text.includes('cliente')) return 'instalado_cliente';
  if (text.includes('manutenc')) return 'manutencao';
  if (text.includes('defeito')) return 'defeito';
  if (text.includes('triagem') || text.includes('oficina') || text.includes('laboratorio')) return 'laboratorio';
  if (text.includes('baix') || text.includes('sucat')) return 'baixado';
  return null;
}

function serialProductCode(value) {
  const text = normalizedSpreadsheetText(value);
  const match = text.match(/\(([^()]+)\)\s*$/);
  return normalizedSpreadsheetText(match?.[1] || text);
}

function cleanSpreadsheetPlaceholder(value) {
  const text = normalizedSpreadsheetText(value);
  const normalized = normalizedSpreadsheetHeader(text);
  return !text || ['nao instalado', 'sem contrato', 'na', 'n a', 'none', 'null', 'nenhum', 'sem cliente', '-'].includes(normalized) ? null : text;
}

function productPayloadFromSpreadsheet(row, { serialTracking = false } = {}) {
  const caNumber = normalizedSpreadsheetText(spreadsheetCell(row, spreadsheetColumns.caNumber));
  const caExpiry = spreadsheetDate(spreadsheetCell(row, spreadsheetColumns.caExpiry));
  const caValue = normalizedSpreadsheetHeader(spreadsheetCell(row, spreadsheetColumns.requiresCa));
  return {
    name: normalizedSpreadsheetText(spreadsheetCell(row, spreadsheetColumns.name)),
    code: normalizedSpreadsheetText(spreadsheetCell(row, spreadsheetColumns.code)),
    category: normalizedSpreadsheetText(spreadsheetCell(row, spreadsheetColumns.category)) || 'Produtos',
    stock: spreadsheetNumber(spreadsheetCell(row, spreadsheetColumns.stock)),
    minimum_stock: spreadsheetNumber(spreadsheetCell(row, spreadsheetColumns.minimum)),
    brand: normalizedSpreadsheetText(spreadsheetCell(row, spreadsheetColumns.brand)) || null,
    model: normalizedSpreadsheetText(spreadsheetCell(row, spreadsheetColumns.model)) || null,
    unit_of_measure: spreadsheetUnit(spreadsheetCell(row, spreadsheetColumns.unit)),
    tracking_mode: serialTracking ? 'serializado' : spreadsheetTracking(spreadsheetCell(row, spreadsheetColumns.tracking)),
    description: normalizedSpreadsheetText(spreadsheetCell(row, spreadsheetColumns.description)) || null,
    average_cost: spreadsheetNumber(spreadsheetCell(row, spreadsheetColumns.averageCost)),
    requires_ca: ['sim', 's', 'true', '1'].includes(caValue) || Boolean(caNumber || caExpiry),
    ca_number: caNumber || null,
    ca_expiry_date: caExpiry
  };
}

function resetProductImportPreview() {
  pendingProductImport = [];
  $('#product-import-error').hidden = true;
  $('#product-import-error').textContent = '';
  $('#product-import-summary').hidden = true;
  $('#product-import-summary').innerHTML = '';
  $('#product-import-preview').hidden = true;
  $('#product-import-preview').innerHTML = '';
  $('#confirm-product-import').hidden = true;
  $('#confirm-product-import').disabled = false;
}

function openProductImport() {
  if (!['admin', 'operador'].includes(currentUser?.role)) return alert('Apenas administradores e operadores podem importar produtos.');
  $('#product-import-file').value = '';
  resetProductImportPreview();
  $('#product-import-dialog').showModal();
}

function spreadsheetRows(data) {
  const [headerRow, ...dataRows] = data || [];
  const headers = (headerRow || []).map(value => normalizedSpreadsheetText(value));
  if (!headers.some(Boolean)) return [];
  return dataRows
    .filter(row => (row || []).some(value => normalizedSpreadsheetText(value)))
    .map(row => Object.fromEntries(headers.map((header, index) => [header, row?.[index] ?? ''])));
}

async function readSpreadsheetSheets(file) {
  if (!file.name.toLowerCase().endsWith('.xlsx')) throw new Error('Use uma planilha no formato .xlsx.');
  if (file.size > 10 * 1024 * 1024) throw new Error('A planilha é muito grande. Selecione um arquivo de até 10 MB.');
  const { default: readExcelFile } = await import('read-excel-file/browser');
  const sheets = await readExcelFile(file);
  const parsedSheets = sheets.map(sheet => ({ name: sheet.sheet, rows: spreadsheetRows(sheet.data) }));
  const totalRows = parsedSheets.reduce((total, sheet) => total + sheet.rows.length, 0);
  if (totalRows > 20000) throw new Error('A planilha tem mais de 20.000 linhas. Divida o arquivo antes de importar.');
  return parsedSheets;
}

async function readProductSpreadsheet(event) {
  resetProductImportPreview();
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const sheets = await readSpreadsheetSheets(file);
    const rows = sheets.find(sheet => sheet.rows.length)?.rows || [];
    if (!rows.length) throw new Error('A planilha não possui linhas para importar.');
    if (!hasSpreadsheetColumn(rows, spreadsheetColumns.name) || !hasSpreadsheetColumn(rows, spreadsheetColumns.code)) throw new Error('Não encontrei as colunas Nome e Código. Use esses nomes no cabeçalho da planilha.');

    const usedCodes = new Set(state.products.map(item => normalizedScanCode(item.code)));
    const ignored = [];
    const prepared = [];
    rows.forEach((row, index) => {
      const line = index + 2;
      const name = normalizedSpreadsheetText(spreadsheetCell(row, spreadsheetColumns.name));
      const code = normalizedSpreadsheetText(spreadsheetCell(row, spreadsheetColumns.code));
      const normalizedCode = normalizedScanCode(code);
      if (!name || !code) return ignored.push(`Linha ${line}: informe nome e código.`);
      if (usedCodes.has(normalizedCode)) return ignored.push(`Linha ${line}: código ${code} já existe.`);
      usedCodes.add(normalizedCode);
      prepared.push(productPayloadFromSpreadsheet(row));
    });

    pendingProductImport = prepared;
    const summary = $('#product-import-summary');
    summary.hidden = false;
    summary.innerHTML = `<b>${prepared.length} produto${prepared.length === 1 ? '' : 's'} pronto${prepared.length === 1 ? '' : 's'} para importar.</b>${ignored.length ? `<span>${ignored.length} linha${ignored.length === 1 ? '' : 's'} ignorada${ignored.length === 1 ? '' : 's'} por dados ausentes ou código duplicado.</span>` : ''}`;
    if (prepared.length) {
      const preview = $('#product-import-preview');
      const visibleProducts = prepared.slice(0, 8);
      preview.hidden = false;
      preview.innerHTML = `<b>Prévia</b>${visibleProducts.map(item => `<div><span>${esc(item.name)}</span><small>${esc(item.code)} · ${esc(item.category)} · ${quantity(item.stock)} ${unitName(item.unit_of_measure)}</small></div>`).join('')}${prepared.length > visibleProducts.length ? `<small>e mais ${prepared.length - visibleProducts.length} produto(s).</small>` : ''}`;
      $('#confirm-product-import').hidden = false;
    }
    if (!prepared.length) {
      $('#product-import-error').textContent = ignored[0] || 'Nenhum produto válido foi encontrado na planilha.';
      $('#product-import-error').hidden = false;
    }
  } catch (error) {
    $('#product-import-error').textContent = error.message || 'Não foi possível ler esta planilha.';
    $('#product-import-error').hidden = false;
  }
}

function resetSerialImportPreview() {
  pendingSerialImport = [];
  $('#serial-import-error').hidden = true;
  $('#serial-import-error').textContent = '';
  $('#serial-import-summary').hidden = true;
  $('#serial-import-summary').innerHTML = '';
  $('#serial-import-preview').hidden = true;
  $('#serial-import-preview').innerHTML = '';
  $('#confirm-serial-import').hidden = true;
  $('#confirm-serial-import').disabled = false;
  $('#confirm-serial-import').textContent = 'Importar unidades';
}

function openSerialImport() {
  if (currentUser?.role !== 'admin') return alert('Apenas administradores podem importar unidades em lote.');
  $('#serial-import-file').value = '';
  resetSerialImportPreview();
  $('#serial-import-dialog').showModal();
}

async function readSerialSpreadsheet(event) {
  resetSerialImportPreview();
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const unitSheet = (await readSpreadsheetSheets(file))
      .find(({ rows }) => rows.length && hasSpreadsheetColumn(rows, serialSpreadsheetColumns.item) && hasSpreadsheetColumn(rows, serialSpreadsheetColumns.serial) && hasSpreadsheetColumn(rows, serialSpreadsheetColumns.mac));
    if (!unitSheet) throw new Error('Não encontrei a aba de unidades. Ela precisa ter Item, Número de série e MAC Address.');
    const productsByCode = new Map(activeProducts().map(item => [normalizedScanCode(item.code), item]));
    const locationByName = new Map(state.locations.filter(item => item.active).map(item => [normalizedSpreadsheetHeader(item.name), item]));
    const centralLocation = state.locations.find(item => item.active && item.location_type === 'central');
    const usedSerials = new Set(state.serialItems.map(item => normalizedScanCode(item.serial_number)).filter(Boolean));
    const usedMacs = new Set(state.serialItems.map(item => normalizedScanCode(item.mac_address)).filter(Boolean));
    const usedAssets = new Set(state.serialItems.map(item => normalizedScanCode(item.asset_tag)).filter(Boolean));
    const errors = [];
    const prepared = [];
    unitSheet.rows.forEach((row, index) => {
      const line = index + 2;
      const itemName = normalizedSpreadsheetText(spreadsheetCell(row, serialSpreadsheetColumns.item));
      const productCode = serialProductCode(itemName);
      const serialNumber = normalizedSpreadsheetText(spreadsheetCell(row, serialSpreadsheetColumns.serial)) || null;
      const macAddress = normalizedSpreadsheetText(spreadsheetCell(row, serialSpreadsheetColumns.mac)) || null;
      const assetTag = normalizedSpreadsheetText(spreadsheetCell(row, serialSpreadsheetColumns.asset)) || null;
      const itemStatus = serialStatusFromSpreadsheet(spreadsheetCell(row, serialSpreadsheetColumns.status));
      if (!productCode || (!serialNumber && !macAddress && !assetTag)) return errors.push(`Linha ${line}: informe o código do item e ao menos um identificador.`);
      if (!itemStatus) return errors.push(`Linha ${line}: status inicial não reconhecido.`);
      if (!productsByCode.has(normalizedScanCode(productCode))) return errors.push(`Linha ${line}: o código ${productCode} não foi encontrado entre os produtos cadastrados.`);
      const identifiers = [[serialNumber, usedSerials, 'serial'], [macAddress, usedMacs, 'MAC'], [assetTag, usedAssets, 'patrimônio']];
      const duplicated = identifiers.find(([value, values]) => value && values.has(normalizedScanCode(value)));
      if (duplicated) return errors.push(`Linha ${line}: ${duplicated[2]} já está cadastrado ou se repete na planilha.`);
      identifiers.forEach(([value, values]) => { if (value) values.add(normalizedScanCode(value)); });
      const rawLocation = normalizedSpreadsheetText(spreadsheetCell(row, serialSpreadsheetColumns.location));
      const matchedLocation = locationByName.get(normalizedSpreadsheetHeader(rawLocation));
      prepared.push({
        productCode,
        serialNumber,
        macAddress,
        assetTag,
        status: itemStatus,
        locationId: matchedLocation?.id || (itemStatus === 'disponivel' ? centralLocation?.id || null : null),
        customerName: cleanSpreadsheetPlaceholder(spreadsheetCell(row, serialSpreadsheetColumns.customer)),
        customerReference: cleanSpreadsheetPlaceholder(spreadsheetCell(row, serialSpreadsheetColumns.customerReference)),
        notes: cleanSpreadsheetPlaceholder(spreadsheetCell(row, serialSpreadsheetColumns.notes)),
        addToStock: false
      });
    });
    if (errors.length) throw new Error(`${errors.slice(0, 3).join(' ')}${errors.length > 3 ? ` E mais ${errors.length - 3} erro(s).` : ''}`);
    if (!prepared.length) throw new Error('Nenhuma unidade válida foi encontrada nesta planilha.');

    pendingSerialImport = prepared;
    const summary = $('#serial-import-summary');
    summary.hidden = false;
    summary.innerHTML = `<b>${prepared.length} unidade${prepared.length === 1 ? '' : 's'} pronta${prepared.length === 1 ? '' : 's'} para importar.</b><span>Os identificadores serão cadastrados sem alterar o saldo atual dos produtos.</span>`;
    const preview = $('#serial-import-preview');
    preview.hidden = false;
    const visible = prepared.slice(0, 8);
    preview.innerHTML = `<b>Prévia da aba ${esc(unitSheet.name)}</b>${visible.map(item => `<div><span>${esc(item.productCode)}</span><small>${esc(item.serialNumber || item.macAddress || item.assetTag)} · ${esc(serialStatusName(item.status))}</small></div>`).join('')}${prepared.length > visible.length ? `<small>e mais ${prepared.length - visible.length} unidade(s).</small>` : ''}`;
    $('#confirm-serial-import').hidden = false;
  } catch (error) {
    $('#serial-import-error').textContent = error.message || 'Não foi possível ler esta planilha.';
    $('#serial-import-error').hidden = false;
  }
}

async function confirmSerialImport() {
  if (!pendingSerialImport.length) return;
  const button = $('#confirm-serial-import');
  button.disabled = true;
  try {
    button.textContent = 'Conferindo produtos…';
    const { data: allProducts, error: productsError } = await supabase.from('products').select('*');
    if (productsError) throw productsError;
    const productsByCode = new Map((allProducts || []).map(item => [normalizedScanCode(item.code), item]));
    const serialProductIds = [...new Set(pendingSerialImport.map(item => productsByCode.get(normalizedScanCode(item.productCode))?.id).filter(Boolean))];
    for (const productId of serialProductIds) {
      const item = allProducts.find(productItem => productItem.id === productId);
      if (item?.tracking_mode !== 'serializado') {
        const { error } = await supabase.from('products').update({ tracking_mode: 'serializado' }).eq('id', productId);
        if (error) throw error;
      }
    }
    const batchSize = 10;
    let imported = 0;
    for (let index = 0; index < pendingSerialImport.length; index += batchSize) {
      const batch = pendingSerialImport.slice(index, index + batchSize);
      button.textContent = `Importando ${Math.min(index + batch.length, pendingSerialImport.length)} de ${pendingSerialImport.length}…`;
      const results = await Promise.all(batch.map(item => {
        const itemProduct = productsByCode.get(normalizedScanCode(item.productCode));
        return supabase.rpc('register_serial_item', {
          p_product_id: itemProduct?.id,
          p_serial_number: item.serialNumber,
          p_mac_address: item.macAddress,
          p_asset_tag: item.assetTag,
          p_status: item.status,
          p_location_id: item.locationId,
          p_customer_name: item.customerName,
          p_customer_reference: item.customerReference,
          p_notes: item.notes,
          p_add_to_stock: item.addToStock
        });
      }));
      const failed = results.find(result => result.error);
      if (failed) throw failed.error;
      imported += batch.length;
    }
    $('#serial-import-dialog').close();
    resetSerialImportPreview();
    await load();
    view('serials');
    alert(`${imported} unidade${imported === 1 ? '' : 's'} rastreável${imported === 1 ? '' : 'eis'} importada${imported === 1 ? '' : 's'} com sucesso.`);
  } catch (error) {
    await load();
    $('#serial-import-error').textContent = error.message || 'A importação foi interrompida. Confira as unidades já registradas antes de tentar novamente.';
    $('#serial-import-error').hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'Importar unidades';
  }
}

async function confirmProductImport() {
  if (!pendingProductImport.length) return;
  const button = $('#confirm-product-import');
  if (!(await askConfirm(`Importar ${pendingProductImport.length} produto(s) para o sistema?`))) return;
  button.disabled = true;
  button.textContent = 'Importando…';
  try {
    const { error } = await supabase.from('products').insert(pendingProductImport);
    if (error) throw error;
    const count = pendingProductImport.length;
    $('#product-import-dialog').close();
    pendingProductImport = [];
    await load();
    showProducts();
    alert(`${count} produto${count === 1 ? '' : 's'} importado${count === 1 ? '' : 's'} com sucesso.`);
  } catch (error) {
    $('#product-import-error').textContent = error.message || 'Não foi possível importar os produtos.';
    $('#product-import-error').hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'Importar produtos';
  }
}

function scannerMessage(message) {
  const messageElement = $('#scanner-message');
  if (messageElement) messageElement.textContent = message;
}

function stopCodeScanner() {
  scannerSession += 1;
  if (scannerFrame) cancelAnimationFrame(scannerFrame);
  scannerFrame = null;
  if (scannerStream) scannerStream.getTracks().forEach(track => track.stop());
  scannerStream = null;
  const video = $('#scanner-video');
  if (video) video.srcObject = null;
}

function findScannedItem(code) {
  const normalized = normalizedScanCode(code);
  if (!normalized) return null;
  const itemProduct = state.products.find(item => normalizedScanCode(item.code) === normalized);
  if (itemProduct) return { type: 'product', item: itemProduct };
  const serialItem = state.serialItems.find(item => serialIdentifiers(item).some(value => normalizedScanCode(value) === normalized));
  return serialItem ? { type: 'serial', item: serialItem } : null;
}

// MAC, serial e patrimônio identificam a mesma unidade rastreável.
// Mantemos essa lista em um único lugar para o leitor e as buscas não ficarem diferentes.
const serialIdentifiers = item => [item?.mac_address, item?.serial_number, item?.asset_tag, item?.tool_number].filter(Boolean);

function matchesSerialIdentifier(item, query) {
  const search = String(query || '').trim().toLocaleLowerCase('pt-BR');
  const normalizedSearch = normalizedScanCode(search);
  if (!search) return true;
  return serialIdentifiers(item).some(value => {
    const identifier = String(value).toLocaleLowerCase('pt-BR');
    return identifier.includes(search) || normalizedScanCode(identifier).includes(normalizedSearch);
  });
}

function matchesSerialSearch(item, query) {
  const search = String(query || '').trim().toLocaleLowerCase('pt-BR');
  if (!search) return true;
  const itemProduct = product(item.product_id);
  const locationName = state.locations.find(location => location.id === item.current_location_id)?.name || '';
  const productText = `${itemProduct?.name || ''} ${itemProduct?.code || ''} ${item.customer_name || ''} ${item.current_technician || ''} ${locationName}`.toLocaleLowerCase('pt-BR');
  return productText.includes(search) || matchesSerialIdentifier(item, search);
}

async function useScannedCode(rawCode) {
  try { await ensureReadData(['serialItems']); } catch (error) { scannerMessage('Não foi possível consultar os equipamentos. Tente novamente.'); return; }
  const code = String(rawCode || '').trim();
  const result = findScannedItem(code);
  if (!result) {
    scannerMessage(`O código “${code}” não foi encontrado. Confira o cadastro ou digite outro código.`);
    $('#scanner-manual-code').focus();
    return;
  }

  if (result.type === 'serial') {
    if (scannerTarget === 'movement' && $('#movement-type').value !== 'uso_os') {
      // Saída para técnico: cada leitura entra na lista e o leitor continua aberto para o próximo equipamento.
      if (!movementBatch.length) await view('movement');
      window.proSetMovementMode?.('register');
      $('#movement-type').value = 'saida';
      $('#movement-holder-type').value = 'tecnico';
      updateMovementMode();
      scannerMessage(addMovementBatchItem(result.item));
      $('#scanner-manual-code').value = '';
      $('#scanner-manual-code').focus();
      return;
    }
    stopCodeScanner();
    $('#code-scanner-dialog').close();
    if (scannerTarget === 'movement') {
      await view('movement'); window.proSetMovementMode?.('register');
      const registeringUsage = $('#movement-type').value === 'uso_os';
      $('#movement-type').value = registeringUsage ? 'uso_os' : 'saida';
      $('#movement-holder-type').value = 'tecnico';
      renderMovementProductOptions(result.item.product_id);
      $('#movement-quantity').value = 1;
      updateMovementMode();
      const firstUnit = document.querySelector('.movement-unit-row');
      if (firstUnit) {
        firstUnit.querySelector('[data-unit-mac]').value = result.item.mac_address || '';
        firstUnit.querySelector('[data-unit-serial]').value = result.item.serial_number || '';
        firstUnit.querySelector('[data-unit-asset]').value = result.item.asset_tag || '';
      }
      if (registeringUsage) {
        const pendingIds = state.technicianPendingItems.filter(link => link.serial_item_id === result.item.id).map(link => link.pending_id);
        const pending = state.technicianPendencies.find(item => item.resolution === 'aberta' && pendingIds.includes(item.id));
        if (pending) $('#movement-person').value = pending.technician_name;
      }
      $('#movement-person').focus();
      return;
    }
    $('#serial-search').value = code;
    view('serials');
    renderSerials();
    return;
  }

  if (scannerTarget === 'movement' && result.item.tracking_mode === 'serializado') {
    scannerMessage('Este item é controlado por Serial/MAC. Leia o serial, MAC ou patrimônio da unidade específica para movimentá-la.');
    $('#scanner-manual-code').focus();
    return;
  }

  stopCodeScanner();
  $('#code-scanner-dialog').close();
  if (scannerTarget === 'movement') {
    await view('movement'); window.proSetMovementMode?.('register');
    renderMovementProductOptions(result.item.id);
    updateMovementMode();
    $('#movement-quantity').focus();
    return;
  }
  showProducts();
  $('#product-search').value = result.item.code;
  renderProducts();
}

function scanCameraFrame(session) {
  if (session !== scannerSession || !scannerStream || !barcodeDetector) return;
  const video = $('#scanner-video');
  barcodeDetector.detect(video)
    .then(codes => {
      if (session !== scannerSession || !codes.length) return;
      const code = codes[0].rawValue;
      $('#scanner-manual-code').value = code;
      stopCodeScanner();
      useScannedCode(code);
    })
    .catch(() => {})
    .finally(() => {
      if (session === scannerSession && scannerStream) scannerFrame = requestAnimationFrame(() => scanCameraFrame(session));
    });
}

function openCodeScanner(target) {
  scannerTarget = target;
  stopCodeScanner();
  const dialog = $('#code-scanner-dialog');
  $('#scanner-manual-code').value = '';
  $('#scanner-viewport').hidden = true;
  $('#scanner-use-camera').disabled = false;
  scannerMessage('Leitor USB pronto. Aponte para o código; a leitura será enviada automaticamente ao sistema.');
  dialog.showModal();
  $('#scanner-manual-code').focus();
}

async function startCameraCodeScanner() {
  stopCodeScanner();
  const session = ++scannerSession;
  $('#scanner-viewport').hidden = false;
  $('#scanner-use-camera').disabled = true;
  scannerMessage('Solicitando acesso à câmera…');

  if (!navigator.mediaDevices?.getUserMedia) {
    scannerMessage('A câmera não está disponível neste dispositivo. Use o leitor USB ou digite o código abaixo.');
    return;
  }
  if (!('BarcodeDetector' in window)) {
    scannerMessage('A leitura pela câmera é compatível com Chrome e Edge atualizados. Você ainda pode usar o leitor USB ou digitar o código abaixo.');
    return;
  }

  try {
    try {
      barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar', 'data_matrix', 'pdf417'] });
    } catch (detectorError) {
      barcodeDetector = new window.BarcodeDetector();
    }
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    if (session !== scannerSession) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    scannerStream = stream;
    const video = $('#scanner-video');
    video.srcObject = stream;
    await video.play();
    scannerMessage('Câmera pronta. Centralize o código dentro da marcação.');
    scanCameraFrame(session);
  } catch (error) {
    if (session === scannerSession) scannerMessage('Não foi possível abrir a câmera. Verifique a permissão do navegador ou use o leitor USB/campo manual.');
  }
}

function productImageUrl(item) {
  if (!item?.image_path) return '';
  return supabase.storage.from('product-images').getPublicUrl(item.image_path).data.publicUrl;
}

function setProductImagePreview(prefix, source = '', isStoredPath = false) {
  const wrap = $(`#${prefix}-image-preview-wrap`), image = $(`#${prefix}-image-preview`);
  if (!source) {
    wrap.hidden = true;
    image.removeAttribute('src');
    return;
  }
  image.src = isStoredPath ? productImageUrl({ image_path: source }) : source;
  wrap.hidden = false;
}

function validateProductImage(file) {
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Use uma imagem JPG, PNG ou WebP.');
  if (file.size > 5 * 1024 * 1024) throw new Error('A foto deve ter no máximo 5 MB.');
}

async function uploadProductImage(file) {
  validateProductImage(file);
  const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' })[file.type];
  const fileId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const path = `products/${fileId}.${extension}`;
  const { error } = await supabase.storage.from('product-images').upload(path, file, { cacheControl: '31536000', contentType: file.type, upsert: false });
  if (error) throw error;
  return path;
}

async function removeProductImage(path) {
  if (!path) return;
  const { error } = await supabase.storage.from('product-images').remove([path]);
  if (error) throw error;
}

function caAlert(item) {
  if (!item.requires_ca || !item.ca_expiry_date) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expiry = new Date(`${item.ca_expiry_date}T00:00:00`);
  const days = Math.ceil((expiry - today) / 86400000);
  if (days < 0) return { type: 'expired', label: 'CA vencido' };
  if (days === 0) return { type: 'expired', label: 'CA vence hoje' };
  if (days <= 30) return { type: 'warning', label: `CA vence em ${days} dia${days === 1 ? '' : 's'}` };
  return null;
}
function caExpired(item) {
  if (!item.requires_ca || !item.ca_expiry_date) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(`${item.ca_expiry_date}T00:00:00`) < today;
}

function expiryAlert(value) {
  if (!value) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const expiry = new Date(`${value}T00:00:00`);
  if (Number.isNaN(expiry.getTime())) return null;
  const days = Math.ceil((expiry - today) / 86400000);
  if (days < 0) return { type: 'expired', label: 'Vencido', days };
  if (days === 0) return { type: 'expired', label: 'Vence hoje', days };
  if (days <= 30) return { type: 'warning', label: `Vence em ${days} dia${days === 1 ? '' : 's'}`, days };
  return null;
}

function expiredMaterialLots() {
  return state.receiptItems
    .filter(item => {
      const material = product(item.product_id);
      return material && !isEpiProduct(material) && Number(material.stock || 0) > 0 && expiryAlert(item.expiry_date)?.type === 'expired';
    })
    .sort((a, b) => new Date(`${a.expiry_date}T00:00:00`) - new Date(`${b.expiry_date}T00:00:00`));
}

function expiryNotifications() {
  const epiNotifications = activeProducts()
    .filter(isEpiProduct)
    .map(item => ({ kind: 'epi', item, alert: caAlert(item), expiry: item.ca_expiry_date }))
    .filter(item => item.alert);
  const materialNotifications = state.receiptItems
    .map(item => ({ kind: 'material', item, product: product(item.product_id), alert: expiryAlert(item.expiry_date), expiry: item.expiry_date }))
    .filter(item => item.product && !isEpiProduct(item.product) && Number(item.product.stock || 0) > 0 && item.alert);
  return [...epiNotifications, ...materialNotifications]
    .sort((a, b) => new Date(`${a.expiry}T00:00:00`) - new Date(`${b.expiry}T00:00:00`));
}
const serialStatusName = status => ({ disponivel:'Em estoque', com_colaborador:'Com técnico', com_veiculo:'Com veículo', instalacao_termo_pendente:'Com técnico', instalado_cliente:'Instalado', emprestado:'Emprestado', aguardando_triagem:'Aguardando triagem', laboratorio:'Oficina', manutencao:'Em manutenção', defeito:'Defeito', baixado:'Baixado' })[status] || status;
const serialStatusClass = status => ({ disponivel:'ok', com_colaborador:'saida', com_veiculo:'saida', instalacao_termo_pendente:'saida', instalado_cliente:'saida', emprestado:'saida', aguardando_triagem:'low', laboratorio:'low', manutencao:'low', defeito:'out', baixado:'out' })[status] || 'low';
// Serial / MAC: "Com técnico" reúne também o termo pendente; o patrimônio vem em destaque.
const serialStatusGroup = status => status === 'instalacao_termo_pendente' ? 'com_colaborador' : status;
const SERIAL_GROUP_ORDER = ['disponivel', 'com_colaborador', 'com_veiculo', 'instalado_cliente', 'emprestado', 'aguardando_triagem', 'laboratorio', 'manutencao', 'defeito', 'baixado'];
const SERIAL_CORE_GROUPS = ['disponivel', 'com_colaborador', 'instalado_cliente'];
function serialIdentMain(item) {
  const ids = [['', item.asset_tag], ['MAC ', item.mac_address], ['Serial ', item.serial_number]].filter(([, value]) => value);
  return ids.length ? ids[0][0] + ids[0][1] : '—';
}
function renderSerialDetail() {
  const box = $('#serial-detail');
  if (!box) return;
  const item = state.serialItems.find(entry => entry.id === serialSelectedId);
  serialDetailToken += 1;
  if (!item) {
    box.innerHTML = '<div class="ui-detail-empty"><b>Nenhum equipamento selecionado</b><p>Clique em uma unidade da lista para ver MAC, serial, quem está com ela e os últimos movimentos.</p></div>';
    return;
  }
  const itemProduct = product(item.product_id), location = state.locations.find(entry => entry.id === item.current_location_id);
  const canManageSerial = ['admin', 'operador'].includes(currentUser?.role);
  const field = (label, value) => value ? `<dt>${label}</dt><dd>${esc(value)}</dd>` : '';
  const holderFields = item.current_technician ? field('Técnico', item.current_technician) + field('Local', location?.name)
    : item.customer_name ? field('Cliente', item.customer_name)
    : field('Onde está', location?.name || '—');
  box.innerHTML = `<div class="ui-detail-head"><div><h3>${esc(serialIdentMain(item))}</h3><p>${esc(itemProduct?.name || 'Item removido')}${itemProduct?.code ? ` · ${esc(itemProduct.code)}` : ''}</p></div><span class="badge ${serialStatusClass(item.status)}" data-serial-status="${esc(item.status)}">${esc(serialStatusName(item.status))}</span></div>`
    + `<dl class="ui-detail-fields">${holderFields}${item.withdrawn_at ? field('Retirada', date(item.withdrawn_at)) : ''}${item.due_at ? field('Prazo', date(item.due_at)) : ''}${field('Patrimônio', item.asset_tag)}${field('MAC', item.mac_address)}${field('Serial', item.serial_number)}</dl>`
    + `<div class="ui-detail-actions">${item.status !== 'baixado' ? `<button class="secondary-button" type="button" data-move-serial="${esc(item.id)}">Mover</button>` : ''}${canManageSerial ? `<button class="secondary-button" type="button" data-edit-serial="${esc(item.id)}">Editar</button>` : ''}<button class="text-button" type="button" data-history-serial="${esc(item.id)}">Histórico completo</button></div>`
    + '<div class="serial-detail-moves-wrap"><h4>Últimos movimentos</h4><ul id="serial-detail-moves"><li class="muted">Carregando…</li></ul></div>';
  box.querySelectorAll('[data-move-serial]').forEach(button => button.onclick = () => openSerialTransfer(button.dataset.moveSerial));
  box.querySelectorAll('[data-edit-serial]').forEach(button => button.onclick = () => openSerialEdit(button.dataset.editSerial));
  box.querySelectorAll('[data-history-serial]').forEach(button => button.onclick = () => openSerialHistory(button.dataset.historySerial));
  loadSerialDetailMoves(item.id, serialDetailToken);
}
async function loadSerialDetailMoves(id, token) {
  let rows = [];
  try {
    const { data, error } = await supabase.from('serial_movements').select('*').eq('serial_item_id', id).order('created_at', { ascending: false }).limit(3);
    if (!error && Array.isArray(data)) rows = data;
  } catch (error) { rows = []; }
  const list = $('#serial-detail-moves');
  if (!list || token !== serialDetailToken) return;
  list.innerHTML = rows.length ? rows.slice(0, 3).map(entry => {
    const flow = entry.previous_status ? `${serialStatusName(entry.previous_status)} → ${serialStatusName(entry.new_status)}` : `Entrada · ${serialStatusName(entry.new_status)}`;
    const who = entry.recipient || entry.customer_name || '';
    return `<li class="serial-detail-move"><span>${esc(date(entry.created_at))}</span><b>${esc(flow)}</b>${who ? `<small>${esc(who)}</small>` : ''}</li>`;
  }).join('') : '<li class="muted">Nenhum movimento registrado.</li>';
}
function renderSerialChips(groupCounts) {
  const box = $('#serial-chips');
  if (!box) return;
  const active = $('#serial-status-filter').value;
  const total = state.serialItems.length;
  const groups = SERIAL_GROUP_ORDER.filter(group => (groupCounts[group] || 0) > 0 || SERIAL_CORE_GROUPS.includes(group));
  box.innerHTML = `<button type="button" class="ui-chip${active ? '' : ' active'}" data-serial-chip="">Todos <b>${quantity(total)}</b></button>`
    + groups.map(group => `<button type="button" class="ui-chip${active === group ? ' active' : ''}" data-serial-chip="${group}" data-tone="${group}" data-serial-status="${group}">${esc(serialStatusName(group))} <b>${quantity(groupCounts[group] || 0)}</b></button>`).join('');
}
const serialActionName = action => ({ transferencia:'Transferência', instalacao:'Instalação no cliente', termo_recebido:'Instalação no cliente', laboratorio:'Envio à oficina', retorno:'Retorno ao almoxarifado', baixa:'Baixa / sucata', emprestimo_cliente:'Comodato a cliente', devolucao_cliente:'Devolução de comodato' })[action] || action;
const isLaboratorySerial = item => ['laboratorio', 'manutencao', 'defeito', 'aguardando_triagem'].includes(item.status);
const loanTypeName = type => type === 'cautela' ? 'Empréstimo sem prazo' : 'Empréstimo temporário';
const loanOverdue = loan => !loan.returned_at && loan.due_at && new Date() >= new Date(loan.due_at);
const localDayFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const localDateKey = value => {
  const target = value ? new Date(value) : new Date();
  return localDayFormatter.format(target);
};
const loanStatus = loan => {
  if (loan.returned_at) {
    if (!loan.due_at) return { key: 'devolvido', label: 'Devolvido', badge: 'ok' };
    const returned = new Date(loan.returned_at).getTime(), due = new Date(loan.due_at).getTime();
    if (returned > due) return { key: 'devolvido_atraso', label: 'Devolvido com atraso', badge: 'out' };
    if (due - returned > 15 * 60 * 1000) return { key: 'devolvido_antecipado', label: 'Devolvido antecipadamente', badge: 'ok' };
    return { key: 'devolvido_prazo', label: 'Devolvido no prazo', badge: 'ok' };
  }
  if (loanOverdue(loan)) return { key: 'atrasado', label: 'Atrasado', badge: 'out' };
  const dueIn = loan.due_at ? new Date(loan.due_at).getTime() - Date.now() : null;
  // A chave 'hoje' foi mantida porque os filtros e cartões já a usam; o rótulo agora é "Vence em breve" (últimas 12 h).
  if (dueIn !== null && dueIn <= DEADLINE_WARNING_MS) return { key: 'hoje', label: 'Vence em breve', badge: 'low', hint: timeLeftLabel(dueIn) };
  return { key: 'aberto', label: 'Em andamento', badge: 'saida', hint: dueIn !== null ? timeLeftLabel(dueIn) : '' };
};
const isLoanEquipment = item => {
  const itemProduct = item && product(item.product_id);
  if (!itemProduct || isEpiProduct(itemProduct)) return false;
  const networkEquipment = /\b(onu|ont|roteador|router|modem|switch|olt|access point)\b/i.test(`${itemProduct.name} ${itemProduct.model || ''}`);
  return !networkEquipment;
};

const normalizeHistoryText = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');

function receiptMovementLinks() {
  const byItem = new Map(), movementIds = new Set();
  const receiptItemsById = groupBy(state.receiptItems, 'receipt_id');
  const candidates = new Map();
  for (const movement of state.movements) {
    if (movement.type !== 'entrada') continue;
    const key = JSON.stringify([String(movement.person || '').trim().toLocaleLowerCase('pt-BR'), movement.productId, Number(movement.quantity)]);
    if (!candidates.has(key)) candidates.set(key, []);
    candidates.get(key).push(movement);
  }
  state.receipts.forEach(receipt => {
    const receiptTime = new Date(receipt.received_at || 0).getTime();
    const supplier = `Recebimento: ${String(receipt.supplier || '').trim()}`.toLocaleLowerCase('pt-BR');
    (receiptItemsById.get(receipt.id) || []).forEach(item => {
      const match = (candidates.get(JSON.stringify([supplier, item.product_id, Number(item.quantity)])) || [])
        .filter(movement => !movementIds.has(movement.id)
          && movement.type === 'entrada'
          && String(movement.person || '').trim().toLocaleLowerCase('pt-BR') === supplier
          && movement.productId === item.product_id
          && Number(movement.quantity) === Number(item.quantity)
          && Math.abs(new Date(movement.createdAt || 0).getTime() - receiptTime) <= 15 * 60 * 1000)
        .sort((a, b) => Math.abs(new Date(a.createdAt).getTime() - receiptTime) - Math.abs(new Date(b.createdAt).getTime() - receiptTime))[0];
      if (!match) return;
      byItem.set(item.id, match);
      movementIds.add(match.id);
    });
  });
  return { byItem, movementIds };
}

function historyFilters() {
  return {
    query: normalizeHistoryText($('#history-search').value.trim()),
    type: $('#history-type').value,
    destination: $('#history-holder').value,
    from: $('#history-from').value,
    to: $('#history-to').value,
    order: $('#history-order')?.value || 'newest'
  };
}

function historyEntryMatches(entry, filters) {
  const day = localDateKey(entry.at);
  return (!filters.query || normalizeHistoryText(entry.searchText).includes(filters.query))
    && (!filters.type || entry.types.includes(filters.type))
    && (!filters.destination || entry.destinations.includes(filters.destination))
    && (!filters.from || day >= filters.from)
    && (!filters.to || day <= filters.to);
}

let historyCache = null;
let movementHistoryPage = 1;
let movementHistoryFilterSignature = '';
const movementHistoryExpanded = new Set();
function historyEntries() {
  const inputs = [state.products, state.movements, state.receipts, state.receiptItems, state.serialItems, state.serialMovements, state.technicianPendencies, state.technicianPendingEvents, state.technicianPendingItems, state.locations, state.accountNames];
  if (!historyCache || inputs.some((value, index) => historyCache.inputs[index] !== value)) {
    historyCache = { inputs, entries:buildHistoryEntries() };
  }
  return historyCache.entries;
}

function buildHistoryEntries() {
  const links = receiptMovementLinks();
  const entries = [];
  const receiptItemsById = groupBy(state.receiptItems, 'receipt_id');
  const unitsByReceipt = groupBy(state.serialItems, 'receipt_id');
  const unitsById = new Map(state.serialItems.map(item => [item.id, item]));
  const pendingById = new Map(state.technicianPendencies.map(item => [item.id, item]));
  const linksByPending = groupBy(state.technicianPendingItems, 'pending_id');

  state.receipts.forEach(receipt => {
    const items = receiptItemsById.get(receipt.id) || [];
    const units = unitsByReceipt.get(receipt.id) || [];
    const movements = items.map(item => links.byItem.get(item.id)).filter(Boolean);
    const oneItem = items.length === 1 ? items[0] : null;
    const itemSummary = items.map(item => `${quantity(item.quantity)} ${unitName(item.unit_of_measure)} ${item.product_name || product(item.product_id)?.name || 'Produto'}`).join(', ');
    const balance = oneItem && links.byItem.get(oneItem.id);
    const stockText = balance?.stockBefore != null && balance?.stockAfter != null
      ? `Estoque: ${quantity(balance.stockBefore)} → ${quantity(balance.stockAfter)}`
      : movements.length === items.length && items.length ? `Estoque atualizado em ${items.length} ${items.length === 1 ? 'material' : 'materiais'}` : 'Entrada física já registrada';
    entries.push({
      id:`receipt-${receipt.id}`, by:receipt.created_by, at:receipt.received_at, variant:'receipt', icon:'↓', label:'Recebimento',
      title:oneItem ? `${quantity(oneItem.quantity)} ${unitName(oneItem.unit_of_measure)} — ${oneItem.product_name || product(oneItem.product_id)?.name || 'Produto'}` : `${items.length} ${items.length === 1 ? 'material recebido' : 'materiais recebidos'}`,
      subtitle:oneItem ? '' : itemSummary,
      facts:[
        { label:'Fornecedor', value:receipt.supplier || 'Não informado' },
        receipt.invoice_number && { label:'Nota fiscal', value:receipt.invoice_number },
        { label:'Recebimento', value:`#${String(receipt.id).slice(0, 8).toUpperCase()}` },
        receipt.note && { label:'Observação', value:receipt.note }
      ].filter(Boolean),
      stockText, receiptId:receipt.id, types:['recebimento'], destinations:['almoxarifado'], metricKinds:['entrada'],
      searchText:[receipt.id, receipt.supplier, receipt.invoice_number, receipt.note, itemSummary, ...items.flatMap(item => [item.product_name,item.product_code]), ...units.flatMap(item => [item.mac_address,item.serial_number,item.asset_tag])].filter(Boolean).join(' ')
    });
  });

  state.movements.filter(item => !item.pendingId && !links.movementIds.has(item.id)).forEach(item => {
    const itemProduct = product(item.productId);
    const isAdjustment = /ajuste|confer[eê]ncia|invent[aá]rio/i.test(`${item.person || ''} ${item.note || ''}`);
    const isTechnician = item.holderType === 'tecnico';
    const stockImpact = Number(item.stockImpact ?? (item.type === 'entrada' ? item.quantity : -item.quantity));
    const stockText = item.stockBefore != null && item.stockAfter != null ? `Estoque: ${quantity(item.stockBefore)} → ${quantity(item.stockAfter)}` : stockImpact === 0 ? 'Estoque: sem alteração' : `Estoque: ${stockImpact > 0 ? '+' : ''}${quantity(stockImpact)}`;
    const label = isAdjustment ? 'Ajuste de estoque' : item.fieldUsage ? 'Uso em OS' : item.type === 'entrada' ? 'Entrada no almoxarifado' : isTechnician ? 'Retirada para técnico' : 'Saída do estoque';
    const types = isAdjustment ? ['ajuste'] : item.fieldUsage ? ['uso_os','instalacao'] : isTechnician ? ['tecnico'] : [item.type];
    const destinations = item.type === 'entrada' ? ['almoxarifado'] : [item.holderType || 'outro'];
    entries.push({
      id:`movement-${item.id}`, by:item.createdBy, at:item.createdAt,
      variant:isAdjustment ? 'admin' : item.fieldUsage ? 'installation' : isTechnician ? 'technician' : item.type === 'entrada' ? 'entry' : 'exit',
      icon:item.type === 'entrada' ? '↓' : item.fieldUsage ? '✓' : '↑', label,
      title:`${quantity(item.quantity)} ${unitName(itemProduct?.unit_of_measure)} — ${itemProduct?.name || 'Produto removido'}`,
      facts:[
        item.person && { label:holderTypeName(item.holderType), value:item.person },
        item.workOrder && { label:'OS', value:item.workOrder },
        item.note && { label:'Observação', value:item.note }
      ].filter(Boolean),
      stockText, deleteMovementId:item.id, types, destinations,
      metricKinds:[isAdjustment ? 'ajuste' : item.fieldUsage ? 'instalacao' : isTechnician ? 'tecnico' : stockImpact > 0 ? 'entrada' : stockImpact < 0 ? 'saida' : 'ajuste'],
      searchText:[itemProduct?.name,itemProduct?.code,item.person,item.workOrder,item.note].filter(Boolean).join(' ')
    });
  });

  state.serialMovements.filter(item => !item.pending_id).forEach(item => {
    const serialItem = unitsById.get(item.serial_item_id), itemProduct = serialItem && product(serialItem.product_id);
    const from = state.locations.find(location => location.id === item.from_location_id)?.name || serialStatusName(item.previous_status);
    const to = state.locations.find(location => location.id === item.to_location_id)?.name || item.customer_name || item.recipient || serialStatusName(item.new_status);
    const impact = Number(item.stock_impact ?? (item.previous_status === 'disponivel' && item.new_status !== 'disponivel' ? -1 : item.previous_status !== 'disponivel' && item.new_status === 'disponivel' ? 1 : 0));
    const installation = item.action === 'instalacao';
    const returned = ['retorno','devolucao_cliente'].includes(item.action);
    const technician = item.new_status === 'com_colaborador' || item.previous_status === 'com_colaborador';
    const administrative = impact === 0 && !installation && !returned && !technician;
    const types = installation ? ['instalacao'] : returned ? ['devolucao'] : technician ? ['tecnico', item.action === 'transferencia' && 'transferencia'].filter(Boolean) : administrative ? ['ajuste'] : impact > 0 ? ['entrada'] : impact < 0 ? ['saida'] : ['ajuste'];
    const destinations = [installation ? 'instalacao' : item.new_status === 'disponivel' ? 'almoxarifado' : item.new_status === 'com_colaborador' ? 'tecnico' : item.new_status === 'com_veiculo' ? 'veiculo' : item.new_status === 'instalado_cliente' ? 'cliente' : 'outro'];
    entries.push({
      id:`serial-${item.id}`, by:item.created_by, at:item.created_at,
      variant:installation ? 'installation' : returned ? 'return' : technician ? 'technician' : impact > 0 ? 'entry' : impact < 0 ? 'exit' : 'admin',
      icon:installation ? '✓' : returned || impact > 0 ? '↓' : impact < 0 ? '↑' : '⇄', label:serialActionName(item.action),
      title:itemProduct?.name || 'Equipamento removido',
      facts:[
        { label:'Movimentação', value:`${from} → ${to}` },
        serialItem?.asset_tag && { label:'Patrimônio', value:serialItem.asset_tag },
        serialItem?.mac_address && { label:'MAC', value:serialItem.mac_address },
        serialItem?.serial_number && { label:'Serial', value:serialItem.serial_number },
        item.customer_name && { label:'Cliente', value:item.customer_name },
        item.recipient && { label:'Responsável', value:item.recipient },
        item.work_order && { label:'OS', value:item.work_order },
        item.note && { label:'Observação', value:item.note }
      ].filter(Boolean),
      stockText:impact > 0 ? '+1 no estoque' : impact < 0 ? '-1 no estoque' : 'Estoque: sem alteração', types, destinations,
      metricKinds:[installation ? 'instalacao' : returned ? 'devolucao' : technician ? 'tecnico' : administrative ? 'ajuste' : impact > 0 ? 'entrada' : impact < 0 ? 'saida' : 'ajuste'],
      searchText:[itemProduct?.name,itemProduct?.code,serialItem?.mac_address,serialItem?.serial_number,serialItem?.asset_tag,from,to,item.recipient,item.customer_name,item.work_order,item.note].filter(Boolean).join(' ')
    });
  });

  state.technicianPendingEvents.forEach(event => {
    const pending = pendingById.get(event.pending_id);
    if (!pending) return;
    const itemProduct = product(pending.product_id);
    const linkedUnits = (linksByPending.get(pending.id) || []).map(link => unitsById.get(link.serial_item_id)).filter(Boolean);
    const eventType = event.event_type;
    const label = { retirada:'Retirada para técnico', transferencia:'Repasse para outro técnico', prorrogacao:'Prorrogação de prazo', devolucao:'Devolução ao almoxarifado', utilizacao:'Instalação no cliente', termo_recebido:'Instalação no cliente' }[eventType] || eventType;
    const types = ({ retirada:['tecnico'], transferencia:['transferencia','tecnico'], prorrogacao:['prorrogacao','tecnico'], devolucao:['devolucao'], utilizacao:['instalacao'], termo_recebido:['instalacao'] })[eventType] || [];
    const destinations = ({ retirada:['tecnico'], transferencia:['tecnico'], prorrogacao:['tecnico'], devolucao:['almoxarifado'], utilizacao:['instalacao','cliente'], termo_recebido:['cliente'] })[eventType] || ['outro'];
    const stockText = eventType === 'retirada' ? `Estoque: -${quantity(pending.quantity)}` : eventType === 'devolucao' ? `Estoque: +${quantity(pending.quantity)}` : 'Estoque: sem alteração';
    entries.push({
      id:`pending-${event.id}`, by:event.created_by, at:event.occurred_at || event.created_at,
      variant:['utilizacao','termo_recebido'].includes(eventType) ? 'installation' : eventType === 'devolucao' ? 'return' : ['retirada','transferencia'].includes(eventType) ? 'technician' : 'admin',
      icon:['utilizacao','termo_recebido'].includes(eventType) ? '✓' : eventType === 'devolucao' ? '↓' : eventType === 'retirada' ? '↑' : '⇄', label,
      title:`${quantity(pending.quantity)} ${unitName(itemProduct?.unit_of_measure)} — ${itemProduct?.name || 'Material'}`,
      facts:[
        event.from_technician && { label:eventType === 'transferencia' ? 'Técnico anterior' : 'Técnico', value:event.from_technician },
        event.to_technician && { label:'Novo técnico', value:event.to_technician },
        !event.from_technician && pending.technician_name && { label:'Técnico', value:pending.technician_name },
        event.customer_name && { label:'Cliente', value:event.customer_name },
        (event.work_order || pending.work_order) && { label:'OS', value:event.work_order || pending.work_order },
        event.previous_due_at && { label:'Prazo anterior', value:date(event.previous_due_at) },
        event.new_due_at && { label:'Prazo', value:date(event.new_due_at) },
        ...linkedUnits.flatMap(unit => [unit.asset_tag && { label:'Patrimônio', value:unit.asset_tag }, unit.mac_address && { label:'MAC', value:unit.mac_address }, unit.serial_number && { label:'Serial', value:unit.serial_number }]).filter(Boolean),
        event.note && { label:'Observação', value:event.note }
      ].filter(Boolean),
      stockText, types, destinations,
      metricKinds:[eventType === 'utilizacao' ? 'instalacao' : eventType === 'devolucao' ? 'devolucao' : ['retirada','transferencia','prorrogacao'].includes(eventType) ? 'tecnico' : 'ajuste'],
      searchText:[itemProduct?.name,itemProduct?.code,pending.technician_name,event.from_technician,event.to_technician,event.customer_name,event.work_order,pending.work_order,event.note,...linkedUnits.flatMap(unit => [unit.mac_address,unit.serial_number,unit.asset_tag])].filter(Boolean).join(' ')
    });
  });

  // Conta que registrou cada movimentação (não é o técnico que recebeu o equipamento).
  const accountNames = new Map((state.accountNames || []).map(account => [account.id, String(account.full_name || '').trim()]));
  entries.forEach(entry => {
    entry.doneBy = accountNames.get(entry.by) || '';
    if (entry.doneBy) entry.searchText += ` ${entry.doneBy}`;
  });

  return entries.sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0) || String(b.id).localeCompare(String(a.id)));
}

function getFieldStockItems() {
  const balances = new Map();
  state.movements.filter(item => ['tecnico', 'veiculo'].includes(item.holderType)).forEach(item => {
    const key = `${item.holderType}|${item.person}|${item.productId}`;
    const current = balances.get(key) || { ...item, balance: 0 };
    current.balance += item.fieldUsage ? -item.quantity : item.type === 'saida' ? item.quantity : -item.quantity;
    balances.set(key, current);
  });
  return [...balances.values()].filter(item => item.balance > 0).sort((a, b) => `${a.person}${a.productId}`.localeCompare(`${b.person}${b.productId}`, 'pt-BR'));
}

function render() {
  const availableProducts = activeProducts().filter(item => !isEpiProduct(item));
  const exits = state.dashboardExitCount ?? state.movements.filter(item => item.type === 'saida' && !item.fieldUsage).length;
  const openLoans = state.toolLoans.filter(item => !item.returned_at).length;
  const returns = state.toolLoans.filter(item => item.returned_at).length;
  const outOfStock = availableProducts.filter(item => Number(item.stock) === 0).length;
  const reorder = availableProducts.filter(item => Number(item.stock) > 0 && low(item)).length;
  $('#dashboard-items-count').textContent = availableProducts.length;
  $('#dashboard-exits-count').textContent = exits;
  $('#dashboard-loans-count').textContent = openLoans;
  $('#dashboard-returns-count').textContent = returns;
  $('#dashboard-minimum-count').textContent = outOfStock;
  $('#dashboard-reorder-count').textContent = reorder;
  // O painel de Produtos separa os EPIs, mas o valor total do estoque
  // continua considerando todo o patrimônio da empresa.
  renderDashboardStockValue(activeProducts());
  renderDashboardOperations();
  renderNotifications();
  renderRegistry();
  renderActiveView();
  addPackageUnitOption();
}

let pendingUnitsLoadedOnce = false;
function renderDashboardOperations() {
  const overdue = state.toolLoans.filter(loanOverdue).sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
  const openReminders = state.reminders.filter(item => item.status === 'aberto').sort((a, b) => new Date(a.due_date) - new Date(b.due_date));
  const expired = expiredMaterialLots();
  const openPendencies = state.technicianPendencies.filter(item => item.resolution === 'aberta').sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
  const overduePendencies = openPendencies.filter(item => pendingDeadlineState(item).key === 'overdue');
  const remindersStatus = state.loadStatus.reminders;
  const pendenciesStatus = state.loadStatus.technicianPendencies;
  $('#dashboard-overdue-loan-list-count').textContent = overdue.length;
  $('#dashboard-loan-alert').hidden = false;
  $('#dashboard-loan-alert').classList.toggle('success', pendenciesStatus === 'success' && overduePendencies.length === 0);
  $('#dashboard-loan-alert-text').textContent = pendenciesStatus === 'loading' ? 'Carregando pendências dos técnicos...' : pendenciesStatus === 'error' ? 'Não foi possível carregar as pendências dos técnicos.' : overduePendencies.length ? `${overduePendencies.length} pendência${overduePendencies.length === 1 ? '' : 's'} de técnico${overduePendencies.length === 1 ? ' está' : 's estão'} atrasada${overduePendencies.length === 1 ? '' : 's'}` : 'Nenhuma pendência de técnico atrasada';
  $('#dashboard-loan-alert').firstChild.textContent = pendenciesStatus === 'error' ? '⚠️ ' : pendenciesStatus === 'loading' ? '… ' : overduePendencies.length ? '⚠️ ' : '✓ ';
  $('#dashboard-reminder-count').textContent = ['loading','error'].includes(remindersStatus) ? '—' : openReminders.length;
  $('#dashboard-expiry-count').textContent = expired.length;
  $('#dashboard-request-count').textContent = ['loading','error'].includes(pendenciesStatus) ? '—' : openPendencies.length;
  $('#dashboard-overdue-loans-table').innerHTML = overdue.map((loan, index) => `<tr><td>${index + 1}</td><td>${esc(loan.collaborator_name || 'Não informado')}</td><td>${date(loan.due_at)}</td><td><button class="dashboard-icon-action" data-dashboard-loan="${loan.id}" type="button" aria-label="Ver empréstimo">◉</button></td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nenhum empréstimo em atraso.</td></tr>';
  $('#dashboard-reminders-table').innerHTML = remindersStatus === 'loading' ? '<tr><td colspan="4" class="empty">Carregando lembretes...</td></tr>' : remindersStatus === 'error' ? '<tr><td colspan="4" class="empty">Não foi possível carregar os lembretes. Tente novamente.</td></tr>' : openReminders.map(item => `<tr><td>${esc(item.recipient)}</td><td>${esc(item.description)}</td><td>${date(item.due_date)}</td><td><button class="dashboard-icon-action danger" data-close-reminder="${item.id}" type="button" aria-label="Concluir lembrete">×</button></td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nenhum lembrete registrado.</td></tr>';
  $('#dashboard-expiring-table').innerHTML = expired.map(item => `<tr><td>${esc(item.product_name || product(item.product_id)?.name || 'Material')}</td><td>${esc(item.batch_number || 'Não informado')}</td><td>${dateOnly(item.expiry_date)}</td><td><button class="dashboard-icon-action" data-dashboard-expiry="${item.receipt_id}" type="button" aria-label="Ver recebimento">◉</button></td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nenhum material vencido.</td></tr>';
  // Patrimônio, serial e MAC ficam na unidade vinculada à pendência (não na pendência); a aba Painel carrega isso em segundo plano.
  const unitsLoaded = pendingUnitsLoadedOnce;
  const unitsById = unitsLoaded ? new Map(state.serialItems.map(unit => [unit.id, unit])) : null;
  const linksByPending = unitsLoaded ? groupBy(state.technicianPendingItems, 'pending_id') : null;
  const identify = item => unitsLoaded ? (linksByPending.get(item.id) || []).map(link => unitsById.get(link.serial_item_id)).filter(Boolean) : null;
  renderPendingPanel(openPendencies, pendenciesStatus, { product, deadline:pendingDeadlineState, esc, quantity, identify });
  document.querySelectorAll('[data-dashboard-loan]').forEach(button => button.onclick = () => {
    view('loans');
    $('#loan-status-filter').value = 'atrasado';
    renderLoans();
  });
  $('#dashboard-loan-alert').onclick = () => focusPendingPanel();
  $('#dashboard-expiry-action').onclick = () => view('receipts');
  document.querySelectorAll('[data-dashboard-expiry]').forEach(button => button.onclick = () => {
    view('receipts');
    openReceiptDetails(button.dataset.dashboardExpiry);
  });
  document.querySelectorAll('[data-close-reminder]').forEach(button => button.onclick = () => closeReminder(button.dataset.closeReminder));
}

function renderNotifications() {
  const notices = expiryNotifications();
  const badge = $('#notification-badge');
  const total = $('#notifications-total');
  const list = $('#notifications-list');
  badge.hidden = notices.length === 0;
  badge.textContent = notices.length > 99 ? '99+' : notices.length;
  total.textContent = notices.length ? `${notices.length} aviso${notices.length === 1 ? '' : 's'}` : 'Sem avisos';
  list.innerHTML = notices.map((notice, index) => {
    const isEpi = notice.kind === 'epi';
    const name = isEpi ? notice.item.name : (notice.item.product_name || notice.product.name);
    const details = isEpi
      ? `${notice.alert.label} · CA: ${notice.item.ca_number || 'não informado'} · ${dateOnly(notice.expiry)}`
      : `${notice.alert.label} · Lote: ${notice.item.batch_number || 'não informado'} · ${dateOnly(notice.expiry)}`;
    return `<button class="notification-item ${notice.alert.type}" data-expiry-notification="${index}" type="button"><strong>${esc(name)}</strong><small>${esc(details)}</small></button>`;
  }).join('') || '<p class="notifications-empty">Nenhum aviso de vencimento no momento.</p>';
  document.querySelectorAll('[data-expiry-notification]').forEach(button => button.onclick = () => {
    const notice = notices[Number(button.dataset.expiryNotification)];
    if (!notice) return;
    setNotificationsOpen(false);
    if (notice.kind === 'epi') return showEpis(notice.alert.type === 'expired' ? 'expired' : 'ca');
    view('receipts');
    openReceiptDetails(notice.item.receipt_id);
  });
}

async function completeMaterialRequest(id) {
  if (!['admin', 'operador'].includes(currentUser?.role)) return alert('Apenas administradores e operadores podem concluir solicitações.');
  const { error } = await supabase.from('material_requests').update({ status: 'atendida', updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return alert('Não foi possível concluir a solicitação.');
  await load();
}

async function deleteMaterialRequest(id) {
  if (currentUser?.role !== 'admin') return alert('Apenas administradores podem apagar solicitações.');
  if (!(await askConfirm('Apagar esta solicitação definitivamente?'))) return;
  const { error } = await supabase.from('material_requests').delete().eq('id', id);
  if (error) return alert('Não foi possível apagar a solicitação. Execute o SQL desta atualização no Supabase.');
  await load();
}

async function closeReminder(id) {
  if (!(await askConfirm('Marcar este lembrete como concluído?'))) return;
  const { error } = await supabase.from('dashboard_reminders').update({ status: 'concluido', closed_at: new Date().toISOString() }).eq('id', id);
  if (error) return alert('Não foi possível concluir o lembrete. Execute primeiro o SQL desta atualização no Supabase.');
  await load();
}

function renderProductChips(baseProducts, active, canViewCosts, match) {
  const box = $('#product-chips');
  if (!box) return;
  const chips = [['', 'Todos'], ['available', 'Disponível'], ['low', 'Estoque baixo'], ['out', 'Sem estoque']];
  if (canViewCosts) chips.push(['nocost', 'Sem custo']);
  box.innerHTML = chips.map(([value, label]) => `<button type="button" class="ui-chip${active === value ? ' active' : ''}" data-product-chip="${value}"${value ? ` data-tone="${value}"` : ''}>${label} <b>${quantity(baseProducts.filter(item => match(item, value)).length)}</b></button>`).join('');
}

function renderProducts() {
  const query = $('#product-search').value.toLowerCase();
  const canDelete = currentUser?.role === 'admin';
  const canEdit = ['admin', 'operador'].includes(currentUser?.role);
  const canViewCosts = currentUser?.role === 'admin';
  const categorySelect = $('#product-category-filter'), statusSelect = $('#product-status-filter');
  const selectedCategory = categorySelect.value;
  const categories = [...new Set(activeProducts().filter(item => !isEpiProduct(item)).map(item => item.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  categorySelect.innerHTML = '<option value="">Todas as categorias</option>' + categories.map(category => `<option value="${esc(category)}">${esc(category)}</option>`).join('');
  categorySelect.value = categories.includes(selectedCategory) ? selectedCategory : '';
  if (canViewCosts && !statusSelect.querySelector('[value="nocost"]')) statusSelect.insertAdjacentHTML('beforeend', '<option value="nocost">Sem custo cadastrado</option>');
  const category = categorySelect.value, statusFilter = statusSelect.value;
  const productStatusMatch = (item, filter) => !filter
    || filter === 'available' && Number(item.stock) > 0 && !low(item)
    || filter === 'low' && low(item) && Number(item.stock) > 0
    || filter === 'out' && Number(item.stock) === 0
    || filter === 'nocost' && !(Number(item.average_cost) > 0);
  const baseProducts = activeProducts().filter(item => {
    if (isEpiProduct(item)) return false;
    const matchesPreset = state.productFilter !== 'low' || low(item);
    const matchesCategory = !category || item.category === category;
    return matchesPreset && matchesCategory && `${item.name} ${item.code} ${item.category}`.toLowerCase().includes(query);
  });
  const products = baseProducts.filter(item => productStatusMatch(item, statusFilter));
  renderProductChips(baseProducts, statusFilter, canViewCosts, productStatusMatch);
  if (products.length === 1) productSelectedId = products[0].id;
  else if (!activeProducts().some(item => item.id === productSelectedId)) productSelectedId = null;
  renderWindowedTable($('#products-table'), products, item => {
    const image = productImageUrl(item);
    return `<tr data-product-row="${esc(item.id)}"${item.id === productSelectedId ? ' class="selected"' : ''}><td><div class="product-name-cell">${image ? `<span class="product-thumbnail"><img src="${esc(image)}" alt="Foto de ${esc(item.name)}" /></span>` : ''}<div><b>${esc(item.name)}</b><small>${esc([item.brand, item.model].filter(Boolean).join(' · ') || (item.tracking_mode === 'serializado' ? 'Rastreável por serial/MAC' : 'Controle por quantidade'))}</small></div></div></td><td class="product-code">${esc(item.code)}</td><td>${item.category ? `<span class="product-category-tag">${esc(item.category)}</span>` : ''}</td><td><b class="product-stock${Number(item.stock) === 0 ? ' is-out' : low(item) ? ' is-low' : ''}">${stockLabel(item)}</b><small>mínimo: ${quantity(item.minimum)} ${unitName(item.unit_of_measure)}</small></td><td>${status(item)}</td></tr>`;
  }, `<tr><td colspan="5" class="empty">Nenhum produto encontrado.</td></tr>`, () => {});
  renderProductDetail();
}

function renderProductDetail() {
  const box = $('#product-detail');
  if (!box) return;
  const item = activeProducts().find(entry => entry.id === productSelectedId);
  if (!item) {
    box.innerHTML = '<div class="ui-detail-empty"><b>Nenhum produto selecionado</b><p>Clique em um produto da lista para ver estoque, custo e as opções de editar.</p></div>';
    return;
  }
  const canEdit = ['admin', 'operador'].includes(currentUser?.role);
  const canDelete = currentUser?.role === 'admin';
  const canViewCosts = currentUser?.role === 'admin';
  const image = productImageUrl(item);
  const field = (label, value) => value ? `<dt>${label}</dt><dd>${esc(value)}</dd>` : '';
  const unit = unitName(item.unit_of_measure);
  box.innerHTML = `${image ? `<img class="ui-detail-thumb" src="${esc(image)}" alt="Foto de ${esc(item.name)}" />` : ''}<div class="ui-detail-head"><div><h3>${esc(item.name)}</h3><p>${esc([item.code, item.category].filter(Boolean).join(' · '))}</p></div>${status(item)}</div>`
    + `<dl class="ui-detail-fields">${field('Estoque', stockLabel(item))}${field('Mínimo', `${quantity(item.minimum)} ${unit}`)}${canViewCosts ? field('Custo unitário', Number(item.average_cost) > 0 ? `${currency(item.average_cost)} por ${unit}` : 'sem custo cadastrado') : ''}${field('Controle', item.tracking_mode === 'serializado' ? 'Por serial / MAC' : 'Por quantidade')}${field('Marca', item.brand)}${field('Modelo', item.model)}${field('Descrição', item.description)}</dl>`
    + (canEdit || canDelete ? `<div class="ui-detail-actions">${canEdit ? `<button class="secondary-button" type="button" data-edit-product="${esc(item.id)}">Editar</button>` : ''}${canDelete ? `<button class="danger-link" type="button" data-delete-product="${esc(item.id)}">Apagar produto</button>` : ''}</div>` : '');
  box.querySelectorAll('[data-edit-product]').forEach(button => button.onclick = () => openProductEditor(button.dataset.editProduct));
  box.querySelectorAll('[data-delete-product]').forEach(button => button.onclick = () => deleteProduct(button.dataset.deleteProduct));
}

function epiCaCell(item) {
  if (!item.requires_ca) return '<span class="ca-pill none">Não se aplica</span>';
  const alert = caAlert(item);
  if (alert) return `<span class="ca-pill ${alert.type}">${esc(alert.label)}</span>`;
  if (!item.ca_expiry_date) return '<span class="ca-pill none">Validade não informada</span>';
  return `<span class="ca-pill">Em dia</span><small>até ${new Date(`${item.ca_expiry_date}T00:00:00`).toLocaleDateString('pt-BR')}</small>`;
}
const epiFilterMatch = (item, filter) => !filter || filter === 'ca' && Boolean(caAlert(item)) || filter === 'expired' && caExpired(item) || filter === 'stock' && (Number(item.stock) === 0 || low(item));

function renderEpis() {
  if (!lazyReads.has('movements')) return;
  const table = $('#epis-table');
  if (!table) return;
  const filter = $('#epi-status-filter').value;
  const epis = activeProducts().filter(isEpiProduct);
  const caAttention = epis.filter(item => Boolean(caAlert(item)));
  const expired = epis.filter(caExpired);
  const filtered = epis.filter(item => epiFilterMatch(item, filter));
  const deliveries = state.movements
    .filter(item => item.type === 'saida' && !item.fieldUsage && isEpiProduct(product(item.productId)))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 8);

  $('#epi-items-count').textContent = epis.length;
  $('#epi-stock-count').textContent = quantity(epis.reduce((total, item) => total + Number(item.stock || 0), 0));
  $('#epi-ca-attention-count').textContent = caAttention.length;
  $('#epi-ca-expired-count').textContent = expired.length;
  const chips = [['', 'Todos', ''], ['ca', 'CA em atenção', 'ca'], ['expired', 'CA vencido', 'expired'], ['stock', 'Estoque baixo', 'stock']];
  $('#epi-chips').innerHTML = chips.map(([value, label, tone]) => `<button type="button" class="ui-chip${filter === value ? ' active' : ''}" data-epi-chip="${value}"${tone ? ` data-tone="${tone}"` : ''}>${label} <b>${quantity(epis.filter(item => epiFilterMatch(item, value)).length)}</b></button>`).join('');
  if (filtered.length === 1) epiSelectedId = filtered[0].id;
  else if (!epis.some(item => item.id === epiSelectedId)) epiSelectedId = null;
  table.innerHTML = filtered.map(item => {
    const image = productImageUrl(item);
    const stockClass = Number(item.stock) === 0 ? ' is-out' : low(item) ? ' is-low' : '';
    return `<tr data-epi-row="${esc(item.id)}"${item.id === epiSelectedId ? ' class="selected"' : ''}><td><div class="product-name-cell">${image ? `<span class="product-thumbnail"><img src="${esc(image)}" alt="Foto de ${esc(item.name)}" /></span>` : ''}<div><b>${esc(item.name)}</b><small>${esc([item.code, item.brand, item.model].filter(Boolean).join(' · '))}</small></div></div></td><td><b class="epi-stock${stockClass}">${stockLabel(item)}</b><small>mínimo: ${quantity(item.minimum)} ${unitName(item.unit_of_measure)}</small></td><td>${epiCaCell(item)}</td></tr>`;
  }).join('') || '<tr><td colspan="3" class="empty">Nenhum EPI encontrado para este filtro.</td></tr>';
  $('#epi-deliveries-table').innerHTML = deliveries.map(item => `<tr><td>${date(item.createdAt)}</td><td><b>${esc(product(item.productId)?.name || 'EPI')}</b></td><td>${quantity(item.quantity)} ${unitName(product(item.productId)?.unit_of_measure)}</td><td>${esc(item.person || 'Não informado')}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nenhuma entrega de EPI registrada.</td></tr>';
  renderEpiDetail();
}

function renderEpiDetail() {
  const box = $('#epi-detail');
  if (!box) return;
  const item = activeProducts().filter(isEpiProduct).find(entry => entry.id === epiSelectedId);
  if (!item) {
    box.innerHTML = '<div class="ui-detail-empty"><b>Nenhum EPI selecionado</b><p>Clique em um EPI da lista para ver o CA, o estoque e registrar a entrega a um colaborador.</p></div>';
    return;
  }
  const canManage = ['admin', 'operador'].includes(currentUser?.role);
  const canDelete = currentUser?.role === 'admin';
  const image = productImageUrl(item);
  const field = (label, value) => value ? `<dt>${label}</dt><dd>${esc(value)}</dd>` : '';
  const unit = unitName(item.unit_of_measure);
  const alert = caAlert(item);
  const caSituation = !item.requires_ca ? 'Não se aplica' : alert ? alert.label : item.ca_expiry_date ? 'Em dia' : 'Validade não informada';
  const caExpiry = item.requires_ca ? (item.ca_expiry_date ? new Date(`${item.ca_expiry_date}T00:00:00`).toLocaleDateString('pt-BR') : 'Não informada') : '';
  const recent = state.movements
    .filter(entry => entry.type === 'saida' && !entry.fieldUsage && entry.productId === item.id)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, 3);
  box.innerHTML = `${image ? `<img class="ui-detail-thumb" src="${esc(image)}" alt="Foto de ${esc(item.name)}" />` : ''}<div class="ui-detail-head"><div><h3>${esc(item.name)}</h3><p>${esc([item.code, item.category].filter(Boolean).join(' · '))}</p></div>${status(item)}</div>`
    + `<dl class="ui-detail-fields">${field('Estoque', stockLabel(item))}${field('Mínimo', `${quantity(item.minimum)} ${unit}`)}${field('Número do CA', item.requires_ca ? (item.ca_number || 'Não informado') : '')}${field('Validade do CA', caExpiry)}${field('Situação do CA', caSituation)}${field('Marca', item.brand)}${field('Modelo', item.model)}${field('Descrição', item.description)}</dl>`
    + (recent.length ? `<p class="ui-detail-sub">Últimas entregas deste EPI</p><dl class="ui-detail-fields">${recent.map(entry => `<dt>${date(entry.createdAt)}</dt><dd>${esc(`${quantity(entry.quantity)} ${unit} · ${entry.person || 'Não informado'}`)}</dd>`).join('')}</dl>` : '')
    + (canManage || canDelete ? `<div class="ui-detail-actions">${canManage ? `<button class="primary" type="button" data-epi-deliver="${esc(item.id)}">Entregar</button><button class="secondary-button" type="button" data-epi-edit="${esc(item.id)}">Editar</button>` : ''}${canDelete ? `<button class="danger-link" type="button" data-epi-delete="${esc(item.id)}">Apagar EPI</button>` : ''}</div>` : '');
  box.querySelectorAll('[data-epi-deliver]').forEach(button => button.onclick = () => openEpiDelivery(button.dataset.epiDeliver));
  box.querySelectorAll('[data-epi-edit]').forEach(button => button.onclick = () => openProductEditor(button.dataset.epiEdit));
  box.querySelectorAll('[data-epi-delete]').forEach(button => button.onclick = () => deleteProduct(button.dataset.epiDelete));
}

function renderMovementProductOptions(selectedProductId) {
  const select = $('#movement-product');
  if (!select) return;
  const selected = selectedProductId ?? select.value;
  const products = activeProducts();
  const query = normalizeHistoryText($('#movement-product-search')?.value || '');
  const matching = products.filter(item => !query || normalizeHistoryText(`${item.name} ${item.code} ${item.brand || ''} ${item.model || ''}`).includes(query));
  const selectedProduct = products.find(item => String(item.id) === String(selected));
  const options = selectedProduct && !matching.some(item => String(item.id) === String(selectedProduct.id)) ? [selectedProduct, ...matching] : matching;
  select.innerHTML = options.map(item => `<option value="${item.id}">${esc(item.name)} (${stockLabel(item)})</option>`).join('') || '<option value="" disabled>Nenhum produto encontrado</option>';
  select.value = options.some(item => String(item.id) === String(selected)) ? selected : options[0]?.id || '';
  const item = product(select.value);
  const preview = $('#movement-product-preview');
  if (preview) preview.innerHTML = item ? `<b>${esc(item.name)}</b><span>${esc(item.code || 'Sem código')} · ${esc(item.tracking_mode === 'serializado' ? 'Controle individual por Serial / MAC' : `Controle por quantidade · ${stockLabel(item)}`)}</span>` : 'Busque um produto para iniciar a movimentação.';
}

function renderMovement() {
  if (viewReads.movement.some(key => !lazyReads.has(key))) return;
  const canDelete = currentUser?.role === 'admin';
  renderMovementProductOptions();
  renderMovementSerialUnits();
  const filters = historyFilters();
  const filterSignature = JSON.stringify(filters);
  if (filterSignature !== movementHistoryFilterSignature) {
    movementHistoryPage = 1;
    movementHistoryFilterSignature = filterSignature;
  }
  const entries = historyEntries().filter(item => historyEntryMatches(item, filters));
  const collator = new Intl.Collator('pt-BR', { numeric:true, sensitivity:'base' });
  entries.sort((left, right) => {
    if (filters.order === 'oldest') return new Date(left.at || 0) - new Date(right.at || 0) || String(left.id).localeCompare(String(right.id));
    if (filters.order === 'product') return historyEntryProduct(left).localeCompare(historyEntryProduct(right), 'pt-BR') || new Date(right.at || 0) - new Date(left.at || 0);
    if (filters.order === 'type') return collator.compare(left.label, right.label) || new Date(right.at || 0) - new Date(left.at || 0);
    return new Date(right.at || 0) - new Date(left.at || 0) || String(right.id).localeCompare(String(left.id));
  });
  const totals = kind => entries.filter(item => item.metricKinds.includes(kind)).length;
  $('#history-entry-count').textContent = totals('entrada');
  $('#history-exit-count').textContent = totals('saida');
  $('#history-technician-count').textContent = totals('tecnico');
  $('#history-installation-count').textContent = totals('instalacao');
  document.querySelectorAll('[data-history-type-shortcut]').forEach(button => button.classList.toggle('active', button.dataset.historyTypeShortcut === $('#history-type').value));

  const pageSize = Number($('#history-page-size').value || 25);
  const pageCount = Math.max(1, Math.ceil(entries.length / pageSize));
  movementHistoryPage = Math.min(Math.max(1, movementHistoryPage), pageCount);
  const from = (movementHistoryPage - 1) * pageSize;
  const pageEntries = entries.slice(from, from + pageSize);
  $('#movement-history').innerHTML = pageEntries.map(entry => historyTableRowHtml(entry, canDelete)).join('') || '<tr><td colspan="7" class="empty">Nenhuma movimentação encontrada. Ajuste os filtros ou o período.</td></tr>';
  $('#history-page-summary').textContent = entries.length ? `${from + 1}–${Math.min(from + pageSize, entries.length)} de ${entries.length} movimentações` : '0–0 de 0 movimentações';
  $('#history-page-label').textContent = `Página ${movementHistoryPage} de ${pageCount}`;
  $('#history-prev-page').disabled = movementHistoryPage <= 1;
  $('#history-next-page').disabled = movementHistoryPage >= pageCount;
  $('#movement-history').onclick = event => {
    const button = event.target.closest('button');
    if (button?.dataset.historyExpand) {
      const id = button.dataset.historyExpand;
      movementHistoryExpanded.has(id) ? movementHistoryExpanded.delete(id) : movementHistoryExpanded.add(id);
      renderMovement();
    } else if (button?.dataset.deleteMovement) deleteMovement(button.dataset.deleteMovement);
    else if (button?.dataset.historyReceipt) openReceiptDetails(button.dataset.historyReceipt);
  };
}

function historyEntryProduct(entry) {
  const separator = String(entry.title || '').indexOf(' — ');
  return separator >= 0 ? String(entry.title).slice(separator + 3) : String(entry.title || '');
}

function historyFactValue(entry, labels) {
  return entry.facts.find(fact => labels.includes(fact.label))?.value || '';
}

// Junta responsável, origem/destino e referência numa célula só, mostrando apenas o que existe.
function historyDetailCell(parts) {
  const shown = parts.filter(part => part && part !== '—');
  return shown.length ? shown.map((part, index) => `<span class="${index ? 'movement-detail-line' : 'movement-detail-main'}">${esc(part)}</span>`).join('') : '—';
}
function historyTableRowHtml(entry, canDelete) {
  const productName = historyEntryProduct(entry);
  const quantityLabel = String(entry.title || '').includes(' — ') ? String(entry.title).split(' — ')[0] : '—';
  const movement = historyFactValue(entry, ['Movimentação']);
  const customer = historyFactValue(entry, ['Cliente']);
  const originDestination = movement || customer || historyFactValue(entry, ['Fornecedor']) || '—';
  const responsible = historyFactValue(entry, ['Técnico', 'Novo técnico', 'Técnico anterior', 'Responsável', 'Fornecedor']) || '—';
  const reference = [historyFactValue(entry, ['Patrimônio']), historyFactValue(entry, ['OS']) || historyFactValue(entry, ['Nota fiscal'])].filter(Boolean).join(' · ') || '—';
  const expanded = movementHistoryExpanded.has(entry.id);
  const detailFacts = [...entry.facts, { label:'Variação do estoque', value:entry.stockText }, { label:'Data e horário', value:date(entry.at) }];
  return `<tr class="movement-history-row ${esc(entry.variant)}" data-history-entry="${esc(entry.id)}"><td><time datetime="${esc(entry.at || '')}">${date(entry.at)}</time></td><td><span class="movement-type ${esc(entry.variant)}"><i aria-hidden="true">${entry.icon}</i>${esc(entry.label)}</span></td><td><b>${esc(productName)}</b>${entry.subtitle ? `<small>${esc(entry.subtitle)}</small>` : ''}</td><td>${esc(quantityLabel)}</td><td class="movement-history-detail">${historyDetailCell([responsible, originDestination, reference])}</td><td class="movement-history-by">${esc(entry.doneBy || '—')}</td><td><div class="movement-row-actions"><button class="text-button" data-history-expand="${esc(entry.id)}" type="button" aria-expanded="${expanded}">${expanded ? 'Ocultar' : 'Detalhes'}</button>${entry.receiptId ? `<button class="secondary-button" data-history-receipt="${entry.receiptId}" type="button">Recebimento</button>` : ''}${canDelete && entry.deleteMovementId ? `<button class="danger-button" data-delete-movement="${entry.deleteMovementId}" type="button">Apagar</button>` : ''}</div></td></tr>${expanded ? `<tr class="movement-detail-row"><td colspan="7"><div class="movement-detail-grid">${detailFacts.map(historyFactHtml).join('')}</div></td></tr>` : ''}`;
}

function historyDayLabel(day) {
  const today = localDateKey(), yesterday = localDateKey(new Date(Date.now() - 86400000));
  const formatted = new Intl.DateTimeFormat('pt-BR', { day:'2-digit', month:'short', year:day.startsWith(String(new Date().getFullYear())) ? undefined : 'numeric' }).format(new Date(`${day}T12:00:00`)).replace('.', '').toLocaleUpperCase('pt-BR');
  return day === today ? `Hoje — ${formatted}` : day === yesterday ? `Ontem — ${formatted}` : formatted;
}

function historyFactHtml(fact) {
  return `<div><dt>${esc(fact.label)}</dt><dd>${esc(fact.value)}</dd></div>`;
}

function historyCardHtml(entry, canDelete) {
  const detailLabels = new Set(['MAC','Serial','OS','Observação','Prazo anterior','Prazo']);
  const visibleFacts = entry.facts.filter(fact => !detailLabels.has(fact.label)).slice(0, 3);
  const visibleSet = new Set(visibleFacts);
  const extraFacts = entry.facts.filter(fact => !visibleSet.has(fact));
  return `<article class="history-card ${entry.variant}" data-history-entry="${esc(entry.id)}"><span class="history-card-accent" aria-hidden="true"></span><div class="history-card-icon" aria-hidden="true">${entry.icon}</div><div class="history-card-content"><header><div><span class="history-type-badge">${esc(entry.label)}</span><time datetime="${esc(entry.at || '')}">${date(entry.at)}</time></div><h4>${esc(entry.title)}</h4>${entry.subtitle ? `<p>${esc(entry.subtitle)}</p>` : ''}</header>${visibleFacts.length ? `<dl class="history-card-facts">${visibleFacts.map(historyFactHtml).join('')}</dl>` : ''}<div class="history-card-footer"><strong class="history-stock-impact">${esc(entry.stockText)}</strong><div class="history-card-actions">${entry.receiptId ? `<button class="secondary-button" data-history-receipt="${entry.receiptId}" type="button">Ver detalhes</button>` : ''}${canDelete && entry.deleteMovementId ? `<button class="danger-button" data-delete-movement="${entry.deleteMovementId}" type="button">Apagar</button>` : ''}</div></div>${extraFacts.length ? `<details class="history-card-details"><summary>Ver detalhes</summary><dl>${extraFacts.map(historyFactHtml).join('')}</dl></details>` : ''}</div></article>`;
}

function updateTechnicianPendingAction() {
  const action = $('#technician-pending-action').value;
  $('#technician-pending-install-group').hidden = action !== 'utilizado';
  $('#technician-pending-technician-group').hidden = action !== 'transferir';
  $('#technician-pending-due-group').hidden = !['transferir','prorrogar'].includes(action);
  updateTechnicianReturnFields();
}

let pendingInstallationOperation = null;

// Mostra na própria confirmação como o registro ficará em Comodatos.
let technicianPendingUnits = { links: 0, unit: null };
function updateTechnicianPendingPreview() {
  const { links, unit } = technicianPendingUnits;
  const single = links === 1;
  // O asterisco só aparece quando há equipamento identificado (aí os dois campos são obrigatórios).
  document.querySelectorAll('[data-pending-required]').forEach(mark => { mark.hidden = links === 0; });
  ['#technician-pending-topsapp', '#technician-pending-at'].forEach(selector => {
    const label = $(selector).closest('label');
    label.hidden = links === 0;
    label.style.display = links === 0 ? 'none' : '';
  });
  $('#technician-pending-preview').textContent = single && unit
    ? `Em Comodatos ficará: ${loanIdentification(unit.asset_tag, $('#technician-pending-topsapp').value, $('#technician-pending-customer').value)}`
    : links === 0
      ? 'Esta pendência não tem equipamento identificado: não gera comodato e não registra código TopSapp.'
      : links > 1 ? 'Esta pendência tem várias unidades e precisa de revisão antes da instalação.' : 'Equipamento vinculado não localizado. Recarregue a tela.';
}
$('#technician-pending-customer').oninput = updateTechnicianPendingPreview;
$('#technician-pending-topsapp').oninput = updateTechnicianPendingPreview;
$('#technician-return-condition').onchange = updateTechnicianReturnFields;

// Devolução de unidade não instalada exige a condição; materiais sem unidade não usam esses campos.
let pendingReturnOperation = null;
function updateTechnicianReturnFields() {
  const show = $('#technician-pending-action').value === 'devolvido' && technicianPendingUnits.links > 0;
  const condition = $('#technician-return-condition'), lab = $('#technician-return-lab');
  const workshop = show && ['defeito','analise'].includes(condition.value);
  $('#technician-return-group').hidden = !show;
  condition.required = show;
  lab.parentElement.hidden = !workshop;
  lab.parentElement.style.display = workshop ? '' : 'none';
  lab.disabled = !workshop;
  lab.required = workshop;
  $('#technician-return-impact').textContent = workshop ? 'O saldo só aumenta após aprovação na oficina.' : show && condition.value === 'bom' ? 'A unidade volta ao estoque central.' : '';
}

async function openTechnicianPending(id, initialAction = 'utilizado') {
  try { await ensureReadData(['serialItems', 'technicianPendingEvents', 'technicianPendingItems']); } catch (error) { return alert('Não foi possível carregar os detalhes da pendência. Tente novamente.'); }
  const item = state.technicianPendencies.find(entry => entry.id === id);
  if (!item) return;
  const deadline = pendingDeadlineState(item);
  $('#technician-pending-id').value = item.id;
  const action = $('#technician-pending-action');
  [...action.options].forEach(option => { option.disabled = false; });
  action.value = initialAction;
  $('#technician-pending-technician').value = '';
  $('#technician-pending-due').value = localDateTimeInputValue(item.due_at);
  $('#technician-pending-note').value = '';
  $('#technician-pending-customer').value = item.installation_customer || '';
  $('#technician-pending-topsapp').value = '';
  $('#technician-pending-at').value = '';
  const linkedUnits = state.technicianPendingItems.filter(link => link.pending_id === item.id).map(link => state.serialItems.find(unit => unit.id === link.serial_item_id)).filter(Boolean);
  const identifiers = linkedUnits.map((unit, index) => `<span><b>Unidade ${index + 1}:</b> MAC ${esc(unit.mac_address || '—')} · Serial ${esc(unit.serial_number || '—')} · Patrimônio ${esc(unit.asset_tag || '—')}</span>`).join('');
  const linkCount = state.technicianPendingItems.filter(link => link.pending_id === item.id).length;
  technicianPendingUnits = { links: linkCount, unit: linkedUnits[0] || null };
  action.querySelector('option[value="utilizado"]').textContent = linkCount ? 'Confirmar instalação no cliente' : 'Registrar utilização';
  updateTechnicianPendingPreview();
  $('#technician-pending-details').innerHTML = `<b>${esc(product(item.product_id)?.name || 'Material')}</b><span>Quantidade: ${quantity(item.quantity)} · Técnico responsável: ${esc(item.technician_name)}</span><span>Retirada: ${date(item.withdrawn_at)} · Prazo: ${date(item.due_at)}</span><span class="pending-status ${deadline.key}">${deadline.label}</span>${identifiers}${item.note ? `<span>Observação: ${esc(item.note)}</span>` : ''}`;
  const events = state.technicianPendingEvents.filter(entry => entry.pending_id === item.id).sort((a,b) => new Date(b.occurred_at || b.created_at)-new Date(a.occurred_at || a.created_at));
  $('#technician-pending-events').innerHTML = events.map(event => `<div class="serial-history-item"><b>${esc({retirada:'Retirada',transferencia:'Repasse',prorrogacao:'Prorrogação',devolucao:'Devolução',utilizacao:'Instalação no cliente',termo_recebido:'Instalação no cliente'}[event.event_type] || event.event_type)}</b><small>${date(event.occurred_at || event.created_at)}${event.from_technician ? ` · De: ${esc(event.from_technician)}` : ''}${event.to_technician ? ` · Para: ${esc(event.to_technician)}` : ''}${event.customer_name ? ` · Cliente: ${esc(event.customer_name)}` : ''}${event.work_order ? ` · OS: ${esc(event.work_order)}` : ''}${event.previous_due_at ? ` · Prazo anterior: ${date(event.previous_due_at)}` : ''}${event.new_due_at ? ` · Novo prazo: ${date(event.new_due_at)}` : ''}${event.note ? ` · ${esc(event.note)}` : ''}</small></div>`).join('') || '<p class="empty">Nenhum evento registrado.</p>';
  $('#technician-return-condition').value = '';
  $('#technician-return-lab').innerHTML = '<option value="">Selecione a oficina</option>' + state.locations.filter(l => l.active && l.location_type === 'laboratorio').map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
  updateTechnicianPendingAction();
  updateTechnicianReturnFields();
  $('#technician-pending-dialog').showModal();
}

async function submitTechnicianPending(event) {
  event.preventDefault();
  const submitButton = event.submitter || event.currentTarget.querySelector('button[type="submit"]');
  if (submitButton?.disabled) return;
  const action = $('#technician-pending-action').value;
  const needsDue = ['transferir','prorrogar'].includes(action);
  const pendingId = $('#technician-pending-id').value;
  const customerName = $('#technician-pending-customer').value.trim();
  const topsappCode = $('#technician-pending-topsapp').value.trim();
  if (action === 'transferir' && !$('#technician-pending-technician').value.trim()) return alert('Informe o novo técnico.');
  if (needsDue && !$('#technician-pending-due').value) return alert('Informe o novo prazo.');

  if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Processando…'; }
  try {
    let tracked = false;
    let returnUnits = false;
    if (action === 'devolvido') {
      const lookup = await supabase.from('technician_pending_items').select('serial_item_id', {count:'exact', head:true}).eq('pending_id', pendingId);
      if (lookup.error || lookup.count == null) return alert('Não foi possível verificar as unidades da pendência. Tente novamente.');
      returnUnits = lookup.count > 0;
      if (returnUnits && !$('#technician-return-condition').value) return alert('Informe a condição na devolução.');
      if (returnUnits && !$('#technician-return-lab').disabled && !$('#technician-return-lab').value) return alert('Selecione a oficina.');
    }
    if (action === 'utilizado') {
      const lookup = await supabase.from('technician_pending_items').select('serial_item_id', {count:'exact', head:true}).eq('pending_id', pendingId);
      if (lookup.error || lookup.count == null) return alert('Não foi possível verificar as unidades da pendência. Tente novamente.');
      if (lookup.count > 1) return alert('Esta pendência possui várias unidades. Solicite revisão antes de instalar.');
      tracked = lookup.count > 0;
      if (tracked && (!customerName || !topsappCode)) return alert('Informe o nome e o código TopSapp do cliente.');
    }
    const label = {utilizado:tracked ? 'confirmar a instalação no cliente' : 'registrar a utilização',devolvido:'devolver ao almoxarifado',transferir:'repassar para outro técnico',prorrogar:'prorrogar o prazo'}[action];
    if (!(await askConfirm(`Confirma que deseja ${label}?`))) return;
    const note = $('#technician-pending-note').value.trim() || null;
    const installedAt = tracked ? installationTimestamp('#technician-pending-at') : null;
    if (tracked && !installedAt) return alert('Informe data e hora de instalação válidas, não futuras.');
    const operationKey = JSON.stringify([pendingId, customerName, topsappCode, note, installedAt]);
    if (tracked && pendingInstallationOperation?.key !== operationKey) pendingInstallationOperation = { key:operationKey, id:crypto.randomUUID() };
    const returnPayload = returnUnits ? { p_pending_id:pendingId, p_condition:$('#technician-return-condition').value, p_lab_id:$('#technician-return-lab').disabled ? null : $('#technician-return-lab').value, p_note:note } : null;
    if (returnPayload) pendingReturnOperation = clientLoanOperation(pendingReturnOperation, returnPayload);
    const result = returnPayload
      ? await supabase.rpc('return_uninstalled_pending_v2', { ...returnPayload, p_operation_id:pendingReturnOperation.id })
      : action === 'utilizado' && tracked
      ? await supabase.rpc('confirm_client_installation_v2', {
        p_installed_at: installedAt, p_operation_id: pendingInstallationOperation.id, p_pending_id: pendingId,
        p_customer_name: customerName, p_topsapp_code: topsappCode,
        p_note: note
      })
      : await supabase.rpc('resolve_integrated_technician_pending', {
          p_pending_id: pendingId, p_action: action,
          p_technician: $('#technician-pending-technician').value.trim() || null,
          p_due_at: needsDue ? new Date($('#technician-pending-due').value).toISOString() : null,
          p_customer_name: action === 'utilizado' ? customerName || null : null, p_work_order: null, p_occurred_at: new Date().toISOString(),
          p_note: $('#technician-pending-note').value.trim() || null
        });
    const { error } = result;
    if (error) return alert(error.message);
    if (action === 'utilizado') pendingInstallationOperation = null;
    if (returnPayload) pendingReturnOperation = null;
    alert({ utilizado: tracked ? 'Instalação registrada com sucesso.' : 'Utilização registrada com sucesso.', devolvido: 'Devolução registrada com sucesso.', transferir: 'Repasse registrado com sucesso.', prorrogar: 'Novo prazo salvo com sucesso.' }[action]);
    $('#technician-pending-dialog').close();
    await load();
  } finally {
    if (submitButton) { submitButton.disabled = false; submitButton.textContent = 'Confirmar ação'; }
  }
}

function receiptProducts() {
  return activeProducts();
}

function receiptLineHtml(selected = '') {
  const products = receiptProducts();
  const selectedProduct = product(selected);
  const unitCost = Number(selectedProduct?.average_cost || 0).toFixed(2);
  return `<div class="receipt-line"><label>Material <select data-receipt-product required><option value="">Selecione</option><option value="__new__" ${selected === '__new__' ? 'selected' : ''}>+ Cadastrar novo material nesta entrega</option>${products.map(item => `<option value="${item.id}" ${item.id === selected ? 'selected' : ''}>${esc(item.name)} (${item.tracking_mode==='serializado'?'MAC/Serial':stockLabel(item)})</option>`).join('')}</select></label><label>Quantidade <input data-receipt-quantity type="number" min="0.001" step="0.001" required value="1" /></label><label>Valor unitário (R$) <input data-receipt-unit-cost type="number" min="0" step="0.01" required value="${unitCost}" /></label><label>Lote <input data-receipt-batch maxlength="80" placeholder="Opcional" /></label><label>Validade <input data-receipt-expiry type="date" /></label><button class="receipt-line-remove" data-remove-receipt-line type="button" aria-label="Remover material">×</button><div class="receipt-new-product" data-receipt-new-product ${selected === '__new__' ? '' : 'hidden'}><label>Nome do novo material <input data-receipt-new-name ${selected === '__new__' ? 'required' : ''} placeholder="Ex.: Cabo de rede CAT6" /></label><label>Código <input data-receipt-new-code ${selected === '__new__' ? 'required' : ''} placeholder="Ex.: CAB-CAT6" /></label><label>Categoria <select data-receipt-new-category><option value="Produtos">Produtos</option><option value="Equipamentos">Equipamentos</option><option value="Insumos">Insumos</option><option value="Patrimônio">Patrimônio</option><option value="Ferramentas">Ferramentas</option></select></label><label>Unidade <select data-receipt-new-unit><option value="unidade">Unidade</option><option value="metro">Metro</option><option value="par">Par</option><option value="caixa">Caixa</option></select></label></div><section class="receipt-serial-section" data-receipt-serial-section hidden><div class="receipt-serial-heading"><div><h4>Identificação dos equipamentos recebidos</h4><small>Preencha MAC, Serial e Patrimônio de cada unidade física.</small></div><button class="secondary-button" data-add-receipt-unit type="button">+ Adicionar equipamento</button></div><div class="receipt-serial-summary" data-receipt-serial-summary></div><div class="receipt-serial-progress" aria-hidden="true"><span data-receipt-serial-progress></span></div><div class="receipt-serial-units" data-receipt-serial-units></div></section></div>`;
}

function receiptUnitValues(line) {
  return [...line.querySelectorAll('.receipt-serial-unit')].map(row => ({
    mac: row.querySelector('[data-receipt-unit-mac]')?.value.trim() || '',
    serial_number: row.querySelector('[data-receipt-unit-serial]')?.value.trim() || '',
    asset_tag: row.querySelector('[data-receipt-unit-asset]')?.value.trim() || ''
  }));
}

function renderReceiptSerialUnits(line) {
  const selectedProduct = product(line.querySelector('[data-receipt-product]').value);
  const section = line.querySelector('[data-receipt-serial-section]');
  const serialized = selectedProduct?.tracking_mode === 'serializado';
  section.hidden = !serialized;
  const quantityInput = line.querySelector('[data-receipt-quantity]');
  if (!serialized) { quantityInput.step='0.001';quantityInput.min='0.001';section.querySelector('[data-receipt-serial-units]').innerHTML=''; renderReceiptSummary(); return; }
  quantityInput.step='1'; quantityInput.min='1';
  const raw = Number(quantityInput.value), count = Number.isInteger(raw) && raw>0 ? Math.min(raw,500) : 0;
  const previous = receiptUnitValues(line);
  section.querySelector('[data-receipt-serial-units]').innerHTML = Array.from({length:count},(_,index)=>{
    const unit=previous[index]||{};
    return `<div class="receipt-serial-unit"><b>${index+1}</b><label>MAC <input data-receipt-unit-mac value="${esc(unit.mac)}" placeholder="MAC obrigatório" /></label><label>Serial <input data-receipt-unit-serial value="${esc(unit.serial_number)}" placeholder="Serial obrigatório" /></label><label>Patrimônio <input data-receipt-unit-asset value="${esc(unit.asset_tag)}" placeholder="Patrimônio obrigatório" /></label><span data-receipt-unit-status></span><button class="receipt-unit-remove" data-remove-receipt-unit type="button" aria-label="Remover equipamento ${index+1}">×</button></div>`;
  }).join('');
  updateReceiptSerialSummary(line);
}

function updateReceiptSerialSummary(line) {
  const quantityValue=Number(line.querySelector('[data-receipt-quantity]').value)||0;
  const units=receiptUnitValues(line), complete=units.filter(unit=>unit.mac&&unit.serial_number&&unit.asset_tag).length;
  const pending=Math.max(0,quantityValue-complete), summary=line.querySelector('[data-receipt-serial-summary]');
  if(summary) summary.innerHTML=`<span>Quantidade recebida: <b>${quantityValue}</b></span><span>Equipamentos cadastrados: <b>${complete}</b></span><span class="${pending?'pending':'ready'}">${pending?`Pendentes: ${pending}`:'✓ Pronto para finalizar'}</span>`;
  const progress=line.querySelector('[data-receipt-serial-progress]');
  if(progress) progress.style.width=`${quantityValue ? Math.min(100,(complete/quantityValue)*100) : 0}%`;
  line.querySelectorAll('.receipt-serial-unit').forEach(row=>{const completeRow=row.querySelector('[data-receipt-unit-mac]').value.trim()&&row.querySelector('[data-receipt-unit-serial]').value.trim()&&row.querySelector('[data-receipt-unit-asset]').value.trim();row.querySelector('[data-receipt-unit-status]').textContent=completeRow?'Completo':'Pendente';row.classList.toggle('complete',Boolean(completeRow));});
  renderReceiptSummary();
}

function renderReceiptSummary() {
  const summary=$('#receipt-summary'); if(!summary)return;
  const lines=[...document.querySelectorAll('.receipt-line')];
  const total=lines.reduce((sum,line)=>sum+(Number(line.querySelector('[data-receipt-quantity]')?.value)||0)*(Number(line.querySelector('[data-receipt-unit-cost]')?.value)||0),0);
  const serialized=lines.filter(line=>product(line.querySelector('[data-receipt-product]')?.value)?.tracking_mode==='serializado');
  const declared=serialized.reduce((sum,line)=>sum+(Number(line.querySelector('[data-receipt-quantity]').value)||0),0);
  const identified=serialized.reduce((sum,line)=>sum+receiptUnitValues(line).filter(unit=>unit.mac&&unit.serial_number&&unit.asset_tag).length,0);
  summary.innerHTML=`<span>Valor total: <b>${currency(total)}</b></span>${serialized.length?`<span>Equipamentos: <b>${identified}/${declared}</b></span><span class="${identified===declared?'ready':'pending'}">${identified===declared?'Pronto para finalizar':`${declared-identified} pendente(s)`}</span>`:''}`;
}

function toggleReceiptNewProductFields(line) {
  const isNewProduct = line.querySelector('[data-receipt-product]').value === '__new__';
  const newProductFields = line.querySelector('[data-receipt-new-product]');
  newProductFields.hidden = !isNewProduct;
  newProductFields.querySelectorAll('[data-receipt-new-name], [data-receipt-new-code]').forEach(input => { input.required = isNewProduct; });
}

function bindReceiptLineEvents() {
  document.querySelectorAll('[data-remove-receipt-line]').forEach(button => button.onclick = () => {button.closest('.receipt-line').remove();renderReceiptSummary();});
  document.querySelectorAll('[data-receipt-product]').forEach(select => select.onchange = () => {
    const item = product(select.value);
    const line = select.closest('.receipt-line');
    if (item) line.querySelector('[data-receipt-unit-cost]').value = Number(item.average_cost || 0).toFixed(2);
    toggleReceiptNewProductFields(line);
    renderReceiptSerialUnits(line);
  });
  document.querySelectorAll('.receipt-line').forEach(line=>{
    toggleReceiptNewProductFields(line);
    line.querySelector('[data-receipt-quantity]').oninput=()=>renderReceiptSerialUnits(line);
    line.querySelector('[data-receipt-unit-cost]').oninput=renderReceiptSummary;
    line.querySelector('[data-add-receipt-unit]').onclick=()=>{const input=line.querySelector('[data-receipt-quantity]');input.value=Math.max(0,Number(input.value)||0)+1;renderReceiptSerialUnits(line);};
    line.querySelector('[data-receipt-serial-units]').oninput=()=>updateReceiptSerialSummary(line);
    line.querySelector('[data-receipt-serial-units]').onclick=event=>{const button=event.target.closest('[data-remove-receipt-unit]');if(!button)return;const input=line.querySelector('[data-receipt-quantity]');button.closest('.receipt-serial-unit').remove();input.value=Math.max(1,Number(input.value||1)-1);renderReceiptSerialUnits(line);};
    line.querySelector('[data-receipt-serial-units]').onkeydown=event=>{if(event.key!=='Enter')return;event.preventDefault();const inputs=[...line.querySelectorAll('.receipt-serial-unit input')],index=inputs.indexOf(event.target);inputs[index+1]?.focus();};
    renderReceiptSerialUnits(line);
  });
}

function addReceiptLine(selected = '') {
  $('#receipt-lines').insertAdjacentHTML('beforeend', receiptLineHtml(selected));
  bindReceiptLineEvents();
}

function openReceiptDialog() {
  receiptOperationId = null;
  $('#receipt-form').reset();
  populateReceiptSuppliers();
  $('#receipt-lines').innerHTML = '';
  $('#receipt-date').value = localDateTimeInputValue(new Date());
  addReceiptLine();
  $('#receipt-dialog').showModal();
}

async function createProductsForReceipt(lines) {
  const pendingByCode = new Map();
  for (const line of lines.filter(item => item.isNewProduct)) {
    const code = line.product_code.trim();
    const existing = state.products.find(item => String(item.code || '').trim().toLocaleLowerCase('pt-BR') === code.toLocaleLowerCase('pt-BR'));
    if (existing?.is_active === false) throw new Error(`O código ${code} pertence ao produto arquivado “${existing.name}”. Reative-o pela tela Produtos antes de receber novamente.`);
    if (existing) {
      line.product_id = existing.id;
      continue;
    }
    const previous = pendingByCode.get(code.toLocaleLowerCase('pt-BR'));
    if (previous && previous.name !== line.product_name.trim()) throw new Error(`O código ${code} foi informado para dois materiais diferentes.`);
    pendingByCode.set(code.toLocaleLowerCase('pt-BR'), {
      name: line.product_name.trim(), code, category: line.category, unit_of_measure: line.unit_of_measure,
      tracking_mode: 'quantidade', stock: 0, minimum_stock: 0, average_cost: line.unit_cost,
      description: 'Cadastrado automaticamente junto com o recebimento.'
    });
  }
  if (!pendingByCode.size) return lines;
  const { data, error } = await supabase.from('products').insert([...pendingByCode.values()]).select('*');
  if (error) throw new Error(`Não foi possível cadastrar os novos materiais: ${error.message}`);
  const createdByCode = new Map(data.map(item => [String(item.code).trim().toLocaleLowerCase('pt-BR'), item]));
  lines.filter(item => item.isNewProduct && !item.product_id).forEach(line => { line.product_id = createdByCode.get(line.product_code.trim().toLocaleLowerCase('pt-BR'))?.id; });
  if (lines.some(item => !item.product_id)) throw new Error('Não foi possível identificar um dos produtos criados para o recebimento.');
  return lines;
}

async function registerReceipt({ supplierName, invoiceNumber, note, lines, operationId }) {
  const name = String(supplierName || '').trim();
  if (!name) throw new Error('Informe o fornecedor.');
  if (!lines.length || lines.some(line => !line.product_id || !Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isFinite(line.unit_cost) || line.unit_cost < 0)) throw new Error('Preencha o material, a quantidade e o valor unitário em todas as linhas.');
  const savedSupplier = state.suppliers.find(item => item.active && item.name.trim().toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'));
  const receiptData = {
    p_operation_id: operationId,
    p_supplier: name,
    p_supplier_id: savedSupplier?.id || null,
    p_invoice_number: String(invoiceNumber || '').trim() || null,
    p_note: String(note || '').trim() || null,
    p_items: lines
  };
  const { error } = await supabase.rpc('record_integrated_receipt_idempotent', receiptData);
  if (error) throw error;
}

function validateReceiptSerializedLines(lines) {
  const seen={mac:new Map(),serial_number:new Map(),asset_tag:new Map()};
  for(const line of lines) {
    const item=product(line.product_id);
    if(item?.tracking_mode!=='serializado') continue;
    if(!Number.isInteger(line.quantity)) throw new Error(`A quantidade de ${item.name} deve ser inteira.`);
    if(line.units.length!==line.quantity) throw new Error(`Existem ${line.quantity-line.units.length} equipamentos que ainda não foram identificados. Cadastre MAC, Serial e Patrimônio antes de finalizar o recebimento.`);
    line.units.forEach((unit,index)=>{
      if(!unit.mac) throw new Error(`Informe o MAC da unidade ${index+1} de ${item.name}.`);
      if(!unit.serial_number) throw new Error(`Informe o Serial da unidade ${index+1} de ${item.name}.`);
      if(!unit.asset_tag) throw new Error(`Informe o Patrimônio da unidade ${index+1} de ${item.name}.`);
      for(const key of Object.keys(seen)) {
        const rawNormalized=unit[key].trim().toLocaleLowerCase('pt-BR');
        const normalized=key==='mac'?normalizedScanCode(rawNormalized):rawNormalized;
        const existing=state.serialItems.find(saved=>{const value=String(key==='mac'?saved.mac_address:key==='serial_number'?saved.serial_number:saved.asset_tag||'').trim().toLocaleLowerCase('pt-BR');return (key==='mac'?normalizedScanCode(value):value)===normalized;});
        if(existing) throw new Error(`O ${key==='mac'?'MAC':key==='serial_number'?'serial':'patrimônio'} ${unit[key]} já está cadastrado no sistema.`);
        if(seen[key].has(normalized)) throw new Error(`O ${key==='mac'?'MAC':key==='serial_number'?'serial':'patrimônio'} ${unit[key]} está repetido neste recebimento.`);
        seen[key].set(normalized,true);
      }
    });
  }
}

function xmlNodes(parent, tagName) {
  return [...parent.getElementsByTagNameNS('*', tagName)];
}

function xmlText(parent, tagName) {
  return xmlNodes(parent, tagName)[0]?.textContent?.trim() || '';
}

function parseInvoiceXml(xmlContent) {
  const documentXml = new DOMParser().parseFromString(xmlContent, 'application/xml');
  if (documentXml.querySelector('parsererror')) throw new Error('O arquivo selecionado não é um XML de nota fiscal válido.');
  const invoice = xmlNodes(documentXml, 'infNFe')[0];
  if (!invoice) throw new Error('Não encontrei os dados da NF-e neste XML. Selecione o XML da nota fiscal, e não o PDF.');
  const emitter = xmlNodes(invoice, 'emit')[0];
  const issuerName = xmlText(emitter || invoice, 'xNome') || 'Fornecedor não informado';
  const issuerCnpj = xmlText(emitter || invoice, 'CNPJ');
  const invoiceNumber = xmlText(xmlNodes(invoice, 'ide')[0] || invoice, 'nNF') || invoice.getAttribute('Id')?.replace(/^NFe/, '') || '';
  const accessKey = invoice.getAttribute('Id')?.replace(/^NFe/, '') || '';
  const items = xmlNodes(invoice, 'det').map(detail => {
    const productNode = xmlNodes(detail, 'prod')[0];
    const importedQuantity = Number(xmlText(productNode || detail, 'qCom').replace(',', '.'));
    const unitCostText = xmlText(productNode || detail, 'vUnCom');
    const unitCost = unitCostText ? Number(unitCostText.replace(',', '.')) : null;
    return {
      code: xmlText(productNode || detail, 'cProd'),
      name: xmlText(productNode || detail, 'xProd') || 'Item sem descrição',
      quantity: importedQuantity,
      unit: xmlText(productNode || detail, 'uCom') || 'un.',
      unitCost: Number.isFinite(unitCost) && unitCost >= 0 ? unitCost : null,
      productId: ''
    };
  }).filter(item => Number.isFinite(item.quantity) && item.quantity > 0);
  if (!items.length) throw new Error('A nota não possui itens com quantidade válida para importar.');
  return { supplier: issuerName, cnpj: issuerCnpj, invoiceNumber, accessKey, items };
}

function findImportedProduct(item) {
  const code = normalizedScanCode(item.code);
  const name = normalizedScanCode(item.name);
  return activeProducts().find(productItem => productItem.tracking_mode !== 'serializado' && (
    code && normalizedScanCode(productItem.code) === code ||
    name && normalizedScanCode(productItem.name) === name
  ));
}

function xmlAutoProductId(index) {
  return `auto-create-${index}`;
}

function xmlUnitOfMeasure(value) {
  return spreadsheetUnit(value);
}

function xmlGeneratedProductCode(item, index) {
  const code = String(item.code || '').trim();
  if (code) return code;
  const invoiceReference = String(importedXmlInvoice?.accessKey || importedXmlInvoice?.invoiceNumber || Date.now()).replace(/[^a-zA-Z0-9]/g, '').slice(-16);
  return `XML-${invoiceReference || 'NF'}-${index + 1}`;
}

async function registerXmlReceipt({ supplierName, invoiceNumber, note, items }) {
  const { error } = await supabase.rpc('import_xml_receipt', {
    p_supplier: String(supplierName || '').trim(),
    p_invoice_number: String(invoiceNumber || '').trim(),
    p_note: String(note || '').trim() || null,
    p_items: items
  });
  if (error) throw error;
}

function renderImportedXmlItems() {
  const list = $('#xml-import-items');
  if (!importedXmlInvoice) {
    list.innerHTML = '';
    return;
  }
  const selectableProducts = receiptProducts();
  list.innerHTML = importedXmlInvoice.items.map((item, index) => {
    const autoId = xmlAutoProductId(index);
    const willCreate = item.productId === autoId;
    return `<div class="xml-import-item"><div><b>${esc(item.name)}</b><small>Código XML: ${esc(item.code || 'não informado')} · ${quantity(item.quantity)} ${esc(item.unit)}${item.unitCost !== null ? ` · ${currency(item.unitCost)}` : ''}</small></div><label>Produto no sistema <select data-xml-item-product="${index}"><option value="">Não importar este item</option><option value="${autoId}" ${willCreate ? 'selected' : ''}>Cadastrar automaticamente este produto</option>${selectableProducts.map(productItem => `<option value="${productItem.id}" ${productItem.id === item.productId ? 'selected' : ''}>${esc(productItem.name)} (${esc(productItem.code)})</option>`).join('')}</select></label></div>`;
  }).join('');
  document.querySelectorAll('[data-xml-item-product]').forEach(select => select.onchange = () => {
    importedXmlInvoice.items[Number(select.dataset.xmlItemProduct)].productId = select.value;
  });
}

function showXmlImportError(message = '') {
  const error = $('#xml-import-error');
  error.hidden = !message;
  error.textContent = message;
}

function openXmlImportDialog() {
  importedXmlInvoice = null;
  $('#xml-file-form').reset();
  $('#xml-auto-create-products').checked = true;
  $('#xml-import-preview').hidden = true;
  showXmlImportError();
  populateReceiptSuppliers();
  $('#xml-import-dialog').showModal();
}

async function openReceiptDetails(id, options = {}) {
  try { await ensureReadData(['receipts', 'receiptItems', 'serialItems', 'movements']); } catch (error) { return alert('Não foi possível carregar os detalhes do recebimento. Tente novamente.'); }
  const receipt = state.receipts.find(item => item.id === id);
  if (!receipt) return;
  const items = state.receiptItems.filter(item => item.receipt_id === id);
  const links = receiptMovementLinks();
  $('#receipt-details-title').textContent = receipt.supplier;
  $('#receipt-details-subtitle').textContent = `${receipt.invoice_number ? `NF: ${receipt.invoice_number} · ` : ''}${date(receipt.received_at)} · Recebimento #${String(receipt.id).slice(0, 8).toUpperCase()}${receipt.note ? ` · ${receipt.note}` : ''}`;
  $('#receipt-details-list').innerHTML = items.map(item => {
    const unitCost = Number(item.unit_cost || 0);
    const lot = [item.batch_number ? `Lote: ${esc(item.batch_number)}` : '', item.expiry_date ? `Validade: ${dateOnly(item.expiry_date)}` : ''].filter(Boolean).join(' · ');
    const receivedUnits=state.serialItems.filter(unit=>unit.receipt_id===id&&unit.product_id===item.product_id);
    const movement = links.byItem.get(item.id);
    const balance = movement?.stockBefore != null && movement?.stockAfter != null ? `Estoque: ${quantity(movement.stockBefore)} → ${quantity(movement.stockAfter)}` : 'Entrada já registrada no estoque';
    const unitsHtml=receivedUnits.length?`<div class="receipt-detail-units">${receivedUnits.map(unit=>`<article><dl><div><dt>Patrimônio</dt><dd>${esc(unit.asset_tag || '—')}</dd></div><div><dt>MAC</dt><dd>${esc(unit.mac_address || '—')}</dd></div><div><dt>Serial</dt><dd>${esc(unit.serial_number || '—')}</dd></div><div><dt>Status atual</dt><dd><span class="badge ${serialStatusClass(unit.status)}">${esc(serialStatusName(unit.status))}</span></dd></div></dl></article>`).join('')}</div>`:'';
    return `<section class="receipt-detail-item"><header><div><b>${esc(item.product_name)}</b><small>${quantity(item.quantity)} ${unitName(item.unit_of_measure)} · Código: ${esc(item.product_code)}</small></div><div class="receipt-detail-actions"><strong>${esc(balance)}</strong>${currentUser?.role === 'admin' && movement ? `<button class="danger-button" data-delete-movement="${movement.id}" type="button">Apagar entrada</button>` : ''}</div></header><p>${unitCost ? `${currency(unitCost)} cada · Total: ${currency(Number(item.quantity) * unitCost)}` : 'Valor não informado'}${lot ? ` · ${lot}` : ''}</p>${unitsHtml}</section>`;
  }).join('') || '<p class="empty">Nenhum material encontrado neste recebimento.</p>';
  $('#receipt-details-list').querySelectorAll('[data-delete-movement]').forEach(button => button.onclick = () => deleteMovement(button.dataset.deleteMovement));
  const equipmentButton = $('#receipt-view-equipment');
  const hasEquipment = Boolean($('#receipt-details-list').querySelector('.receipt-detail-units'));
  equipmentButton.hidden = !hasEquipment;
  equipmentButton.onclick = () => $('#receipt-details-list').querySelector('.receipt-detail-units')?.scrollIntoView({ behavior:'smooth', block:'center' });
  $('#receipt-view-history').onclick = () => openReceiptInHistory(id);
  $('#receipt-details-dialog').showModal();
  if (options.equipment) requestAnimationFrame(() => $('#receipt-details-list').querySelector('.receipt-detail-units')?.scrollIntoView({ behavior:'smooth', block:'center' }));
}

function openReceiptInHistory(id) {
  $('#receipt-details-dialog').close();
  view('movement'); window.proSetMovementMode?.('history');
  $('#history-search').value = String(id).slice(0, 8);
  $('#history-type').value = 'recebimento';
  $('#history-holder').value = '';
  $('#history-from').value = '';
  $('#history-to').value = '';
  $('#history-order').value = 'newest';
  const receiptFilters = historyFilters();
  const receiptIndex = historyEntries().filter(item => historyEntryMatches(item, receiptFilters)).findIndex(item => item.id === `receipt-${id}`);
  if (receiptIndex >= 0) movementHistoryPage = Math.floor(receiptIndex / Number($('#history-page-size').value || 25)) + 1;
  movementHistoryFilterSignature = JSON.stringify(receiptFilters);
  renderMovement();
  requestAnimationFrame(() => document.querySelector(`[data-history-entry="receipt-${CSS.escape(String(id))}"]`)?.scrollIntoView({ behavior:'smooth', block:'center' }));
}

function receiptIdentification(receipt, items) {
  const tracked = items.filter(item => product(item.product_id)?.tracking_mode === 'serializado');
  if (!tracked.length) return { declared:0, identified:0, pending:0, kind:'none', label:'Não se aplica' };
  const declared = tracked.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const productIds = new Set(tracked.map(item => item.product_id));
  const identified = state.serialItems.filter(unit => unit.receipt_id === receipt.id && productIds.has(unit.product_id)).length;
  if (!identified) return { declared, identified, pending:0, kind:'legacy', label:'Registro anterior' };
  const pending = Math.max(0, declared - identified);
  return { declared, identified, pending, kind:pending ? 'pending' : 'ready', label:`${identified}/${declared}` };
}

function renderReceipts() {
  const table = $('#receipts-table');
  if (!table) return;
  populateReceiptSuppliers();
  const canManage = ['admin','operador'].includes(currentUser?.role);
  const now = new Date();
  const isCurrentMonth = value => { const parsed = new Date(value); return !Number.isNaN(parsed.getTime()) && parsed.getFullYear() === now.getFullYear() && parsed.getMonth() === now.getMonth(); };
  const receipts = [...state.receipts].sort((a,b) => new Date(b.received_at) - new Date(a.received_at));
  const monthReceipts = receipts.filter(receipt => isCurrentMonth(receipt.received_at));
  const itemsByReceipt = groupBy(state.receiptItems, 'receipt_id');
  const identifications = new Map(receipts.map(receipt => [receipt.id, receiptIdentification(receipt, itemsByReceipt.get(receipt.id) || [])]));
  $('.receipts-list-heading').hidden = !receipts.length;
  $('#receipts-month-count').textContent = monthReceipts.length;
  $('#receipts-units-count').textContent = quantity(monthReceipts.reduce((sum, receipt) => sum + (itemsByReceipt.get(receipt.id) || []).reduce((subtotal, item) => subtotal + Number(item.quantity || 0), 0), 0));
  $('#receipts-pending-count').textContent = quantity(receipts.reduce((sum, receipt) => sum + identifications.get(receipt.id).pending, 0));
  $('#receipts-finalized-count').textContent = monthReceipts.filter(receipt => identifications.get(receipt.id).kind !== 'pending').length;
  const receiptHtml = receipt => {
    const items = itemsByReceipt.get(receipt.id) || [];
    const identification = identifications.get(receipt.id);
    const summary = items.length ? `${items.slice(0, 2).map(item => esc(item.product_name)).join(', ')}${items.length > 2 ? ` +${items.length - 2}` : ''}` : 'Sem materiais';
    const code = `#${String(receipt.id).slice(0, 8).toUpperCase()}`;
    const identificationLabel = identification.kind === 'none' ? 'Não se aplica' : identification.kind === 'legacy' ? 'Registro anterior' : `${identification.label} identificados`;
    const statusLabel = identification.kind === 'pending' ? 'Aguardando identificação' : 'Finalizado';
    const mainAction = identification.kind === 'none' ? 'Ver materiais' : 'Ver equipamentos';
    const progress = identification.declared ? Math.min(100, (identification.identified / identification.declared) * 100) : 0;
    const identificationHtml = ['ready','pending'].includes(identification.kind) ? `<div class="receipt-identification-progress"><span>${esc(identificationLabel)}</span><i aria-hidden="true"><b style="width:${progress}%"></b></i></div>` : `<span class="receipt-identification ${identification.kind}">${esc(identificationLabel)}</span>`;
    return `<article class="receipt-list-row"><div data-label="Recebimento"><b>${esc(code)}</b><small>${items.length} ${items.length === 1 ? 'material' : 'materiais'}</small></div><div data-label="Fornecedor / NF"><b>${esc(receipt.supplier)}</b><small>${receipt.invoice_number ? `NF ${esc(receipt.invoice_number)}` : 'NF não informada'}</small></div><div data-label="Materiais"><span>${summary}</span></div><div data-label="Identificação">${identificationHtml}</div><div data-label="Recebido em"><time>${date(receipt.received_at)}</time></div><div data-label="Status"><span class="receipt-status ${identification.kind === 'pending' ? 'pending' : 'finalized'}"><i aria-hidden="true"></i>${esc(statusLabel)}</span></div><div data-label="Ações" class="receipt-row-actions"><button class="secondary-button" data-receipt-details="${receipt.id}" data-receipt-equipment="${identification.kind !== 'none'}" type="button">${mainAction}</button><button class="text-button" data-receipt-history="${receipt.id}" type="button">Histórico</button></div></article>`;
  };
  const blocks = [];
  for (let offset = 0; offset < receipts.length; offset += 20) {
    const rows = receipts.slice(offset, offset + 20);
    blocks.push({ height:rows.length * 85, html:() => rows.map(receiptHtml).join('') });
  }
  if (!blocks.length) blocks.push({ height:100, html:() => `<div class="receipts-empty"><span aria-hidden="true">↓</span><b>Nenhum recebimento registrado</b><p>Registre sua primeira entrada de materiais ou importe o XML de uma NF-e.</p>${canManage ? '<div><button class="primary" data-empty-new-receipt type="button">+ Novo recebimento</button><button class="secondary-button" data-empty-import-xml type="button">Importar XML da NF-e</button></div>' : ''}</div>` });
  renderWindowedBlocks(table, blocks);
  table.onclick = event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.receiptDetails) openReceiptDetails(button.dataset.receiptDetails, { equipment:button.dataset.receiptEquipment === 'true' });
    else if (button.dataset.receiptHistory) openReceiptInHistory(button.dataset.receiptHistory);
    else if (button.hasAttribute('data-empty-new-receipt')) openReceiptDialog();
    else if (button.hasAttribute('data-empty-import-xml')) openXmlImportDialog();
  };
}

function financialEntries() {
  const receiptsById = new Map(state.receipts.map(item => [String(item.id), item]));
  const receiptEntries = state.receiptItems.map(item => {
    const receipt = receiptsById.get(String(item.receipt_id));
    const unitCost = Number(item.unit_cost || 0);
    const itemName = item.product_name || product(item.product_id)?.name || 'Produto removido';
    return {
      id: `receipt-${item.id}`,
      date: receipt?.received_at || item.created_at,
      type: 'entrada',
      description: `Recebimento${receipt?.supplier ? ` · ${receipt.supplier}` : ''}${receipt?.invoice_number ? ` · NF ${receipt.invoice_number}` : ''}`,
      item: itemName,
      code: item.product_code || product(item.product_id)?.code || '',
      quantity: Number(item.quantity || 0),
      unitCost,
      total: Number(item.quantity || 0) * unitCost
    };
  });
  const movementEntries = state.movements
    .filter(item => !(item.type === 'entrada' && String(item.person || '').startsWith('Recebimento:')))
    .map(item => {
      const itemProduct = product(item.productId);
      const unitCost = Number(itemProduct?.average_cost || 0);
      return {
        id: `movement-${item.id}`,
        date: item.createdAt,
        type: item.type === 'entrada' ? 'entrada' : 'saida',
        description: `${movementName(item)}${item.person ? ` · ${item.person}` : ''}${item.workOrder ? ` · ${item.workOrder}` : ''}`,
        item: itemProduct?.name || 'Produto removido',
        code: itemProduct?.code || '',
        quantity: Number(item.quantity || 0),
        unitCost,
        total: Number(item.quantity || 0) * unitCost
      };
    });
  return [...receiptEntries, ...movementEntries].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
}

const statementPager = { page: 1, key: '' };
const loanPager = { page: 1, key: '' };
function renderStatement() {
  const table = $('#statement-table');
  if (!table || currentUser?.role !== 'admin') return;
  const entries = financialEntries();
  const stockValue = activeProducts().reduce((total, item) => total + Number(item.stock || 0) * Number(item.average_cost || 0), 0);
  const entryEntries = entries.filter(item => item.type === 'entrada');
  const outputEntries = entries.filter(item => item.type === 'saida');
  $('#statement-stock-value').textContent = currency(stockValue);
  $('#statement-entry-value').textContent = currency(entryEntries.reduce((total, item) => total + item.total, 0));
  $('#statement-output-value').textContent = currency(outputEntries.reduce((total, item) => total + item.total, 0));
  $('#statement-entry-count').textContent = `${entryEntries.length} lançamento${entryEntries.length === 1 ? '' : 's'}`;
  $('#statement-output-count').textContent = `${outputEntries.length} lançamento${outputEntries.length === 1 ? '' : 's'}`;

  const search = $('#statement-search').value.trim().toLocaleLowerCase('pt-BR');
  const type = $('#statement-type').value;
  const from = $('#statement-from').value;
  const to = $('#statement-to').value;
  const filtered = entries.filter(item => {
    const itemDate = item.date ? new Date(item.date).toISOString().slice(0, 10) : '';
    const text = `${item.description} ${item.item} ${item.code}`.toLocaleLowerCase('pt-BR');
    return (!search || text.includes(search))
      && (!type || item.type === type)
      && (!from || itemDate >= from)
      && (!to || itemDate <= to);
  });
  const periodBalance = filtered.reduce((total, item) => total + (item.type === 'entrada' ? item.total : -item.total), 0);
  $('#statement-period-total').textContent = `Saldo do período: ${currency(periodBalance)}`;
  const pageSize = Number($('#statement-page-size')?.value || 25);
  const filterKey = [search, type, from, to, pageSize].join('|');
  if (statementPager.key !== filterKey) { statementPager.key = filterKey; statementPager.page = 1; }
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  statementPager.page = Math.min(Math.max(1, statementPager.page), pageCount);
  const pageStart = (statementPager.page - 1) * pageSize;
  const pageRows = filtered.slice(pageStart, pageStart + pageSize);
  $('#statement-page-summary').textContent = filtered.length ? `${pageStart + 1}–${Math.min(pageStart + pageSize, filtered.length)} de ${filtered.length} lançamentos` : '0–0 de 0 lançamentos';
  $('#statement-page-label').textContent = `Página ${statementPager.page} de ${pageCount}`;
  $('#statement-prev-page').disabled = statementPager.page <= 1;
  $('#statement-next-page').disabled = statementPager.page >= pageCount;
  table.innerHTML = pageRows.map(item => `<tr><td>${date(item.date)}</td><td><span class="badge ${item.type === 'entrada' ? 'ok' : 'saida'}">${item.type === 'entrada' ? 'Entrada' : 'Saída'}</span></td><td>${esc(item.description)}</td><td><b>${esc(item.item)}</b><small>${esc(item.code || 'Sem código')}</small></td><td>${quantity(item.quantity)}</td><td>${item.unitCost > 0 ? currency(item.unitCost) : '<span class="no-cost">—</span>'}</td><td><b class="statement-total ${item.type}">${item.total > 0 ? `${item.type === 'entrada' ? '+' : '-'} ${currency(item.total)}` : '—'}</b></td></tr>`).join('') || '<tr><td colspan="7" class="empty">Nenhum lançamento encontrado para este filtro.</td></tr>';
}

function populateReceiptSuppliers() {
  const options = $('#receipt-supplier-options');
  if (!options) return;
  options.innerHTML = state.suppliers
    .filter(item => item.active)
    .map(item => `<option value="${esc(item.name)}"></option>`)
    .join('');
}

function renderFieldStock() {
  const items = getFieldStockItems();
  $('#field-stock-list').innerHTML = items.length ? items.map(item => `<div class="compact-row"><div><b>${esc(item.person)} · ${esc(product(item.productId)?.name || 'Produto')}</b><small>${holderTypeName(item.holderType)} · código: ${esc(product(item.productId)?.code || '—')}</small></div><span class="badge entrada">${quantity(item.balance)} ${unitName(product(item.productId)?.unit_of_measure)}</span></div>`).join('') : '<p class="empty">Nenhum material está registrado com técnicos ou veículos.</p>';
}

function renderRegistry() {
  const collaboratorsTable = $('#collaborators-table'), vehiclesTable = $('#vehicles-table'), locationsTable = $('#locations-table'), suppliersTable = $('#suppliers-table');
  if (!collaboratorsTable || !vehiclesTable || !locationsTable || !suppliersTable) return;
  const collaborators = state.collaborators;
  const canEditCollaborators = currentUser?.role === 'admin';
  collaboratorsTable.innerHTML = collaborators.map(item => `<tr><td><b>${esc(item.name)}</b><small>${esc(item.job_title || 'Sem cargo informado')}</small></td><td>${esc(item.department || '—')}</td><td>${esc(item.phone || '—')}</td><td>${item.active ? '<span class="badge ok">Ativo</span>' : '<span class="badge out">Inativo</span>'}</td><td><div class="table-actions">${canEditCollaborators ? `<button class="secondary-button" data-edit-collaborator="${item.id}">Editar</button>` : ''}<button class="secondary-button" data-toggle-collaborator="${item.id}">${item.active ? 'Desativar' : 'Reativar'}</button><button class="danger-button" data-delete-collaborator="${item.id}">Remover</button></div></td></tr>`).join('') || '<tr><td colspan="5" class="empty">Nenhum colaborador cadastrado.</td></tr>';
  vehiclesTable.innerHTML = state.vehicles.map(item => `<tr><td><b>${esc(item.name)}</b><small>${esc(item.plate || 'Sem placa informada')}</small></td><td>${esc(state.collaborators.find(collaborator => collaborator.id === item.responsible_id)?.name || '—')}</td><td>${item.active ? '<span class="badge ok">Ativo</span>' : '<span class="badge out">Inativo</span>'}</td><td><div class="table-actions"><button class="secondary-button" data-toggle-vehicle="${item.id}">${item.active ? 'Desativar' : 'Reativar'}</button><button class="danger-button" data-delete-vehicle="${item.id}">Remover</button></div></td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nenhum veículo cadastrado.</td></tr>';
  locationsTable.innerHTML = state.locations.map(item => `<tr><td><b>${esc(item.name)}</b></td><td>${esc(({ central:'Almoxarifado central', laboratorio:'Oficina', outro:'Outro', colaborador:'Colaborador', veiculo:'Veículo', cliente:'Cliente' })[item.location_type] || item.location_type)}</td><td>${item.active ? '<span class="badge ok">Ativo</span>' : '<span class="badge out">Inativo</span>'}</td><td>${item.location_type === 'central' ? '—' : `<button class="secondary-button" data-toggle-location="${item.id}">${item.active ? 'Desativar' : 'Reativar'}</button>`}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Nenhum local cadastrado.</td></tr>';
  suppliersTable.innerHTML = state.suppliers.map(item => `<tr><td><b>${esc(item.name)}</b><small>${esc(item.email || 'Sem e-mail informado')}</small></td><td>${esc(item.cnpj || '—')}</td><td>${esc([item.contact_name, item.phone].filter(Boolean).join(' · ') || '—')}</td><td>${item.active ? '<span class="badge ok">Ativo</span>' : '<span class="badge out">Inativo</span>'}</td><td><div class="table-actions"><button class="secondary-button" data-toggle-supplier="${item.id}">${item.active ? 'Desativar' : 'Reativar'}</button><button class="danger-button" data-delete-supplier="${item.id}">Remover</button></div></td></tr>`).join('') || '<tr><td colspan="5" class="empty">Nenhum fornecedor cadastrado.</td></tr>';
  $('#collaborator-options').innerHTML = collaborators.filter(item => item.active).map(item => `<option value="${esc(item.name)}"></option>`).join('');
  $('#vehicle-options').innerHTML = state.vehicles.filter(item => item.active).map(item => `<option value="${esc(item.name)}">${esc(item.plate || '')}</option>`).join('');
  $('#vehicle-responsible').innerHTML = '<option value="">Sem responsável definido</option>' + collaborators.filter(item => item.active).map(item => `<option value="${item.id}">${esc(item.name)}</option>`).join('');
  document.querySelectorAll('[data-edit-collaborator]').forEach(button => button.onclick = () => openCollaboratorEditor(button.dataset.editCollaborator));
  document.querySelectorAll('[data-toggle-collaborator]').forEach(button => button.onclick = () => toggleCollaborator(button.dataset.toggleCollaborator));
  document.querySelectorAll('[data-toggle-vehicle]').forEach(button => button.onclick = () => toggleVehicle(button.dataset.toggleVehicle));
  document.querySelectorAll('[data-delete-collaborator]').forEach(button => button.onclick = () => deleteCollaborator(button.dataset.deleteCollaborator));
  document.querySelectorAll('[data-delete-vehicle]').forEach(button => button.onclick = () => deleteVehicle(button.dataset.deleteVehicle));
  document.querySelectorAll('[data-toggle-location]').forEach(button => button.onclick = () => toggleLocation(button.dataset.toggleLocation));
  document.querySelectorAll('[data-toggle-supplier]').forEach(button => button.onclick = () => toggleSupplier(button.dataset.toggleSupplier));
  document.querySelectorAll('[data-delete-supplier]').forEach(button => button.onclick = () => deleteSupplier(button.dataset.deleteSupplier));
}

function openCollaboratorEditor(id) {
  if (currentUser?.role !== 'admin') return alert('Apenas administradores podem editar colaboradores.');
  const collaborator = state.collaborators.find(item => item.id === id);
  if (!collaborator) return;
  $('#edit-collaborator-id').value = collaborator.id;
  $('#edit-collaborator-name').value = collaborator.name || '';
  $('#edit-collaborator-job-title').value = collaborator.job_title || '';
  $('#edit-collaborator-department').value = collaborator.department || '';
  $('#edit-collaborator-phone').value = collaborator.phone || '';
  $('#edit-collaborator-dialog').showModal();
}

function setRegistryFilter(filter = 'collaborators') {
  const allowed = ['collaborators', 'vehicles', 'locations', 'suppliers'];
  const selected = allowed.includes(filter) ? filter : 'collaborators';
  const grid = $('#registry-grid');
  document.querySelectorAll('[data-registry-filter]').forEach(button => {
    const active = button.dataset.registryFilter === selected;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('[data-registry-section]').forEach(section => {
    const visible = section.dataset.registrySection === selected;
    section.hidden = !visible;
    section.classList.toggle('registry-filtered-section', visible);
  });
  grid.hidden = !['collaborators', 'vehicles'].includes(selected);
  grid.classList.toggle('registry-single-section', true);
  document.querySelectorAll('[data-registry-action]').forEach(button => {
    button.hidden = button.dataset.registryAction !== selected;
  });
  $('#registry-actions').hidden = !['admin', 'operador'].includes(currentUser?.role);
}

function renderSerials() {
  const table = $('#serials-table'), select = $('#serial-product');
  if (!table || !select) return;
  const selected = select.value;
  const serialProducts = activeProducts().filter(item => item.tracking_mode === 'serializado');
  select.innerHTML = serialProducts.map(item => `<option value="${item.id}">${esc(item.name)} (${esc(item.code)})</option>`).join('');
  select.value = serialProducts.some(item => item.id === selected) ? selected : serialProducts[0]?.id || '';
  const statusFilter = $('#serial-status-filter'), orderSelect = $('#serial-order');
  const selectedStatus = statusFilter.value;
  const groupCounts = {};
  state.serialItems.forEach(item => { const group = serialStatusGroup(item.status); if (group) groupCounts[group] = (groupCounts[group] || 0) + 1; });
  const availableStatuses = SERIAL_GROUP_ORDER.filter(group => groupCounts[group] || SERIAL_CORE_GROUPS.includes(group))
    .concat(Object.keys(groupCounts).filter(group => !SERIAL_GROUP_ORDER.includes(group)));
  statusFilter.innerHTML = '<option value="">Todos os status</option>' + availableStatuses.map(value => `<option value="${esc(value)}">${esc(serialStatusName(value))}</option>`).join('');
  statusFilter.value = availableStatuses.includes(selectedStatus) ? selectedStatus : '';
  renderSerialChips(groupCounts);

  const collator = new Intl.Collator('pt-BR', { numeric:true, sensitivity:'base' });
  const text = value => String(value || '');
  const compareText = (left, right) => collator.compare(text(left), text(right));
  const compareAsset = (left, right) => {
    const leftValue = text(left.asset_tag), rightValue = text(right.asset_tag);
    if (!leftValue && !rightValue) return compareText(left.serial_number, right.serial_number);
    if (!leftValue) return 1;
    if (!rightValue) return -1;
    return compareText(leftValue, rightValue) || compareText(left.serial_number, right.serial_number);
  };
  const productName = item => product(item.product_id)?.name || 'Item removido';
  const productOrder = (left, right) => compareText(productName(left), productName(right));
  const order = orderSelect.value || 'product-asc';
  const serials = state.serialItems
    .filter(item => matchesSerialSearch(item, $('#serial-search').value) && (!statusFilter.value || serialStatusGroup(item.status) === statusFilter.value))
    .sort((left, right) => {
      if (order === 'product-desc') return -productOrder(left, right) || compareAsset(left, right);
      if (order === 'asset-asc') return compareAsset(left, right) || productOrder(left, right);
      if (order === 'asset-desc') return -compareAsset(left, right) || productOrder(left, right);
      if (order === 'created-desc') return new Date(right.created_at || 0) - new Date(left.created_at || 0) || productOrder(left, right);
      if (order === 'created-asc') return new Date(left.created_at || 0) - new Date(right.created_at || 0) || productOrder(left, right);
      return productOrder(left, right) || compareAsset(left, right);
    });
  if (serials.length === 1) serialSelectedId = serials[0].id;
  else if (serialSelectedId && !serials.some(item => item.id === serialSelectedId)) serialSelectedId = null;
  renderWindowedTable(table, serials, item => {
    const itemProduct = product(item.product_id), location = state.locations.find(entry => entry.id === item.current_location_id);
    return `<tr data-serial-row="${esc(item.id)}"${item.id === serialSelectedId ? ' class="selected"' : ''}><td class="serial-ident"><b>${esc(itemProduct?.name || 'Item removido')}</b><small>${esc(serialIdentMain(item))}</small></td><td>${esc(item.current_technician || location?.name || item.customer_name || '—')}</td><td><span class="badge ${serialStatusClass(item.status)}" data-serial-status="${esc(item.status)}">${esc(serialStatusName(item.status))}</span></td></tr>`;
  }, '<tr><td colspan="3" class="empty">Nenhuma unidade rastreável encontrada.</td></tr>', () => {});
  const locations = state.locations.filter(item => item.active);
  $('#serial-location').innerHTML = '<option value="">Almoxarifado central</option>' + locations.map(item => `<option value="${item.id}">${esc(item.name)}</option>`).join('');
  renderSerialDetail();
}

function renderLaboratory() {
  const table = $('#laboratory-table');
  if (!table) return;
  const search = $('#lab-search').value;
  const items = state.serialItems.filter(item => {
    return isLaboratorySerial(item) && matchesSerialSearch(item, search);
  });
  const allLaboratoryItems = state.serialItems.filter(isLaboratorySerial);
  $('#lab-total').textContent = allLaboratoryItems.length;
  $('#lab-pending-total').textContent = allLaboratoryItems.filter(item => ['manutencao', 'defeito'].includes(item.status)).length;
  table.innerHTML = items.map(item => {
    const itemProduct = product(item.product_id), location = state.locations.find(entry => entry.id === item.current_location_id);
    const identifiers = [item.serial_number && `Serial: ${item.serial_number}`, item.mac_address && `MAC: ${item.mac_address}`, item.asset_tag && `Patrimônio: ${item.asset_tag}`].filter(Boolean).join(' · ');
    return `<tr><td><b>${esc(itemProduct?.name || 'Item removido')}</b><small>${esc(itemProduct?.code || '—')}</small></td><td>${esc(identifiers || 'Sem identificador')}</td><td>${esc(location?.name || 'Oficina')}</td><td><span class="badge ${serialStatusClass(item.status)}">${esc(serialStatusName(item.status))}</span></td><td><div class="table-actions"><button class="primary small-primary" data-process-laboratory="${item.id}">Processar</button><button class="text-button" data-history-serial="${item.id}">Histórico</button></div></td></tr>`;
  }).join('') || '<tr><td colspan="5" class="empty">Nenhum equipamento aguardando avaliação na oficina.</td></tr>';
  document.querySelectorAll('[data-process-laboratory]').forEach(button => button.onclick = () => openLaboratoryDialog(button.dataset.processLaboratory));
  document.querySelectorAll('[data-history-serial]').forEach(button => button.onclick = () => openSerialHistory(button.dataset.historySerial));
}

function updateLaboratoryForm() {
  const action = $('#laboratory-action').value;
  const requiresNote = ['manutencao', 'defeito', 'baixar'].includes(action);
  $('#laboratory-note').required = requiresNote;
  $('#laboratory-help').textContent = ({
    aprovar: 'O item será devolvido ao Almoxarifado Central e voltará ao saldo disponível.',
    manutencao: 'O item continuará na oficina, marcado como em manutenção.',
    defeito: 'O item continuará na oficina, marcado como defeito e fora do saldo disponível.',
    baixar: 'O item será baixado definitivamente como sucata e não poderá mais ser movimentado.'
  })[action];
}

function openLaboratoryDialog(id) {
  const item = state.serialItems.find(entry => entry.id === id), itemProduct = item && product(item.product_id);
  if (!item) return;
  $('#laboratory-form').reset();
  $('#laboratory-item-id').value = item.id;
  $('#laboratory-item').innerHTML = `<b>${esc(itemProduct?.name || 'Equipamento')}</b><span>Serial: ${esc(item.serial_number || '—')} · MAC: ${esc(item.mac_address || '—')} · Patrimônio: ${esc(item.asset_tag || '—')}</span>`;
  updateLaboratoryForm();
  $('#laboratory-dialog').showModal();
}

function populateSerialTransferOptions() {
  $('#transfer-collaborator').innerHTML = '<option value="">Selecione</option>' + state.collaborators.filter(item => item.active).map(item => `<option value="${item.id}">${esc(item.name)}</option>`).join('');
  $('#transfer-vehicle').innerHTML = '<option value="">Selecione</option>' + state.vehicles.filter(item => item.active).map(item => `<option value="${item.id}">${esc(item.name)}${item.plate ? ` · ${esc(item.plate)}` : ''}</option>`).join('');
  $('#transfer-lab').innerHTML = '<option value="">Selecione</option>' + state.locations.filter(item => item.active && item.location_type === 'laboratorio').map(item => `<option value="${item.id}">${esc(item.name)}</option>`).join('');
}

// Unidade em pendência de técnico só é resolvida em Comodatos > Aguardando instalação.
function hasOpenTechnicianPending(unit) {
  if (!unit || !['com_colaborador', 'instalacao_termo_pendente'].includes(unit.status)) return false;
  return state.technicianPendingItems.some(link => link.serial_item_id === unit.id
    && state.technicianPendencies.some(p => p.id === link.pending_id && p.resolution === 'aberta'));
}

async function openSerialTransfer(id) {
  try { await ensureReadData(['technicianPendingItems']); } catch (error) { return alert('Não foi possível verificar as pendências da unidade. Tente novamente.'); }
  if (state.loadStatus.technicianPendencies !== 'success') return alert('Não foi possível verificar as pendências da unidade. Tente novamente.');
  if (hasOpenTechnicianPending(state.serialItems.find(entry => entry.id === id))) return alert('Esta unidade está em pendência de técnico. Resolva em Comodatos > Aguardando instalação.');
  const item = state.serialItems.find(entry => entry.id === id), itemProduct = item && product(item.product_id);
  if (!item) return;
  $('#serial-transfer-form').reset();
  $('#serial-transfer-id').value = item.id;
  $('#serial-transfer-item').innerHTML = `<b>${esc(itemProduct?.name || 'Item')}</b><span>Serial: ${esc(item.serial_number || '—')} · MAC: ${esc(item.mac_address || '—')} · Status atual: ${esc(serialStatusName(item.status))}</span>`;
  const canInstallAtCustomer = ['disponivel', 'com_colaborador', 'com_veiculo'].includes(item.status);
  const actions = item.status === 'disponivel'
    ? [['colaborador', 'Entregar para colaborador'], ['veiculo', 'Carregar em veículo'], ['instalar', 'Instalar no cliente'], ['laboratorio', 'Enviar à oficina'], ['baixar', 'Baixar / sucata']]
    : [ ...(canInstallAtCustomer ? [['instalar', 'Instalar no cliente']] : []), ...(item.status !== 'laboratorio' ? [['laboratorio', 'Enviar à oficina']] : []), ['retornar', 'Retornar ao almoxarifado'], ['baixar', 'Baixar / sucata'] ];
  $('#serial-transfer-action').innerHTML = actions.map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
  populateSerialTransferOptions();
  updateSerialTransferForm();
  $('#serial-transfer-dialog').showModal();
}

function updateSerialTransferForm() {
  const action = $('#serial-transfer-action').value;
  const groups = { collaborator: $('#transfer-collaborator-group'), vehicle: $('#transfer-vehicle-group'), customer: $('#transfer-customer-group'), lab: $('#transfer-lab-group') };
  Object.values(groups).forEach(group => { group.hidden = true; });
  $('#transfer-collaborator').required = false;
  $('#transfer-vehicle').required = false;
  $('#transfer-customer').required = false;
  $('#transfer-topsapp').required = false;
  $('#transfer-lab').required = false;
  const messages = {
    colaborador: 'A unidade sairá do almoxarifado e ficará vinculada ao colaborador selecionado.',
    veiculo: 'A unidade sairá do almoxarifado e ficará na carga do veículo selecionado.',
    instalar: 'A unidade será marcada como instalada no cliente. Ela pode sair diretamente do colaborador ou veículo, sem retornar ao almoxarifado. Informe a OS quando disponível.',
    laboratorio: 'A unidade deixará o saldo disponível e ficará na oficina.',
    retornar: 'A unidade voltará ao Almoxarifado Central e entrará novamente no saldo disponível.',
    baixar: 'A unidade será baixada como sucata/indisponível e não poderá mais ser movimentada.'
  };
  if (action === 'colaborador') { groups.collaborator.hidden = false; $('#transfer-collaborator').required = true; }
  if (action === 'veiculo') { groups.vehicle.hidden = false; $('#transfer-vehicle').required = true; }
  if (action === 'instalar') { groups.customer.hidden = false; $('#transfer-customer').required = true; $('#transfer-topsapp').required = true; }
  if (action === 'laboratorio') { groups.lab.hidden = false; $('#transfer-lab').required = true; }
  $('#transfer-help').textContent = messages[action];
}

async function openSerialHistory(id) {
  const item = state.serialItems.find(entry => entry.id === id), itemProduct = item && product(item.product_id);
  if (!item) return;
  const [historyResult, receiptResult] = await Promise.all([
    selectAllPages('serial_movements', [{ column:'created_at' }, { column:'id' }], '*', query => query.eq('serial_item_id', id)),
    item.receipt_id ? supabase.from('receipts').select('*').eq('id', item.receipt_id).maybeSingle() : Promise.resolve({ data:null, error:null })
  ]);
  if (historyResult.error || receiptResult.error) return alert('Não foi possível carregar o histórico da unidade. Tente novamente.');
  $('#delete-serial-item').dataset.serialItemId = id;
  const movements = historyResult.data;
  const originReceipt = receiptResult.data;
  const originButton = $('#serial-origin-receipt');
  originButton.hidden = !originReceipt;
  originButton.onclick = originReceipt ? () => { $('#serial-history-dialog').close(); openReceiptDetails(originReceipt.id); } : null;
  $('#serial-history-title').textContent = itemProduct?.name || 'Histórico do equipamento';
  $('#serial-history-subtitle').textContent = `Serial: ${item.serial_number || '—'} · MAC: ${item.mac_address || '—'} · Patrimônio: ${item.asset_tag || '—'}`;
  const receiptOrigin = originReceipt ? `<div class="serial-history-item"><div><b>Entrada por recebimento</b><small>${date(originReceipt.received_at || item.created_at)} · Recebimento #${esc(String(originReceipt.id).slice(0,8))}${originReceipt.invoice_number?` · NF: ${esc(originReceipt.invoice_number)}`:''} · Fornecedor: ${esc(originReceipt.supplier)}</small></div></div>` : '';
  const movementHistory = movements.map(entry => {
    const from = state.locations.find(location => location.id === entry.from_location_id)?.name || '—';
    const to = state.locations.find(location => location.id === entry.to_location_id)?.name || entry.customer_name || entry.recipient || '—';
    const impact = Number(entry.stock_impact ?? (entry.previous_status === 'disponivel' && entry.new_status !== 'disponivel' ? -1 : entry.previous_status !== 'disponivel' && entry.new_status === 'disponivel' ? 1 : 0));
    const impactLabel = impact > 0 ? '+1 no estoque' : impact < 0 ? '-1 no estoque' : 'sem alteração no estoque';
    return `<div class="serial-history-item"><div><b>${esc(serialActionName(entry.action))}</b><small>${esc(serialStatusName(entry.previous_status))} → ${esc(serialStatusName(entry.new_status))} · ${date(entry.created_at)} · ${esc(impactLabel)}</small><small>${esc(from)} → ${esc(to)}${entry.work_order ? ` · OS: ${esc(entry.work_order)}` : ''}${entry.note ? ` · ${esc(entry.note)}` : ''}</small></div></div>`;
  }).join('');
  $('#serial-history-list').innerHTML = movementHistory + receiptOrigin || '<p class="empty">Ainda não há movimentações para esta unidade.</p>';
  $('#serial-history-dialog').showModal();
}

async function deleteSerialItem(id) {
  if (currentUser?.role !== 'admin') return alert('Apenas administradores podem excluir unidades.');
  const item = state.serialItems.find(entry => entry.id === id);
  if (!item) return;
  const itemProduct = product(item.product_id);
  const identifier = item.mac_address || item.serial_number || item.asset_tag || itemProduct?.name || 'esta unidade';
  if (!(await askConfirm(`Excluir ${identifier}? Só é possível excluir uma unidade cadastrada por engano e nunca usada. Unidades com histórico devem ser baixadas.`))) return;
  const { error } = await supabase.rpc('delete_serial_item', { p_serial_item_id: id });
  if (error) return alert(error.message);
  state.serialItems = state.serialItems.filter(entry => entry.id !== id);
  state.serialMovements = state.serialMovements.filter(entry => entry.serial_item_id !== id);
  $('#serial-history-dialog').close();
  renderSerialPage();
  alert('Unidade excluída com sucesso.');
}

function openSerialEdit(id) {
  if (!['admin', 'operador'].includes(currentUser?.role)) return alert('Apenas administradores e operadores podem editar unidades.');
  const item = state.serialItems.find(entry => entry.id === id);
  if (!item) return;
  const products = activeProducts().filter(entry => entry.tracking_mode === 'serializado');
  $('#edit-serial-product').innerHTML = products.map(entry => `<option value="${entry.id}">${esc(entry.name)} (${esc(entry.code)})</option>`).join('');
  $('#edit-serial-product').value = item.product_id;
  $('#edit-serial-id').value = item.id;
  $('#edit-serial-number').value = item.serial_number || '';
  $('#edit-serial-mac').value = item.mac_address || '';
  $('#edit-serial-asset-tag').value = item.asset_tag || '';
  if ($('#edit-serial-tool-number')) $('#edit-serial-tool-number').value = item.tool_number || '';
  $('#edit-serial-notes').value = item.notes || '';
  $('#edit-serial-dialog').showModal();
}

function renderLoans() {
  const table = $('#loans-table'), loanItem = $('#loan-item');
  if (!table || !loanItem) return;
  const activeLoans = state.toolLoans.filter(loan => !loan.returned_at);
  const returnedLoans = state.toolLoans.filter(loan => loan.returned_at);
  const todayLoans = activeLoans.filter(loan => loanStatus(loan).key === 'hoje');
  const overdueLoans = activeLoans.filter(loanOverdue);
  $('#open-loan-count').textContent = activeLoans.length;
  $('#today-loan-count').textContent = todayLoans.length;
  $('#overdue-loan-count').textContent = overdueLoans.length;
  $('#returned-loan-count').textContent = returnedLoans.length;

  const technicianFilter = $('#loan-technician-filter'), equipmentFilter = $('#loan-equipment-filter');
  const selectedTechnician = technicianFilter.value, selectedEquipment = equipmentFilter.value;
  const technicianNames = [...new Set(state.toolLoans.map(loan => loan.collaborator_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const equipmentIds = [...new Set(state.toolLoans.map(loan => state.serialItems.find(item => item.id === loan.serial_item_id)?.product_id).filter(Boolean))];
  technicianFilter.innerHTML = '<option value="">Todos os técnicos</option>' + technicianNames.map(name => `<option value="${esc(name)}">${esc(name)}</option>`).join('');
  technicianFilter.value = technicianNames.includes(selectedTechnician) ? selectedTechnician : '';
  equipmentFilter.innerHTML = '<option value="">Todos os equipamentos</option>' + equipmentIds.map(id => `<option value="${id}">${esc(product(id)?.name || 'Equipamento')}</option>`).join('');
  equipmentFilter.value = equipmentIds.includes(selectedEquipment) ? selectedEquipment : '';

  const query = $('#loan-search').value.trim().toLowerCase(), statusFilter = $('#loan-status-filter').value;
  const from = $('#loan-period-from').value, to = $('#loan-period-to').value;
  const filteredLoans = state.toolLoans.filter(loan => {
    const item = state.serialItems.find(entry => entry.id === loan.serial_item_id), itemProduct = item && product(item.product_id), currentStatus = loanStatus(loan);
    const text = `${itemProduct?.name || ''} ${item?.asset_tag || ''} ${item?.serial_number || ''} ${loan.collaborator_name || ''}`.toLowerCase();
    const statusMatch = !statusFilter || statusFilter === 'emprestado' && !loan.returned_at || statusFilter === 'devolvido' && Boolean(loan.returned_at) || statusFilter === 'aberto' && !loan.returned_at && !['hoje', 'atrasado'].includes(currentStatus.key) || currentStatus.key === statusFilter;
    const day = loan.issued_at?.slice(0, 10) || '';
    return (!query || text.includes(query)) && statusMatch
      && (!technicianFilter.value || loan.collaborator_name === technicianFilter.value)
      && (!equipmentFilter.value || item?.product_id === equipmentFilter.value)
      && (!from || day >= from) && (!to || day <= to);
  });

  const loanPageSize = Number($('#loan-page-size')?.value || 25);
  const loanKey = [query, statusFilter, technicianFilter.value, equipmentFilter.value, from, to, loanPageSize].join('|');
  if (loanPager.key !== loanKey) { loanPager.key = loanKey; loanPager.page = 1; }
  const loanPageCount = Math.max(1, Math.ceil(filteredLoans.length / loanPageSize));
  loanPager.page = Math.min(Math.max(1, loanPager.page), loanPageCount);
  const loanStart = (loanPager.page - 1) * loanPageSize;
  const pageLoans = filteredLoans.slice(loanStart, loanStart + loanPageSize);
  $('#loan-page-summary').textContent = filteredLoans.length ? `${loanStart + 1}–${Math.min(loanStart + loanPageSize, filteredLoans.length)} de ${filteredLoans.length} empréstimos` : '0–0 de 0 empréstimos';
  $('#loan-page-label').textContent = `Página ${loanPager.page} de ${loanPageCount}`;
  $('#loan-prev-page').disabled = loanPager.page <= 1;
  $('#loan-next-page').disabled = loanPager.page >= loanPageCount;
  if (filteredLoans.length === 1) loanSelectedId = filteredLoans[0].id;
  else if (!state.toolLoans.some(loan => loan.id === loanSelectedId)) loanSelectedId = null;
  table.innerHTML = pageLoans.map(loan => {
    const item = state.serialItems.find(entry => entry.id === loan.serial_item_id), itemProduct = item && product(item.product_id);
    const currentStatus = loanStatus(loan);
    return `<tr data-loan-row="${esc(loan.id)}"${loan.id === loanSelectedId ? ' class="selected"' : ''}><td class="serial-ident"><b>${esc(itemProduct?.name || 'Item')}</b><small>Patrimônio: ${esc(item?.asset_tag || '—')} · Serial: ${esc(item?.serial_number || '—')}</small></td><td>${esc(loan.collaborator_name || '—')}</td><td>${loan.returned_at ? `Devolvido em ${date(loan.returned_at)}` : loan.due_at ? date(loan.due_at) : 'Prazo não informado'}</td><td><span class="badge ${currentStatus.badge}">${esc(currentStatus.label)}</span>${currentStatus.hint ? `<small class="pending-hint">${esc(currentStatus.hint)}</small>` : ''}</td></tr>`;
  }).join('') || '<tr><td colspan="4" class="empty">Nenhum empréstimo encontrado para os filtros selecionados.</td></tr>';
  const chipCounts = { aberto: activeLoans.filter(loan => !['hoje', 'atrasado'].includes(loanStatus(loan).key)).length, hoje: todayLoans.length, atrasado: overdueLoans.length, devolvido: returnedLoans.length };
  document.querySelectorAll('[data-loan-count]').forEach(node => { node.textContent = chipCounts[node.dataset.loanCount] ?? 0; });
  document.querySelectorAll('[data-loan-chip]').forEach(chip => chip.classList.toggle('active', chip.dataset.loanChip === statusFilter));

  renderLoanItemOptions();
  $('#loan-collaborator').innerHTML = '<option value="">Selecione</option>' + state.collaborators.filter(item => item.active).map(item => `<option value="${item.id}">${esc(item.name)}</option>`).join('');
  renderLoanDetail();
}

function renderLoanDetail() {
  const box = $('#loan-detail');
  if (!box) return;
  const loan = state.toolLoans.find(entry => entry.id === loanSelectedId);
  if (!loan) {
    box.innerHTML = '<div class="ui-detail-empty"><b>Nenhum empréstimo selecionado</b><p>Clique em um empréstimo da lista para ver os detalhes, registrar a devolução ou imprimir o termo.</p></div>';
    return;
  }
  const item = state.serialItems.find(entry => entry.id === loan.serial_item_id), itemProduct = item && product(item.product_id);
  const currentStatus = loanStatus(loan), issuer = loan.issued_by_name || state.users.find(user => user.id === loan.issued_by)?.name || 'Não informado';
  const returner = loan.returned_by_name || state.users.find(user => user.id === loan.returned_by)?.name || '';
  const field = (label, value) => value ? `<dt>${label}</dt><dd>${esc(value)}</dd>` : '';
  box.innerHTML = `<div class="ui-detail-head"><div><h3>${esc(itemProduct?.name || 'Item')}</h3><p>${esc(loan.collaborator_name || '—')}</p></div><span class="badge ${currentStatus.badge}">${esc(currentStatus.label)}</span></div>`
    + `<dl class="ui-detail-fields">${field('Situação', currentStatus.hint)}${field('Patrimônio', item?.asset_tag)}${field('Serial', item?.serial_number)}${field('Técnico', loan.collaborator_name)}${field('Retirada', date(loan.issued_at))}${field('Prazo', loan.due_at ? date(loan.due_at) : 'Prazo não informado')}${loan.returned_at ? field('Devolução', date(loan.returned_at)) : ''}${field('Obs. da retirada', loan.note)}${field('Obs. da devolução', loan.return_note)}${field('Registrado por', issuer)}${field('Devolvido por', loan.returned_at ? returner : '')}</dl>`
    + `<div class="ui-detail-actions">${!loan.returned_at ? `<button class="primary" type="button" data-return-loan="${esc(loan.id)}">Registrar devolução</button>` : ''}<button class="secondary-button" type="button" data-print-loan="${esc(loan.id)}">Imprimir termo</button>${item?.id ? `<button class="secondary-button" type="button" data-loan-item-history="${esc(item.id)}">Ver histórico do item</button>` : ''}</div>`;
  box.querySelectorAll('[data-return-loan]').forEach(button => button.onclick = () => openLoanReturn(button.dataset.returnLoan));
  box.querySelectorAll('[data-print-loan]').forEach(button => button.onclick = () => printLoanTerm(button.dataset.printLoan));
  box.querySelectorAll('[data-loan-item-history]').forEach(button => button.onclick = () => {
    const unit = state.serialItems.find(entry => entry.id === button.dataset.loanItemHistory);
    $('#loan-search').value = unit?.asset_tag || unit?.serial_number || '';
    $('#loan-status-filter').value = '';
    renderLoans();
  });
}

function setClientLoanError(message = '') {
  const error = $('#client-loan-error');
  if (!error) return;
  error.textContent = message;
  error.hidden = !message;
}

function renderClientLoanFormSummary() {
  const selected = state.serialItems.find(item => item.id === $('#client-loan-item')?.value);
  const withoutUnit = $('#client-loan-no-unit')?.checked;
  const selectedItem = $('#client-loan-selected-item');
  const summary = $('#client-loan-summary');
  const itemProduct = selected && product(selected.product_id);
  const clientName = $('#client-loan-customer-name')?.value.trim();
  const reference = $('#client-loan-reference')?.value.trim();

  if (selectedItem && selected) {
    selectedItem.innerHTML = `<div><b>${esc(itemProduct?.name || 'Equipamento')}</b><span>${esc(itemProduct?.category || 'Equipamento rastreável')}</span></div><small>MAC: ${esc(selected.mac_address || '—')} · Serial: ${esc(selected.serial_number || '—')} · Patrimônio: ${esc(selected.asset_tag || '—')}</small><span class="badge ${serialStatusClass(selected.status)}">${esc(serialStatusName(selected.status))}</span>`;
  } else if (selectedItem) {
    selectedItem.textContent = 'Localize uma unidade no almoxarifado, com técnico ou em veículo para conferir os dados.';
  }

  if (summary) {
    summary.innerHTML = (selected || withoutUnit) && clientName
      ? `<h3>Resumo do comodato</h3><dl><div><dt>Equipamento</dt><dd>${esc(withoutUnit ? ($('#client-loan-original-name')?.value.trim() || 'Não informado') : (itemProduct?.name || 'Equipamento'))}</dd></div><div><dt>Cliente</dt><dd>${esc(clientName)}</dd></div><div><dt>Identificação</dt><dd>${esc(loanIdentification(withoutUnit ? $('#client-loan-original-asset')?.value : selected.asset_tag, $('#client-loan-topsapp')?.value, clientName))}</dd></div><div><dt>Situação do equipamento</dt><dd>${esc(!withoutUnit && selected ? serialStatusName(selected.status) : 'Não localizada')}</dd></div><div><dt>Cadastro interno</dt><dd>${withoutUnit ? 'Não vinculado' : 'Selecionado'}</dd></div><div><dt>Contrato / OS</dt><dd>${esc(reference || 'Não informado')}</dd></div></dl>`
      : '<h3>Resumo do comodato</h3><p>Selecione o equipamento e informe o cliente para revisar o registro.</p>';
  }
}
function clientLoanDisplayStatus(loan) {
  if (loan.record_status === 'ativo' && loan.returned_at) return 'inconsistente';
  return loan.record_status || (loan.returned_at ? 'encerrado' : 'ativo');
}

// Identificação no formato pedido: PATRIMÔNIO - CÓDIGO CLIENTE - NOME CLIENTE. Partes ausentes ficam explícitas.
// Importação liberada a pedido do responsável em 22/12/2026. Para ocultar de novo, mudar para false.
const CLIENT_LOAN_IMPORT_ENABLED = true;
const loanIdentification = (asset, code, customer) => [String(asset || '').trim() || 'sem patrimônio', String(code || '').trim() || 'sem código', String(customer || '').trim() || 'sem cliente'].join(' - ');
function clientLoanIdentification(loan) {
  const info = clientLoanInfo(loan);
  // Devolvido: o equipamento deixa de aparecer no nome do cliente (o nome continua no histórico).
  if (info.status === 'encerrado') return `${info.asset || 'sem patrimônio'} - devolvido, sem cliente`;
  return loanIdentification(info.asset, loan.topsapp_code, loan.customer_name);
}

// Instalações pendentes: mesmo critério do indicador (waiting_installation_units_v2).
function waitingInstallations() {
  const same = (a, b) => String(a || '').trim().toLocaleLowerCase('pt-BR') === String(b || '').trim().toLocaleLowerCase('pt-BR');
  return state.technicianPendencies
    .filter(p => p.withdrawal_purpose === 'instalacao' && p.resolution === 'aberta' && !p.finalized_at && !p.installed_at)
    .flatMap(p => state.technicianPendingItems.filter(link => link.pending_id === p.id)
      .map(link => ({ pending: p, unit: state.serialItems.find(unit => unit.id === link.serial_item_id) }))
      .filter(entry => entry.unit && entry.unit.product_id === p.product_id && entry.unit.status === 'com_colaborador' && same(entry.unit.current_technician, p.technician_name)))
    .sort((a, b) => new Date(a.pending.withdrawn_at) - new Date(b.pending.withdrawn_at));
}

let waitingSearchText = ''; let waitingStatusFilter = ''; let waitingTechnicianFilter = '';
async function renderClientLoanWaiting() {
  const box = $('#client-loan-waiting');
  if (!box || box.hidden) return;
  box.innerHTML = '<p class="muted">Carregando pendências...</p>';
  try { await ensureReadData(['serialItems', 'technicianPendingItems']); }
  catch (error) { box.innerHTML = '<p class="form-error">Não foi possível carregar as pendências. Clique no indicador para tentar novamente.</p>'; return; }
  if (state.loadStatus.technicianPendencies === 'error') { box.innerHTML = '<p class="form-error">Não foi possível carregar as pendências dos técnicos. Recarregue a tela.</p>'; return; }
  const entries = waitingInstallations();
  // As demais retiradas abertas também são resolvidas aqui, para nenhuma ficar sem saída.
  const waitingIds = new Set(entries.map(entry => entry.pending.id));
  const others = state.technicianPendencies.filter(p => p.resolution === 'aberta' && !waitingIds.has(p.id))
    .sort((a, b) => new Date(a.withdrawn_at) - new Date(b.withdrawn_at));
  const unitsOf = pending => state.technicianPendingItems.filter(link => link.pending_id === pending.id)
    .map(link => state.serialItems.find(unit => unit.id === link.serial_item_id)).filter(Boolean);
  const identifiers = unit => [unit.mac_address && `MAC ${unit.mac_address}`, unit.serial_number && `Serial ${unit.serial_number}`].filter(Boolean).join(' · ');
  const technicianKey = pending => String(pending.technician_name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  // Mesma regra de prazo do Painel.
  const status = pending => pendingDeadlineState(pending);
  const row = (pending, units, actions) => `<tr data-waiting-status="${status(pending).key}" data-waiting-technician="${esc(technicianKey(pending))}"><td><b>${units.length ? units.map(unit => esc(unit.asset_tag || 'sem patrimônio')).join(', ') : '—'}</b><small>${esc(units.map(identifiers).filter(Boolean).join(' | '))}</small></td><td>${esc(product(pending.product_id)?.name || 'Material')}<small>Qtd. ${quantity(pending.quantity)}</small></td><td>${esc(pending.technician_name || '—')}</td><td>${date(pending.withdrawn_at)}<small>Prazo: ${date(pending.due_at)}</small></td><td class="client-loan-waiting-status"><b>${status(pending).label}</b>${status(pending).hint ? `<small>${esc(status(pending).hint)}</small>` : ''}</td><td class="client-loan-waiting-actions">${actions}</td></tr>`;
  const button = (pending, action, label) => `<button type="button" class="secondary-button" data-pending-resolve="${esc(pending.id)}" data-pending-action="${action}">${label}</button>`;
  const table = rows => `<div class="table-wrap"><table><thead><tr><th>Patrimônio</th><th>Descrição</th><th>Técnico</th><th>Retirada</th><th>Status</th><th>Ações</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  box.innerHTML = `<div class="client-loan-waiting-head"><h3>Aguardando instalação (${entries.length})</h3><button type="button" class="secondary-button" data-waiting-close>Fechar</button></div>`
    + (entries.length
      ? table(entries.map(({ pending, unit }) => row(pending, [unit], button(pending, 'utilizado', 'Confirmar instalação') + button(pending, 'devolvido', 'Devolver (não instalado)'))).join(''))
      : '<p class="muted">Nenhuma retirada aguardando instalação.</p>')
    + (others.length
      ? `<div class="client-loan-waiting-head"><h3>Outras retiradas em aberto (${others.length})</h3></div><p class="muted">Materiais, outros usos e registros que precisam de revisão.</p>` + table(others.map(pending => row(pending, unitsOf(pending), button(pending, 'utilizado', 'Resolver'))).join(''))
      : '');
  // Busca na própria lista; o texto digitado é mantido quando a lista recarrega.
  if (entries.length || others.length) {
    box.querySelector('.client-loan-waiting-head').insertAdjacentHTML('afterend', '<div class="client-loan-waiting-filters"><label class="search client-loan-waiting-search"><span>⌕</span><input type="search" data-waiting-search placeholder="Buscar por patrimônio, MAC, serial, descrição ou técnico" aria-label="Buscar em Aguardando instalação" /></label><select data-waiting-status-filter aria-label="Filtrar por status"></select><select data-waiting-technician-filter aria-label="Filtrar por técnico"></select></div><p class="muted" data-waiting-none hidden>Nenhum resultado para esta busca e filtros.</p>');
    const search = box.querySelector('[data-waiting-search]');
    const statusFilter = box.querySelector('[data-waiting-status-filter]');
    const totals = [...entries.map(entry => entry.pending), ...others].reduce((sum, pending) => { const { key } = status(pending); sum[key] = (sum[key] || 0) + 1; return sum; }, {});
    statusFilter.innerHTML = `<option value="">Todos os status (${entries.length + others.length})</option>`
      + [['overdue', '🔴 Atrasado'], ['warning', '🟡 Vence em breve'], ['ok', '🟢 No prazo']].map(([key, label]) => `<option value="${key}">${label} (${totals[key] || 0})</option>`).join('');
    // Técnicos com pendência em aberto, em ordem alfabética.
    const technicianFilter = box.querySelector('[data-waiting-technician-filter]');
    const technicians = new Map();
    [...entries.map(entry => entry.pending), ...others].forEach(pending => {
      const key = technicianKey(pending);
      if (key) technicians.set(key, { name: technicians.get(key)?.name || pending.technician_name.trim(), total: (technicians.get(key)?.total || 0) + 1 });
    });
    if (!technicians.has(waitingTechnicianFilter)) waitingTechnicianFilter = '';
    technicianFilter.innerHTML = '<option value="">Todos os técnicos</option>' + [...technicians].sort((a, b) => a[1].name.localeCompare(b[1].name, 'pt-BR'))
      .map(([key, item]) => `<option value="${esc(key)}">${esc(item.name)} (${item.total})</option>`).join('');
    const plain = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('pt-BR');
    const filterRows = () => {
      waitingSearchText = search.value;
      waitingStatusFilter = statusFilter.value;
      waitingTechnicianFilter = technicianFilter.value;
      const term = plain(search.value.trim()), rows = [...box.querySelectorAll('tbody tr')];
      rows.forEach(line => { line.style.display = (!statusFilter.value || line.dataset.waitingStatus === statusFilter.value) && (!technicianFilter.value || line.dataset.waitingTechnician === technicianFilter.value) && (!term || plain(line.textContent.replace(/Confirmar instalação|Devolver \(não instalado\)|Resolver/g, '')).includes(term)) ? '' : 'none'; });
      box.querySelector('[data-waiting-none]').hidden = rows.some(line => line.style.display !== 'none');
    };
    search.value = waitingSearchText;
    search.oninput = filterRows;
    statusFilter.value = waitingStatusFilter;
    statusFilter.onchange = filterRows;
    technicianFilter.value = waitingTechnicianFilter;
    technicianFilter.onchange = filterRows;
    filterRows();
  }
  box.querySelectorAll('[data-pending-resolve]').forEach(item => item.onclick = () => openTechnicianPending(item.dataset.pendingResolve, item.dataset.pendingAction));
  box.querySelector('[data-waiting-close]').onclick = () => { box.hidden = true; };
}

function renderClientLoans() {
  const table = $('#client-loans-table'), clientLoanItem = $('#client-loan-item'), clientLoanSearch = $('#client-loan-search');
  if (!table || !clientLoanItem) return;
  $('#import-client-loans').hidden = !(CLIENT_LOAN_IMPORT_ENABLED && currentUser?.role === 'admin');
  const statusOf = clientLoanDisplayStatus;
  const availableItems = state.serialItems.filter(item => ['disponivel', 'com_colaborador', 'com_veiculo'].includes(item.status));
  const tableSearch = $('#client-loan-list-search')?.value.trim().toLocaleLowerCase('pt-BR') || '';
  const statusFilter = $('#client-loan-status-filter')?.value || '';
  const locationFilter = $('#client-loan-location-filter')?.value || '';
  const productFilter = $('#client-loan-product-filter')?.value || '';
  const locations = clientLoanLocations;
  const locationSelect = $('#client-loan-location-filter');
  if (locationSelect) {
    const selected = locationSelect.value;
    locationSelect.innerHTML = '<option value="">Todas as localizações</option>' + locations.map(value => `<option value="${esc(value)}">${esc(value)}</option>`).join('');
    locationSelect.value = selected;
  }
  const productSelect = $('#client-loan-product-filter');
  if (productSelect && productSelect.options.length <= 1) productSelect.innerHTML = '<option value="">Todos os equipamentos</option>' + state.products.filter(item => item.tracking_mode === 'serializado').map(item => `<option value="${item.id}">${esc(item.name)}${item.model ? ` · ${esc(item.model)}` : ''}</option>`).join('');
  $('#client-loan-clear-filters').hidden = !(tableSearch || statusFilter || locationFilter || productFilter);
  const filteredLoans = state.clientLoans.filter(loan => {
    const item = state.serialItems.find(entry => entry.id === loan.serial_item_id);
    const itemProduct = item && product(item.product_id);
    if (statusFilter && statusOf(loan) !== statusFilter) return false;
    if (locationFilter && ![loan.city, loan.location_original].includes(locationFilter)) return false;
    if (!tableSearch) return true;
    return [itemProduct?.name, itemProduct?.model, itemProduct?.brand, item?.mac_address, item?.serial_number, item?.asset_tag, item?.installation_technician, loan.customer_name, loan.topsapp_code, loan.customer_reference, loan.asset_tag_original, loan.equipment_name_original, loan.model_original, loan.brand_original, loan.mac_original, loan.serial_original, loan.location_original, loan.city]
      .filter(Boolean)
      .some(value => String(value).toLocaleLowerCase('pt-BR').includes(tableSearch));
  });

  const openCount = $('#open-client-loan-count');
  const availableCount = $('#client-loan-available-count');
  const activeCount = $('#client-loan-active-count');
  const returnedCount = $('#client-loan-returned-count');
  if (openCount) openCount.textContent = clientLoanMetrics.active ?? '—';
  if (availableCount) availableCount.textContent = clientLoanAvailableTotal ?? availableItems.length;
  if (activeCount) activeCount.textContent = clientLoanMetrics.active ?? '—';
  if (returnedCount) returnedCount.textContent = clientLoanMetrics.returned ?? '—';
  if ($('#client-loan-total-count')) $('#client-loan-total-count').textContent = clientLoanMetrics.total ?? '—';
  $('#client-loan-waiting-count').textContent = clientLoanMetrics.waiting ?? '—';
  if ($('#client-loan-attention-count')) $('#client-loan-attention-count').textContent = clientLoanMetrics.pending ?? '—';
  document.querySelectorAll('[data-cl-count]').forEach(node => { node.textContent = clientLoanMetrics[node.dataset.clCount] ?? '—'; });

  if (state.loadStatus.clientLoans === 'loading') {
    table.innerHTML = '<tr><td colspan="3" class="empty">Carregando comodatos...</td></tr>';
  } else if (state.loadStatus.clientLoans === 'error') {
    table.innerHTML = '<tr><td colspan="3" class="empty">Não foi possível carregar os comodatos. Tente novamente.</td></tr>';
  } else if (filteredLoans.length) {
    if (filteredLoans.length === 1) clientLoanSelectedId = filteredLoans[0].id;
    else if (!state.clientLoans.some(loan => loan.id === clientLoanSelectedId)) clientLoanSelectedId = null;
    table.innerHTML = filteredLoans.map(loan => {
      const info = clientLoanInfo(loan);
      const identity = [info.asset && `Patrimônio ${info.asset}`, info.mac && `MAC ${info.mac}`].filter(Boolean).join(' · ') || info.model || '—';
      return `<tr tabindex="0" data-client-loan-row="${esc(loan.id)}"${loan.id === clientLoanSelectedId ? ' class="selected"' : ''}><td class="serial-ident"><b>${esc(info.name)}</b><small>${esc(identity)}</small></td><td><b>${esc([info.status === 'encerrado' ? '' : loan.topsapp_code, info.customer].filter(Boolean).join(' - '))}</b><small>${esc(info.place || '—')}</small></td><td><span class="badge ${info.statusClass}">${info.statusLabel}</span>${info.matchNote ? `<small>${esc(info.matchNote)}</small>` : ''}</td></tr>`;
    }).join('');
  } else if (tableSearch || statusFilter || locationFilter || productFilter) {
    table.innerHTML = '<tr><td colspan="3" class="empty">Nenhum comodato corresponde aos filtros.</td></tr>';
  } else {
    table.innerHTML = '<tr><td colspan="3" class="empty client-loans-empty"><div><span class="client-loans-empty-icon" aria-hidden="true">⌁</span><strong>Nenhum comodato registrado</strong><p>Instalações com MAC ou serial e importações confirmadas aparecerão aqui.</p></div></td></tr>';
  }

  const selectedItem = clientLoanItem.value;
  const search = clientLoanSearch?.value || '';
  const loanableItems = availableItems.filter(item => search && matchesSerialIdentifier(item, search));
  const placeholder = !search
    ? 'Digite ou leia MAC, serial ou patrimônio acima'
    : loanableItems.length
      ? 'Selecione a unidade encontrada'
      : 'Nenhuma unidade apta para comodato encontrada';
  clientLoanItem.innerHTML = `<option value="">${placeholder}</option>` + loanableItems.map(item => {
    const itemProduct = product(item.product_id);
    return `<option value="${item.id}">${esc(itemProduct?.name || 'Equipamento')} · MAC: ${esc(item.mac_address || '—')} · Serial: ${esc(item.serial_number || '—')} · Patrimônio: ${esc(item.asset_tag || '—')}</option>`;
  }).join('');
  // Mesmo uma correspondência aparentemente exata deve ser escolhida pelo usuário.
  if (loanableItems.some(item => item.id === selectedItem)) clientLoanItem.value = selectedItem;
  renderClientLoanFormSummary();

  document.querySelectorAll('[data-open-client-loan]').forEach(button => button.onclick = () => $('#add-client-loan')?.click());
  renderClientLoanDetail();
}

function clientLoanInfo(loan) {
  const item = state.serialItems.find(entry => entry.id === loan.serial_item_id), itemProduct = item && product(item.product_id);
  const status = clientLoanDisplayStatus(loan);
  return {
    item, itemProduct, status,
    statusLabel: status === 'inconsistente' ? 'Inconsistência: ativo com devolução registrada' : status === 'ativo' ? 'Instalado no cliente' : status === 'encerrado' ? 'Devolvido / encerrado' : 'Pendente de análise',
    statusClass: status === 'ativo' ? 'saida' : status === 'encerrado' ? 'entrada' : 'low',
    name: itemProduct?.name || loan.equipment_name_original || 'Equipamento não informado',
    model: itemProduct?.model || loan.model_original || loan.brand_original || '',
    asset: item?.asset_tag || loan.asset_tag_original || '',
    mac: item?.mac_address || loan.mac_original || '',
    serial: item?.serial_number || loan.serial_original || '',
    customer: status === 'encerrado' ? 'Sem cliente (devolvido)' : loan.customer_name || 'Não informado',
    place: loan.city || (loan.location_original && loan.location_original !== loan.customer_name ? loan.location_original : ''),
    canReturn: ['admin','operador'].includes(currentUser?.role) && status === 'ativo' && !loan.returned_at,
    matchNote: loan.serial_item_id ? '' : loan.match_status === 'ambiguo' ? 'Associação ambígua no cadastro interno' : 'Cadastro interno não localizado'
  };
}

function renderClientLoanDetail() {
  const box = $('#client-loan-detail');
  if (!box) return;
  const loan = state.clientLoans.find(entry => entry.id === clientLoanSelectedId);
  if (!loan) {
    box.innerHTML = '<div class="ui-detail-empty"><b>Nenhum comodato selecionado</b><p>Clique em um comodato da lista para ver o equipamento, o cliente e as opções de devolução e histórico.</p></div>';
    return;
  }
  const info = clientLoanInfo(loan);
  const field = (label, value) => value ? `<dt>${label}</dt><dd>${esc(value)}</dd>` : '';
  box.innerHTML = `<div class="ui-detail-head"><div><h3>${esc(info.customer)}</h3><p>${esc(info.place || '—')}</p></div><span class="badge ${info.statusClass}">${info.statusLabel}</span></div>`
    + `<p class="client-loan-identification">${esc(clientLoanIdentification(loan))}</p>`
    + `<div class="ui-detail-actions">${info.canReturn ? `<button class="primary" type="button" data-return-client-loan="${esc(loan.id)}">Devolver</button><button class="secondary-button" type="button" data-client-loan-edit="${esc(loan.id)}">Editar cliente</button>` : ''}${canConfirmImported(loan) ? `<button class="primary" type="button" data-confirm-client-loan="${esc(loan.id)}">Confirmar comodato</button>` : ''}<button class="secondary-button" type="button" data-client-loan-details="${esc(loan.id)}">VER</button><button class="secondary-button" type="button" data-client-loan-history="${esc(loan.id)}">Ver histórico</button></div>`
    + `<dl class="ui-detail-fields">${field('Equipamento', info.name)}${field('Modelo', info.model)}${field('Patrimônio', info.asset)}${field('MAC', info.mac)}${field('Serial', info.serial)}${field('Código TopSapp', info.status === 'encerrado' ? '' : loan.topsapp_code)}${field('Situação do equipamento', info.item ? serialStatusName(info.item.status) : 'Não localizada')}${field('Associação ao cliente', info.status === 'encerrado' ? '' : loan.customer_name?.trim() ? 'Cliente identificado' : 'Não informada')}${field('Cadastro interno', loan.serial_item_id ? 'Vinculado' : loan.match_status === 'ambiguo' ? 'Ambíguo' : 'Não localizado')}${field('Técnico', info.item?.installation_technician)}${field('Referência do cliente', loan.customer_reference)}${field('Instalação', loan.installed_at ? date(loan.installed_at) : 'Não informada')}${loan.returned_at ? field('Devolução', date(loan.returned_at)) : ''}${field('Associação', info.matchNote)}</dl>`;
  box.querySelectorAll('[data-confirm-client-loan]').forEach(button => button.onclick = () => openClientLoanConfirm(button.dataset.confirmClientLoan));
  box.querySelectorAll('[data-client-loan-edit]').forEach(button => button.onclick = () => openClientLoanEditor(button.dataset.clientLoanEdit));
  box.querySelectorAll('[data-return-client-loan]').forEach(button => button.onclick = () => openClientLoanReturn(button.dataset.returnClientLoan));
  box.querySelectorAll('[data-client-loan-details]').forEach(button => button.onclick = () => openClientLoanReadView(button.dataset.clientLoanDetails, false));
  box.querySelectorAll('[data-client-loan-history]').forEach(button => button.onclick = () => openClientLoanReadView(button.dataset.clientLoanHistory, true));
}

async function loadClientLoanLocations() {
  if (clientLoanLocations.length) return;
  const { data, error } = await supabase.from('client_loans').select('city,location_original').limit(10000);
  if (error) return;
  clientLoanLocations = [...new Set((data || []).flatMap(item => [item.city, item.location_original]).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'pt-BR'));
}

async function clientLoanMatchingSerialIds(search, selectedProductId, signal) {
  let query = supabase.from('serial_items').select('id').limit(500);
  if (selectedProductId) query = query.eq('product_id', selectedProductId);
  if (search) {
    const term = search.replace(/[,%()]/g, ' ').trim();
    query = query.or(`mac_address.ilike.%${term}%,serial_number.ilike.%${term}%,asset_tag.ilike.%${term}%,installation_technician.ilike.%${term}%`);
  }
  if (!search && !selectedProductId) return [];
  const { data } = await (signal ? query.abortSignal(signal) : query);
  return (data || []).map(item => item.id);
}

async function loadClientLoansPage({ resetPage = false } = {}) {
  clearTimeout(clientLoanSearchTimer);
  clientLoanAbortController?.abort();
  clientLoanAbortController = new AbortController();
  const signal = clientLoanAbortController.signal;
  const sequence = ++clientLoanLoadSequence;
  if (resetPage) clientLoanPage = 1;
  state.loadStatus.clientLoans = 'loading';
  renderClientLoans();
  const search = $('#client-loan-list-search')?.value.trim() || '';
  const status = $('#client-loan-status-filter')?.value || '';
  const location = $('#client-loan-location-filter')?.value || '';
  const selectedProductId = $('#client-loan-product-filter')?.value || '';
  const identifierSerialIds = await clientLoanMatchingSerialIds(search, '', signal);
  if (signal.aborted) return;
  const normalizedProductSearch = search.toLocaleLowerCase('pt-BR');
  const matchingProductIds = search ? state.products.filter(item => [item.name, item.model, item.brand].filter(Boolean).some(value => String(value).toLocaleLowerCase('pt-BR').includes(normalizedProductSearch))).map(item => item.id) : [];
  let productSearchSerialIds = [];
  if (matchingProductIds.length) {
    const { data } = await supabase.from('serial_items').select('id').in('product_id', matchingProductIds.slice(0, 200)).limit(500).abortSignal(signal);
    productSearchSerialIds = (data || []).map(item => item.id);
  }
  const searchSerialIds = [...new Set([...identifierSerialIds, ...productSearchSerialIds])];
  const productSerialIds = await clientLoanMatchingSerialIds('', selectedProductId, signal);
  if (signal.aborted) return;
  // Vírgula e parênteses quebram o filtro do PostgREST; viram curinga para o nome continuar sendo encontrado.
  const safeSearch = search.replace(/[,%()]+/g, '%').replace(/^%+|%+$/g, '').trim();
  const parentSearchFields = ['customer_name','topsapp_code','customer_reference','asset_tag_original','equipment_name_original','model_original','brand_original','mac_original','serial_original','location_original','city'];
  let query = supabase.from('client_loans').select('*', { count:'exact' });
  if (status === 'ativo') query = query.or('and(record_status.eq.ativo,returned_at.is.null),and(record_status.is.null,returned_at.is.null)');
  else if (status === 'encerrado') query = query.or('record_status.eq.encerrado,and(record_status.is.null,returned_at.not.is.null)');
  else if (status === 'inconsistente') query = query.eq('record_status','ativo').not('returned_at','is',null);
  else if (status === 'pendente_analise') query = query.eq('record_status', 'pendente_analise');
  if (location) {
    const safeLocation = location.replace(/[,"]/g, ' ').trim();
    query = query.or(`city.eq."${safeLocation}",location_original.eq."${safeLocation}"`);
  }
  if (safeSearch) {
    const clauses = parentSearchFields.map(field => `${field}.ilike.%${safeSearch}%`);
    if (searchSerialIds.length) clauses.push(`serial_item_id.in.(${searchSerialIds.join(',')})`);
    query = query.or(clauses.join(','));
  }
  if (selectedProductId) {
    const selectedProduct = product(selectedProductId);
    const clauses = selectedProduct?.name ? [`equipment_name_original.ilike.%${selectedProduct.name.replace(/[,()%]/g,' ')}%`] : [];
    if (productSerialIds.length) clauses.push(`serial_item_id.in.(${productSerialIds.join(',')})`);
    query = clauses.length ? query.or(clauses.join(',')) : query.eq('id', '00000000-0000-0000-0000-000000000000');
  }
  const from = (clientLoanPage - 1) * clientLoanPageSize;
  const result = await query.order('issued_at', { ascending:false }).order('id', { ascending:false }).range(from, from + clientLoanPageSize - 1).abortSignal(signal);
  if (sequence !== clientLoanLoadSequence) return;
  if (!result.error) {
    const unitIds = [...new Set((result.data || []).map(loan => loan.serial_item_id).filter(Boolean))];
    if (unitIds.length) {
      const units = await supabase.from('serial_items').select('*').in('id', unitIds).abortSignal(signal);
      if (sequence !== clientLoanLoadSequence) return;
      if (units.error) result.error = units.error;
      else {
        const indexed = new Map(state.serialItems.map(unit => [unit.id, unit]));
        (units.data || []).forEach(unit => indexed.set(unit.id, unit));
        state.serialItems = [...indexed.values()];
      }
    }
  }
  if (result.error) {
    state.clientLoans = [];
    clientLoanTotal = 0;
    state.clientLoansLoadError = result.error.message;
    setModuleLoadError('clientLoans', 'Comodatos', result.error);
  } else {
    state.clientLoans = result.data || [];
    clientLoanTotal = result.count || 0;
    state.clientLoansLoadError = '';
    setModuleLoadSuccess('clientLoans');
  }
  renderClientLoans();
  renderClientLoanPagination();
}

async function loadClientLoanMetrics() {
  const count = async filter => {
    let query = supabase.from('client_loans').select('id', { count:'exact', head:true });
    if (filter === 'active') query = query.or('and(record_status.eq.ativo,returned_at.is.null),and(record_status.is.null,returned_at.is.null)');
    if (filter === 'returned') query = query.or('record_status.eq.encerrado,and(record_status.is.null,returned_at.not.is.null)');
    if (filter === 'inconsistent') query = query.eq('record_status','ativo').not('returned_at','is',null);
    if (filter === 'pending') query = query.eq('record_status', 'pendente_analise');
    const { count: total, error } = await query;
    if (error) {
      console.error('Não foi possível carregar indicador de comodatos:', error);
      return null;
    }
    return total ?? 0;
  };
  const [active, returned, pending, inconsistent, total, available, waiting] = await Promise.all([
    count('active'), count('returned'), count('pending'), count('inconsistent'), count('total'),
    supabase.from('serial_items').select('id', { count:'exact', head:true }).in('status', ['disponivel','com_colaborador','com_veiculo']),
    Promise.resolve().then(() => supabase.rpc('waiting_installation_units_v2')).catch(error => ({ error }))
  ]);
  clientLoanAvailableTotal = available.error ? null : available.count;
  if (waiting.error) console.error('Falha ao consultar instalações aguardadas:', waiting.error);
  clientLoanMetrics = { active, returned, pending, inconsistent, total, waiting: waiting.error ? null : waiting.data };
  renderClientLoans();
}

function renderClientLoanPagination() {
  const pages = Math.max(1, Math.ceil(clientLoanTotal / clientLoanPageSize));
  const from = clientLoanTotal ? (clientLoanPage - 1) * clientLoanPageSize + 1 : 0;
  const to = Math.min(clientLoanPage * clientLoanPageSize, clientLoanTotal);
  $('#client-loan-pagination-summary').textContent = `${from.toLocaleString('pt-BR')}–${to.toLocaleString('pt-BR')} de ${clientLoanTotal.toLocaleString('pt-BR')} registros`;
  $('#client-loan-page-label').textContent = `Página ${clientLoanPage} de ${pages}`;
  $('#client-loan-prev').disabled = clientLoanPage <= 1;
  $('#client-loan-next').disabled = clientLoanPage >= pages;
}

let clientLoanHistorySession = 0;

async function openClientLoanReadView(id, historyOnly = false) {
  const session = ++clientLoanHistorySession;
  const { data: loan, error } = await supabase.from('client_loans').select('*').eq('id', id).maybeSingle();
  if (session !== clientLoanHistorySession) return;
  if (error || !loan) return alert(error?.message || 'Comodato não encontrado.');
  const serialItem = loan.serial_item_id ? state.serialItems.find(item => item.id === loan.serial_item_id) : null;
  const itemProduct = serialItem && product(serialItem.product_id);
  const status = clientLoanDisplayStatus(loan);
  const statusLabel = status === 'inconsistente' ? 'Inconsistência: ativo com devolução registrada' : status === 'ativo' ? 'Instalado no cliente' : status === 'encerrado' ? 'Devolvido / encerrado' : status === 'pendente_analise' ? 'Pendente de análise' : status;
  const statusClass = status === 'ativo' ? 'saida' : status === 'encerrado' ? 'entrada' : 'low';
  const equipmentName = itemProduct?.name || loan.equipment_name_original || 'Equipamento não informado';
  const equipmentModel = itemProduct?.model || loan.model_original || loan.brand_original || '—';
  $('#client-loan-read-title').textContent = historyOnly ? 'Histórico do comodato' : 'Detalhes do comodato';
  $('#client-loan-read-equipment').textContent = equipmentName;
  $('#client-loan-read-model').textContent = equipmentModel;
  const identification = loanIdentification(serialItem?.asset_tag || loan.asset_tag_original, loan.topsapp_code, loan.customer_name);
  $('#client-loan-read-status').textContent = statusLabel;
  $('#client-loan-read-status').className = `badge ${statusClass}`;
  $('#client-loan-read-details').innerHTML = `<p class="client-loan-identification">${esc(identification)}</p><section><h3>Detalhes do equipamento</h3><dl><div><dt>Modelo</dt><dd>${esc(equipmentModel)}</dd></div><div><dt>Patrimônio</dt><dd>${esc(serialItem?.asset_tag || loan.asset_tag_original || '—')}</dd></div><div><dt>MAC</dt><dd>${esc(serialItem?.mac_address || loan.mac_original || '—')}</dd></div><div><dt>Serial</dt><dd>${esc(serialItem?.serial_number || loan.serial_original || '—')}</dd></div><div><dt>Situação do equipamento</dt><dd>${esc(serialItem ? serialStatusName(serialItem.status) : 'Não localizada')}</dd></div><div><dt>Cadastro interno</dt><dd>${loan.serial_item_id ? 'Vinculado' : 'Não localizado'}</dd></div></dl></section><section><h3>Cliente e instalação</h3><dl><div class="client-loan-customer-card"><dt>Cliente</dt><dd>${esc(loan.customer_name || 'Não informado')}</dd></div><div><dt>Código TopSapp</dt><dd>${esc(loan.topsapp_code || 'Não informado')}</dd></div><div><dt>Localização</dt><dd>${esc(loan.city || loan.location_original || '—')}</dd></div><div><dt>Instalação</dt><dd>${loan.installed_at ? date(loan.installed_at) : 'Não informada'}</dd></div><div><dt>Técnico responsável</dt><dd>${esc(serialItem?.installation_technician || 'Não informado')}</dd></div><div><dt>Observação</dt><dd>${esc(loan.note || '—')}</dd></div><div><dt>Status</dt><dd>${esc(statusLabel)}</dd></div></dl></section>`;
  const returnButton = $('#client-loan-read-return');
  returnButton.hidden = !(['admin','operador'].includes(currentUser?.role) && status === 'ativo' && !loan.returned_at);
  returnButton.onclick = () => { $('#client-loan-read-dialog').close(); openClientLoanReturn(id); };
  const matchButton = $('#client-loan-read-match');
  matchButton.hidden = !!loan.serial_item_id || !['ativo','pendente_analise'].includes(status) || !['admin','operador'].includes(currentUser?.role);
  matchButton.onclick = () => openClientLoanMatch(loan);
  if (canConfirmImported(loan)) {
    $('#client-loan-read-details').insertAdjacentHTML('beforeend', `<button type="button" class="primary" data-confirm-client-loan="${esc(loan.id)}">Confirmar comodato</button>`);
    $('#client-loan-read-details [data-confirm-client-loan]').onclick = () => { $('#client-loan-read-dialog').close(); openClientLoanConfirm(id); };
  }
  const history = $('#client-loan-read-history');
  history.innerHTML = '<div data-client-loan-timeline></div><p data-client-loan-history-message class="muted">Carregando histórico...</p><button type="button" class="secondary-button" data-client-loan-history-more hidden>Mostrar mais eventos</button>';
  $('#client-loan-read-dialog').showModal();
  $('.client-loan-read-card').scrollTop = 0;
  history.scrollTop = 0;
  await startClientLoanHistory(loan, history, session);
  if (historyOnly && session === clientLoanHistorySession) history.scrollIntoView({ block:'start' });
}

// Cada fonte é paginada no banco e mesclada antes de exibir o próximo lote.
async function startClientLoanHistory(loan, history, session) {
  const pageSize = 50;
  const list = history.querySelector('[data-client-loan-timeline]');
  const message = history.querySelector('[data-client-loan-history-message]');
  const more = history.querySelector('[data-client-loan-history-more]');
  const sources = [
    { table:'client_loan_events', key:'client_loan_id', id:loan.id, offset:0, buffer:[], done:false, kind:'loan' },
    { table:'serial_movements', key:'serial_item_id', id:loan.serial_item_id, offset:0, buffer:[], done:!loan.serial_item_id, kind:'unit' }
  ];
  const staged = [];
  let shown = 0, loading = false;
  const valid = () => session === clientLoanHistorySession && $('#client-loan-read-dialog').open;
  const fill = async source => {
    if (source.done || source.buffer.length) return;
    const { data, error } = await supabase.from(source.table).select('*').eq(source.key, source.id)
      .order('created_at', { ascending:false }).order('id', { ascending:false })
      .range(source.offset, source.offset + pageSize - 1);
    if (error) throw error;
    source.buffer = (data || []).map(event => ({...event, historyKind:source.kind}));
    source.offset += source.buffer.length;
    source.done = source.buffer.length < pageSize;
  };
  const compare = (a, b) => {
    const time = Date.parse(b.created_at) - Date.parse(a.created_at);
    if (time) return time;
    // Date.parse limita a milissegundos; preserva a ordem dos microssegundos do Postgres.
    const sub = value => ((value.match(/\.(\d+)/)?.[1] || '').padEnd(9, '0').slice(3, 9));
    const fraction = sub(b.created_at).localeCompare(sub(a.created_at));
    return fraction || String(b.id).localeCompare(String(a.id)) || a.historyKind.localeCompare(b.historyKind);
  };
  // Nome do responsável quando a lista de usuários está disponível (administrador); senão, o identificador.
  if (currentUser?.role === 'admin') { if (!state.users.length) { try { await loadUsers(); } catch (error) { /* mantém o identificador */ } } }
  const responsibleLine = id => {
    const name = id === currentUser?.id ? currentUser.name : state.users.find(user => user.id === id)?.name;
    return name ? `<p>Responsável: ${esc(name)}</p>` : `<p>Responsável (ID): ${esc(id)}</p>`;
  };
  const render = event => {
    const label = event.historyKind === 'loan'
      ? `Comodato: ${{importado:'Importação',instalado:'Instalação',atualizado:'Atualização',devolvido:'Devolução'}[event.event_type] || event.event_type}`
      : `Equipamento: ${serialActionName(event.action)}`;
    return `<article><time>${date(event.created_at)}</time><b>${esc(label)}</b>${event.customer_name ? `<p>Cliente: ${esc(event.customer_name)}</p>` : ''}${event.topsapp_code ? `<p>TopSapp: ${esc(event.topsapp_code)}</p>` : ''}${event.source_data?.return_condition ? `<p>Condição: ${esc(({bom:'Bom estado',defeito:'Defeito',analise:'Análise'})[event.source_data.return_condition] || event.source_data.return_condition)}</p>` : ''}${event.source_data?.cliente_anterior ? `<p>Cliente anterior: ${esc(event.source_data.cliente_anterior)}</p>` : ''}${event.source_data?.codigo_anterior ? `<p>TopSapp anterior: ${esc(event.source_data.codigo_anterior)}</p>` : ''}${event.created_by ? responsibleLine(event.created_by) : ''}${event.note ? `<p>${esc(event.note)}</p>` : ''}</article>`;
  };
  const next = async () => {
    if (loading || !valid()) return;
    loading = true;
    more.disabled = true;
    message.textContent = 'Carregando histórico...';
    try {
      while (staged.length < pageSize) {
        await Promise.all(sources.map(fill));
        if (!valid()) return;
        const available = sources.filter(source => source.buffer.length);
        if (!available.length) break;
        available.sort((a,b) => compare(a.buffer[0], b.buffer[0]));
        staged.push(available[0].buffer.shift());
      }
      if (!valid()) return;
      list.insertAdjacentHTML('beforeend', staged.map(render).join(''));
      shown += staged.length;
      staged.length = 0;
      const hasMore = sources.some(source => source.buffer.length || !source.done);
      message.textContent = shown ? '' : 'Nenhum evento registrado para este comodato.';
      more.hidden = !hasMore;
    } catch (error) {
      if (!valid()) return;
      console.error('Falha ao carregar histórico de comodato:', error);
      message.textContent = 'Não foi possível carregar mais eventos. Tente novamente.';
      more.hidden = false;
      more.textContent = 'Tentar novamente';
    } finally { loading = false; more.disabled = false; }
  };
  more.onclick = async () => { more.textContent = 'Mostrar mais eventos'; await next(); };
  await next();
}

let clientLoanMatchOperation = null;

async function openClientLoanMatch(loan) {
  const dialog = $('#client-loan-match-dialog');
  const results = $('#client-loan-match-results');
  const submit = $('#client-loan-match-confirm');
  $('#client-loan-match-id').value = loan.id;
  $('#client-loan-match-source').innerHTML = `<div><b>Dados do comodato</b><span>${esc(loan.equipment_name_original || 'Equipamento não informado')}</span></div><small>Patrimônio: ${esc(loan.asset_tag_original || '—')} · Serial: ${esc(loan.serial_original || '—')} · MAC: ${esc(loan.mac_original || '—')} · Cliente: ${esc(loan.customer_name || 'Não informado')}</small>`;
  results.textContent = 'Buscando possíveis correspondências…';
  submit.disabled = true;
  dialog.showModal();
  const { data, error } = await supabase.rpc('search_client_loan_candidates_v2', { p_loan_id:loan.id });
  if (!dialog.open || $('#client-loan-match-id').value !== loan.id) return;
  if (error) {
    results.textContent = 'Não foi possível buscar correspondências. O comodato continua sem vínculo.';
    console.error('Falha ao buscar correspondências de comodato:', error);
    return;
  }
  if (!data?.length) {
    results.textContent = 'Nenhuma correspondência encontrada. Nenhuma unidade será criada.';
    return;
  }
  results.innerHTML = data.map(item => `<label class="client-loan-match-option"><input type="radio" name="client-loan-match-unit" value="${esc(item.serial_item_id)}" /><span><b>${esc(item.product_name || 'Equipamento')}</b><small>Patrimônio: ${esc(item.asset_tag || '—')} · Serial: ${esc(item.serial_number || '—')} · MAC: ${esc(item.mac_address || '—')}</small><small>Situação: ${esc(serialStatusName(item.status))} · Cliente na unidade: ${esc(item.customer_name || 'Não informado')} · Identificador: ${esc(item.match_reason || 'A conferir')}</small></span></label>`).join('');
  results.onchange = () => { submit.disabled = !results.querySelector('input[name="client-loan-match-unit"]:checked'); };
}

$('#client-loan-match-form').onsubmit = async event => {
  event.preventDefault();
  const chosen = $('#client-loan-match-results input[name="client-loan-match-unit"]:checked');
  if (!chosen) return alert('Escolha uma unidade após conferir os identificadores.');
  if (!(await askConfirm('Confirma o vínculo explícito deste comodato com a unidade selecionada? A decisão será registrada no histórico.'))) return;
  const button = $('#client-loan-match-confirm');
  if (button.disabled) return;
  const payload = { p_loan_id:$('#client-loan-match-id').value, p_serial_item_id:chosen.value };
  clientLoanMatchOperation = clientLoanOperation(clientLoanMatchOperation, payload);
  button.disabled = true;
  try {
    const { error } = await supabase.rpc('link_client_loan_unit_v2', {...payload, p_operation_id:clientLoanMatchOperation.id});
    if (error) return alert(error.message);
    clientLoanMatchOperation = null;
    $('#client-loan-match-dialog').close();
    $('#client-loan-read-dialog').close();
    alert('Vínculo salvo com sucesso.');
    await load();
    view('client-loans');
  } finally { button.disabled = false; }
};

const canConfirmImported = loan => currentUser?.role === 'admin' && loan.record_status === 'pendente_analise' && !loan.returned_at;
let clientLoanConfirmOperation = null;

async function openClientLoanConfirm(id) {
  const { data: loan, error } = await supabase.from('client_loans').select('*').eq('id', id).maybeSingle();
  if (error || !loan || !canConfirmImported(loan)) return alert(error?.message || 'Este comodato não está aguardando confirmação.');
  const unit = loan.serial_item_id ? state.serialItems.find(item => item.id === loan.serial_item_id) : null;
  $('#client-loan-confirm-form').reset();
  $('#client-loan-confirm-id').value = loan.id;
  $('#client-loan-confirm-customer').value = loan.customer_name || '';
  $('#client-loan-confirm-topsapp').value = loan.topsapp_code || '';
  $('#client-loan-confirm-source').innerHTML = `<b>${esc((unit && product(unit.product_id)?.name) || loan.equipment_name_original || 'Equipamento não informado')}</b><span>Patrimônio: ${esc(unit?.asset_tag || loan.asset_tag_original || '—')} · Serial: ${esc(unit?.serial_number || loan.serial_original || '—')} · MAC: ${esc(unit?.mac_address || loan.mac_original || '—')}</span><span>${loan.serial_item_id ? 'Equipamento vinculado ao cadastro' : 'Sem vínculo com o cadastro de equipamentos'} · Origem: ${esc(loan.source_file || 'importação')} linha ${esc(String(loan.source_row || '—'))}</span>`;
  $('#client-loan-confirm-dialog').showModal();
}

$('#client-loan-confirm-form').onsubmit = async event => {
  event.preventDefault();
  const button = $('#client-loan-confirm-form button[type="submit"]');
  if (button.disabled) return;
  const installedAt = installationTimestamp('#client-loan-confirm-at');
  const payload = { p_loan_id:$('#client-loan-confirm-id').value, p_installed_at:installedAt, p_customer_name:$('#client-loan-confirm-customer').value.trim(), p_topsapp_code:$('#client-loan-confirm-topsapp').value.trim(), p_note:$('#client-loan-confirm-note').value.trim() || null };
  if (!payload.p_customer_name || !payload.p_topsapp_code) return alert('Informe o nome e o código TopSapp do cliente.');
  if (!installedAt) return alert('Informe data e hora de instalação válidas, não futuras.');
  button.disabled = true;
  try {
    if (!(await askConfirm('Você conferiu os dados e confirma este comodato como ativo?'))) return;
    clientLoanConfirmOperation = clientLoanOperation(clientLoanConfirmOperation, payload);
    const { error } = await supabase.rpc('confirm_imported_client_loan_v2', { ...payload, p_operation_id:clientLoanConfirmOperation.id });
    if (error) return alert(error.message);
    clientLoanConfirmOperation = null;
    $('#client-loan-confirm-dialog').close();
    $('#client-loan-read-dialog').close();
    alert('Comodato confirmado com sucesso.');
    await load();
    view('client-loans');
  } finally { button.disabled = false; }
};

const toolLabel = item => {
  const p = item && product(item.product_id);
  return `${p?.name || 'Ferramenta'} nº ${item?.tool_number || item?.asset_tag || item?.serial_number || 'sem identificação'}`;
};
function activeVehicleKitItems(kitId) { return state.vehicleKitItems.filter(item => item.kit_id === kitId && !item.removed_at); }

const excelOriginalValue = value => {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
};

const clientLoanExcelPreview = document.createElement('section');
clientLoanExcelPreview.id = 'client-loan-excel-preview';
clientLoanExcelPreview.hidden = true;
clientLoanExcelPreview.innerHTML = `<label>Filtrar sugestões <select id="client-loan-excel-filter"><option value="todas">Todas</option><option value="unica">Uma sugestão</option><option value="ambigua">Ambíguas</option><option value="inexistente">Sem sugestão</option><option value="importada">Já importadas</option><option value="conflito">Possível comodato ativo</option></select></label><div class="table-wrap"><table><thead><tr><th>Linha</th><th>Equipamento e identificadores</th><th>Cliente</th><th>Sugestões</th></tr></thead><tbody id="client-loan-excel-rows"></tbody></table></div><div class="client-loan-pagination"><button type="button" class="secondary-button" id="client-loan-excel-prev">Anterior</button><span id="client-loan-excel-page"></span><button type="button" class="secondary-button" id="client-loan-excel-next">Próxima</button></div><p class="muted">Após importar, use “VER → Revisar vínculo interno” para conferir e confirmar individualmente. Nenhuma sugestão será vinculada automaticamente.</p>`;
$('#client-loan-import-warnings').insertAdjacentElement('afterend', clientLoanExcelPreview);

function renderClientLoanExcelPreview() {
  const pending = state.clientLoanImport;
  if (!pending?.ready) return;
  const byRow = new Map(pending.rows.map(row => [row.source_row, row]));
  const filtered = pending.preview.filter(row => pending.filter === 'todas'
    || (pending.filter === 'importada' && row.already_imported)
    || (pending.filter === 'conflito' && Number(row.active_conflict_count) > 0)
    || row.classification === pending.filter);
  const pages = Math.max(1, Math.ceil(filtered.length / 20));
  pending.page = Math.min(Math.max(pending.page, 1), pages);
  const start = (pending.page - 1) * 20;
  const classification = {unica:'Uma sugestão', ambigua:'Ambígua', inexistente:'Sem sugestão'};
  $('#client-loan-excel-rows').innerHTML = filtered.slice(start, start + 20).map(preview => {
    const row = byRow.get(preview.source_row) || {};
    const candidates = Array.isArray(preview.candidates) ? preview.candidates : [];
    const details = candidates.map(candidate => `<li>${esc(candidate.product_name || candidate.nome || 'Equipamento')} · Patrimônio: ${esc(candidate.asset_tag || candidate.patrimonio || '—')} · Serial: ${esc(candidate.serial_number || candidate.serial || '—')} · MAC: ${esc(candidate.mac_address || candidate.mac || '—')} · ${esc(candidate.status || '—')}</li>`).join('');
    return `<tr><td>${esc(String(preview.source_row))}</td><td><b>${esc(row.equipment_name || 'Não informado')}</b>${row.duplicate_identifier ? ' <span class="badge low">Repetida: não será importada</span>' : ''}<br><small>Patrimônio: ${esc(row.asset_tag || '—')} · Serial: ${esc(row.serial || '—')} · MAC: ${esc(row.mac || '—')}</small></td><td>${esc(row.customer_name || 'Não informado')}<br><small>TopSapp: ${esc(row.topsapp_code || '—')}</small></td><td>${esc(classification[preview.classification] || 'Não verificada')}${preview.already_imported ? '<br><small>Já importada — será ignorada</small>' : ''}${preview.duplicate_identifier ? '<br><small>Identificador repetido na planilha — requer revisão</small>' : ''}${Number(preview.active_conflict_count) > 0 ? '<br><small>Possível comodato ativo — não será importada até revisão</small>' : ''}${details ? `<details><summary>Ver possíveis unidades (${Number(preview.candidate_count) || candidates.length})</summary><ul>${details}</ul>${Number(preview.candidate_count) > candidates.length ? '<small>Exibindo até 10 sugestões.</small>' : ''}</details>` : ''}</td></tr>`;
  }).join('') || '<tr><td colspan="4">Nenhuma linha neste filtro.</td></tr>';
  $('#client-loan-excel-page').textContent = `Página ${pending.page} de ${pages} · ${filtered.length} linhas`;
  $('#client-loan-excel-prev').disabled = pending.page <= 1;
  $('#client-loan-excel-next').disabled = pending.page >= pages;
}
$('#client-loan-excel-filter').onchange = event => { if (state.clientLoanImport) { state.clientLoanImport.filter = event.target.value; state.clientLoanImport.page = 1; renderClientLoanExcelPreview(); } };
$('#client-loan-excel-prev').onclick = () => { if (state.clientLoanImport) { state.clientLoanImport.page--; renderClientLoanExcelPreview(); } };
$('#client-loan-excel-next').onclick = () => { if (state.clientLoanImport) { state.clientLoanImport.page++; renderClientLoanExcelPreview(); } };

async function prepareClientLoanExcelImport(file) {
  if (!file?.name?.toLowerCase().endsWith('.xlsx')) throw new Error('Selecione o arquivo Excel no formato .xlsx.');
  if (!crypto.subtle) throw new Error('Este navegador não oferece a verificação segura de arquivo necessária para a importação.');
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const fileHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const rows = await readXlsxSheet(file, 'Planilha');
  if (!Array.isArray(rows) || rows.length < 4) throw new Error('A aba “Planilha” não contém registros para importar.');
  const header = rows[2].map(value => String(value || '').trim().toLocaleLowerCase('pt-BR'));
  if (!(header[0] || '').includes('pib') || !(header[1] || '').includes('descrição') || !(header[4] || '').includes('série') || !(header[11] || '').includes('localização')) {
    throw new Error('A estrutura da aba “Planilha” não corresponde ao arquivo Controle de bens analisado.');
  }
  const canonicalHeader = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('pt-BR');
  const customerColumn = header.findIndex(value => ['cliente', 'nome do cliente', 'nome cliente'].includes(canonicalHeader(value)));
  const codeColumn = header.findIndex(value => ['topsapp', 'codigo topsapp', 'codigo do cliente', 'codigo cliente'].includes(canonicalHeader(value)));
  const macColumn = header.findIndex(value => ['mac', 'mac address', 'endereco mac'].includes(canonicalHeader(value)));
  let numericIdentifiers = 0;
  const payload = rows.slice(3).map((row, index) => {
    if (typeof row[0] === 'number' || typeof row[4] === 'number' || (codeColumn >= 0 && typeof row[codeColumn] === 'number')) numericIdentifiers++;
    return {
    source_row: index + 4,
    _file_sha256: fileHash,
    asset_tag: excelOriginalValue(row[0]),
    equipment_name: excelOriginalValue(row[1]),
    brand: excelOriginalValue(row[2]),
    invoice_number: excelOriginalValue(row[3]),
    serial: excelOriginalValue(row[4]),
    purchase_date: excelOriginalValue(row[5]),
    implementation_date: excelOriginalValue(row[6]),
    value: excelOriginalValue(row[7]),
    supplier: excelOriginalValue(row[8]),
    asset_condition: excelOriginalValue(row[9]),
    situation: excelOriginalValue(row[10]),
    location: excelOriginalValue(row[11]),
    customer_name: customerColumn >= 0 ? excelOriginalValue(row[customerColumn]) : null,
    topsapp_code: codeColumn >= 0 ? excelOriginalValue(row[codeColumn]) : null,
    model: null,
    mac: macColumn >= 0 ? excelOriginalValue(row[macColumn]) : null,
    city: null,
    headers_original: rows[2].map(excelOriginalValue),
    columns_original: row.map(excelOriginalValue)
  }; }).filter(row => row.columns_original.some(value => value != null && value !== ''));
  const assetCounts = new Map();
  const serialCounts = new Map();
  const macCounts = new Map();
  payload.forEach(row => {
    if (row.asset_tag) assetCounts.set(normalizedScanCode(row.asset_tag), (assetCounts.get(normalizedScanCode(row.asset_tag)) || 0) + 1);
    if (row.serial) serialCounts.set(normalizedScanCode(row.serial), (serialCounts.get(normalizedScanCode(row.serial)) || 0) + 1);
    if (row.mac) macCounts.set(normalizedScanCode(row.mac), (macCounts.get(normalizedScanCode(row.mac)) || 0) + 1);
  });
  const duplicateAssets = [...assetCounts.values()].filter(count => count > 1).length;
  const duplicateSerials = [...serialCounts.values()].filter(count => count > 1).length;
  const duplicateMacs = [...macCounts.values()].filter(count => count > 1).length;
  payload.forEach(row => {
    const repeatedAsset = row.asset_tag && (assetCounts.get(normalizedScanCode(row.asset_tag)) || 0) > 1;
    const repeatedSerial = row.serial && (serialCounts.get(normalizedScanCode(row.serial)) || 0) > 1;
    const repeatedMac = row.mac && (macCounts.get(normalizedScanCode(row.mac)) || 0) > 1;
    row.duplicate_identifier = Boolean(repeatedAsset || repeatedSerial || repeatedMac);
  });
  if (!payload.length) throw new Error('A planilha não contém linhas preenchidas para importar.');
  const preparedImport = { fileName: file.name, sheet: 'Planilha', rows: payload, preview:[], page:1, filter:'todas', ready:false };
  state.clientLoanImport = preparedImport;
  $('#client-loan-import-summary').textContent = `Consultando correspondências para ${payload.length.toLocaleString('pt-BR')} linhas, sem criar vínculos…`;
  const warnings = $('#client-loan-import-warnings');
  warnings.hidden = false;
  warnings.textContent = `${duplicateAssets} grupos de patrimônio, ${duplicateSerials} de serial e ${duplicateMacs} de MAC repetidos: essas linhas NÃO serão importadas até a revisão do arquivo. “Localização” não será convertida automaticamente em cliente.${numericIdentifiers ? ' Patrimônio, serial ou código TopSapp numérico pode não preservar zeros de formatação do Excel; confira os valores originais.' : ''}`;
  const submit = $('#client-loan-import-form button[type="submit"]');
  submit.disabled = true;
  const preview = $('#client-loan-excel-preview');
  preview.hidden = true;
  $('#client-loan-excel-filter').value = 'todas';
  $('#client-loan-import-dialog').showModal();
  try {
    const results = [];
    for (let index = 0; index < payload.length; index += 600) {
      const batches = [0, 200, 400].map(offset => payload.slice(index + offset, index + offset + 200)).filter(batch => batch.length);
      const responses = await Promise.all(batches.map(batch => supabase.rpc('preview_client_loans_excel_v2', {
        p_source_file:file.name, p_source_sheet:'Planilha', p_rows:batch
      })));
      responses.forEach(response => {
        if (response.error) throw response.error;
        if (!Array.isArray(response.data)) throw new Error('Resposta inválida na prévia das correspondências.');
        results.push(...response.data);
      });
    }
    if (state.clientLoanImport !== preparedImport) return;
    const expectedRows = new Set(payload.map(row => row.source_row));
    const returnedRows = new Set(results.map(row => row.source_row));
    if (results.length !== payload.length || returnedRows.size !== payload.length ||
        results.some(row => !expectedRows.has(row.source_row) || !['unica','ambigua','inexistente'].includes(row.classification))) {
      throw new Error('A prévia não retornou todas as linhas corretamente; nenhuma importação foi realizada.');
    }
    state.clientLoanImport.preview = results;
    state.clientLoanImport.ready = true;
    const counts = Object.fromEntries(['unica','ambigua','inexistente'].map(key => [key, results.filter(row => row.classification === key).length]));
    const conflicts = results.filter(row => Number(row.active_conflict_count) > 0).length;
    $('#client-loan-import-summary').textContent = `${payload.length.toLocaleString('pt-BR')} linhas: ${counts.unica} com uma sugestão, ${counts.ambigua} com sugestões ambíguas, ${counts.inexistente} sem sugestão e ${conflicts} com possível comodato ativo. Nenhum equipamento será associado automaticamente.`;
    preview.hidden = false;
    renderClientLoanExcelPreview();
    submit.disabled = false;
  } catch (error) {
    if (state.clientLoanImport !== preparedImport) return;
    state.clientLoanImport = null;
    $('#client-loan-import-summary').textContent = 'Não foi possível preparar a prévia. Nenhum registro foi importado.';
    warnings.textContent = error?.message || 'Erro ao consultar correspondências.';
  }
}

async function importClientLoanExcelRows() {
  const pending = state.clientLoanImport;
  if (!pending?.ready) throw new Error('Aguarde a prévia completa ou selecione novamente a planilha.');
  const submit = $('#client-loan-import-form button[type="submit"]');
  submit.disabled = true;
  const totals = { importados: 0, ignorados: 0, associados: 0, ambiguos: 0, conflitos:0, repetidas:0 };
  const conflictRows = [];
  let completedBatches = 0;
  try {
    for (let index = 0; index < pending.rows.length; index += 200) {
      const { data, error } = await supabase.rpc('import_client_loans_from_excel', {
        p_source_file: pending.fileName,
        p_source_sheet: pending.sheet,
        p_rows: pending.rows.slice(index, index + 200)
      });
      if (error) throw error;
      Object.keys(totals).forEach(key => { totals[key] += Number(data?.[key] || 0); });
      if (Array.isArray(data?.linhas_conflitantes)) conflictRows.push(...data.linhas_conflitantes);
      completedBatches++;
    }
    await load();
    view('client-loans');
    if (conflictRows.length) {
      const conflicts = new Set(conflictRows.map(Number));
      pending.preview.forEach(row => { if (conflicts.has(Number(row.source_row))) row.active_conflict_count = Math.max(Number(row.active_conflict_count) || 0, 1); });
      pending.filter = 'conflito';
      pending.page = 1;
      $('#client-loan-excel-filter').value = 'conflito';
      $('#client-loan-import-summary').textContent = `Importados sem vínculo: ${totals.importados}. Já existentes ignorados: ${totals.ignorados}. Repetidas não importadas: ${totals.repetidas}. ${totals.conflitos} linha(s) com possível conflito NÃO foram importadas e permanecem abaixo para revisão. O arquivo original não foi alterado.`;
      renderClientLoanExcelPreview();
      return;
    }
    $('#client-loan-import-dialog').close();
    state.clientLoanImport = null;
    alert(`Importação concluída. Importados sem vínculo automático: ${totals.importados}. Já existentes ignorados: ${totals.ignorados}. Ambíguos para revisão: ${totals.ambiguos}. Repetidas no arquivo, não importadas: ${totals.repetidas}.`);
  } catch (error) {
    if (completedBatches) throw new Error(`A importação parou após ${completedBatches} lote(s): ${totals.importados} linha(s) já foram registradas e não foram desfeitas. Reenvie o mesmo arquivo para continuar sem duplicar. Detalhe: ${error?.message || 'erro desconhecido'}`);
    throw error;
  } finally {
    submit.disabled = false;
  }
}

function renderLoanItemOptions() {
  const loanItem = $('#loan-item');
  if (!loanItem) return;
  const term = ($('#loan-item-search')?.value || '').trim().toLocaleLowerCase('pt-BR'), previous = loanItem.value;
  const matches = item => {
    if (!term) return true;
    const itemProduct = product(item.product_id);
    return [itemProduct?.name, itemProduct?.brand, itemProduct?.model, item.asset_tag, item.serial_number].filter(Boolean).join(' ').toLocaleLowerCase('pt-BR').includes(term);
  };
  const loanableItems = state.serialItems.filter(item => item.status === 'disponivel' && isLoanEquipment(item) && matches(item));
  loanItem.innerHTML = loanableItems.map(item => {
    const itemProduct = product(item.product_id);
    return `<option value="${item.id}">${esc(itemProduct?.name || 'Item')} · Patrimônio: ${esc(item.asset_tag || 'não informado')}</option>`;
  }).join('');
  if (loanableItems.some(item => item.id === previous)) loanItem.value = previous;
  updateLoanItemDetails();
}

function updateLoanItemDetails() {
  const item = state.serialItems.find(entry => entry.id === $('#loan-item')?.value), itemProduct = item && product(item.product_id);
  const details = $('#loan-item-details');
  if (!details) return;
  if (!item) {
    details.innerHTML = `<span>${$('#loan-item-search')?.value.trim() ? 'Nenhum equipamento encontrado para essa busca.' : 'Nenhum equipamento patrimonial disponível.'}</span>`;
    return;
  }
  const place = state.locations.find(entry => entry.id === item.current_location_id)?.name || '—';
  const model = [itemProduct?.brand, itemProduct?.model].filter(Boolean).join(' · ');
  details.innerHTML = `<b>${esc(itemProduct?.name || 'Equipamento')}</b>${model ? `<span>${esc(model)}</span>` : ''}<span>Patrimônio: ${esc(item.asset_tag || 'Não informado')} · Serial: ${esc(item.serial_number || '—')}</span><span>Onde está: ${esc(place)}</span>`;
}

function setLoanDueButton(hours) {
  document.querySelectorAll('[data-loan-due-hours]').forEach(button => button.classList.toggle('active', hours !== null && Number(button.dataset.loanDueHours) === hours));
}

function localDateTimeInputValue(value = new Date()) {
  const parsed = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(parsed.getTime())) return '';
  const target = new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60000);
  return target.toISOString().slice(0, 16);
}

function openLoanReturn(id) {
  const loan = state.toolLoans.find(item => item.id === id), serialItem = loan && state.serialItems.find(item => item.id === loan.serial_item_id), itemProduct = serialItem && product(serialItem.product_id);
  if (!loan) return;
  $('#return-loan-form').reset();
  $('#return-loan-id').value = loan.id;
  $('#return-loan-item').innerHTML = `<b>${esc(itemProduct?.name || 'Ferramenta')}</b><span>Responsável: ${esc(loan.collaborator_name || '—')} · Serial: ${esc(serialItem?.serial_number || '—')}</span>`;
  $('#return-loan-dialog').showModal();
}

function installationTimestamp(selector) {
  const value = new Date($(selector).value);
  return Number.isFinite(value.getTime()) && value <= new Date() ? value.toISOString() : null;
}

function openClientLoanReturn(id) {
  const loan = state.clientLoans.find(item => item.id === id), serialItem = loan && state.serialItems.find(item => item.id === loan.serial_item_id), itemProduct = serialItem && product(serialItem.product_id);
  if (!loan) return;
  $('#return-client-loan-form').reset();
  $('#return-client-loan-id').value = loan.id;
  const condition = $('#return-client-condition'), lab = $('#return-client-lab');
  lab.innerHTML = '<option value="">Selecione a oficina</option>' + state.locations.filter(l => l.active && l.location_type === 'laboratorio').map(l => `<option value="${esc(l.id)}">${esc(l.name)}</option>`).join('');
  condition.onchange = () => {
    const workshop = !!loan.serial_item_id && ['analise','defeito'].includes(condition.value);
    lab.parentElement.hidden = !workshop;
    lab.parentElement.style.display = workshop ? '' : 'none';
    lab.disabled = !workshop;
    lab.required = workshop;
    $('#return-client-impact').textContent = !loan.serial_item_id ? 'Sem vínculo interno: não altera estoque.' :
      workshop ? 'O saldo só aumenta após aprovação na oficina.' : condition.value === 'bom' ? 'A unidade volta ao estoque central.' : '';
  };
  condition.onchange();
  $('#return-client-loan-item').innerHTML = `<b>${esc(itemProduct?.name || loan.equipment_name_original || 'Equipamento')}</b><span>${esc(loanIdentification(serialItem?.asset_tag || loan.asset_tag_original, loan.topsapp_code, loan.customer_name))}</span><span>MAC: ${esc(serialItem?.mac_address || loan.mac_original || '—')} · Serial: ${esc(serialItem?.serial_number || loan.serial_original || '—')}</span>`;
  $('#return-client-loan-dialog').showModal();
}

function printLoanTerm(id) {
  const loan = state.toolLoans.find(item => item.id === id);
  const serialItem = loan && state.serialItems.find(item => item.id === loan.serial_item_id);
  const itemProduct = serialItem && product(serialItem.product_id);
  if (!loan) return;
  const responsible = loan.collaborator_name || state.collaborators.find(item => item.id === loan.collaborator_id)?.name || 'Não informado';
  const shortDate = value => value ? new Date(value).toLocaleDateString('pt-BR') : 'Sem prazo definido';
  const due = loan.loan_type === 'temporario' ? shortDate(loan.due_at) : 'Sem prazo definido';
  const assetId = serialItem?.asset_tag || serialItem?.serial_number || serialItem?.mac_address || itemProduct?.code || '—';
  const itemValue = Number(itemProduct?.average_cost || 0) > 0 ? currency(itemProduct.average_cost) : '—';
  const termWindow = window.open('', '_blank', 'width=900,height=1000');
  if (!termWindow) return alert('Não foi possível abrir o termo. Verifique se o navegador bloqueou a nova janela.');
  termWindow.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8" /><title>Termo de Empréstimo - Digitus Net</title><style>@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;background:#eef2f5;color:#111;font-family:Arial,sans-serif}.sheet{width:210mm;min-height:297mm;margin:12px auto;padding:16mm 15mm 14mm;background:#fff;box-shadow:0 3px 16px #0002}.letterhead{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;padding-bottom:11mm}.brand{display:flex;align-items:center;gap:8px}.brand img{width:43px;height:43px;object-fit:contain}.brand-name{font-size:31px;font-weight:800;line-height:.78;letter-spacing:-2px;color:#d87733}.brand-name b{color:#29668a;font-size:19px;letter-spacing:-1px}.brand-name small{display:block;margin:7px 0 0 4px;color:#6b7882;font-size:10px;font-weight:400;letter-spacing:1px}.contact{padding-right:10px;border-right:3px solid #d87733;color:#486586;text-align:right;font-size:10.5px;line-height:1.35}.contact strong{font-size:13px}.title{margin:11mm 0 15mm;text-align:center;font-size:22px}.intro{margin:0;font-size:12.3px;line-height:1.55;text-align:justify}.intro b{font-weight:700}.loan-meta{margin:5mm 0 5mm;font-size:10.5px;line-height:1.5}.loan-meta b{color:#152f4c}.assets{width:100%;margin-top:6mm;border-collapse:collapse;font-size:11px}.assets th,.assets td{border:1px solid #111;padding:7px 8px}.assets .table-title{padding:4px;background:#ffd7b7;text-align:center;font-size:14px}.assets th{background:#ffd7b7;font-size:12px}.assets th:first-child,.assets td:first-child{width:18%;text-align:center}.assets th:last-child,.assets td:last-child{width:18%;text-align:center}.assets td{height:27px}.date-line{margin:13mm 0 22mm;font-size:13px}.signatures{display:grid;grid-template-columns:1fr;gap:20mm;max-width:115mm;margin:0 auto}.signature{padding-top:3px;border-top:1px solid #111;text-align:left;font-size:12px}.signature span{display:block;margin-top:5px}.signature small{display:block;margin-top:5px;font-size:10px}.footer{margin-top:29mm;border-bottom:5px solid #6d91bd;color:#476e9d;font-size:13px;font-weight:700;text-align:right}.print{display:block;margin:18px auto;padding:9px 15px;border:0;border-radius:4px;background:#29668a;color:#fff;font-weight:700;cursor:pointer}@media print{body{background:#fff}.sheet{margin:0;box-shadow:none}.print{display:none}}</style></head><body><main class="sheet"><header class="letterhead"><div class="brand"><img src="/digitus-logo.png" alt="Digitus Net" /><div class="brand-name">digitus<b>net</b><small>telecom</small></div></div><div class="contact">Rua Cônego Serrão, 19 - Sala 201 - 2º andar<br />CEP: 58735-000 - Teixeira - Paraíba<br /><strong>(83) 3472-2517 / 0800 083 2517</strong><br />contato@digitusnet.com.br</div></header><h1 class="title">Termo de Empréstimo</h1><p class="intro">Ao assinar este documento declaro que recebi o bem descrito abaixo e assumo inteira responsabilidade pela sua guarda, conservação e devolução ao almoxarifado nas condições em que foi entregue. Em caso de perda, avaria, adulteração ou não devolução, comprometo-me a comunicar imediatamente a Digitus Net para que seja feita a devida avaliação.</p><p class="loan-meta"><b>Responsável:</b> ${esc(responsible)} &nbsp; | &nbsp; <b>Tipo:</b> ${esc(loanTypeName(loan.loan_type))}<br /><b>Data da retirada:</b> ${shortDate(loan.issued_at)} &nbsp; | &nbsp; <b>Devolução prevista:</b> ${esc(due)}${loan.note ? `<br /><b>Observação:</b> ${esc(loan.note)}` : ''}</p><table class="assets"><thead><tr><th class="table-title" colspan="3">BENS EMPRESTADOS</th></tr><tr><th>PIB</th><th>DESCRIÇÃO</th><th>VALOR</th></tr></thead><tbody><tr><td>${esc(assetId)}</td><td>${esc(itemProduct?.name || 'Item emprestado')}</td><td>${esc(itemValue)}</td></tr><tr><td></td><td></td><td></td></tr></tbody></table><p class="date-line">Teixeira-PB, ${new Date().toLocaleDateString('pt-BR')}.</p><section class="signatures"><div class="signature"><span>RESPONSÁVEL: ${esc(responsible)}</span><small>Documento/CPF: __________________________________________</small></div><div class="signature"><span>ALMOXARIFE</span><small>Digitus Net Telecom</small></div></section><footer class="footer">www.digitusnet.com.br</footer><button class="print" onclick="window.print()">Imprimir termo</button></main></body></html>`);
  termWindow.document.close();
  termWindow.focus();
}

const activeInventory = () => state.inventorySessions.find(item => item.status === 'aberto');
const inventoryDifference = item => item.counted_stock === null || item.counted_stock === undefined ? null : Number(item.counted_stock) - Number(item.expected_stock);

function updateInventoryMetrics() {
  const active = activeInventory();
  if (!active) return;
  const rows = state.inventoryCounts.filter(item => item.inventory_id === active.id);
  const inputs = [...document.querySelectorAll('[data-inventory-count]')];
  const values = new Map(inputs.filter(input => input.value !== '').map(input => [input.dataset.inventoryCount, Number(input.value)]));
  const counted = rows.filter(item => values.has(item.product_id) || item.counted_stock !== null && item.counted_stock !== undefined).length;
  const differences = rows.filter(item => {
    const value = values.has(item.product_id) ? values.get(item.product_id) : item.counted_stock;
    return value !== null && value !== undefined && Number(value) !== Number(item.expected_stock);
  }).length;
  $('#inventory-counted-total').textContent = `${counted} / ${rows.length}`;
  $('#inventory-difference-total').textContent = differences;
}

function renderInventory() {
  const table = $('#inventory-counts-table');
  if (!table) return;
  if (table._draftDirty) return;
  table.oninput = () => { table._draftDirty = true; table._draftRevision = (table._draftRevision || 0) + 1; };

  const categorySelect = $('#inventory-category');
  const selectedCategory = categorySelect.value;
  const categories = [...new Set(state.products.map(item => item.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  categorySelect.innerHTML = '<option value="">Todo o almoxarifado</option>' + categories.map(category => `<option value="${esc(category)}">${esc(category)}</option>`).join('');
  categorySelect.value = categories.includes(selectedCategory) ? selectedCategory : '';

  const session = activeInventory();
  table._draftSession = session?.id;
  $('#inventory-empty').hidden = Boolean(session);
  $('#inventory-session').hidden = !session;
  $('#start-inventory').disabled = Boolean(session);

  if (session) {
    const counts = state.inventoryCounts.filter(item => item.inventory_id === session.id).sort((a, b) => a.product_name.localeCompare(b.product_name, 'pt-BR'));
    $('#inventory-title').textContent = session.title;
    $('#inventory-subtitle').textContent = `${session.category ? `Categoria: ${session.category} · ` : 'Todo o almoxarifado · '}iniciado em ${date(session.started_at)}`;
    table.innerHTML = counts.map(item => {
      const difference = inventoryDifference(item);
      const differenceText = difference === null ? '—' : `${difference > 0 ? '+' : ''}${quantity(difference)} ${unitName(item.unit_of_measure)}`;
      const differenceClass = difference === null || difference === 0 ? '' : difference > 0 ? 'positive' : 'negative';
      return `<tr><td><b>${esc(item.product_name)}</b><small>${esc(item.product_code)}</small></td><td>${quantity(item.expected_stock)} ${unitName(item.unit_of_measure)}</td><td><input class="inventory-count-input" data-inventory-count="${item.product_id}" type="number" min="0" step="0.001" value="${item.counted_stock ?? ''}" aria-label="Quantidade física de ${esc(item.product_name)}" /></td><td class="inventory-difference ${differenceClass}" data-inventory-difference="${item.product_id}">${differenceText}</td><td><input class="inventory-count-note" data-inventory-note="${item.product_id}" value="${esc(item.note || '')}" placeholder="Opcional" aria-label="Observação de ${esc(item.product_name)}" /></td></tr>`;
    }).join('') || '<tr><td colspan="5" class="empty">Nenhum item nesta conferência.</td></tr>';
    document.querySelectorAll('[data-inventory-count]').forEach(input => input.oninput = () => {
      const line = state.inventoryCounts.find(item => item.product_id === input.dataset.inventoryCount && item.inventory_id === session.id);
      const difference = line && input.value !== '' ? Number(input.value) - Number(line.expected_stock) : null;
      const target = document.querySelector(`[data-inventory-difference="${input.dataset.inventoryCount}"]`);
      if (target) {
        target.textContent = difference === null ? '—' : `${difference > 0 ? '+' : ''}${quantity(difference)} ${unitName(line.unit_of_measure)}`;
        target.className = `inventory-difference ${difference === null || difference === 0 ? '' : difference > 0 ? 'positive' : 'negative'}`;
      }
      updateInventoryMetrics();
    });
    updateInventoryMetrics();
  }

  const history = state.inventorySessions.filter(item => item.status === 'finalizado').slice(0, 8);
  const canEditInventory = currentUser?.role === 'admin';
  $('#inventory-history-table').innerHTML = history.map(item => `<tr><td data-label="Conferência"><b>${esc(item.title)}</b><small>${esc(item.final_note || 'Sem observação')}</small></td><td data-label="Filtro">${esc(item.category || 'Todo o almoxarifado')}</td><td data-label="Início">${date(item.started_at)}</td><td data-label="Finalização">${item.closed_at ? date(item.closed_at) : '—'}</td><td data-label="Status"><span class="badge ok">Finalizado</span></td><td data-label="Ações"><div class="inventory-history-actions"><button class="secondary-button" data-inventory-view="${item.id}" type="button" title="Ver checagem"><span aria-hidden="true">◉</span><b>Ver checagem</b></button>${canEditInventory ? `<button class="text-button" data-inventory-edit="${item.id}" type="button" title="Editar conferência"><span aria-hidden="true">✎</span><b>Editar</b></button>` : ''}</div></td></tr>`).join('') || '<tr><td colspan="6" class="empty">Nenhuma conferência finalizada ainda.</td></tr>';
  document.querySelectorAll('[data-inventory-view]').forEach(button => button.onclick = () => openInventoryDetails(button.dataset.inventoryView));
  document.querySelectorAll('[data-inventory-edit]').forEach(button => button.onclick = () => openInventoryEdit(button.dataset.inventoryEdit));
}

const inventoryUserName = id => state.users.find(user => user.id === id)?.name || (id === currentUser?.id ? currentUser.name : '') || 'Não informado';
const inventorySessionCounts = id => state.inventoryCounts.filter(item => item.inventory_id === id);
const inventoryItemUnits = item => state.serialItems.filter(unit => unit.product_id === item.product_id);
const inventoryItemIdentifiers = item => inventoryItemUnits(item).flatMap(unit => [unit.mac_address, unit.serial_number].filter(Boolean));
const inventorySituation = item => {
  const difference = inventoryDifference(item);
  if (difference === null) return { key:'different', label:'Não contado' };
  if (difference === 0) return { key:'correct', label:'Correto' };
  return difference < 0 ? { key:'missing', label:'Faltando' } : { key:'excess', label:'Excedente' };
};

function renderInventoryDetailsItems() {
  const session = state.inventorySessions.find(item => item.id === inventoryDetailsSessionId);
  if (!session) return;
  const search = $('#inventory-details-search').value.trim().toLocaleLowerCase('pt-BR');
  const items = inventorySessionCounts(session.id).filter(item => {
    const situation = inventorySituation(item);
    const identifiers = inventoryItemIdentifiers(item);
    const matchesSearch = !search || [item.product_name, item.product_code, ...identifiers].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(search));
    const matchesFilter = inventoryDetailsFilter === 'all' || inventoryDetailsFilter === 'different' && situation.key !== 'correct' || situation.key === inventoryDetailsFilter;
    return matchesSearch && matchesFilter;
  });
  $('#inventory-details-items').innerHTML = items.map(item => {
    const difference = inventoryDifference(item);
    const situation = inventorySituation(item);
    const units = inventoryItemUnits(item).filter(unit => unit.mac_address || unit.serial_number);
    const identifiers = units.length ? units.map(unit => `<div class="inventory-identifier-pair">${unit.mac_address ? `<span><b>MAC</b>${esc(unit.mac_address)}</span>` : ''}${unit.serial_number ? `<span><b>Serial</b>${esc(unit.serial_number)}</span>` : ''}</div>`).join('') : '<span class="inventory-no-identifier">—</span>';
    const expected = `${quantity(item.expected_stock)} ${unitName(item.unit_of_measure)}`;
    const counted = item.counted_stock === null || item.counted_stock === undefined ? '—' : `${quantity(item.counted_stock)} ${unitName(item.unit_of_measure)}`;
    const differenceText = difference === null ? '—' : `${difference > 0 ? '+' : ''}${quantity(difference)}`;
    return `<tr class="inventory-result-${situation.key}"><td data-label="Equipamento"><b>${esc(item.product_name)}</b><small>Código: ${esc(item.product_code)}</small></td><td data-label="Identificação" class="inventory-identifiers">${identifiers}</td><td data-label="Resultado"><div class="inventory-result-summary"><span><small>No sistema</small><b>${expected}</b></span><span><small>Contado</small><b>${counted}</b></span><span><small>Diferença</small><b>${differenceText}</b></span><span class="inventory-result-badge ${situation.key}">${esc(situation.label)}</span></div></td></tr>`;
  }).join('') || '<tr><td colspan="3" class="empty">Nenhum item corresponde à pesquisa ou ao filtro.</td></tr>';
}

function openInventoryDetails(id) {
  const session = state.inventorySessions.find(item => item.id === id && item.status === 'finalizado');
  if (!session) return alert('Conferência finalizada não encontrada.');
  inventoryDetailsSessionId = id;
  inventoryDetailsFilter = 'all';
  $('#inventory-details-search').value = '';
  document.querySelectorAll('[data-inventory-filter]').forEach(button => button.classList.toggle('active', button.dataset.inventoryFilter === 'all'));
  const counts = inventorySessionCounts(id);
  const correct = counts.filter(item => inventoryDifference(item) === 0).length;
  const missing = counts.filter(item => inventoryDifference(item) < 0).length;
  const excess = counts.filter(item => inventoryDifference(item) > 0).length;
  $('#inventory-details-title').textContent = session.title;
  $('#inventory-details-summary').innerHTML = `<section class="inventory-details-meta"><div><span>Filtro utilizado</span><b>${esc(session.category || 'Todo o almoxarifado')}</b></div><div><span>Iniciado por</span><b>${esc(inventoryUserName(session.started_by))}</b></div><div><span>Início</span><b>${date(session.started_at)}</b></div><div><span>Finalizado por</span><b>${esc(inventoryUserName(session.closed_by))}</b></div><div><span>Finalização</span><b>${session.closed_at ? date(session.closed_at) : '—'}</b></div><div><span>Status</span><b>Finalizado</b></div>${session.edited_at ? `<div><span>Última edição</span><b>${date(session.edited_at)} · ${esc(inventoryUserName(session.edited_by))}</b></div>` : ''}</section><section class="inventory-details-metrics"><article><span>Itens conferidos</span><strong>${counts.length}</strong></article><article class="correct"><span>Corretos</span><strong>${correct}</strong></article><article class="different"><span>Divergências</span><strong>${missing + excess}</strong></article><article class="missing"><span>Faltando</span><strong>${missing}</strong></article><article class="excess"><span>Excedentes</span><strong>${excess}</strong></article></section>${session.final_note ? `<p class="inventory-detail-note"><b>Observação final:</b> ${esc(session.final_note)}</p>` : ''}`;
  $('#inventory-details-edit').hidden = currentUser?.role !== 'admin';
  renderInventoryDetailsItems();
  $('#inventory-details-dialog').showModal();
}

function openInventoryEdit(id) {
  if (currentUser?.role !== 'admin') return alert('Apenas administradores podem editar conferências finalizadas.');
  const session = state.inventorySessions.find(item => item.id === id && item.status === 'finalizado');
  if (!session) return alert('Conferência finalizada não encontrada.');
  $('#inventory-edit-id').value = id;
  $('#inventory-edit-title').textContent = session.title;
  $('#inventory-edit-name').value = session.title;
  $('#inventory-edit-category').value = session.category || '';
  $('#inventory-edit-note').value = session.final_note || '';
  $('#inventory-edit-items').innerHTML = inventorySessionCounts(id).map(item => `<tr><td><b>${esc(item.product_name)}</b><small>${esc(item.product_code)}</small></td><td>${quantity(item.expected_stock)} ${unitName(item.unit_of_measure)}</td><td><input data-inventory-edit-count="${item.product_id}" type="number" min="0" step="0.001" required value="${item.counted_stock ?? ''}" aria-label="Quantidade contada de ${esc(item.product_name)}" /></td><td><input data-inventory-edit-note="${item.product_id}" value="${esc(item.note || '')}" placeholder="Opcional" aria-label="Observação de ${esc(item.product_name)}" /></td></tr>`).join('');
  $('#inventory-details-dialog').close();
  $('#inventory-edit-dialog').showModal();
}

async function saveFinalizedInventoryEdit() {
  const payload = pendingInventoryEdit;
  if (!payload) return;
  try {
    $('#inventory-edit-save').disabled = true;
    const { error } = await supabase.rpc('edit_finalized_inventory', payload);
    if (error) throw error;
    pendingInventoryEdit = null;
    $('#inventory-edit-confirm-dialog').close();
    $('#inventory-edit-dialog').close();
    await load();
    alert('Conferência atualizada. Nenhum saldo de estoque foi alterado.');
    openInventoryDetails(payload.p_inventory_id);
  } catch (error) { alert(error.message); }
  finally { $('#inventory-edit-save').disabled = false; }
}

async function saveInventoryCounts(silent = false) {
  const session = activeInventory();
  if (!session) throw new Error('Não há conferência em aberto.');
  const draftTable = $('#inventory-counts-table');
  const draftRevision = draftTable._draftRevision;
  if (draftTable._draftDirty && draftTable._draftSession !== session.id) throw new Error('A conferência aberta mudou. Seu rascunho foi preservado; reabra a conferência correta antes de salvar.');
  const counts = [...document.querySelectorAll('[data-inventory-count]')].filter(input => input.value !== '').map(input => ({
    product_id: input.dataset.inventoryCount,
    counted_stock: Number(input.value),
    note: document.querySelector(`[data-inventory-note="${input.dataset.inventoryCount}"]`)?.value.trim() || null
  }));
  if (!counts.length) throw new Error('Informe pelo menos uma quantidade física antes de salvar.');
  const { error } = await supabase.rpc('save_inventory_counts', { p_inventory_id: session.id, p_counts: counts });
  if (error) throw error;
  if (draftTable._draftRevision === draftRevision) draftTable._draftDirty = false;
  await load();
  if (!silent) alert('Contagens salvas. Você pode continuar a conferência depois.');
}

async function finishInventory() {
  try {
    await saveInventoryCounts(true);
    const session = activeInventory();
    const counts = state.inventoryCounts.filter(item => item.inventory_id === session?.id);
    if (counts.some(item => item.counted_stock === null || item.counted_stock === undefined)) throw new Error('Informe a quantidade física de todos os itens antes de finalizar.');
    const differences = counts.map(inventoryDifference);
    const divergenceCount = differences.filter(value => value !== 0).length;
    const correctCount = counts.length - divergenceCount;
    const unitsToAdd = differences.reduce((total, value) => total + Math.max(value, 0), 0);
    const unitsToRemove = differences.reduce((total, value) => total + Math.max(-value, 0), 0);
    const hasDifferences = divergenceCount > 0;
    if (!hasDifferences && (unitsToAdd !== 0 || unitsToRemove !== 0)) throw new Error('Falha de consistência na prévia. Nenhum estoque foi alterado.');
    const note = $('#inventory-final-note').value.trim();
    if (hasDifferences && !note) throw new Error('Informe uma justificativa para os ajustes encontrados.');
    const preview = `Prévia da finalização:\n\n${correctCount} item(ns) correto(s)\n${divergenceCount} divergência(s)\n+${quantity(unitsToAdd)} unidade(s) a adicionar\n-${quantity(unitsToRemove)} unidade(s) a retirar\n\nFinalizar a conferência?`;
    if (!(await askConfirm(preview))) return;
    const { error } = await supabase.rpc('finish_inventory', { p_inventory_id: session.id, p_final_note: note || null });
    if (error) throw error;
    $('#inventory-final-note').value = '';
    await load();
    alert('Conferência finalizada e estoque ajustado com sucesso.');
  } catch (error) {
    alert(error.message);
  }
}

function renderUsers() {
  const table = $('#users-table');
  if (!table) return;
  const note = $('#users-load-note');
  note.hidden = !state.usersLoadNote;
  note.textContent = state.usersLoadNote;
  table.innerHTML = state.users.filter(user => user.active !== false).map(user => `<tr><td><b>${esc(user.name || 'Sem nome')}</b></td><td>${esc(user.email)}</td><td><span class="badge ok">${roleName(user.role)}</span></td><td>${user.active ? '<span class="badge ok">Ativo</span>' : '<span class="badge out">Desativado</span>'}</td><td>${user.id === currentUser?.id ? '—' : `<button class="danger-button" data-delete-user="${user.id}">Remover</button>`}</td></tr>`).join('') || '<tr><td colspan="5" class="empty">Nenhum usuário cadastrado.</td></tr>';
  document.querySelectorAll('[data-delete-user]').forEach(button => button.onclick = () => deleteUser(button.dataset.deleteUser));
}

async function loadUsers() {
  if (currentUser?.role !== 'admin') return;
  const data = await invokeAdminFunction('admin-users', 'GET');
  state.users = Array.isArray(data) ? data : (data.users || []);
  state.usersLoadNote = '';
}

async function load() {
  if (loadInFlight) {
    reloadRequested = true;
    return loadInFlight;
  }
  loadInFlight = (async () => {
    do {
      reloadRequested = false;
      coreReadPromise = loadSnapshot();
      await coreReadPromise;
      await prepareActiveView();
    } while (reloadRequested);
  })();
  try { await loadInFlight; } finally { loadInFlight = null; }
}

async function loadSnapshot() {
  lazyReads.invalidate();
  clientLoanAbortController?.abort();
  clientLoanLoadSequence++;
  clientLoanLocations = [];
  clientLoanAvailableTotal = null;
  ['clientLoans','reminders','materialRequests','technicianPendencies'].forEach(module => { state.loadStatus[module] = 'loading'; });
  renderDashboardOperations();
  renderClientLoans();
  const [products, movements, collaborators, vehicles, locations, suppliers, serialItems, serialMovements, toolLoans, clientLoans, receipts, receiptItems, inventorySessions, inventoryCounts, reminders, materialRequests, technicianPendencies, technicianPendingEvents, technicianPendingItems, vehicleKits, vehicleKitRequirements, vehicleKitItems, vehicleKitEvents] = await Promise.all([
    supabase.from('products').select('*').order('name'),
    supabase.from('movements').select('id', { count:'exact', head:true }).eq('movement_type', 'saida').or('field_usage.eq.false,field_usage.is.null'),
    supabase.from('collaborators').select('*').order('name'),
    supabase.from('vehicles').select('*').order('name'),
    supabase.from('stock_locations').select('*').order('name'),
    supabase.from('suppliers').select('*').order('name'),
    Promise.resolve({ data:[], error:null }),
    Promise.resolve({ data:[], error:null }),
    selectAllPages('tool_loans', [{ column:'issued_at' }, { column:'id' }]),
    Promise.resolve({ data:[], error:null }),
    Promise.resolve({ data:[], error:null }),
    selectAllPages('receipt_items', [{ column:'created_at' }, { column:'id' }], '*', query => query.not('expiry_date', 'is', null)),
    Promise.resolve({ data:[], error:null }),
    Promise.resolve({ data:[], error:null }),
    selectAllPages('dashboard_reminders', [{ column:'due_date', ascending:true }, { column:'id', ascending:true }]),
    selectAllPages('material_requests', [{ column:'created_at' }, { column:'id' }]),
    selectAllPages('technician_pendencies', [{ column:'withdrawn_at' }, { column:'id' }]),
    Promise.resolve({ data:[], error:null }),
    Promise.resolve({ data:[], error:null }),
    Promise.resolve({ data:[], error:null }),
    Promise.resolve({ data:[], error:null }),
    Promise.resolve({ data:[], error:null }),
    Promise.resolve({ data:[], error:null })
  ]);
  if (products.error || movements.error || collaborators.error || vehicles.error || locations.error || suppliers.error || serialItems.error || serialMovements.error || toolLoans.error || receipts.error || receiptItems.error || inventorySessions.error || inventoryCounts.error) throw products.error || movements.error || collaborators.error || vehicles.error || locations.error || suppliers.error || serialItems.error || serialMovements.error || toolLoans.error || receipts.error || receiptItems.error || inventorySessions.error || inventoryCounts.error;
  state.products = products.data.map(item => ({ ...item, minimum: item.minimum_stock }));
  state.movements = [];
  state.dashboardExitCount = movements.count;
  state.collaborators = collaborators.data;
  state.vehicles = vehicles.data;
  state.locations = locations.data;
  state.suppliers = suppliers.data;
  state.serialItems = serialItems.data;
  state.serialMovements = serialMovements.data;
  state.toolLoans = toolLoans.data;
  state.clientLoans = [];
  state.clientLoansLoadError = '';
  state.loadStatus.clientLoans = 'idle';
  state.receipts = receipts.data;
  state.receiptItems = receiptItems.data;
  state.inventorySessions = inventorySessions.data;
  state.inventoryCounts = inventoryCounts.data;
  if (reminders.error) setModuleLoadError('reminders', 'Lembretes', reminders.error);
  else { state.reminders = reminders.data; setModuleLoadSuccess('reminders'); }
  if (materialRequests.error) setModuleLoadError('materialRequests', 'Solicitações', materialRequests.error);
  else { state.materialRequests = materialRequests.data; setModuleLoadSuccess('materialRequests'); }
  const pendenciesError = technicianPendencies.error || technicianPendingEvents.error || technicianPendingItems.error;
  if (pendenciesError) {
    setModuleLoadError('technicianPendencies', 'Pendências dos técnicos', pendenciesError);
    state.technicianPendenciesLoadError = pendenciesError.message;
  } else {
    state.technicianPendencies = technicianPendencies.data;
    state.technicianPendingEvents = technicianPendingEvents.data;
    state.technicianPendingItems = technicianPendingItems.data;
    state.technicianPendenciesLoadError = '';
    setModuleLoadSuccess('technicianPendencies');
  }
  const kitsError=vehicleKits.error||vehicleKitRequirements.error||vehicleKitItems.error||vehicleKitEvents.error;
  if(kitsError){state.vehicleKitsLoadError=kitsError.message;console.error('[Kits dos Veículos] Falha ao carregar.',kitsError);}else{state.vehicleKits=vehicleKits.data;state.vehicleKitRequirements=vehicleKitRequirements.data;state.vehicleKitItems=vehicleKitItems.data;state.vehicleKitEvents=vehicleKitEvents.data;state.vehicleKitsLoadError='';}
  coreLoadedAt = Date.now();
  render();
}

async function toggleCollaborator(id) {
  const collaborator = state.collaborators.find(item => item.id === id);
  if (!collaborator) return;
  const action = collaborator.active ? 'desativar' : 'reativar';
  if (!(await askConfirm(`${action[0].toUpperCase() + action.slice(1)} ${collaborator.name}? O histórico será preservado.`))) return;
  const { error } = await supabase.from('collaborators').update({ active: !collaborator.active, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return alert(error.message);
  await load();
}

async function toggleVehicle(id) {
  const vehicle = state.vehicles.find(item => item.id === id);
  if (!vehicle) return;
  const action = vehicle.active ? 'desativar' : 'reativar';
  if (!(await askConfirm(`${action[0].toUpperCase() + action.slice(1)} ${vehicle.name}? O histórico será preservado.`))) return;
  const { error } = await supabase.from('vehicles').update({ active: !vehicle.active, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return alert(error.message);
  await load();
}

async function deleteCollaborator(id) {
  const collaborator = state.collaborators.find(item => item.id === id);
  if (!collaborator || !(await askConfirm(`Remover definitivamente ${collaborator.name}? Os registros anteriores serão preservados, mas o cadastro não poderá ser recuperado.`))) return;
  const { error } = await supabase.rpc('delete_collaborator', { p_collaborator_id: id });
  if (error) return alert(error.message);
  await load();
}

async function deleteVehicle(id) {
  const vehicle = state.vehicles.find(item => item.id === id);
  if (!vehicle || !(await askConfirm(`Remover definitivamente o veículo ${vehicle.name}? Os registros anteriores serão preservados, mas o cadastro não poderá ser recuperado.`))) return;
  const { error } = await supabase.rpc('delete_vehicle', { p_vehicle_id: id });
  if (error) return alert(error.message);
  await load();
}

async function toggleSupplier(id) {
  const supplier = state.suppliers.find(item => item.id === id);
  if (!supplier) return;
  const action = supplier.active ? 'desativar' : 'reativar';
  if (!(await askConfirm(`${action[0].toUpperCase() + action.slice(1)} ${supplier.name}? Os recebimentos anteriores serão preservados.`))) return;
  const { error } = await supabase.from('suppliers').update({ active: !supplier.active, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return alert(error.message);
  await load();
}

async function deleteSupplier(id) {
  const supplier = state.suppliers.find(item => item.id === id);
  if (!supplier || !(await askConfirm(`Remover definitivamente ${supplier.name}? Os recebimentos anteriores continuarão mostrando o nome do fornecedor.`))) return;
  const { error } = await supabase.from('suppliers').delete().eq('id', id);
  if (error) return alert(error.message);
  await load();
}

async function toggleLocation(id) {
  const location = state.locations.find(item => item.id === id);
  if (!location) return;
  const action = location.active ? 'desativar' : 'reativar';
  if (!(await askConfirm(`${action[0].toUpperCase() + action.slice(1)} ${location.name}? O histórico será preservado.`))) return;
  const { error } = await supabase.from('stock_locations').update({ active: !location.active, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return alert(error.message);
  await load();
}

async function deleteProduct(id) {
  const item = product(id);
  if (!item || !(await askConfirm(`Remover o produto “${item.name}”? Se ele tiver histórico, será arquivado para preservar os registros.`))) return;
  try {
    const data = await invokeAdminFunction('admin-products', 'DELETE', { id });
    await load();
    alert(data.action === 'archived' ? 'Produto arquivado. O histórico foi preservado.' : 'Produto removido.');
  } catch (error) {
    alert(error.message);
  }
}

async function deleteMovement(id) {
  const item = state.movements.find(movement => movement.id === id);
  if (!item || !(await askConfirm(`Apagar esta movimentação? O estoque será ajustado automaticamente. Esta ação não pode ser desfeita.`))) return;
  try {
    const { error } = await supabase.rpc('delete_movement', { p_movement_id: id });
    if (error) throw error;
    await load();
  } catch (error) {
    alert(error.message);
  }
}

async function deleteUser(id) {
  const user = state.users.find(item => item.id === id);
  if (!user || !(await askConfirm(`Remover o acesso de ${user.email}? Esta ação não pode ser desfeita.`))) return;
  try {
    await invokeAdminFunction('admin-users', 'DELETE', { id });
    await loadUsers(); renderUsers();
  } catch (error) {
    alert(error.message);
  }
}

// A aba aberta fica guardada só nesta janela do navegador, para o F5 voltar ao mesmo lugar.
const LAST_VIEW_KEY = 'digitus-last-view', LAST_REGISTRY_KEY = 'digitus-last-registry';
const readLastPlace = key => { try { return sessionStorage.getItem(key) || ''; } catch (_) { return ''; } };
const saveLastPlace = (key, value) => { try { value ? sessionStorage.setItem(key, value) : sessionStorage.removeItem(key); } catch (_) { /* sem armazenamento: abre no Painel */ } };
let viewToRestore = readLastPlace(LAST_VIEW_KEY);
if (!document.getElementById(viewToRestore)?.classList.contains('view')) viewToRestore = '';

function view(id, options = {}) {
  const { rememberReturn = true, loadData = true } = options;
  if (['users', 'statement'].includes(id) && currentUser?.role !== 'admin') id = 'dashboard';
  const activeView = document.querySelector('.view.active')?.id;
  if (rememberReturn && id !== 'dashboard' && activeView !== id) {
    window.history.pushState({ digitusReturn: 'dashboard' }, '', window.location.href);
  }
  document.querySelectorAll('.view').forEach(element => element.classList.toggle('active', element.id === id));
  document.querySelectorAll('.nav-link').forEach(button => button.classList.toggle('active', button.dataset.view === id));
  document.querySelector('main').classList.toggle('dashboard-mode', id === 'dashboard');
  $('#page-title').textContent = ({ dashboard:'Visão geral', products:'Produtos', epis:'Controle de EPIs', movement:'Movimentações', receipts:'Recebimentos', serials:'Serial / MAC', laboratory:'Oficina', loans:'Empréstimos', 'client-loans':'Comodatos', inventory:'Conferência de estoque', registry:'Cadastros', users:'Usuários', statement:'Extrato financeiro' })[id];
  if (currentUser) saveLastPlace(LAST_VIEW_KEY, id);
  if (currentUser && loadData) return prepareActiveView();
}

document.querySelector('main').classList.add('dashboard-mode');
if (viewToRestore) view(viewToRestore, { rememberReturn: false, loadData: false });
window.addEventListener('popstate', () => view('dashboard', { rememberReturn: false }));

function showProducts(filter = 'all') {
  state.productFilter = filter;
  $('#product-search').value = '';
  $('#product-category-filter').value = '';
  $('#product-status-filter').value = filter === 'low' ? 'low' : '';
  view('products');
  renderProducts();
}

function showEpis(filter = 'all') {
  $('#epi-status-filter').value = filter === 'ca' ? 'ca' : filter === 'expired' ? 'expired' : '';
  view('epis');
  renderEpis();
}

function ensureEpiCategory(select) {
  if (![...select.options].some(option => option.value === 'EPI')) {
    const option = new Option('EPI', 'EPI');
    option.dataset.temporaryEpiOption = 'true';
    select.add(option);
  }
}

function removeTemporaryEpiCategory(select) {
  select.querySelector('option[data-temporary-epi-option="true"]')?.remove();
}

function setProductDialogEpiMode(prefix, epiMode) {
  const form = $(`#${prefix === 'new' ? 'product' : 'edit-product'}-form`);
  const title = $(`#${prefix === 'new' ? 'product' : 'edit-product'}-dialog-title`);
  const category = $(`#${prefix}-category`);
  const caFields = $(`#${prefix}-epi-ca-fields`);
  form.classList.toggle('epi-mode', epiMode);
  caFields.hidden = !epiMode;
  if (epiMode) {
    ensureEpiCategory(category);
    category.value = 'EPI';
    $(`#${prefix}-requires-ca`).value = 'true';
    $(`#${prefix}-unit`).value = 'unidade';
    $(`#${prefix}-tracking`).value = 'quantidade';
    $(`#${prefix}-ca-number`).required = true;
    $(`#${prefix}-ca-expiry`).required = true;
  } else {
    removeTemporaryEpiCategory(category);
    $(`#${prefix}-ca-number`).required = false;
    $(`#${prefix}-ca-expiry`).required = false;
  }
  if (title) title.textContent = epiMode ? (prefix === 'new' ? 'Cadastrar EPI' : 'Editar EPI') : (prefix === 'new' ? 'Cadastrar item' : 'Editar item');
  $(`#${prefix}-name-label`).textContent = epiMode ? 'Nome do EPI' : 'Nome do item';
  if (prefix === 'new') {
    $('#product-dialog-description').textContent = epiMode
      ? 'Informe apenas os dados necessários para identificar e controlar o EPI.'
      : 'Cadastre consumíveis, equipamentos, ferramentas ou patrimônios.';
  }
}

function openNewProductDialog(epiMode = false) {
  $('#product-form').reset();
  setProductImagePreview('new');
  setProductDialogEpiMode('new', epiMode);
  $('#product-dialog').showModal();
}

async function openEpiDelivery(id) {
  const item = product(id);
  if (!item || !isEpiProduct(item)) return;
  await view('movement'); window.proSetMovementMode?.('register');
  renderMovement();
  $('#movement-type').value = 'saida';
  $('#movement-holder-type').value = 'tecnico';
  $('#movement-product').value = item.id;
  updateMovementMode();
  $('#movement-person').focus();
}

function openProductEditor(id) {
  const item = product(id);
  if (!item) return;
  editingProductImagePath = item.image_path || null;
  $('#edit-product-form').reset();
  setProductDialogEpiMode('edit', isEpiProduct(item));
  $('#edit-product-id').value = item.id;
  $('#edit-name').value = item.name;
  $('#edit-code').value = item.code;
  setSelectValue('#edit-category', item.category);
  $('#edit-brand').value = item.brand || '';
  $('#edit-model').value = item.model || '';
  $('#edit-unit').value = item.unit_of_measure || 'unidade';
  $('#edit-tracking').value = item.tracking_mode || 'quantidade';
  $('#edit-description').value = item.description || '';
  $('#edit-requires-ca').value = item.requires_ca ? 'true' : 'false';
  $('#edit-ca-number').value = item.ca_number || '';
  $('#edit-ca-expiry').value = item.ca_expiry_date || '';
  $('#edit-stock').value = item.stock;
  $('#edit-minimum').value = item.minimum;
  $('#edit-average-cost').value = Number(item.average_cost || 0).toFixed(2);
  updateEditStockControl(item.tracking_mode || 'quantidade');
  $('#edit-remove-image').dataset.removed = 'false';
  setProductImagePreview('edit', editingProductImagePath, true);
  $('#edit-product-dialog').showModal();
}

function updateEditStockControl(trackingMode = $('#edit-tracking').value) {
  const serializado = trackingMode === 'serializado';
  $('#edit-stock-help').textContent = serializado
    ? 'Este saldo é o total físico do item, inclusive unidades que ainda não possuem Serial/MAC cadastrado. Ao registrar um MAC que já está neste total, desmarque a opção para não somar novamente.'
    : 'Use este campo para corrigir o saldo físico do item quando necessário.';
}

function setSelectValue(selector, value) {
  const select = $(selector);
  if (![...select.options].some(option => option.value === value)) select.add(new Option(value, value));
  select.value = value;
}

// Primeiro acesso: quem for cadastrado a partir desta data troca a senha provisória antes de usar o sistema.
const FIRST_PASSWORD_SINCE = Date.parse('2026-12-23T13:44:00Z');
const mustCreatePassword = user => Date.parse(user?.created_at) >= FIRST_PASSWORD_SINCE && !user?.user_metadata?.password_changed;

async function start(session) {
  if (mustCreatePassword(session.user)) {
    $('#reset-password-dialog h2').textContent = 'Crie sua senha';
    $('#reset-password-dialog p.muted').textContent = 'Este é o seu primeiro acesso. Troque a senha provisória por uma senha só sua.';
    openPasswordReset();
    return;
  }
  const { data: profile } = await supabase.from('profiles').select('full_name, role').eq('id', session.user.id).maybeSingle();
  currentUser = { id: session.user.id, email: session.user.email, name: profile?.full_name || '', role: profile?.role || 'tecnico' };
  const isAdmin = currentUser.role === 'admin';
  const canManage = ['admin', 'operador'].includes(currentUser.role);
  document.querySelectorAll('[data-admin-only]').forEach(element => { element.hidden = !isAdmin; });
  document.querySelectorAll('[data-manager-only]').forEach(element => { element.hidden = !canManage; });
  // As telas continuam acessíveis no computador compartilhado do almoxarifado.
  // As ações administrativas ainda obedecem às permissões dos botões e do banco.
  ['users', 'receipts', 'serials', 'laboratory', 'loans', 'client-loans', 'inventory', 'registry', 'epis'].forEach(id => { $("#" + id).hidden = false; });
  $('#users').hidden = !isAdmin;
  $('#statement').hidden = !isAdmin;
  $('#add-user').hidden = !isAdmin;
  document.querySelectorAll('[data-view="users"]').forEach(button => { button.hidden = !isAdmin; });
  document.querySelectorAll('[data-view="statement"]').forEach(button => { button.hidden = !isAdmin; });
  setRegistryFilter(document.querySelector('[data-registry-filter].active')?.dataset.registryFilter || 'collaborators');
  renderAccountMenu();
  if (viewToRestore) view(viewToRestore, { rememberReturn: false, loadData: false });
  viewToRestore = '';
  if (isAdmin) {
    renderDashboardStockValue([], true);
    void preloadDashboardStockValue();
  }
  try { await load(); } catch (error) { alert(error.message); }
}

document.querySelectorAll('.nav-link').forEach(button => button.onclick = () => button.dataset.view === 'products' ? showProducts() : button.dataset.view === 'epis' ? showEpis() : view(button.dataset.view));
document.querySelectorAll('[data-go]').forEach(button => button.onclick = () => button.dataset.go === 'products' ? showProducts() : button.dataset.go === 'epis' ? showEpis() : button.dataset.go === 'epis-expired' ? showEpis('expired') : view(button.dataset.go));
document.querySelectorAll('[data-registry-filter]').forEach(button => button.onclick = () => { setRegistryFilter(button.dataset.registryFilter); saveLastPlace(LAST_REGISTRY_KEY, button.dataset.registryFilter); });
setRegistryFilter(document.querySelector(`[data-registry-filter="${CSS.escape(readLastPlace(LAST_REGISTRY_KEY))}"]`)?.dataset.registryFilter || 'collaborators');
$('#add-product').onclick = () => openNewProductDialog(false);
$('#add-epi').onclick = () => openNewProductDialog(true);
$('#import-products').onclick = openProductImport;
$('#product-import-file').onchange = readProductSpreadsheet;
$('#confirm-product-import').onclick = confirmProductImport;
$('#serial-import-file').onchange = readSerialSpreadsheet;
$('#confirm-serial-import').onclick = confirmSerialImport;
$('#scan-product-code').onclick = () => openCodeScanner('products');
$('#scan-movement-code').onclick = () => openCodeScanner('movement');
$('#movement-batch-list').onclick = event => {
  const button = event.target.closest('[data-batch-remove]');
  if (!button) return;
  movementBatch = movementBatch.filter(item => item.id !== button.dataset.batchRemove);
  renderMovementBatch();
};
$('#movement-batch-clear').onclick = () => { movementBatch = []; renderMovementBatch(); };
$('#scanner-use-camera').onclick = startCameraCodeScanner;
$('#add-receipt').onclick = openReceiptDialog;
$('#import-xml').onclick = openXmlImportDialog;
const nfeBarcode = setupNfeBarcode({ client:supabase, openReceipt:openReceiptDialog });
$('#add-receipt-line').onclick = () => addReceiptLine();
$('#add-user').onclick = () => $('#user-dialog').showModal();
$('#import-serials').onclick = openSerialImport;
$('#add-serial').onclick = () => {
  if (!state.products.some(item => item.tracking_mode === 'serializado')) return alert('Cadastre ou edite um item e escolha o controle “Por serial / MAC” antes de registrar uma unidade.');
  $('#serial-dialog').showModal();
};
$('#add-loan').onclick = () => {
  if (!state.serialItems.some(item => item.status === 'disponivel' && isLoanEquipment(item))) return alert('Cadastre uma ferramenta ou equipamento patrimonial disponível antes de registrar um empréstimo.');
  $('#loan-form').reset();
  renderLoans();
  const now = new Date(), defaultDue = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  $('#loan-issued-at').value = localDateTimeInputValue(now);
  $('#loan-issued-at').readOnly = currentUser?.role !== 'admin';
  $('#loan-due').value = localDateTimeInputValue(defaultDue);
  setLoanDueButton(24);
  updateLoanItemDetails();
  $('#loan-dialog').showModal();
};
$('#add-client-loan').onclick = async () => {
  try { await ensureReadData(['serialItems']); } catch (error) { return alert('Não foi possível carregar os equipamentos. Tente novamente.'); }
  if (state.clientLoansLoadError) return alert('Não foi possível carregar os comodatos. Tente novamente.');
  $('#client-loan-form').reset();
  updateClientLoanNoUnit();
  setClientLoanError('');
  const issuedAt = $('#client-loan-issued-at');
  if (issuedAt) issuedAt.value = localDateTimeInputValue();
  renderClientLoans();
  renderClientLoanFormSummary();
  $('#client-loan-dialog').showModal();
  $('#client-loan-search')?.focus();
};
$('#import-client-loans').onclick = () => { if (CLIENT_LOAN_IMPORT_ENABLED) $('#client-loans-file').click(); };
$('#client-loans-file').onchange = async event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  try { await prepareClientLoanExcelImport(file); } catch (error) { alert(error.message); }
};
$('#start-inventory').onclick = () => {
  if (activeInventory()) return alert('Já existe uma conferência em aberto. Finalize-a antes de iniciar outra.');
  $('#inventory-start-form').reset();
  renderInventory();
  $('#inventory-start-dialog').showModal();
};
$('#save-inventory-counts').onclick = async () => {
  try { await saveInventoryCounts(); } catch (error) { alert(error.message); }
};
$('#finish-inventory').onclick = finishInventory;
$('#inventory-details-search').oninput = debounce(renderInventoryDetailsItems);
$('#inventory-details-filters').onclick = event => {
  const button = event.target.closest('[data-inventory-filter]');
  if (!button) return;
  inventoryDetailsFilter = button.dataset.inventoryFilter;
  document.querySelectorAll('[data-inventory-filter]').forEach(item => item.classList.toggle('active', item === button));
  renderInventoryDetailsItems();
};
$('#inventory-details-edit').onclick = () => openInventoryEdit(inventoryDetailsSessionId);
$('#inventory-edit-form').onsubmit = event => {
  event.preventDefault();
  const id = $('#inventory-edit-id').value;
  pendingInventoryEdit = {
    p_inventory_id: id,
    p_title: $('#inventory-edit-name').value.trim(),
    p_category: $('#inventory-edit-category').value.trim() || null,
    p_final_note: $('#inventory-edit-note').value.trim() || null,
    p_counts: [...document.querySelectorAll('[data-inventory-edit-count]')].map(input => ({
      product_id: input.dataset.inventoryEditCount,
      counted_stock: Number(input.value),
      note: document.querySelector(`[data-inventory-edit-note="${input.dataset.inventoryEditCount}"]`)?.value.trim() || null
    }))
  };
  $('#inventory-edit-confirm-dialog').showModal();
};
$('#inventory-edit-cancel').onclick = () => { pendingInventoryEdit = null; $('#inventory-edit-confirm-dialog').close(); };
$('#inventory-edit-save').onclick = saveFinalizedInventoryEdit;
$('#add-collaborator').onclick = () => $('#collaborator-dialog').showModal();
$('#add-vehicle').onclick = () => $('#vehicle-dialog').showModal();
$('#add-location').onclick = () => $('#location-dialog').showModal();
$('#add-supplier').onclick = () => $('#supplier-dialog').showModal();
$('#add-dashboard-reminder').onclick = () => $('#reminder-dialog').showModal();
if ($('#add-material-request')) $('#add-material-request').onclick = () => $('#material-request-dialog').showModal();
$('#technician-pending-action').onchange = updateTechnicianPendingAction;
$('#technician-pending-form').onsubmit = submitTechnicianPending;
$('#delete-serial-item').onclick = () => deleteSerialItem($('#delete-serial-item').dataset.serialItemId);
async function logout() {
  document.querySelector('#installed-review').close();
  if (!(await askConfirm('Deseja sair da conta?'))) return;
  const { error } = await supabase.auth.signOut();
  if (error) return alert(error.message);
  setAccountMenu(false);
  currentUser = null;
  [LAST_VIEW_KEY, LAST_REGISTRY_KEY, 'digitus-last-movement-mode'].forEach(key => saveLastPlace(key, ''));
  $('#inventory-counts-table')._draftDirty = false;
  lazyReads.invalidate();
  clientLoanAbortController?.abort();
  clientLoanLoadSequence++;
  viewReadSequence++;
  state = { products: [], movements: [], users: [], usersLoadNote: '', collaborators: [], vehicles: [], locations: [], suppliers: [], serialItems: [], serialMovements: [], toolLoans: [], clientLoans: [], clientLoansLoadError: '', receipts: [], receiptItems: [], inventorySessions: [], inventoryCounts: [], reminders: [], materialRequests: [], technicianPendencies: [], technicianPendingEvents: [], technicianPendingItems: [], technicianPendenciesLoadError: '', vehicleKits: [], vehicleKitRequirements: [], vehicleKitItems: [], vehicleKitEvents: [], vehicleKitsLoadError: '', loadStatus: { clientLoans:'idle', reminders:'idle', materialRequests:'idle', technicianPendencies:'idle' }, loadErrors: {}, productFilter: 'all', clientLoanImport: null };
  pendingUnitsLoadedOnce = false;
  $('#login-form').reset();
  $('#auth-gate').hidden = false;
}

$('#account-button').onclick = event => {
  event.stopPropagation();
  setAccountMenu($('#account-popover').hidden);
  setNotificationsOpen(false);
};
$('#notifications-button').onclick = event => {
  event.stopPropagation();
  setNotificationsOpen($('#notifications-popover').hidden);
  setAccountMenu(false);
};
$('#change-account-avatar').onclick = () => $('#account-avatar-input').click();
$('#account-avatar-input').onchange = event => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 1024 * 1024) {
    event.target.value = '';
    return alert('Escolha uma imagem JPG, PNG ou WebP de até 1 MB.');
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      localStorage.setItem(accountAvatarKey(), String(reader.result));
      renderAccountMenu();
    } catch {
      alert('Não foi possível salvar este ícone neste navegador. Escolha uma imagem menor.');
    }
  };
  reader.readAsDataURL(file);
  event.target.value = '';
};
$('#account-logout').onclick = logout;
document.addEventListener('click', event => {
  const account = $('.account-menu-wrap');
  if (account && !account.contains(event.target)) setAccountMenu(false);
  const notifications = $('.notifications-wrap');
  if (notifications && !notifications.contains(event.target)) setNotificationsOpen(false);
});

// Leitores USB se comportam como teclado e normalmente enviam caracteres em
// intervalos muito curtos, seguidos de Enter. O valor continua no campo, mas
// somente esse Enter automático é suprimido; um Enter manual posterior funciona.
const scannerTyping = { target:null, count:0, firstAt:0, lastAt:0, resetTimer:null };
document.addEventListener('keydown', event => {
  const target = event.target;
  const acceptsText = target instanceof HTMLInputElement && !['button','submit','checkbox','radio','date','datetime-local','number','password','file'].includes(target.type) || target instanceof HTMLTextAreaElement;
  if (!acceptsText || target.closest('[data-batch-rows], [data-scan-next]')) return; // o cadastro em lote trata o Enter do leitor
  const now = performance.now();
  if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
    if (scannerTyping.target !== target || now - scannerTyping.lastAt > 120) {
      scannerTyping.target = target; scannerTyping.count = 0; scannerTyping.firstAt = now;
    }
    scannerTyping.count += 1; scannerTyping.lastAt = now;
    clearTimeout(scannerTyping.resetTimer);
    scannerTyping.resetTimer = setTimeout(() => { scannerTyping.target=null; scannerTyping.count=0; }, 280);
    return;
  }
  if (event.key === 'Enter' && scannerTyping.target === target && scannerTyping.count >= 4) {
    const averageInterval = (now - scannerTyping.firstAt) / Math.max(1, scannerTyping.count - 1);
    if (now - scannerTyping.lastAt < 80 && averageInterval < 35) {
      event.preventDefault(); event.stopImmediatePropagation();
      clearTimeout(scannerTyping.resetTimer); scannerTyping.target=null; scannerTyping.count=0;
    }
  }
}, true);
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  setAccountMenu(false);
  setNotificationsOpen(false);
});
document.querySelectorAll('[data-close-dialog]').forEach(button => button.onclick = () => button.closest('dialog').close());
setInterval(() => {
  if (!currentUser || document.hidden || !state.technicianPendencies.length) return;
  renderDashboardOperations();
}, 60 * 1000);
$('#product-dialog').addEventListener('close', () => setProductDialogEpiMode('new', false));
$('#edit-product-dialog').addEventListener('close', () => setProductDialogEpiMode('edit', false));
$('#code-scanner-dialog').addEventListener('close', stopCodeScanner);
$('#scanner-manual-form').onsubmit = event => {
  event.preventDefault();
  const code = $('#scanner-manual-code').value.trim();
  if (!code) return scannerMessage('Informe ou leia um código para localizar o item.');
  useScannedCode(code);
};
document.querySelectorAll('#new-image, #edit-image').forEach(input => input.onchange = event => {
  const file = event.target.files?.[0];
  const prefix = event.target.id.startsWith('new-') ? 'new' : 'edit';
  try {
    validateProductImage(file);
    setProductImagePreview(prefix, file ? URL.createObjectURL(file) : '', false);
    if (prefix === 'edit' && file) $('#edit-remove-image').dataset.removed = 'false';
  } catch (error) {
    event.target.value = '';
    setProductImagePreview(prefix, prefix === 'edit' ? editingProductImagePath : '', prefix === 'edit');
    alert(error.message);
  }
});
$('#edit-remove-image').onclick = () => {
  $('#edit-image').value = '';
  $('#edit-remove-image').dataset.removed = 'true';
  setProductImagePreview('edit');
};
$('#dashboard-items-card').onclick = () => showProducts('all');
$('#dashboard-exits-card').onclick = () => { $('#history-type').value = 'saida'; view('movement'); renderMovement(); };
$('#dashboard-loans-card').onclick = () => view('loans');
$('#dashboard-returns-card').onclick = () => view('loans');
$('#dashboard-minimum-card').onclick = () => { state.productFilter = 'all'; $('#product-status-filter').value = 'out'; view('products'); renderProducts(); };
$('#dashboard-reorder-card').onclick = () => showProducts('low');
$('#dashboard-value-card').onclick = () => { if (currentUser?.role === 'admin') view('statement'); };
$('#product-search').oninput = debounce(() => { state.productFilter = 'all'; renderProducts(); });
$('#product-category-filter').onchange = () => { state.productFilter = 'all'; renderProducts(); };
$('#products-table').onclick = event => { const row = event.target.closest('[data-product-row]'); if (!row) return; productSelectedId = row.dataset.productRow; renderProducts(); };
$('#product-chips').onclick = event => { const chip = event.target.closest('[data-product-chip]'); if (!chip) return; state.productFilter = 'all'; $('#product-status-filter').value = chip.dataset.productChip; renderProducts(); };
$('#product-status-filter').onchange = () => { state.productFilter = 'all'; renderProducts(); };
$('#epi-status-filter').onchange = renderEpis;
$('#epis-table').onclick = event => { const row = event.target.closest('[data-epi-row]'); if (!row) return; epiSelectedId = row.dataset.epiRow; renderEpis(); };
$('#epi-chips').onclick = event => { const chip = event.target.closest('[data-epi-chip]'); if (!chip) return; $('#epi-status-filter').value = chip.dataset.epiChip; renderEpis(); };
$('#serial-search').oninput = debounce(renderSerials);
$('#serial-status-filter').onchange = renderSerials;
$('#serial-order').onchange = renderSerials;
$('#serial-chips').onclick = event => {
  const chip = event.target.closest('[data-serial-chip]');
  if (!chip) return;
  $('#serial-status-filter').value = chip.dataset.serialChip;
  renderSerials();
};
$('#serials-table').onclick = event => {
  const row = event.target.closest('tr[data-serial-row]');
  if (!row) return;
  serialSelectedId = row.dataset.serialRow;
  document.querySelectorAll('#serials-table tr.selected').forEach(entry => entry.classList.remove('selected'));
  row.classList.add('selected');
  renderSerialDetail();
};
$('#lab-search').oninput = debounce(renderLaboratory);
document.querySelectorAll('#loan-search, #loan-status-filter, #loan-technician-filter, #loan-equipment-filter, #loan-period-from, #loan-period-to').forEach(input => input.addEventListener(input.tagName === 'INPUT' ? 'input' : 'change', renderLoans));
$('#loans-table').onclick = event => { const row = event.target.closest('[data-loan-row]'); if (!row) return; loanSelectedId = row.dataset.loanRow; document.querySelectorAll('#loans-table tr').forEach(item => item.classList.toggle('selected', item === row)); renderLoanDetail(); };
document.querySelectorAll('[data-loan-chip]').forEach(chip => chip.onclick = () => { $('#loan-status-filter').value = chip.dataset.loanChip; renderLoans(); });
document.querySelectorAll('[data-loan-card-filter]').forEach(button => button.onclick = () => { $('#loan-status-filter').value = button.dataset.loanCardFilter; renderLoans(); });
$('#clear-loan-filters').onclick = () => { $('#loan-search').value = ''; $('#loan-status-filter').value = ''; $('#loan-technician-filter').value = ''; $('#loan-equipment-filter').value = ''; $('#loan-period-from').value = ''; $('#loan-period-to').value = ''; renderLoans(); };
$('#loan-page-size').onchange = () => { loanPager.page = 1; renderLoans(); };
$('#loan-prev-page').onclick = () => { if (loanPager.page > 1) { loanPager.page--; renderLoans(); } };
$('#loan-next-page').onclick = () => { loanPager.page++; renderLoans(); };
$('#loan-item').onchange = updateLoanItemDetails;
$('#loan-item-search').oninput = renderLoanItemOptions;
$('#loan-item-search').onkeydown = event => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  ($('#loan-item').options.length === 1 ? $('#loan-collaborator') : $('#loan-item')).focus();
};
$('#loan-due').addEventListener('input', () => setLoanDueButton(null));
document.querySelectorAll('[data-loan-due-hours]').forEach(button => button.onclick = () => {
  const hours = Number(button.dataset.loanDueHours), parsed = new Date($('#loan-issued-at').value), start = Number.isFinite(parsed.getTime()) ? parsed : new Date();
  let due = new Date(start.getTime() + hours * 3600000);
  if (hours === 0) {
    due = new Date(start); due.setHours(18, 0, 0, 0);
    if (due <= start) { due = new Date(start); due.setHours(23, 59, 0, 0); }
    if (due <= start) due = new Date(start.getTime() + 30 * 60000);
  }
  $('#loan-due').value = localDateTimeInputValue(due);
  setLoanDueButton(hours);
});
$('#client-loan-search').oninput = renderClientLoans;
const clientLoanListSearch = $('#client-loan-list-search');
if (clientLoanListSearch) clientLoanListSearch.oninput = () => { clearTimeout(clientLoanSearchTimer); clientLoanSearchTimer = setTimeout(() => loadClientLoansPage({ resetPage:true }), 400); };
const clientLoanStatusFilter = $('#client-loan-status-filter');
if (clientLoanStatusFilter) clientLoanStatusFilter.onchange = () => { document.querySelectorAll('[data-client-loan-tab]').forEach(button => button.classList.toggle('active', button.dataset.clientLoanTab === clientLoanStatusFilter.value)); loadClientLoansPage({ resetPage:true }); };
const clientLoanLocationFilter = $('#client-loan-location-filter');
if (clientLoanLocationFilter) clientLoanLocationFilter.onchange = () => loadClientLoansPage({ resetPage:true });
$('#client-loan-product-filter').onchange = () => loadClientLoansPage({ resetPage:true });
$('#client-loan-clear-filters').onclick = () => {
  $('#client-loan-list-search').value = '';
  $('#client-loan-status-filter').value = '';
  $('#client-loan-location-filter').value = '';
  $('#client-loan-product-filter').value = '';
  document.querySelectorAll('[data-client-loan-tab]').forEach(button => button.classList.toggle('active', button.dataset.clientLoanTab === ''));
  loadClientLoansPage({ resetPage:true });
};
$('#client-loans-table').onclick = event => { const row = event.target.closest('[data-client-loan-row]'); if (!row) return; clientLoanSelectedId = row.dataset.clientLoanRow; document.querySelectorAll('#client-loans-table tr').forEach(item => item.classList.toggle('selected', item === row)); renderClientLoanDetail(); };
document.querySelectorAll('[data-client-loan-tab]').forEach(button => button.onclick = () => {
  $('#client-loan-status-filter').value = button.dataset.clientLoanTab;
  document.querySelectorAll('[data-client-loan-tab]').forEach(item => item.classList.toggle('active', item === button));
  loadClientLoansPage({ resetPage:true });
});
document.querySelectorAll('[data-client-loan-card-filter]').forEach(card => card.onclick = () => {
  const filter = card.dataset.clientLoanCardFilter;
  $('#client-loan-status-filter').value = filter;
  document.querySelectorAll('[data-client-loan-tab]').forEach(item => item.classList.toggle('active', item.dataset.clientLoanTab === filter));
  loadClientLoansPage({ resetPage:true });
});
document.querySelectorAll('[data-client-loan-card-filter],[data-client-loan-waiting]').forEach(card => {
  card.setAttribute('role', 'button'); card.tabIndex = 0;
  card.onkeydown = event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); card.click(); } };
});
document.querySelector('[data-client-loan-waiting]').onclick = () => { $('#client-loan-waiting').hidden = false; renderClientLoanWaiting(); $('#client-loan-waiting').scrollIntoView({ block:'nearest' }); };
$('#client-loans-table').onkeydown = event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-client-loan-row]')) { event.preventDefault(); event.target.click(); } };
$('#client-loan-prev').onclick = () => { if (clientLoanPage > 1) { clientLoanPage--; loadClientLoansPage(); } };
$('#client-loan-next').onclick = () => { if (clientLoanPage * clientLoanPageSize < clientLoanTotal) { clientLoanPage++; loadClientLoansPage(); } };
const clientLoanItem = $('#client-loan-item');
if (clientLoanItem) clientLoanItem.onchange = renderClientLoanFormSummary;
const clientLoanCustomerName = $('#client-loan-customer-name');
if (clientLoanCustomerName) clientLoanCustomerName.oninput = renderClientLoanFormSummary;
const clientLoanReference = $('#client-loan-reference');
if (clientLoanReference) clientLoanReference.oninput = renderClientLoanFormSummary;
const searchHistory = debounce(renderMovement);
document.querySelectorAll('[data-history-filter]').forEach(element => {
  element.oninput = searchHistory;
  element.onchange = () => { searchHistory.cancel(); renderMovement(); };
});
document.querySelectorAll('[data-history-type-shortcut]').forEach(button => button.onclick = () => {
  $('#history-type').value = button.dataset.historyTypeShortcut;
  renderMovement();
});
document.querySelectorAll('[data-history-period]').forEach(button => button.onclick = () => {
  const today = new Date(), period = button.dataset.historyPeriod;
  const from = new Date(today);
  if (period === '7') from.setDate(today.getDate() - 6);
  else if (period === '30') from.setDate(today.getDate() - 29);
  else if (period === 'month') from.setDate(1);
  $('#history-from').value = localDateKey(from);
  $('#history-to').value = localDateKey(today);
  renderMovement();
});
$('#clear-history-filters').onclick = () => { document.querySelectorAll('[data-history-filter]').forEach(element => { element.value = ''; }); renderMovement(); };
$('#history-page-size').onchange = () => { movementHistoryPage = 1; renderMovement(); };
$('#history-prev-page').onclick = () => { if (movementHistoryPage > 1) { movementHistoryPage--; renderMovement(); } };
$('#history-next-page').onclick = () => { movementHistoryPage++; renderMovement(); };
document.querySelectorAll('[data-statement-filter]').forEach(element => { element.oninput = renderStatement; element.onchange = renderStatement; });
$('#clear-statement-filters').onclick = () => { document.querySelectorAll('[data-statement-filter]').forEach(element => { element.value = ''; }); renderStatement(); };
$('#statement-page-size').onchange = () => { statementPager.page = 1; renderStatement(); };
$('#statement-prev-page').onclick = () => { if (statementPager.page > 1) { statementPager.page--; renderStatement(); } };
$('#statement-next-page').onclick = () => { statementPager.page++; renderStatement(); };
function updateMovementRecipientPlaceholder() {
  const placeholders = { tecnico: 'Ex.: João Silva — Equipe externa', veiculo: 'Ex.: Carro 01 — Equipe Norte', cliente: 'Ex.: Cliente ou endereço', outro: 'Descreva o destino' };
  const holderType = $('#movement-holder-type').value, recipient = $('#movement-person');
  recipient.placeholder = placeholders[holderType];
  const list = holderType === 'tecnico' ? 'collaborator-options' : holderType === 'veiculo' ? 'vehicle-options' : '';
  if (list) recipient.setAttribute('list', list); else recipient.removeAttribute('list');
}
// Saída em lote: vários equipamentos para o mesmo técnico, cada um gravado como uma saída (pendência) própria.
const movementBatchActive = () => $('#movement-type').value === 'saida' && $('#movement-holder-type').value === 'tecnico';
function movementBatchLabel(item) {
  const parts = [item.mac_address && `MAC <b>${esc(item.mac_address)}</b>`, item.serial_number && `Serial <b>${esc(item.serial_number)}</b>`, item.asset_tag && `Pat. <b>${esc(item.asset_tag)}</b>`, item.tool_number && `Nº <b>${esc(item.tool_number)}</b>`].filter(Boolean);
  return parts.join(' · ');
}
function addMovementBatchItem(item) {
  if (movementBatch.some(entry => entry.id === item.id)) return 'Este equipamento já está na lista.';
  if (item.status !== 'disponivel') return `Equipamento não disponível para saída (situação: ${String(item.status || 'desconhecida').replaceAll('_', ' ')}).`;
  movementBatch.push({ id: item.id, product_id: item.product_id, mac_address: item.mac_address || '', serial_number: item.serial_number || '', asset_tag: item.asset_tag || '', tool_number: item.tool_number || '', error: '' });
  renderMovementBatch();
  return `Adicionado: ${product(item.product_id)?.name || 'equipamento'}. Leia o próximo equipamento ou feche esta janela.`;
}
function renderMovementBatch() {
  const panel = $('#movement-batch');
  if (!panel) return;
  const active = movementBatchActive(), count = movementBatch.length, hasItems = active && count > 0;
  panel.hidden = !active;
  $('#movement').dataset.batch = active ? 'on' : 'off';
  $('#movement').dataset.batchItems = hasItems ? 'on' : 'off';
  $('#movement-batch-count').textContent = String(count);
  $('#movement-batch-clear').hidden = !count;
  $('#movement-batch-hint').hidden = count > 0;
  $('#movement-batch-list').innerHTML = movementBatch.map(item => `<li class="movement-batch-item" data-batch-id="${esc(item.id)}"><div class="movement-batch-main"><strong>${esc(product(item.product_id)?.name || 'Equipamento')}</strong><span class="movement-batch-ids">${movementBatchLabel(item)}</span>${item.error ? `<em class="movement-batch-error">${esc(item.error)}</em>` : ''}</div><button type="button" class="movement-batch-remove" data-batch-remove="${esc(item.id)}" aria-label="Remover da lista">×</button></li>`).join('');
  // Com itens na lista, produto e quantidade do formulário não são usados: não podem travar o envio.
  updateMovementDeadlineVisibility();
  $('#movement-product').required = !hasItems;
  $('#movement-quantity').required = !hasItems;
  const submit = $('#movement-submit');
  if (submit && !submit.disabled) {
    if (hasItems) submit.textContent = `Salvar saída (${count} ${count === 1 ? 'item' : 'itens'})`;
    else if (/^Salvar saída \(/.test(submit.textContent)) submit.textContent = 'Salvar saída';
  }
}
async function submitMovementBatch(event) {
  const purpose = $('#withdrawal-purpose').value;
  if (!purpose) return alert('Informe a finalidade da retirada.');
  const technician = $('#movement-person').value.trim();
  if (!technician) return alert('Informe o técnico destinatário.');
  if (state.technicianPendenciesLoadError) return alert('Não foi possível carregar as pendências dos técnicos. Tente novamente.');
  let withdrawnAt = new Date($('#movement-withdrawn-at').value), dueAt = new Date($('#movement-due-at').value);
  if (!Number.isFinite(withdrawnAt.getTime()) || !Number.isFinite(dueAt.getTime())) { withdrawnAt = new Date(); dueAt = new Date(withdrawnAt.getTime() + 24 * 60 * 60 * 1000); }
  if (dueAt <= withdrawnAt) return alert('Informe um prazo limite posterior à retirada.');
  const submitButton = event.submitter || $('#movement-submit');
  movementSubmitting = true;
  const originalButtonText = submitButton?.textContent;
  if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Processando...'; }
  let failed = 0;
  try {
    for (const item of [...movementBatch]) {
      const { error } = await supabase.rpc('record_technician_withdrawal_v2', {
        p_purpose: purpose,
        p_product_id: item.product_id, p_quantity: 1, p_technician: technician,
        p_withdrawn_at: withdrawnAt.toISOString(), p_due_at: dueAt.toISOString(),
        p_work_order: $('#movement-work-order').value.trim() || null, p_note: $('#movement-note').value || null,
        p_units: [{ mac: item.mac_address, serial_number: item.serial_number, asset_tag: item.asset_tag, tool_number: item.tool_number }]
      });
      if (error) { item.error = error.message; failed += 1; } else item.saved = true;
    }
    movementBatch = movementBatch.filter(item => !item.saved);
    if (!failed) {
      movementOperationId = null;
      event.target.reset(); $('#movement-quantity').value = 1; updateMovementMode();
    }
    await load();
    if (!failed) alert('Movimentação salva com sucesso.');
  } finally {
    movementSubmitting = false;
    if (submitButton) { submitButton.disabled = false; submitButton.textContent = originalButtonText; }
    renderMovementBatch();
  }
  if (failed) alert(`${failed === 1 ? '1 equipamento não foi salvo' : `${failed} equipamentos não foram salvos`}. Eles continuam na lista com o motivo. Os demais já foram registrados.`);
}
function movementUnitValues() {
  return [...document.querySelectorAll('.movement-unit-row')].map(row => ({
    mac: row.querySelector('[data-unit-mac]')?.value.trim() || '',
    serial_number: row.querySelector('[data-unit-serial]')?.value.trim() || '',
    asset_tag: row.querySelector('[data-unit-asset]')?.value.trim() || '',
    tool_number: row.querySelector('[data-unit-tool-number]')?.value.trim() || ''
  }));
}
const movementUnitIsIdentified = unit => Boolean(unit.mac || unit.serial_number || unit.asset_tag || unit.tool_number);
function updateMovementDeadlineVisibility(clearWhenHidden = false) {
  const hasTrackedProduct = $('#movement-type').value === 'saida'
    && $('#movement-holder-type').value === 'tecnico'
    && (movementBatch.length > 0 || product($('#movement-product').value)?.tracking_mode === 'serializado');
  $('#movement-deadline-section').hidden = true;
  $('#withdrawal-purpose-field').hidden = !hasTrackedProduct;
  $('#withdrawal-purpose').disabled = !hasTrackedProduct;
  $('#withdrawal-purpose').required = hasTrackedProduct;
  $('#movement-withdrawn-at').required = hasTrackedProduct;
  $('#movement-due-at').required = hasTrackedProduct;
  if (hasTrackedProduct) {
    if (!$('#movement-withdrawn-at').value) {
      const now = new Date();
      $('#movement-withdrawn-at').value = localDateTimeInputValue(now);
      $('#movement-due-at').value = localDateTimeInputValue(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    }
  } else if (clearWhenHidden) {
    $('#movement-withdrawn-at').value = '';
    $('#movement-due-at').value = '';
  }
}
function renderMovementSerialUnits() {
  const container = $('#movement-serial-units');
  const selectedProduct = product($('#movement-product').value);
  const holderType = $('#movement-holder-type').value;
  const operation = $('#movement-type').value;
  const usageInstallation = operation === 'uso_os' && selectedProduct?.tracking_mode === 'serializado';
  const serialized = usageInstallation || (operation === 'saida' && selectedProduct?.tracking_mode === 'serializado'
    && (holderType === 'tecnico' || (holderType === 'veiculo' && selectedProduct?.category === 'Ferramentas')));
  container.hidden = !serialized;
  if (!serialized) { updateMovementDeadlineVisibility(false); return; }
  const rawQuantity = Number($('#movement-quantity').value);
  const count = Number.isInteger(rawQuantity) && rawQuantity > 0 ? Math.min(rawQuantity, 100) : 0;
  const previous = movementUnitValues();
  container.innerHTML = count ? Array.from({ length: count }, (_, index) => {
    const saved = previous[index] || {};
    return `<section class="movement-unit-row"><h4>${usageInstallation ? 'Equipamento instalado' : `Unidade ${index + 1}`}</h4><div class="movement-unit-fields"><label>MAC <input data-unit-mac value="${esc(saved.mac || '')}" placeholder="MAC exato" /></label><label>Serial <input data-unit-serial value="${esc(saved.serial_number || '')}" placeholder="Serial exato" /></label><label>Patrimônio <input data-unit-asset value="${esc(saved.asset_tag || '')}" placeholder="Patrimônio exato" /></label>${holderType==='veiculo'&&selectedProduct.category==='Ferramentas'?`<label>Número da ferramenta <input data-unit-tool-number inputmode="numeric" value="${esc(saved.tool_number || '')}" placeholder="Número exato" /></label>`:''}</div><small>${usageInstallation ? 'Leia ou informe o patrimônio, MAC ou serial do equipamento instalado.' : 'Informe pelo menos um identificador desta unidade.'}</small></section>`;
  }).join('') : '<p class="form-error">Para produtos individualizados, informe uma quantidade inteira.</p>';
  updateMovementDeadlineVisibility(false);
}
function updateMovementMode() {
  const operation = $('#movement-type').value;
  const isInstallation = operation === 'uso_os';
  const isEntry = operation === 'entrada';
  const technicianExit = operation === 'saida' && $('#movement-holder-type').value === 'tecnico';
  const holder = $('#movement-holder-type'), workOrder = $('#movement-work-order'), quantityInput = $('#movement-quantity');
  const serializedInstallation = isInstallation && product($('#movement-product').value)?.tracking_mode === 'serializado';
  if (isInstallation) holder.value = 'tecnico';
  holder.disabled = isInstallation || isEntry;
  $('#movement-recipient-section').hidden = isEntry;
  $('#movement-holder-field').hidden = isInstallation;
  $('#movement-person').required = !isEntry;
  workOrder.required = false;
  $('#movement-work-order-field').hidden = true;
  $('#movement-recipient-section-title').textContent = isInstallation ? 'Responsável e cliente' : 'Responsável e destino';
  $('#movement-destination-label').textContent = 'Destino';
  $('#movement-person-label').textContent = isInstallation ? 'Técnico responsável *' : technicianExit ? 'Técnico destinatário *' : 'Responsável / destino *';
  $('#movement-installation-fields').hidden = !isInstallation;
  if (isInstallation) $('#movement-more').open = true;
  $('#movement-installation-customer').required = false;
  $('#movement-mode-help').textContent = isInstallation
      ? serializedInstallation
        ? 'Leia o patrimônio, MAC ou serial do equipamento. A confirmação registra a instalação e encerra a pendência do técnico.'
        : 'A instalação no cliente é exclusiva para equipamentos identificados individualmente.'
      : 'Escolha o destino para adaptar o responsável e os controles aplicáveis.';
  const serializedExit = technicianExit && product($('#movement-product').value)?.tracking_mode === 'serializado';
  const serializedOperation = serializedExit || serializedInstallation;
  renderMovementBatch();
  quantityInput.step = serializedOperation ? '1' : '0.001';
  quantityInput.min = serializedOperation ? '1' : '0.001';
  if (serializedInstallation) quantityInput.value = 1;
  renderMovementSerialUnits();
  updateMovementRecipientPlaceholder();
}
$('#movement-type').onchange = updateMovementMode;
$('#movement-holder-type').onchange = updateMovementMode;
$('#movement-product-search').oninput = debounce(() => renderMovementProductOptions(), 220);
$('#movement-product').onchange = () => {
  $('#movement-serial-units').innerHTML = '';
  $('#movement-withdrawn-at').value = '';
  $('#movement-due-at').value = '';
  renderMovementProductOptions();
  updateMovementMode();
};
$('#movement-quantity').oninput = renderMovementSerialUnits;
document.querySelectorAll('[data-deadline-hours]').forEach(button => button.onclick = () => {
  const withdrawn = new Date($('#movement-withdrawn-at').value || Date.now());
  $('#movement-due-at').value = localDateTimeInputValue(new Date(withdrawn.getTime() + Number(button.dataset.deadlineHours) * 60 * 60 * 1000));
});
const deadlineCustomButton = $('[data-deadline-custom]');
if (deadlineCustomButton) {
  deadlineCustomButton.onclick = () => $('#movement-due-at').focus();
}
updateMovementMode();

$('#serial-transfer-action').onchange = updateSerialTransferForm;
$('#laboratory-action').onchange = updateLaboratoryForm;
$('#edit-tracking').onchange = () => updateEditStockControl();
updateLaboratoryForm();

function collectProductData(prefix) {
  const epiMode = $(`#${prefix === 'new' ? 'product' : 'edit-product'}-form`).classList.contains('epi-mode');
  return {
    name: $(`#${prefix}-name`).value.trim(),
    code: $(`#${prefix}-code`).value.trim(),
    category: $(`#${prefix}-category`).value,
    brand: $(`#${prefix}-brand`).value.trim() || null,
    model: $(`#${prefix}-model`).value.trim() || null,
    unit_of_measure: $(`#${prefix}-unit`).value,
    tracking_mode: $(`#${prefix}-tracking`).value,
    description: $(`#${prefix}-description`).value.trim() || null,
    average_cost: Number($(`#${prefix}-average-cost`).value || 0),
    requires_ca: epiMode || $(`#${prefix}-requires-ca`).value === 'true',
    ca_number: $(`#${prefix}-ca-number`).value.trim() || null,
    ca_expiry_date: $(`#${prefix}-ca-expiry`).value || null
  };
}

$('#product-form').onsubmit = async event => {
  event.preventDefault();
  let uploadedImagePath = null;
  let productSaved = false;
  try {
    const newProduct = { ...collectProductData('new'), stock:Number($('#new-stock').value), minimum_stock:Number($('#new-minimum').value) };
    const imageFile = $('#new-image').files?.[0];
    if (imageFile) {
      uploadedImagePath = await uploadProductImage(imageFile);
      newProduct.image_path = uploadedImagePath;
    }
    const { error } = await supabase.from('products').insert(newProduct);
    if (error) throw error;
    productSaved = true;
    const nextView = isEpiProduct(newProduct) ? 'epis' : 'products';
    event.target.reset(); setProductImagePreview('new'); $('#product-dialog').close(); await load();
    nextView === 'epis' ? showEpis() : view('products');
  } catch (error) {
    if (productSaved) return alert('Produto salvo. Atualize a tela antes de continuar.');
    if (uploadedImagePath) {
      console.warn('Conferir vínculo da imagem antes de remover:', uploadedImagePath);
      return alert('Cadastro não confirmado. Imagem preservada. Confira antes de repetir.');
    }
    alert(`Não foi possível cadastrar o item: ${error.message}`);
  }
};

$('#edit-product-form').onsubmit = async event => {
  event.preventDefault();
  const id = $('#edit-product-id').value;
  const previousImagePath = editingProductImagePath;
  let uploadedImagePath = null;
  let productSaved = false;
  try {
    const previousProduct = product(id);
    const updatedProduct = {
      ...collectProductData('edit'),
      stock: Number($('#edit-stock').value),
      minimum_stock: Number($('#edit-minimum').value)
    };
    const imageFile = $('#edit-image').files?.[0];
    let nextImagePath = previousImagePath;
    if (imageFile) {
      uploadedImagePath = await uploadProductImage(imageFile);
      nextImagePath = uploadedImagePath;
    } else if ($('#edit-remove-image').dataset.removed === 'true') {
      nextImagePath = null;
    }
    if (nextImagePath !== previousImagePath) updatedProduct.image_path = nextImagePath;
    const changedImage = nextImagePath !== previousImagePath;
    let update = supabase.from('products').update(updatedProduct).eq('id', id);
    if (changedImage) update = previousImagePath == null
      ? update.is('image_path', null) : update.eq('image_path', previousImagePath);
    const { data: saved, error } = changedImage
      ? await update.select('id, image_path').single() : await update;
    if (error) throw error;
    if (changedImage && (saved?.id !== id || saved.image_path !== nextImagePath))
      throw new Error('Alteração de imagem não confirmada. Recarregue o produto.');
    productSaved = true;
    if (previousImagePath && previousImagePath !== nextImagePath) {
      try { await removeProductImage(previousImagePath); } catch (removeError) { console.warn('Não foi possível remover a foto anterior:', removeError.message); }
    }
    editingProductImagePath = null;
    const nextView = isEpiProduct(updatedProduct) ? 'epis' : 'products';
    $('#edit-product-dialog').close(); await load();
    nextView === 'epis' ? showEpis() : view('products');
  } catch (error) {
    if (productSaved) return alert('Produto salvo. Atualize a tela antes de continuar.');
    if (uploadedImagePath) {
      console.warn('Conferir vínculo da imagem antes de remover:', uploadedImagePath);
      return alert('Edição não confirmada. Imagem preservada. Confira antes de repetir.');
    }
    alert(error.message);
  }
};

$('#movement-form').onsubmit = async event => {
  event.preventDefault();
  if (movementSubmitting) return;
  if (movementBatch.length && movementBatchActive()) return submitMovementBatch(event);
  const selectedProduct = product($('#movement-product').value), itemQuantity = Number($('#movement-quantity').value), operation = $('#movement-type').value, fieldUsage = operation === 'uso_os', type = fieldUsage ? 'saida' : operation, workOrder = $('#movement-work-order').value.trim();
  if (!selectedProduct) return alert('Selecione um produto.');
  if (fieldUsage && selectedProduct.tracking_mode !== 'serializado') return alert('A instalação no cliente é exclusiva para equipamentos identificados por patrimônio, MAC ou serial.');
  if (!fieldUsage && type === 'saida' && itemQuantity > selectedProduct.stock) return alert('Estoque insuficiente.');
  const units = selectedProduct.tracking_mode === 'serializado' ? movementUnitValues() : [];
  const holderType = $('#movement-holder-type').value;
  const serializedTechnicianExit = operation === 'saida' && holderType === 'tecnico' && selectedProduct.tracking_mode === 'serializado';
  const serializedVehicleToolExit = operation === 'saida' && holderType === 'veiculo' && selectedProduct.tracking_mode === 'serializado' && selectedProduct.category === 'Ferramentas';
  if (fieldUsage) return alert('A instalação é confirmada em Comodatos > Aguardando instalação.');
  const serializedUsageInstallation = fieldUsage && selectedProduct.tracking_mode === 'serializado';
  if (serializedTechnicianExit || serializedVehicleToolExit || serializedUsageInstallation) {
    if (!Number.isInteger(itemQuantity) || units.length !== itemQuantity) return alert('Informe uma quantidade inteira e os identificadores de cada unidade.');
    if (units.some(unit => !movementUnitIsIdentified(unit))) return alert('Informe MAC, serial ou patrimônio para cada unidade.');
  }
  if (serializedUsageInstallation && itemQuantity !== 1) return alert('Registre uma unidade identificada por vez no Uso em OS.');
  const timedTechnicianExit = serializedTechnicianExit && units.some(movementUnitIsIdentified);
  if (timedTechnicianExit && !$('#withdrawal-purpose').value) return alert('Informe a finalidade da retirada.');
  if (timedTechnicianExit && state.technicianPendenciesLoadError) return alert('Não foi possível carregar as pendências dos técnicos. Tente novamente.');
  if (serializedUsageInstallation && state.technicianPendenciesLoadError) return alert('Não foi possível carregar as pendências dos técnicos. Tente novamente.');
  const withdrawnAt = timedTechnicianExit ? new Date($('#movement-withdrawn-at').value) : null;
  const dueAt = timedTechnicianExit ? new Date($('#movement-due-at').value) : null;
  if (timedTechnicianExit && (!Number.isFinite(withdrawnAt.getTime()) || !Number.isFinite(dueAt.getTime()) || dueAt <= withdrawnAt)) return alert('Informe um prazo limite posterior à retirada.');

  const submitButton = event.submitter || event.currentTarget.querySelector('button[type="submit"]');
  const originalButtonText = submitButton?.textContent;
  movementSubmitting = true;
  if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Processando...'; }
  try {
    let result;
    if (serializedVehicleToolExit) {
      const recipient = $('#movement-person').value.trim().toLocaleLowerCase('pt-BR');
      const vehicle = state.vehicles.find(item => item.active !== false && item.name.trim().toLocaleLowerCase('pt-BR') === recipient);
      if (!vehicle) return alert('Selecione um veículo cadastrado exatamente como aparece na lista.');
      const unitIds = [];
      for (const unit of units) {
        const matches = state.serialItems.filter(item => item.product_id === selectedProduct.id &&
          ((!unit.mac || String(item.mac_address || '').toLocaleLowerCase('pt-BR') === unit.mac.toLocaleLowerCase('pt-BR')) &&
           (!unit.serial_number || String(item.serial_number || '').toLocaleLowerCase('pt-BR') === unit.serial_number.toLocaleLowerCase('pt-BR')) &&
           (!unit.asset_tag || String(item.asset_tag || '').toLocaleLowerCase('pt-BR') === unit.asset_tag.toLocaleLowerCase('pt-BR')) &&
           (!unit.tool_number || String(item.tool_number || '') === unit.tool_number)));
        if (matches.length !== 1) return alert(`Não foi possível localizar uma única ferramenta para ${unit.mac || unit.serial_number || unit.asset_tag || unit.tool_number}.`);
        unitIds.push(matches[0].id);
      }
      const kit = state.vehicleKits.find(item => item.vehicle_id === vehicle.id);
      const currentIds = kit ? activeVehicleKitItems(kit.id).map(item => item.serial_item_id) : [];
      const allIds = [...new Set([...currentIds, ...unitIds])];
      const counts = new Map();
      allIds.forEach(id => { const item=state.serialItems.find(entry=>entry.id===id); if(item) counts.set(item.product_id,(counts.get(item.product_id)||0)+1); });
      result = await supabase.rpc('save_vehicle_tool_kit', { p_vehicle_id:vehicle.id, p_name:kit?.name || `Kit ${vehicle.name}`, p_requirements:[...counts].map(([product_id,quantity])=>({product_id,quantity})), p_serial_item_ids:allIds, p_note:$('#movement-note').value || null });
    } else if (timedTechnicianExit) {
      result = await supabase.rpc('record_technician_withdrawal_v2', { p_product_id:selectedProduct.id, p_quantity:itemQuantity, p_technician:$('#movement-person').value.trim(), p_withdrawn_at:withdrawnAt.toISOString(), p_due_at:dueAt.toISOString(), p_work_order:workOrder || null, p_note:$('#movement-note').value || null, p_units:units, p_purpose:$('#withdrawal-purpose').value });
    } else if (serializedUsageInstallation) {
      const unit = units[0];
      const matchingUnits = state.serialItems.filter(item => item.product_id === selectedProduct.id
        && (!unit.mac || String(item.mac_address || '').trim().toLocaleLowerCase('pt-BR') === unit.mac.trim().toLocaleLowerCase('pt-BR'))
        && (!unit.serial_number || String(item.serial_number || '').trim().toLocaleLowerCase('pt-BR') === unit.serial_number.trim().toLocaleLowerCase('pt-BR'))
        && (!unit.asset_tag || String(item.asset_tag || '').trim().toLocaleLowerCase('pt-BR') === unit.asset_tag.trim().toLocaleLowerCase('pt-BR')));
      if (matchingUnits.length !== 1) return alert('Não foi possível localizar uma única unidade com os identificadores informados. Confira o patrimônio, MAC ou serial.');
      const serialItemId = matchingUnits[0].id;
      const pendingIds = state.technicianPendingItems.filter(link => link.serial_item_id === serialItemId).map(link => link.pending_id);
      const pending = state.technicianPendencies.find(item => item.resolution === 'aberta'
        && pendingIds.includes(item.id)
        && item.product_id === selectedProduct.id
        && item.technician_name.trim().toLocaleLowerCase('pt-BR') === $('#movement-person').value.trim().toLocaleLowerCase('pt-BR'));
      if (!pending) return alert('Não existe uma pendência aberta desta unidade para o técnico informado. A instalação não foi registrada.');
      if (state.technicianPendingItems.filter(link => link.pending_id === pending.id).length !== 1) {
        return alert('Esta pendência possui várias unidades. Solicite revisão antes de instalar.');
      }
      const customer = $('#movement-installation-customer').value.trim();
      const installedAt = installationTimestamp('#movement-installation-at');
      if (!installedAt) return alert('Informe data e hora de instalação válidas, não futuras.');
      const topsappCode = $('#movement-installation-topsapp').value.trim();
      if (!customer || !topsappCode) return alert('Informe o nome e o código TopSapp do cliente.');
      movementOperationId ||= crypto.randomUUID();
      result = await supabase.rpc('confirm_client_installation_v2', {
        p_operation_id: movementOperationId, p_pending_id: pending.id, p_installed_at: installedAt, p_customer_name: customer || null,
        p_topsapp_code: topsappCode,
        p_note: $('#movement-note').value.trim() || null
      });
    } else {
      movementOperationId ||= crypto.randomUUID();
      const movementData = { p_operation_id:movementOperationId, p_product_id:selectedProduct.id, p_type:type, p_quantity:itemQuantity, p_recipient:operation === 'entrada' ? 'Entrada no almoxarifado' : $('#movement-person').value.trim(), p_note:$('#movement-note').value || null, p_holder_type:operation === 'entrada' ? 'outro' : $('#movement-holder-type').value, p_work_order:null, p_field_usage:false };
      result = await supabase.rpc('record_movement_idempotent', movementData);
    }
    const { error } = result;
    if (error) return alert(error.message);
    movementOperationId = null;
    event.target.reset(); $('#movement-quantity').value = 1; updateMovementMode(); await load(); alert('Movimentação salva com sucesso.');
  } finally {
    movementSubmitting = false;
    if (submitButton) { submitButton.disabled = false; submitButton.textContent = originalButtonText; }
  }
};

$('#receipt-form').onsubmit = async event => {
  event.preventDefault();
  if (receiptSubmitting) return;
  const submitButton = event.submitter || event.currentTarget.querySelector('button[type="submit"]');
  const originalButtonText = submitButton?.textContent;
  receiptSubmitting = true;
  if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Processando...'; }
  try {
    await nfeBarcode.verifyReceipt();
    const lines = [...document.querySelectorAll('.receipt-line')].map(line => ({
      product_id: line.querySelector('[data-receipt-product]').value === '__new__' ? '' : line.querySelector('[data-receipt-product]').value,
      isNewProduct: line.querySelector('[data-receipt-product]').value === '__new__',
      product_name: line.querySelector('[data-receipt-new-name]').value,
      product_code: line.querySelector('[data-receipt-new-code]').value,
      category: line.querySelector('[data-receipt-new-category]').value,
      unit_of_measure: line.querySelector('[data-receipt-new-unit]').value,
      quantity: Number(line.querySelector('[data-receipt-quantity]').value),
      unit_cost: Number(line.querySelector('[data-receipt-unit-cost]').value),
      batch_number: line.querySelector('[data-receipt-batch]').value.trim() || null,
      expiry_date: line.querySelector('[data-receipt-expiry]').value || null,
      units: receiptUnitValues(line)
    }));
    await createProductsForReceipt(lines);
    validateReceiptSerializedLines(lines);
    receiptOperationId ||= crypto.randomUUID();
    await registerReceipt({
      supplierName: $('#receipt-supplier').value,
      invoiceNumber: $('#receipt-invoice').value,
      note: $('#receipt-note').value,
      lines,
      operationId: receiptOperationId
    });
    receiptOperationId = null;
    $('#receipt-dialog').close();
    await load();
    view('receipts');
    alert('Recebimento registrado e estoque atualizado.');
  } catch (error) {
    alert(error.message);
  } finally {
    receiptSubmitting = false;
    if (submitButton) { submitButton.disabled = false; submitButton.textContent = originalButtonText; }
  }
};

$('#movement-form').addEventListener('input', () => { if (!movementSubmitting) movementOperationId = null; });
$('#movement-form').addEventListener('change', () => { if (!movementSubmitting) movementOperationId = null; });
$('#receipt-form').addEventListener('input', () => { if (!receiptSubmitting) receiptOperationId = null; });
$('#receipt-form').addEventListener('change', () => { if (!receiptSubmitting) receiptOperationId = null; });

$('#xml-file-form').onsubmit = async event => {
  event.preventDefault();
  try {
    const file = $('#xml-file').files?.[0];
    if (!file) throw new Error('Selecione o arquivo XML da nota fiscal.');
    if (file.size > 8 * 1024 * 1024) throw new Error('O XML é muito grande. Selecione um arquivo de até 8 MB.');
    importedXmlInvoice = parseInvoiceXml(await file.text());
    const autoCreate = $('#xml-auto-create-products').checked;
    importedXmlInvoice.items.forEach((item, index) => {
      item.productId = findImportedProduct(item)?.id || (autoCreate ? xmlAutoProductId(index) : '');
    });
    $('#xml-import-supplier').value = importedXmlInvoice.supplier;
    $('#xml-import-invoice').value = importedXmlInvoice.invoiceNumber;
    $('#xml-import-note').value = '';
    $('#xml-import-summary').textContent = `Fornecedor: ${importedXmlInvoice.supplier}${importedXmlInvoice.cnpj ? ` · CNPJ: ${importedXmlInvoice.cnpj}` : ''} · NF: ${importedXmlInvoice.invoiceNumber || 'não informada'} · ${importedXmlInvoice.items.length} item(ns) encontrado(s).`;
    $('#xml-import-preview').hidden = false;
    showXmlImportError();
    renderImportedXmlItems();
  } catch (error) {
    importedXmlInvoice = null;
    $('#xml-import-preview').hidden = true;
    showXmlImportError(error.message);
  }
};

$('#xml-auto-create-products').onchange = event => {
  if (!importedXmlInvoice) return;
  importedXmlInvoice.items.forEach((item, index) => {
    const autoId = xmlAutoProductId(index);
    if (event.target.checked && !item.productId) item.productId = autoId;
    if (!event.target.checked && item.productId === autoId) item.productId = '';
  });
  renderImportedXmlItems();
};

$('#confirm-xml-import').onclick = async () => {
  try {
    if (!importedXmlInvoice) throw new Error('Selecione e leia um XML antes de confirmar.');
    const supplierName = $('#xml-import-supplier').value.trim();
    const invoiceNumber = $('#xml-import-invoice').value.trim();
    if (!supplierName) throw new Error('Informe o fornecedor para registrar o recebimento.');
    if (!invoiceNumber) throw new Error('Informe o número da nota fiscal.');
    const lines = importedXmlInvoice.items
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item.productId)
      .map(({ item, index }) => ({
        product_id: item.productId === xmlAutoProductId(index) ? null : item.productId,
        product_name: item.name,
        product_code: xmlGeneratedProductCode(item, index),
        unit_of_measure: xmlUnitOfMeasure(item.unit),
        quantity: item.quantity,
        unit_cost: item.unitCost ?? Number(product(item.productId)?.average_cost || 0)
      }));
    if (!lines.length) throw new Error('Escolha ao menos um item para importar.');
    const importNote = importedXmlInvoice.accessKey ? `Importado do XML da NF-e · chave ${importedXmlInvoice.accessKey}` : 'Importado do XML da NF-e';
    const note = [$('#xml-import-note').value.trim(), importNote].filter(Boolean).join(' · ');
    await registerXmlReceipt({ supplierName, invoiceNumber, note, items: lines });
    $('#xml-import-dialog').close();
    importedXmlInvoice = null;
    await load();
    view('receipts');
    alert('Recebimento importado e estoque atualizado.');
  } catch (error) {
    showXmlImportError(error.message);
  }
};

$('#collaborator-form').onsubmit = async event => {
  event.preventDefault();
  const { error } = await supabase.from('collaborators').insert({
    name: $('#collaborator-name').value.trim(),
    job_title: $('#collaborator-job-title').value.trim() || null,
    department: $('#collaborator-department').value.trim() || null,
    phone: $('#collaborator-phone').value.trim() || null
  });
  if (error) return alert(error.message);
  event.target.reset(); $('#collaborator-dialog').close(); await load(); view('registry');
};

$('#edit-collaborator-form').onsubmit = async event => {
  event.preventDefault();
  if (currentUser?.role !== 'admin') return alert('Apenas administradores podem editar colaboradores.');
  const { error } = await supabase.from('collaborators').update({
    name: $('#edit-collaborator-name').value.trim(),
    job_title: $('#edit-collaborator-job-title').value.trim() || null,
    department: $('#edit-collaborator-department').value.trim() || null,
    phone: $('#edit-collaborator-phone').value.trim() || null,
    updated_at: new Date().toISOString()
  }).eq('id', $('#edit-collaborator-id').value);
  if (error) return alert(error.message);
  $('#edit-collaborator-dialog').close();
  await load();
};

$('#supplier-form').onsubmit = async event => {
  event.preventDefault();
  try {
    const { error } = await supabase.from('suppliers').insert({
      name: $('#supplier-name').value.trim(),
      cnpj: $('#supplier-cnpj').value.trim() || null,
      contact_name: $('#supplier-contact').value.trim() || null,
      phone: $('#supplier-phone').value.trim() || null,
      email: $('#supplier-email').value.trim() || null
    });
    if (error) throw error;
    event.target.reset();
    $('#supplier-dialog').close();
    await load();
    view('registry');
  } catch (error) {
    alert(`Não foi possível cadastrar o fornecedor: ${error.message}`);
  }
};

$('#vehicle-form').onsubmit = async event => {
  event.preventDefault();
  const { error } = await supabase.from('vehicles').insert({
    name: $('#vehicle-name').value.trim(),
    plate: $('#vehicle-plate').value.trim().toUpperCase() || null,
    responsible_id: $('#vehicle-responsible').value || null
  });
  if (error) return alert(error.message);
  event.target.reset(); $('#vehicle-dialog').close(); await load(); view('registry');
};

$('#location-form').onsubmit = async event => {
  event.preventDefault();
  const { error } = await supabase.from('stock_locations').insert({
    name: $('#location-name').value.trim(),
    location_type: $('#location-type').value
  });
  if (error) return alert(error.message);
  event.target.reset(); $('#location-dialog').close(); await load(); view('registry');
};

$('#reminder-form').onsubmit = async event => {
  event.preventDefault();
  const { error } = await supabase.from('dashboard_reminders').insert({
    recipient: $('#reminder-recipient').value.trim(),
    description: $('#reminder-description').value.trim(),
    due_date: $('#reminder-due-date').value,
    created_by: currentUser.id
  });
  if (error) return alert('Não foi possível criar o lembrete. Execute primeiro o SQL desta atualização no Supabase.');
  event.target.reset(); $('#reminder-dialog').close(); await load(); view('dashboard');
};

$('#material-request-form').onsubmit = async event => {
  event.preventDefault();
  const { error } = await supabase.from('material_requests').insert({
    requester: $('#request-requester').value.trim(),
    description: $('#request-description').value.trim(),
    created_by: currentUser.id
  });
  if (error) return alert('Não foi possível registrar a solicitação. Execute primeiro o SQL desta atualização no Supabase.');
  event.target.reset(); $('#material-request-dialog').close(); await load(); view('dashboard');
};

// Cadastro em lote: um produto, vários equipamentos lidos em sequência pelo leitor de códigos.
const SERIAL_BATCH_FIELDS = [['asset','Patrimônio'], ['mac','MAC'], ['serial','Serial']];
let serialBatchSaving = false;
const serialBatch = (() => {
  const form = $('#serial-form');
  const toggle = document.createElement('label');
  toggle.style.cssText = 'display:flex;align-items:center;gap:8px';
  toggle.innerHTML = '<input type="checkbox" id="serial-batch-on" style="width:auto;margin:0" /> <span>Cadastrar vários de uma vez (lendo os códigos)</span>';
  const panel = document.createElement('div');
  panel.id = 'serial-batch';
  panel.hidden = true;
  panel.innerHTML = `<p class="muted">Marque o que vai ler em cada equipamento. O leitor passa sozinho para o próximo campo; se digitar, aperte Enter.</p>
    <div style="display:flex;gap:18px;flex-wrap:wrap">${SERIAL_BATCH_FIELDS.map(([key, label]) => `<label style="display:flex;align-items:center;gap:6px"><input type="checkbox" data-batch-field="${key}" checked style="width:auto;margin:0" /> ${label}</label>`).join('')}</div>
    <div data-batch-rows style="display:grid;gap:8px;max-height:36vh;overflow-y:auto;margin-top:10px"></div>
    <p class="muted" data-batch-count></p>`;
  form.querySelector('#serial-product').closest('label').after(toggle);
  toggle.after(panel);
  const rowsBox = panel.querySelector('[data-batch-rows]');
  const submit = form.querySelector('button[type="submit"]');
  const submitText = submit.textContent;
  const isOn = () => toggle.querySelector('input').checked;
  const fields = () => SERIAL_BATCH_FIELDS.filter(([key]) => panel.querySelector(`[data-batch-field="${key}"]`).checked);
  const rows = () => [...rowsBox.children].map(element => ({ element, values:Object.fromEntries([...element.querySelectorAll('input')].map(input => [input.dataset.key, input.value.trim()])) }));
  const filled = () => rows().filter(row => Object.values(row.values).some(Boolean));
  const batchLabel = key => SERIAL_BATCH_FIELDS.find(([field]) => field === key)[1];
  // Procura o mesmo código em outra linha, em qualquer campo, e diz exatamente qual é e onde está.
  function showErrors() {
    const all = rows(), places = new Map();
    all.forEach((row, index) => Object.entries(row.values).forEach(([key, value]) => {
      if (!value) return;
      const code = value.toLowerCase();
      places.set(code, [...(places.get(code) || []), { index, key }]);
    }));
    let repeated = false;
    all.forEach((row, index) => {
      row.element.querySelector('[data-batch-line]').textContent = index + 1;
      const messages = Object.entries(row.values).filter(([, value]) => value).flatMap(([key, value]) => {
        const other = places.get(value.toLowerCase()).find(place => place.index !== index);
        return other ? [`${batchLabel(key)} ${value} também está na linha ${other.index + 1} (${batchLabel(other.key)}).`] : [];
      });
      repeated ||= messages.length > 0;
      row.element.querySelector('[data-batch-error]').textContent = messages.join(' ') || row.element.dataset.saveError || '';
    });
    return repeated;
  }
  function count() {
    const total = filled().length;
    panel.querySelector('[data-batch-count]').textContent = `${total} equipamento(s) na lista.`;
    showErrors();
    if (isOn()) submit.textContent = total ? `Salvar ${total} unidade(s)` : 'Salvar unidades';
  }
  let lastRead = { input: null, code: '', at: 0 };
  function addRow(values = {}) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center';
    row.innerHTML = '<small data-batch-line style="flex:0 0 18px;text-align:right"></small>' + fields().map(([key, label]) => `<input data-key="${key}" placeholder="${label}" aria-label="${label}" autocomplete="off" style="flex:1 1 0;width:0;min-width:0;margin:0" />`).join('')
      + '<button type="button" class="icon-button" data-batch-remove aria-label="Remover linha" style="flex:0 0 32px;width:32px;margin:0">×</button><small data-batch-error style="flex-basis:100%;color:#c8432d"></small>';
    row.querySelectorAll('input').forEach(input => { input.value = values[input.dataset.key] || ''; });
    rowsBox.append(row);
    return row;
  }
  function rebuild() {
    const current = filled();
    rowsBox.replaceChildren();
    current.forEach(row => addRow(row.values));
    addRow();
    count();
  }
  function sync() {
    const on = isOn();
    panel.hidden = !on;
    const single = [form.querySelector('#serial-number').closest('.split'), ...['#serial-asset-tag', '#serial-tool-number', '#serial-customer', '#serial-customer-reference'].map(selector => form.querySelector(selector)?.closest('label'))];
    single.filter(Boolean).forEach(element => { element.hidden = on; element.style.display = on ? 'none' : ''; });
    submit.textContent = submitText;
    if (on) { rebuild(); rowsBox.querySelector('input')?.focus(); }
  }
  toggle.onchange = sync;
  panel.onchange = event => {
    if (!event.target.matches('[data-batch-field]')) return;
    if (!fields().length) event.target.checked = true;
    rebuild();
  };
  rowsBox.oninput = event => { delete event.target.parentElement.dataset.saveError; count(); };
  rowsBox.onclick = event => {
    const remove = event.target.closest('[data-batch-remove]');
    if (!remove) return;
    remove.parentElement.remove();
    if (!rowsBox.children.length) addRow();
    count();
  };
  // Enter (ou Tab) do leitor avança; no último campo abre a linha do próximo equipamento.
  rowsBox.onkeydown = event => {
    if (event.target.tagName !== 'INPUT' || (event.key !== 'Enter' && !(event.key === 'Tab' && !event.shiftKey))) return;
    const inputs = [...rowsBox.querySelectorAll('input')];
    const next = inputs[inputs.indexOf(event.target) + 1];
    if (event.key === 'Tab' && next) return;
    event.preventDefault();
    // O leitor às vezes dispara duas vezes no mesmo código: a segunda leitura seguida é descartada.
    const code = event.target.value.trim().toLowerCase(), now = performance.now();
    if (event.key === 'Enter' && code && lastRead.input !== event.target && lastRead.code === code && now - lastRead.at < 1500) {
      event.target.value = '';
      lastRead.at = now;
      count();
      panel.querySelector('[data-batch-count]').textContent += ' Leitura dupla ignorada.';
      return;
    }
    lastRead = { input: event.target, code, at: now };
    if (next) return next.focus();
    const row = event.target.parentElement;
    if ([...row.querySelectorAll('input')].some(input => input.value.trim())) { addRow().querySelector('input').focus(); count(); }
  };
  form.addEventListener('reset', () => setTimeout(() => { rowsBox.replaceChildren(); sync(); }));

  async function save() {
    if (serialBatchSaving) return;
    const list = filled();
    if (!$('#serial-product').value) return alert('Selecione o item.');
    if (!list.length) return alert('Preencha pelo menos um equipamento: leia os códigos antes de salvar.');
    if (showErrors()) return alert('Há códigos repetidos na lista. Cada linha marcada mostra qual é o código e onde ele se repete.');
    const incomplete = list.filter(row => Object.values(row.values).some(value => !value));
    if (incomplete.length) {
      const lines = incomplete.map(row => `Linha ${row.element.querySelector('[data-batch-line]').textContent}: falta ${Object.entries(row.values).filter(([, value]) => !value).map(([key]) => batchLabel(key)).join(' e ')}`);
      if (!(await askConfirm(`Há linha(s) incompleta(s):\n${lines.join('\n')}\n\nDeseja salvar assim mesmo?`))) return;
    }
    serialBatchSaving = true;
    submit.disabled = true;
    let saved = 0;
    try {
      for (const row of list) {
        submit.textContent = `Salvando ${saved + 1} de ${list.length}…`;
        const { error } = await supabase.rpc('register_serial_item', {
          p_product_id: $('#serial-product').value,
          p_serial_number: row.values.serial || null,
          p_mac_address: row.values.mac || null,
          p_asset_tag: row.values.asset || null,
          p_status: $('#serial-status').value,
          p_location_id: $('#serial-location').value || null,
          p_customer_name: null,
          p_customer_reference: null,
          p_notes: $('#serial-notes').value || null,
          p_add_to_stock: false
        });
        if (error) {
          const key = /_mac_/.test(error.message) ? 'mac' : /_asset_/.test(error.message) ? 'asset' : /_serial_(unique|normalized)/.test(error.message) ? 'serial' : '';
          row.element.dataset.saveError = error.code !== '23505' ? error.message
            : key ? `${batchLabel(key)} ${row.values[key]} já está cadastrado em outro equipamento.` : 'Já existe um equipamento cadastrado com um destes códigos.';
        }
        else { saved += 1; row.element.remove(); }
      }
    } finally {
      serialBatchSaving = false;
      submit.disabled = false;
      if (!rowsBox.children.length) addRow();
      count();
    }
    const failed = list.length - saved;
    if (saved) await load();
    if (failed) return alert(`${saved} unidade(s) salva(s) com sucesso. ${failed} não foram salvas: veja o motivo em cada linha.`);
    form.reset(); $('#serial-dialog').close(); view('serials');
    alert(`${saved} unidade(s) cadastrada(s) com sucesso.`);
  }
  return { isOn, save };
})();

// Cadastro de uma unidade: mesma ordem e mesmo avanço automático do cadastro em lote.
(() => {
  const form = $('#serial-form');
  const inputs = ['#serial-asset-tag', '#serial-mac', '#serial-number'].map(selector => $(selector));
  const [asset, mac, serial] = inputs;
  const split = serial.closest('.split');
  const tool = $('#serial-tool-number')?.closest('label');
  split.before(asset.closest('label'));
  split.prepend(mac.closest('label'));
  if (tool) split.after(tool);
  let last = { input: null, code: '', at: 0 };
  inputs.forEach((input, index) => {
    input.dataset.scanNext = '';
    input.autocomplete = 'off';
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const code = input.value.trim().toLowerCase(), now = performance.now();
      // Leitura dupla do leitor: descarta a segunda.
      if (code && last.input !== input && last.code === code && now - last.at < 1500) { input.value = ''; last.at = now; return; }
      last = { input, code, at: now };
      (inputs[index + 1] || form.querySelector('button[type="submit"]')).focus();
    });
  });
  // Escolheu o item: já deixa o cursor pronto para a primeira leitura.
  $('#serial-product').addEventListener('change', () => (serialBatch.isOn() ? form.querySelector('[data-batch-rows] input') : asset)?.focus());
})();

$('#serial-form').onsubmit = async event => {
  event.preventDefault();
  if (serialBatch.isOn()) return serialBatch.save();
  const toolNumber = $('#serial-tool-number')?.value.trim() || '';
  const rpcName = toolNumber ? 'register_vehicle_tool_item' : 'register_serial_item';
  const params = {
    p_product_id: $('#serial-product').value,
    p_serial_number: $('#serial-number').value || null,
    p_mac_address: $('#serial-mac').value || null,
    p_asset_tag: $('#serial-asset-tag').value || null,
    p_status: $('#serial-status').value,
    p_location_id: $('#serial-location').value || null,
    p_customer_name: $('#serial-customer').value || null,
    p_customer_reference: $('#serial-customer-reference').value || null,
    p_notes: $('#serial-notes').value || null
  };
  if (toolNumber) params.p_tool_number = toolNumber; else params.p_add_to_stock = false;
  const { error } = await supabase.rpc(rpcName, params);
  if (error) return alert(error.message);
  event.target.reset(); $('#serial-dialog').close(); await load(); view('serials');
};

$('#edit-serial-form').onsubmit = async event => {
  event.preventDefault();
  if (!['admin', 'operador'].includes(currentUser?.role)) return alert('Apenas administradores e operadores podem editar unidades.');
  const id = $('#edit-serial-id').value;
  const { error } = await supabase.rpc('edit_serial_item', {
    p_serial_item_id: id,
    p_product_id: $('#edit-serial-product').value,
    p_serial_number: $('#edit-serial-number').value.trim() || null,
    p_mac_address: $('#edit-serial-mac').value.trim() || null,
    p_asset_tag: $('#edit-serial-asset-tag').value.trim() || null,
    p_notes: $('#edit-serial-notes').value.trim() || null
  });
  if (error) return alert(error.message);
  if($('#edit-serial-tool-number')) { const result=await supabase.rpc('set_tool_number',{p_serial_item_id:id,p_tool_number:$('#edit-serial-tool-number').value.trim()||null}); if(result.error)return alert(result.error.message); }
  $('#edit-serial-dialog').close();
  await load();
  view('serials');
};

let serialInstallationOperation = null;
$('#serial-transfer-form').onsubmit = async event => {
  event.preventDefault();
  const action = $('#serial-transfer-action').value;
  if (action === 'instalar') {
    const customer = $('#transfer-customer').value.trim();
    const installedAt = installationTimestamp('#transfer-at');
    if (!installedAt) return alert('Informe data e hora de instalação válidas, não futuras.');
    const topsapp = $('#transfer-topsapp').value.trim();
    if (!customer || !topsapp) return alert('Informe o nome e o código TopSapp do cliente.');
    const button = event.currentTarget.querySelector('button[type="submit"]');
    if (button.disabled) return;
    const payload = {
      p_serial_item_id:$('#serial-transfer-id').value,
      p_customer_name:customer,
      p_installed_at:installedAt, p_topsapp_code:topsapp,
      p_customer_reference:$('#transfer-customer-reference').value.trim() || null,
      p_work_order:$('#transfer-work-order').value.trim() || null,
      p_note:$('#transfer-note').value.trim() || null
    };
    serialInstallationOperation = clientLoanOperation(serialInstallationOperation, payload);
    button.disabled = true;
    try {
      const { error } = await supabase.rpc('create_client_loan_v2', {...payload, p_operation_id:serialInstallationOperation.id});
      if (error) return alert(error.message);
      serialInstallationOperation = null;
      $('#serial-transfer-dialog').close(); await load(); view('serials');
    } finally { button.disabled = false; }
    return;
  }
  const { error } = await supabase.rpc('move_serial_item', {
    p_serial_item_id: $('#serial-transfer-id').value,
    p_action: action,
    p_collaborator_id: action === 'colaborador' ? $('#transfer-collaborator').value || null : null,
    p_vehicle_id: action === 'veiculo' ? $('#transfer-vehicle').value || null : null,
    p_location_id: action === 'laboratorio' ? $('#transfer-lab').value || null : null,
    p_customer_name: action === 'instalar' ? $('#transfer-customer').value || null : null,
    p_customer_reference: action === 'instalar' ? $('#transfer-customer-reference').value || null : null,
    p_work_order: $('#transfer-work-order').value || null,
    p_note: $('#transfer-note').value || null
  });
  if (error) return alert(error.message);
  $('#serial-transfer-dialog').close(); await load(); view('serials');
};

$('#laboratory-form').onsubmit = async event => {
  event.preventDefault();
  const { error } = await supabase.rpc('process_laboratory_item', {
    p_serial_item_id: $('#laboratory-item-id').value,
    p_action: $('#laboratory-action').value,
    p_note: $('#laboratory-note').value.trim() || null
  });
  if (error) return alert(error.message);
  $('#laboratory-dialog').close();
  await load();
  view('laboratory');
};

$('#loan-form').onsubmit = async event => {
  event.preventDefault();
  const issuedAt = $('#loan-issued-at').value, due = $('#loan-due').value;
  if (!issuedAt || !due) return alert('Informe a retirada e o prazo de devolução com data e hora.');
  if (new Date(due) <= new Date(issuedAt)) return alert('O prazo de devolução deve ser posterior à retirada.');
  const { error } = await supabase.rpc('create_tool_loan', {
    p_serial_item_id: $('#loan-item').value,
    p_collaborator_id: $('#loan-collaborator').value,
    p_issued_at: new Date(issuedAt).toISOString(),
    p_due_at: new Date(due).toISOString(),
    p_note: $('#loan-note').value || null
  });
  if (error) return alert(error.message);
  $('#loan-dialog').close(); await load(); view('loans');
};

$('#return-loan-form').onsubmit = async event => {
  event.preventDefault();
  const { error } = await supabase.rpc('return_tool_loan', {
    p_loan_id: $('#return-loan-id').value,
    p_return_condition: 'bom',
    p_return_note: $('#return-loan-note').value || null
  });
  if (error) return alert(error.message);
  $('#return-loan-dialog').close(); await load(); view('loans');
};

let clientLoanCreateOperation = null;
let clientLoanEditOperation = null;
let clientLoanReturnOperation = null;

function clientLoanOperation(previous, payload) {
  const key = JSON.stringify(payload);
  return previous?.key === key ? previous : {key, id:crypto.randomUUID()};
}

const clientLoanNoUnitFields = document.createElement('div');
clientLoanNoUnitFields.innerHTML = `<label class="client-loan-no-unit-choice"><input id="client-loan-no-unit" type="checkbox" /> Registrar sem vínculo com o cadastro interno</label><div id="client-loan-original-fields" hidden><p class="muted">Informe os dados conhecidos. Nenhum equipamento será criado no estoque.</p><label>Nome do equipamento <input id="client-loan-original-name" placeholder="Descrição do equipamento" /></label><div class="split"><label>Patrimônio <input id="client-loan-original-asset" /></label><label>Serial <input id="client-loan-original-serial" /></label></div><label>MAC <input id="client-loan-original-mac" /></label></div>`;
$('#client-loan-selected-item').insertAdjacentElement('afterend', clientLoanNoUnitFields);
function updateClientLoanNoUnit() {
  const withoutUnit = $('#client-loan-no-unit').checked;
  $('#client-loan-original-fields').hidden = !withoutUnit;
  $('#client-loan-original-name').required = withoutUnit;
  $('#client-loan-item').required = !withoutUnit;
  renderClientLoanFormSummary();
}
$('#client-loan-no-unit').onchange = updateClientLoanNoUnit;
['client-loan-original-name','client-loan-original-asset','client-loan-original-serial','client-loan-original-mac'].forEach(id => { $('#' + id).oninput = renderClientLoanFormSummary; });

function openClientLoanEditor(id) {
  const loan = state.clientLoans.find(item => item.id === id);
  if (!loan) return alert('Comodato não encontrado na página atual.');
  $('#client-loan-edit-id').value = loan.id;
  $('#client-loan-edit-customer').value = loan.customer_name || '';
  $('#client-loan-edit-topsapp').value = loan.topsapp_code || '';
  $('#client-loan-edit-note').value = '';
  $('#client-loan-edit-all').checked = false;
  $('#client-loan-edit-all-group').hidden = currentUser?.role !== 'admin' || !loan.topsapp_code;
  $('#client-loan-edit-dialog').showModal();
}

$('#client-loan-edit-form').onsubmit = async event => {
  event.preventDefault();
  const payload = {p_loan_id:$('#client-loan-edit-id').value, p_customer_name:$('#client-loan-edit-customer').value.trim(), p_topsapp_code:$('#client-loan-edit-topsapp').value.trim(), p_note:$('#client-loan-edit-note').value.trim() || null};
  if (!payload.p_customer_name || !payload.p_topsapp_code) return alert('Informe o nome e o código TopSapp do cliente.');
  const button = event.currentTarget.querySelector('button[type="submit"]');
  if (button.disabled) return;
  // Correção em lote: só o nome muda; o código continua o do comodato aberto.
  const renameAll = !$('#client-loan-edit-all-group').hidden && $('#client-loan-edit-all').checked;
  const current = state.clientLoans.find(item => item.id === payload.p_loan_id);
  if (renameAll && payload.p_topsapp_code !== String(current?.topsapp_code || '').trim()) {
    return alert('Para corrigir o nome em todos os comodatos, não altere o código TopSapp.');
  }
  const question = renameAll
    ? `Corrigir o nome em TODOS os comodatos ativos do código ${payload.p_topsapp_code}? Os encerrados não mudam.`
    : 'Confirma a alteração dos dados do cliente deste comodato?';
  if (!(await askConfirm(question))) return;
  button.disabled = true;
  const rpcName = renameAll ? 'rename_client_loans_v2' : 'update_client_loan_customer_v2';
  const params = renameAll
    ? { p_topsapp_code: payload.p_topsapp_code, p_customer_name: payload.p_customer_name, p_note: payload.p_note }
    : payload;
  clientLoanEditOperation = clientLoanOperation(clientLoanEditOperation, { rpcName, ...params });
  try {
    const {data, error} = await supabase.rpc(rpcName, {...params, p_operation_id:clientLoanEditOperation.id});
    if (error) return alert(error.message);
    clientLoanEditOperation = null;
    $('#client-loan-edit-dialog').close();
    alert(renameAll && Number(data) > 0 ? `Nome salvo em ${Number(data)} comodato(s).` : 'Dados do cliente salvos com sucesso.');
    await loadClientLoansPage();
    await loadClientLoanMetrics();
  } finally { button.disabled = false; }
};

$('#client-loan-form').onsubmit = async event => {
  event.preventDefault();
  const withoutUnit = $('#client-loan-no-unit').checked;
  const itemId = withoutUnit ? null : $('#client-loan-item').value;
  const customerName = $('#client-loan-customer-name').value.trim();
  const installedAt = installationTimestamp('#client-loan-issued-at');
  if (!installedAt) return setClientLoanError('Informe data e hora de instalação válidas, não futuras.');
  const topsappCode = $('#client-loan-topsapp').value.trim();
  const serialItem = state.serialItems.find(item => item.id === itemId);

  if (!withoutUnit && !serialItem) return setClientLoanError('Localize e selecione um equipamento disponível ou escolha registrar sem vínculo interno.');
  if (!withoutUnit && !['disponivel', 'com_colaborador', 'com_veiculo'].includes(serialItem.status)) return setClientLoanError('O equipamento precisa estar no almoxarifado, com um técnico ou em um veículo.');
  if (withoutUnit && !$('#client-loan-original-name').value.trim()) return setClientLoanError('Informe o nome do equipamento.');
  if (!customerName) return setClientLoanError('Informe o nome do cliente antes de registrar o comodato.');
  if (!topsappCode) return setClientLoanError('Informe o código TopSapp do cliente.');

  setClientLoanError('');
  const submitButton = $('#client-loan-form button[type="submit"]');
  submitButton.disabled = true;
  try {
    const payload = {
      p_serial_item_id: itemId, p_installed_at: installedAt,
      p_customer_name: customerName,
      p_topsapp_code: topsappCode,
      p_customer_document: $('#client-loan-document').value.trim() || null,
      p_customer_phone: $('#client-loan-phone').value.trim() || null,
      p_customer_address: $('#client-loan-address').value.trim() || null,
      p_customer_reference: $('#client-loan-reference').value.trim() || null,
      p_note: $('#client-loan-note').value.trim() || null,
      p_equipment_name: withoutUnit ? $('#client-loan-original-name').value.trim() : null,
      p_asset_tag: withoutUnit ? $('#client-loan-original-asset').value.trim() || null : null,
      p_serial_number: withoutUnit ? $('#client-loan-original-serial').value.trim() || null : null,
      p_mac_address: withoutUnit ? $('#client-loan-original-mac').value.trim() || null : null
    };
    clientLoanCreateOperation = clientLoanOperation(clientLoanCreateOperation, payload);
    const { error } = await supabase.rpc('create_client_loan_v2', {...payload, p_operation_id:clientLoanCreateOperation.id});
    if (error) throw error;
    clientLoanCreateOperation = null;
    $('#client-loan-dialog').close();
    alert('Comodato registrado com sucesso.');
    await load();
    view('client-loans');
  } catch (error) {
    setClientLoanError(error?.message || 'Não foi possível registrar o comodato. Tente novamente.');
  } finally {
    submitButton.disabled = false;
  }
};


$('#client-loan-import-form').onsubmit = async event => {
  event.preventDefault();
  try { await importClientLoanExcelRows(); } catch (error) { alert(error.message); }
};

$('#return-client-loan-form').onsubmit = async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type="submit"]');
  if (button.disabled) return;
  const payload = {
    p_loan_id: $('#return-client-loan-id').value,
    p_condition: $('#return-client-condition').value,
    p_lab_id: $('#return-client-lab').required ? $('#return-client-lab').value : null,
    p_return_note: $('#return-client-loan-note').value.trim() || null
  };
  clientLoanReturnOperation = clientLoanOperation(clientLoanReturnOperation, payload);
  button.disabled = true;
  try {
    const { error } = await supabase.rpc('return_client_loan_v2', {...payload, p_operation_id:clientLoanReturnOperation.id});
    if (error) return alert(error.message);
    clientLoanReturnOperation = null;
    $('#return-client-loan-dialog').close();
    alert('Devolução registrada com sucesso.');
    await load();
    view('client-loans');
  } finally { button.disabled = false; }
};

$('#inventory-start-form').onsubmit = async event => {
  event.preventDefault();
  try {
    const { error } = await supabase.rpc('start_inventory', {
      p_title: $('#inventory-name').value.trim(),
      p_category: $('#inventory-category').value || null
    });
    if (error) throw error;
    $('#inventory-start-dialog').close();
    await load();
    view('inventory');
  } catch (error) {
    alert(error.message);
  }
};

$('#user-form').onsubmit = async event => {
  event.preventDefault(); const errorText = $('#user-error'); errorText.hidden = true;
  try {
    await invokeAdminFunction('admin-users', 'POST', { name:$('#user-name').value, email:$('#user-email').value, password:$('#user-password').value, role:$('#user-role').value });
    event.target.reset(); $('#user-dialog').close(); await loadUsers(); renderUsers(); alert('Usuário criado com sucesso.');
  } catch (error) { errorText.textContent = error.message; errorText.hidden = false; }
};

$('#login-form').onsubmit = async event => {
  event.preventDefault(); setLoginMessage();
  const { data, error } = await supabase.auth.signInWithPassword({ email:$('#login-email').value, password:$('#login-password').value });
  if (error) {
    console.error('[Login] Falha de autenticação.', { code:error.code, status:error.status, message:error.message });
    setLoginMessage(loginErrorMessage(error));
    return;
  }
  setPasswordRecoveryMode(false);
  $('#auth-gate').hidden = true; await start(data.session);
};

$('#toggle-login-password').onclick = event => togglePasswordVisibility('#login-password', event.currentTarget);
$('#toggle-reset-password').onclick = event => togglePasswordVisibility('#reset-password', event.currentTarget);
$('#forgot-password').onclick = async () => {
  const email = $('#login-email').value.trim();
  if (!email) {
    setLoginMessage('Informe seu e-mail para receber o link de recuperação.');
    return $('#login-email').focus();
  }
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/` });
  if (error) return setLoginMessage(error.message);
  setLoginMessage('Se este e-mail estiver cadastrado, enviaremos um link para criar uma nova senha.', 'success');
};

$('#reset-password-form').onsubmit = async event => {
  event.preventDefault();
  const errorText = $('#reset-password-error');
  errorText.hidden = true;
  const password = $('#reset-password').value;
  if (password !== $('#reset-password-confirmation').value) {
    errorText.textContent = 'As senhas não são iguais.';
    errorText.hidden = false;
    return;
  }
  const { error } = await supabase.auth.updateUser({ password, data: { password_changed: true } });
  if (error) {
    errorText.textContent = error.code === 'same_password' ? 'A nova senha precisa ser diferente da provisória.' : error.message;
    errorText.hidden = false;
    return;
  }
  setPasswordRecoveryMode(false);
  event.target.reset();
  $('#reset-password-dialog').close();
  window.history.replaceState({}, document.title, window.location.pathname);
  const { data: { session } } = await supabase.auth.getSession();
  $('#auth-gate').hidden = true;
  if (session) await start(session);
};

$('#reset-password-dialog').addEventListener('cancel', event => event.preventDefault());

const todayLabel = $('#today');
if (todayLabel) todayLabel.textContent = new Date().toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'long', year:'numeric' });
render();
supabase.auth.onAuthStateChange(event => {
  if (event !== 'PASSWORD_RECOVERY') return;
  setPasswordRecoveryMode(true);
  openPasswordReset();
});

async function initializeAuthentication() {
  const url = new URL(window.location.href);
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const recoveryInUrl = hashParams.get('type') === 'recovery' || url.searchParams.get('type') === 'recovery';
  const code = url.searchParams.get('code');
  const tokenHash = url.searchParams.get('token_hash');
  const accessToken = hashParams.get('access_token');
  const refreshToken = hashParams.get('refresh_token');
  let session = null;

  // Links mais novos do Supabase usam "code" (PKCE); alguns modelos de e-mail
  // ainda usam token_hash ou tokens na âncora da URL. Todos precisam ser
  // convertidos em uma sessão antes de abrir o formulário de nova senha.
  if (accessToken && refreshToken) {
    const { data, error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (error) {
      $('#auth-gate').hidden = false;
      setLoginMessage('Este link de recuperação expirou ou já foi utilizado. Solicite um novo link.');
      return;
    }
    session = data.session;
    setPasswordRecoveryMode(true);
    window.history.replaceState({}, document.title, window.location.pathname);
  } else if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      $('#auth-gate').hidden = false;
      setLoginMessage('Este link de recuperação expirou ou já foi utilizado. Solicite um novo link.');
      return;
    }
    session = data.session;
    setPasswordRecoveryMode(true);
    window.history.replaceState({}, document.title, window.location.pathname);
  } else if (tokenHash && recoveryInUrl) {
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' });
    if (error) {
      $('#auth-gate').hidden = false;
      setLoginMessage('Este link de recuperação expirou ou já foi utilizado. Solicite um novo link.');
      return;
    }
    session = data.session;
    setPasswordRecoveryMode(true);
    window.history.replaceState({}, document.title, window.location.pathname);
  } else {
    ({ data: { session } } = await supabase.auth.getSession());
  }

  if (session && (passwordRecoveryMode || recoveryInUrl || sessionStorage.getItem(passwordRecoveryStorageKey) === '1')) {
    setPasswordRecoveryMode(true);
    openPasswordReset();
  } else if (session) {
    await start(session);
  } else {
    $('#auth-gate').hidden = false;
  }
}

await initializeAuthentication();
