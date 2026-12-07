// Dados INVENTADOS para verificação visual. Nada aqui vem do banco real.
const day = 24 * 3600 * 1000;
const ago = d => new Date(Date.now() - d * day).toISOString();
const ahead = d => new Date(Date.now() + d * day).toISOString();
const id = (p, n) => `${p}-0000-0000-0000-${String(n).padStart(12, '0')}`;

const products = [
  ['Cabo de rede Cat5e 305m', 'CAB-001', 'Insumos', 'caixa', 12, 3, 280.0, 'quantidade'],
  ['Conector RJ45', 'CON-002', 'Insumos', 'unidade', 480, 100, 0.8, 'quantidade'],
  ['Alicate de crimpagem', 'FER-003', 'Ferramentas', 'unidade', 4, 1, 0, 'quantidade'],
  ['Roteador Modelo A', 'ROT-004', 'Equipamentos', 'unidade', 2, 5, 0, 'serial'],
  ['ONU Modelo B', 'ONU-005', 'Equipamentos', 'unidade', 30, 10, 0, 'serial'],
  ['Caixa de emenda óptica', 'CXE-006', 'Equipamentos', 'unidade', 7, 0, 0, 'quantidade'],
  ['Camisa técnica M', 'UNI-007', 'Produtos', 'unidade', 8, 0, 0, 'quantidade'],
  ['Capacete', 'EPI-008', 'EPI', 'unidade', 3, 1, 55.0, 'quantidade'],
  ['Luva vaqueta', 'EPI-009', 'EPI', 'unidade', 0, 2, 12.5, 'quantidade'],
  ['Fita isolante', 'INS-010', 'Insumos', 'unidade', 40, 10, 4.5, 'quantidade'],
  ['Abraçadeira de nylon', 'INS-011', 'Insumos', 'pacote', 21, 5, 0, 'quantidade'],
  ['Máquina de fusão', 'FER-012', 'Ferramentas', 'unidade', 1, 0, 0, 'serial'],
].map((p, i) => ({
  id: id('p', i + 1), name: p[0], code: p[1], category: p[2], unit: p[3], stock: p[4],
  minimum_stock: p[5], average_cost: p[6], tracking_mode: p[7], is_active: true,
  brand: null, model: null, description: null, requires_ca: p[2] === 'EPI',
  ca_number: p[2] === 'EPI' ? '12345' : null, ca_expiry: p[2] === 'EPI' ? ahead(900).slice(0, 10) : null,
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
].map(p => ({
  id: id('t', p.n), movement_id: id('m', p.n), product_id: id('p', p.prod), quantity: 1, technician_name: p.tech,
  withdrawn_at: ago(p.w), due_at: p.due > 0 ? ago(p.due) : ahead(-p.due), work_order: null, mac_address: null,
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

export const fixtures = {
  profiles, users, products, collaborators, vehicles, stock_locations, technician_pendencies, tool_loans,
  movements: [{ id: id('m', 1), movement_type: 'saida', field_usage: false, product_id: id('p', 4), quantity: 1, created_at: ago(40) }, ...extraMovements],
};
