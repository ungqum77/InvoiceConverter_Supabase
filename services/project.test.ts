// 실행: node services/project.test.ts   (Node 23.6+ 는 TypeScript 를 그대로 실행한다)
import assert from 'node:assert/strict';
import { classifyProject, summarizeProjects, supplierOn } from './project.ts';

// 문서 8장 테스트
assert.equal(classifyProject('SUP-0001-P0059'), 'KITO');
assert.equal(classifyProject('P263-DEFAULT'), 'DAON');
assert.equal(classifyProject('P532-001'), 'DAON');
assert.equal(classifyProject(' sup-0001-p0077 '), 'KITO');
assert.equal(classifyProject('ABC-123'), 'UNKNOWN');
assert.equal(classifyProject(''), 'UNKNOWN');
assert.equal(classifyProject(undefined), 'UNKNOWN');
assert.equal(classifyProject('P263'), 'UNKNOWN');      // 옵션이 없으면 다온 형식이 아니다
assert.equal(classifyProject('PX-1'), 'UNKNOWN');

const mixed = summarizeProjects(['SUP-0001-P0001', 'P263-DEFAULT', 'XYZ', '']);
assert.equal(mixed.mixed, true);
assert.deepEqual(mixed.unknown, [['XYZ', 1], ['(SKU 칸이 비어 있음)', 1]]);
assert.equal(summarizeProjects(['P1-A', 'P2-B', 'odd']).project, 'DAON');

// 공급처 이력: 삼다수는 2026-10-28 부터 금농
const h = [
  { sku: 'P266-DEFAULT', supplierName: '창원시축산농협', effectiveFrom: '2000-01-01' },
  { sku: 'P266-DEFAULT', supplierName: '금농', effectiveFrom: '2026-10-28' },
];
assert.equal(supplierOn(h, 'P266-DEFAULT', '2026-09-23')?.supplierName, '창원시축산농협');
assert.equal(supplierOn(h, 'p266-default', '2026-10-28')?.supplierName, '금농');
assert.equal(supplierOn(h, 'P999-DEFAULT', '2026-12-01'), undefined);

console.log('project.test.ts OK');
