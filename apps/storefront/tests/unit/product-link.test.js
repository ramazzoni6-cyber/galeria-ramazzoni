import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchWithProduct, slugFromSearch } from '../../src/data/ProductLink.js';

test('link do produto: lê só um nome de peça válido', () => {
  assert.equal(slugFromSearch('?produto=moletom-3-ziper'), 'moletom-3-ziper');
  assert.equal(slugFromSearch('?mode=3d&produto=moletom-gola'), 'moletom-gola');
  for (const bad of ['', '?produto=', '?produto=<script>', '?produto=../x', '?produto=Moletom']) assert.equal(slugFromSearch(bad), null, bad);
});

test('link do produto: põe e tira sem perder o resto do endereço', () => {
  assert.equal(searchWithProduct('', 'moletom-gola'), '?produto=moletom-gola');
  assert.equal(searchWithProduct('?mode=3d', 'moletom-gola'), '?mode=3d&produto=moletom-gola');
  assert.equal(searchWithProduct('?mode=3d&produto=moletom-gola', null), '?mode=3d');
  assert.equal(searchWithProduct('?produto=moletom-gola', null), '');
});
