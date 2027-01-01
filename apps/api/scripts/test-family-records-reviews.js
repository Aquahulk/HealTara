// Unit tests for family/records validation (no DB needed).
// Run after building the API:  npx tsc && node scripts/test-family-records-reviews.js
const assert = require('assert');
const {
  validateFamilyMemberInput,
  validateRecordMeta,
  validateRecordFile,
  safeFileName,
  MAX_RECORD_FILE_BYTES,
} = require('../dist/routes/patientFamilyRecords');

let passed = 0;
const check = (name, fn) => { fn(); passed += 1; console.log(`ok - ${name}`); };

// Family member validation
check('valid family member', () => {
  const { error, value } = validateFamilyMemberInput({
    name: '  Asha Devi ', relation: 'Mother', age: 58, bloodGroup: 'o+', phone: '9876543210',
  });
  assert.strictEqual(error, undefined);
  assert.strictEqual(value.name, 'Asha Devi');
  assert.strictEqual(value.bloodGroup, 'O+');
});
check('family member requires name + relation', () => {
  assert.ok(validateFamilyMemberInput({ relation: 'Son' }).error);
  assert.ok(validateFamilyMemberInput({ name: 'X' }).error);
});
check('family member age/blood/phone validation', () => {
  assert.ok(validateFamilyMemberInput({ name: 'X', relation: 'Son', age: 200 }).error);
  assert.ok(validateFamilyMemberInput({ name: 'X', relation: 'Son', age: 4.5 }).error);
  assert.ok(validateFamilyMemberInput({ name: 'X', relation: 'Son', bloodGroup: 'Z+' }).error);
  assert.ok(validateFamilyMemberInput({ name: 'X', relation: 'Son', phone: '123' }).error);
});
check('dob derives age and rejects future dob', () => {
  const { value } = validateFamilyMemberInput({ name: 'X', relation: 'Son', dateOfBirth: '2016-01-01' });
  assert.ok(value.age >= 9 && value.age <= 12);
  assert.ok(validateFamilyMemberInput({ name: 'X', relation: 'Son', dateOfBirth: '2999-01-01' }).error);
});

// Record metadata validation
check('record meta defaults + type check', () => {
  assert.strictEqual(validateRecordMeta({ title: 'CBC' }).value.recordType, 'OTHER');
  assert.ok(validateRecordMeta({ title: 'CBC', recordType: 'HACK' }).error);
  assert.ok(validateRecordMeta({}).error);
});
check('externalUrl must be https', () => {
  assert.ok(validateRecordMeta({ title: 'X', externalUrl: 'http://evil.example/x' }).error);
  assert.ok(validateRecordMeta({ title: 'X', externalUrl: 'javascript:alert(1)' }).error);
  assert.strictEqual(
    validateRecordMeta({ title: 'X', externalUrl: 'https://example.com/r.pdf' }).error, undefined);
});

// Record file validation (type, extension, size, magic bytes)
const pdf = Buffer.from('%PDF-1.7 rest');
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
check('allowed files pass', () => {
  assert.strictEqual(validateRecordFile('application/pdf', 'report.pdf', pdf.length, pdf), null);
  assert.strictEqual(validateRecordFile('image/png', 'scan.png', png.length, png), null);
  assert.strictEqual(validateRecordFile('image/jpeg', 'photo.jpg', jpg.length, jpg), null);
});
check('spoofed / dangerous files rejected', () => {
  assert.ok(validateRecordFile('application/pdf', 'report.pdf', png.length, png)); // magic mismatch
  assert.ok(validateRecordFile('text/html', 'x.html', 10, Buffer.from('<html>')));
  assert.ok(validateRecordFile('application/pdf', 'report.exe', pdf.length, pdf));
  assert.ok(validateRecordFile('image/png', 'scan.png', MAX_RECORD_FILE_BYTES + 1, png));
  assert.ok(validateRecordFile('image/png', 'scan.png', 0, png));
});
check('safeFileName strips paths and header-unsafe chars', () => {
  assert.strictEqual(safeFileName('../../etc/passwd'), 'passwd');
  assert.strictEqual(safeFileName('a"b\r\n.pdf'), 'a_b_.pdf');
  assert.strictEqual(safeFileName(''), 'record');
});

console.log(`\n${passed} checks passed`);

process.exit(0);
