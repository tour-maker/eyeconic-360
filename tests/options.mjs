// Which catalogue items fit which part of a room, no database. Run: node tests/options.mjs
import assert from 'node:assert/strict';
const web = new URL('../web/', import.meta.url);
const { matchFor, slugOf, groupOptions } = await import(new URL('db/options.mjs', web));

assert.equal(slugOf('Coffee_Table'), 'coffee-table');
assert.deepEqual(matchFor('floor'), { category: 'floor' });
assert.deepEqual(matchFor('wall'), { category: 'wall' });
assert.deepEqual(matchFor('coffee_table'), { types: ['coffee-table'] });
assert.deepEqual(matchFor('curtains'), { types: ['curtains', 'blinds'] });
assert.deepEqual(matchFor('chandelier'), { types: ['chandelier', 'pendant'] });
assert.deepEqual(matchFor('sofa'), { types: ['sofa'] });
assert.equal(matchFor(''), null);
assert.deepEqual(matchFor("sofa'; drop table"), { types: ['sofa-drop-table'] }, 'odd characters are stripped, never passed on');

const url = (k) => 'https://img.test/' + k;
const row = (o) => ({ type_slug: 'sofa', type_name: 'Sofa', variant_id: 'v1', variant_name: '3 seater', sub_name: null, variant_img: 'p/a.webp', variant_ver: 'abc', variant_status: 'approved', colour_id: null, ...o });
const g = groupOptions([
  row({ colour_id: 'c1', colour_name: 'Beige', colour_hex: '#d9c9a8', colour_img: 'p/c1.webp', colour_ver: null, colour_status: 'approved' }),
  row({ colour_id: 'c2', colour_name: 'Grey', colour_hex: '#888888', colour_img: 'p/c2.webp', colour_status: 'rejected' }),
  row({ variant_id: 'v2', variant_name: 'Empty', variant_img: null }),                                       // no picture, no colour: dropped
  row({ type_slug: 'armchair', type_name: 'Armchair', variant_id: 'v3', variant_img: 'p/arm.webp', variant_ver: null }),
  row({ type_slug: 'bin', type_name: 'Bin', variant_id: 'v4', variant_img: null }),                           // type with nothing pickable: dropped
], url);
assert.deepEqual(g.map((t) => t.slug), ['sofa', 'armchair']);
assert.equal(g[0].variants.length, 1);
assert.equal(g[0].variants[0].image, 'https://img.test/p/a.webp?v=abc', 'version added as ?v=');
assert.deepEqual(g[0].variants[0].colours.map((c) => [c.name, c.image]), [['Beige', 'https://img.test/p/c1.webp'], ['Grey', null]], 'a rejected picture is not shown');
assert.ok(!JSON.stringify(g).includes('price'));
console.log('options: all checks passed');
