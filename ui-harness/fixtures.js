// Dados INVENTADOS para verificação visual. Nada aqui vem do banco real.
const day = 24 * 3600 * 1000;
const ago = d => new Date(Date.now() - d * day).toISOString();
const ahead = d => new Date(Date.now() + d * day).toISOString();
const id = (p, n) => `${p}-0000-0000-0000-${String(n).padStart(12, '0')}`;

const products = [
  ['Cabo de rede Cat5e 305m', 'CAB-001', 'Insumos', 'caixa', 12, 3, 280.0, 'quantidade'],
  ['Conector RJ45', 'CON-002', 'Insumos', 'unidade', 480, 100, 0.8, 'quantidade'],
  ['Alicate de crimpagem', 'FER-003', 'Ferramentas', 'unidade', 4, 1, 0, 'quantidade'],
  ['Roteador Modelo A', 'ROT-004', 'Equipamentos', 'unidade', 2, 5, 0, 'serializado'],
  ['ONU Modelo B', 'ONU-005', 'Equipamentos', 'unidade', 30, 10, 0, 'serializado'],
  ['Caixa de emenda óptica', 'CXE-006', 'Equipamentos', 'unidade', 7, 0, 0, 'quantidade'],
  ['Camisa técnica M', 'UNI-007', 'Produtos', 'unidade', 8, 0, 0, 'quantidade'],
  ['Capacete', 'EPI-008', 'EPI', 'unidade', 3, 1, 55.0, 'quantidade'],
  ['Luva vaqueta', 'EPI-009', 'EPI', 'unidade', 0, 2, 12.5, 'quantidade'],
  ['Fita isolante', 'INS-010', 'Insumos', 'unidade', 40, 10, 4.5, 'quantidade'],
  ['Abraçadeira de nylon', 'INS-011', 'Insumos', 'pacote', 21, 5, 0, 'quantidade'],
  ['Máquina de fusão', 'FER-012', 'Ferramentas', 'unidade', 1, 0, 0, 'serial'],
  ['Óculos de proteção', 'EPI-013', 'EPI', 'unidade', 5, 2, 9.0, 'quantidade'],
].map((p, i) => ({
  id: id('p', i + 1), name: p[0], code: p[1], category: p[2], unit: p[3], stock: p[4],
  minimum_stock: p[5], average_cost: p[6], tracking_mode: p[7], is_active: true,
  brand: null, model: null, description: null, requires_ca: p[2] === 'EPI',
  ca_number: p[2] === 'EPI' ? '12345' : null, ca_expiry_date: p[2] === 'EPI' ? ahead({ 'EPI-008': 12, 'EPI-013': -20 }[p[1]] ?? 900).slice(0, 10) : null,
  reorder_point: null, image_url: null, created_at: ago(90), updated_at: ago(1),
}));

const collaborators = ['Técnico Um', 'Técnico Dois', 'Gerente Teste'].map((name, i) => ({
  id: id('c', i + 1), name, cpf: null, job_title: i === 2 ? 'Gerente' : 'Técnico', department: i === 2 ? 'Administrativo' : 'Operações',
  phone: null, active: true, created_at: ago(80), updated_at: ago(80),
}));
const vehicles = ['Carro 1', 'Carro 2'].map((name, i) => ({
  id: id('v', i + 1), name, plate: `AAA${i}A00`, responsible_id: null, active: true, created_at: ago(80), updated_at: ago(80),
}));
const stock_locations = [
  { id: id('l', 1), name: 'Almoxarifado Central', location_type: 'central', collaborator_id: null, vehicle_id: null, active: true },
  { id: id('l', 2), name: 'Oficina', location_type: 'laboratorio', collaborator_id: null, vehicle_id: null, active: true },
].map(l => ({ ...l, created_at: ago(80), updated_at: ago(80) }));

