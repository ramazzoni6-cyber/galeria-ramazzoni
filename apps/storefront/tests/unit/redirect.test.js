import assert from 'node:assert/strict';
import { test } from 'node:test';
import { redirectTarget } from '../../src/redirect.js';

const loc = (href) => { const u = new URL(href); return { hostname: u.hostname, pathname: u.pathname, search: u.search, hash: u.hash }; };

test('endereço antigo vai para ramazzoni.com.br mantendo caminho, parâmetros e #', () => {
  assert.equal(redirectTarget(loc('https://fancy-sound-d983.dherikjcamargo.workers.dev/?pedido=7&pagamento=ok')), 'https://ramazzoni.com.br/?pedido=7&pagamento=ok');
  assert.equal(redirectTarget(loc('https://fancy-sound-d983.dherikjcamargo.workers.dev/privacidade#x')), 'https://ramazzoni.com.br/privacidade#x');
});

test('domínio novo, prévias e computador local não são redirecionados', () => {
  for (const h of ['https://ramazzoni.com.br/', 'https://www.ramazzoni.com.br/', 'https://abc123-fancy-sound-d983.dherikjcamargo.workers.dev/', 'http://localhost:5173/']) {
    assert.equal(redirectTarget(loc(h)), null, h);
  }
});
