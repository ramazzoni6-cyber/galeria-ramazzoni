import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isPositiveInteger,
  safeParseStorageJSON,
  validateExternalUrl,
  validateProductSelection,
} from '../../src/utils/Validation.js';
import {
  formatBagCountLabel,
  formatCentsToBRL,
  formatStationCode,
} from '../../src/utils/Formatters.js';
import { PRODUCTS, STATIONS, getProductById } from '../../src/data/products.js';
import { BagStore } from '../../src/state/BagStore.js';
import { QualityManager } from '../../src/performance/QualityManager.js';

function createMockLocalStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, val) {
      map.set(key, String(val));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

test('Catálogo possui as 7 estações (00 a 06) e 5 exposições sinalizadas', () => {
  assert.equal(STATIONS.length, 7);
  assert.equal(PRODUCTS.length, 5);
  assert.equal(STATIONS[0].code, '00');
  assert.equal(STATIONS[6].code, '06');
  for (const prod of PRODUCTS) {
    assert.ok(Number.isInteger(prod.priceCents) && prod.priceCents > 0);
    assert.ok(prod.colors.length >= 1);
    assert.ok(prod.sizes.length >= 1);
  }
});

test('Validation bloqueia protocolos inseguros e domínios não aprovados', () => {
  assert.equal(validateExternalUrl('javascript:alert(1)').valid, false);
  assert.equal(validateExternalUrl('data:text/html,<script>alert(1)</script>').valid, false);
  assert.equal(validateExternalUrl('http://ramazzoni.com.br/produto').valid, false);
  assert.equal(validateExternalUrl('https://evil-attacker.example.com/phish').valid, false);
  assert.equal(validateExternalUrl('https://user:pass@ramazzoni.com.br/').valid, false);

  const validCheck = validateExternalUrl('https://www.ramazzoni.com.br/colecao');
  assert.equal(validCheck.valid, true);
  assert.equal(validCheck.url, 'https://www.ramazzoni.com.br/colecao');
});

test('Validation exige cor e tamanho válidos antes de aprovar variante', () => {
  const moletom = getProductById('rmz-01-moletom-gola');
  assert.equal(validateProductSelection(moletom, { colorId: 'preto-onix', size: null }).valid, false);
  assert.equal(validateProductSelection(moletom, { colorId: 'cor-falsa', size: 'M' }).valid, false);
  assert.equal(validateProductSelection(moletom, { colorId: 'preto-onix', size: 'XXG' }).valid, false);

  const ok = validateProductSelection(moletom, { colorId: 'preto-onix', size: 'G' });
  assert.equal(ok.valid, true);
  assert.equal(ok.variant.sku, 'RMZ-PROVISORIO-001-PRT-G');
  assert.equal(isPositiveInteger(2), true);
  assert.equal(isPositiveInteger(0), false);
  assert.equal(isPositiveInteger(-3), false);
  assert.equal(isPositiveInteger(1.5), false);
});

test('Formatters formata centavos em BRL e códigos de estação corretamente', () => {
  const formatted = formatCentsToBRL(24990);
  assert.match(formatted, /249,90/);
  assert.equal(formatStationCode(1), '01');
  assert.equal(formatBagCountLabel(0), 'Sacola demonstrativa vazia');
  assert.equal(formatBagCountLabel(2), '2 itens na sacola demonstrativa');
});

test('BagStore persiste variantes, soma subtotal e se recupera de localStorage adulterado', () => {
  globalThis.window = {
    localStorage: createMockLocalStorage({
      ramazzoni_gallery_bag_v1: '{"version":1,"items":[{"productId":"HACK","colorId":"x","size":"Z","quantity":999}]}',
    }),
  };

  const store = new BagStore();
  let snap = store.getDetailedSnapshot();
  assert.equal(snap.recoveredFromCorruption, true);
  assert.equal(snap.totalItems, 0);

  // Rejeita sem tamanho
  const badAdd = store.addItem('rmz-01-moletom-gola', { colorId: 'preto-onix', size: null });
  assert.equal(badAdd.ok, false);

  // Adiciona variante válida e soma subtotal em centavos
  const okAdd = store.addItem('rmz-01-moletom-gola', { colorId: 'preto-onix', size: 'M', quantity: 2 });
  assert.equal(okAdd.ok, true);

  snap = store.getDetailedSnapshot();
  assert.equal(snap.totalItems, 2);
  assert.equal(snap.subtotalCents, 24990 * 2);

  // Verifica recuperação contra JSON malformado
  globalThis.window.localStorage.setItem('ramazzoni_gallery_bag_v1', '{corrupted-json');
  const reloaded = new BagStore();
  assert.equal(reloaded.getDetailedSnapshot().totalItems, 0);
  assert.equal(safeParseStorageJSON('{bad').ok, false);
});

test('QualityManager inicia conservador e aplica histerese antes de mudar perfil', () => {
  const qm = new QualityManager({ initialProfile: 'balanced' });
  assert.equal(qm.getProfile().id, 'balanced');

  // FPS alto por apenas 1 segundo não deve promover perfil prematuramente
  qm.evaluate({ ready: true, fps: 60, avgFrameMs: 16.6 }, 1000);
  qm.evaluate({ ready: true, fps: 60, avgFrameMs: 16.6 }, 2500);
  assert.equal(qm.getProfile().id, 'balanced');

  // Sustentado após janela de histerese (>= 3600ms) promove para 'high'
  qm.evaluate({ ready: true, fps: 60, avgFrameMs: 16.6 }, 4700);
  assert.equal(qm.getProfile().id, 'high');

  // Queda sustentada após cooldown reduz para 'balanced'
  qm.evaluate({ ready: true, fps: 30, avgFrameMs: 33.3 }, 9000);
  qm.evaluate({ ready: true, fps: 30, avgFrameMs: 33.3 }, 10800);
  assert.equal(qm.getProfile().id, 'balanced');
});