const technician_pendencies = [
  { n: 1, tech: 'Técnico Um', prod: 4, w: 40, due: 39 },
  { n: 2, tech: 'Técnico Dois', prod: 5, w: 20, due: 15 },
  { n: 3, tech: 'Técnico Um', prod: 5, w: 1, due: -1 },
  { n: 4, tech: 'Técnico Dois', prod: 4, w: 0.2, hoursLeft: 20, asset: '007136', serial: '2227207004941', mac: '00-EB-D8-54-2B-AC' },
  { n: 5, tech: 'Técnico Um', prod: 5, w: 0.8, hoursLeft: 5, asset: '007320', serial: 'TG5241-AAA', mac: '7C1CF1CA7EE7' },
  { n: 6, tech: 'Técnico Um', prod: 5, w: 0.1, hoursLeft: 72, asset: '007293', serial: null, mac: null },
  ...Array.from({ length: 10 }, (_, i) => ({ n: 20 + i, tech: i % 2 ? 'Técnico Dois' : 'Técnico Um', prod: 5, w: 0.1, hoursLeft: 100 + i, asset: `0080${i}0`, serial: `SN-LOTE-${i}`, mac: `AA-BB-CC-00-00-0${i}` })),
].map(p => ({
  id: id('t', p.n), movement_id: id('m', p.n), product_id: id('p', p.prod), quantity: 1, technician_name: p.tech,
  withdrawn_at: ago(p.w), due_at: p.hoursLeft ? new Date(Date.now() + p.hoursLeft * 3600 * 1000).toISOString() : p.due > 0 ? ago(p.due) : ahead(-p.due), work_order: null, mac_address: null,
  serial_number: null, asset_tag: null, note: null, resolution: 'aberta', finalized_at: null,
  created_by: 'u-admin', created_at: ago(p.w), updated_at: ago(p.w),
}));

const profiles = [
  { id: 'u-admin', full_name: 'Administrador Teste', role: 'admin' },
  { id: 'u-operador', full_name: 'Operador Teste', role: 'operador' },
];
const users = [
  { id: 'u-admin', email: 'admin@teste.invalid', full_name: 'Administrador Teste', role: 'admin', active: true },
  { id: 'u-operador', email: 'operador@teste.invalid', full_name: 'Operador Teste', role: 'operador', active: true },
];

// Lançamentos e empréstimos inventados, só para exercitar paginação e valores zerados.
const extraMovements = Array.from({ length: 60 }, (_, i) => ({
  id: id('m', 100 + i), movement_type: i % 2 ? 'entrada' : 'saida', field_usage: false,
  product_id: id('p', [1, 3, 11, 10][i % 4]), quantity: 1 + (i % 3), created_at: ago(1 + i * 0.5),
}));
const tool_loans = Array.from({ length: 30 }, (_, i) => ({
  id: id('tl', i + 1), serial_item_id: null, collaborator_id: id('c', 1 + (i % 2)),
  collaborator_name: i % 2 ? 'Técnico Dois' : 'Técnico Um', issued_at: ago(2 + i), due_at: ago(1.5 + i),
  returned_at: ago(1 + i), loan_type: 'ferramenta', note: null, created_at: ago(2 + i), updated_at: ago(1 + i),
}));

const openLoanFixtures = [20, 5, 72].map((h, i) => ({
  id: id('tl', 100 + i), serial_item_id: i === 0 ? id('s', 2) : null, collaborator_id: id('c', 1), collaborator_name: 'Técnico Um',
  issued_at: ago(0.1), due_at: new Date(Date.now() + h * 3600 * 1000).toISOString(),
  returned_at: null, loan_type: 'temporario', note: i === 0 ? 'Retirada para obra' : null, created_at: ago(0.1), updated_at: ago(0.1),
}));
const pendingUnitData = { 4: ['007136', '2227207004941', '00-EB-D8-54-2B-AC'], 5: ['007320', 'TG5241-AAA', '7C1CF1CA7EE7'], 6: ['007293', null, null],
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [20 + i, [`0080${i}0`, `SN-LOTE-${i}`, `AA-BB-CC-00-00-0${i}`]])) };
const pendingUnits = Object.entries(pendingUnitData).map(([n, [asset, serial, mac]]) => ({
  id: id('s', 10 + Number(n)), product_id: id('p', Number(n) === 4 ? 4 : 5), serial_number: serial, mac_address: mac, asset_tag: asset,
  status: 'com_colaborador', current_location_id: null, current_technician: 'Técnico', customer_name: null, created_at: ago(30), updated_at: ago(1),
}));
const technician_pending_items = Object.keys(pendingUnitData).map(n => ({
  pending_id: id('t', Number(n)), serial_item_id: id('s', 10 + Number(n)), created_at: ago(1),
}));

