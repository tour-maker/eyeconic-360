// The permission table: every role against every permission. No database, no server:  node tests/roles.mjs
import assert from 'node:assert/strict';
import { ROLES, can, rolesWith } from '../web/db/roles.mjs';

const expected = {
  guest: ['ownVisitor'], client: ['ownVisitor'], staff: ['scoreVisit'],
  admin: ['openAdmin', 'seeAllHistory', 'scoreVisit'],
  super: ['openAdmin', 'seeAllHistory', 'manageTeam', 'scoreVisit'],
};
const all = ['openAdmin', 'seeAllHistory', 'manageTeam', 'scoreVisit', 'ownVisitor'];
for (const role of ROLES) assert.deepEqual(all.filter((p) => can(role, p)), expected[role], role);
for (const role of ['editor', 'unknown', '', null, undefined]) assert.equal(all.some((p) => can(role, p)), false, String(role));
assert.equal(can('super', 'nope'), false);
assert.deepEqual(rolesWith('openAdmin'), ['admin', 'super']);
console.log('roles: all checks passed');