const serial_items = [{
  id: id('s', 1), product_id: id('p', 12), serial_number: 'MF-0001', mac_address: null, asset_tag: '007999',
  status: 'disponivel', current_location_id: id('l', 1), current_technician: null, customer_name: null, created_at: ago(60), updated_at: ago(60),
}, ...[
  [2, 5, '008101', 'SN-ONU-1', 'AA-11-22-33-44-01'], [3, 5, '008102', 'SN-ONU-2', 'AA-11-22-33-44-02'],
  [4, 4, '009101', 'SN-ROT-1', 'BB-11-22-33-44-01'], [5, 4, '009102', 'SN-ROT-2', 'BB-11-22-33-44-02'],
].map(([n, prod, asset, serial, mac]) => ({
  id: id('s', n), product_id: id('p', prod), serial_number: serial, mac_address: mac, asset_tag: asset,
  status: 'disponivel', current_location_id: id('l', 1), current_technician: null, customer_name: null, created_at: ago(20), updated_at: ago(20),
})), {
  id: id('s', 6), product_id: id('p', 5), serial_number: 'SN-INST-1', mac_address: 'CC-11-22-33-44-01', asset_tag: '008201',
  status: 'instalado_cliente', current_location_id: null, current_technician: null, customer_name: 'Cliente Teste Silva', created_at: ago(40), updated_at: ago(10),
}, ...pendingUnits];

const clientLoans = [
  { id: id('c', 1), serial_item_id: id('s', 6), customer_name: 'Cliente Teste Silva', customer_reference: 'CLI-0101', city: 'Teixeira', location_original: 'Cliente Teste Silva', installed_at: ago(40), issued_at: ago(40), returned_at: null, record_status: 'ativo', match_status: 'associado', equipment_name_original: 'ONU Modelo B', model_original: 'ONU-B', brand_original: 'Marca X', mac_original: 'CC-11-22-33-44-01', serial_original: 'SN-INST-1', asset_tag_original: '008201' },
  { id: id('c', 2), serial_item_id: null, customer_name: 'Maria Souza', customer_reference: null, city: 'Patos', location_original: 'Maria Souza', installed_at: ago(90), issued_at: ago(90), returned_at: null, record_status: 'pendente_analise', match_status: 'ambiguo', equipment_name_original: 'Roteador Modelo A', model_original: 'RT-A', brand_original: null, mac_original: 'DD-11-22-33-44-09', serial_original: null, asset_tag_original: null },
  { id: id('c', 3), serial_item_id: null, customer_name: 'João Pereira', customer_reference: 'CLI-0222', city: 'Teixeira', location_original: 'João Pereira', installed_at: ago(200), issued_at: ago(200), returned_at: ago(30), record_status: 'encerrado', match_status: 'associado', equipment_name_original: 'ONU Modelo B', model_original: 'ONU-B', brand_original: null, mac_original: 'EE-11-22-33-44-02', serial_original: 'SN-OLD-2', asset_tag_original: '007777' },
];

export const fixtures = {
  client_loans: clientLoans,
  profiles, users, products, collaborators, vehicles, stock_locations, technician_pendencies, serial_items, technician_pending_items,
  tool_loans: [...openLoanFixtures, ...tool_loans],
  serial_movements: [
    { id: id('sm', 1), serial_item_id: id('s', 1), action: 'entrada', previous_status: null, new_status: 'disponivel', recipient: null, created_at: ago(50) },
    { id: id('sm', 2), serial_item_id: id('s', 1), action: 'transferencia', previous_status: 'disponivel', new_status: 'com_colaborador', recipient: 'Técnico Um', created_at: ago(20) },
    { id: id('sm', 3), serial_item_id: id('s', 1), action: 'transferencia', previous_status: 'com_colaborador', new_status: 'disponivel', recipient: null, created_at: ago(5) },
  ],
  movements: [{ id: id('m', 1), movement_type: 'saida', field_usage: false, product_id: id('p', 4), quantity: 1, created_at: ago(40) }, ...extraMovements],
};
