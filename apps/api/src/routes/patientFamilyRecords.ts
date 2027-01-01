// ============================================================================
// 👨‍👩‍👧 PATIENT FAMILY MEMBERS + MEDICAL RECORDS VAULT
// ============================================================================
// Auth-only, owner-only CRUD:
//   /api/patient/family   GET, POST, PUT /:id, DELETE /:id
//   /api/patient/records  GET, POST (multipart upload OR JSON metadata),
//                         PUT /:id, DELETE /:id, GET /:id/download
//
// Privacy: record files are stored as BYTEA in the database and are ONLY
// served through the authenticated download endpoint below (owner, or the
// doctor the patient explicitly shared with). They are never written to the
// public /uploads static directory. Uploads are type/size validated and the
// file signature (magic bytes) must match the declared type.
//
// The tables are ensured at runtime (same pattern as comments/WhatsApp) so
// production works before the Prisma migration is applied; all queries here
// are raw SQL so a stale generated Prisma client cannot break them.
// ============================================================================
import express, { Request, Response, Router } from 'express';
import multer from 'multer';
import { prisma } from '../db';
import { authMiddleware } from '../middleware/authMiddleware';

export const MAX_RECORD_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_FAMILY_MEMBERS = 20;
export const RECORD_TYPES = [
  'LAB_REPORT', 'PRESCRIPTION', 'SCAN', 'DISCHARGE_SUMMARY', 'VACCINATION', 'OTHER',
] as const;
export const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'] as const;

// mime -> allowed extensions + magic-byte check
const ALLOWED_FILES: Record<string, { exts: string[]; magic: (b: Buffer) => boolean }> = {
  'application/pdf': {
    exts: ['pdf'],
    magic: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  },
  'image/png': {
    exts: ['png'],
    magic: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  'image/jpeg': {
    exts: ['jpg', 'jpeg'],
    magic: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  'image/webp': {
    exts: ['webp'],
    magic: (b) =>
      b.length > 12 &&
      b.subarray(0, 4).toString('latin1') === 'RIFF' &&
      b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
};

export function validateRecordFile(
  mimeType: string,
  fileName: string,
  size: number,
  head?: Buffer,
): string | null {
  const spec = ALLOWED_FILES[String(mimeType || '').toLowerCase()];
  if (!spec) return 'Only PDF, PNG, JPG or WebP files are allowed';
  const ext = String(fileName || '').split('.').pop()?.toLowerCase() || '';
  if (!spec.exts.includes(ext)) return 'File extension does not match its type';
  if (!Number.isFinite(size) || size <= 0) return 'File is empty';
  if (size > MAX_RECORD_FILE_BYTES) return 'File must be 5 MB or smaller';
  if (head && !spec.magic(head)) return 'File content does not match its type';
  return null;
}

const clean = (v: any, max: number): string | null =>
  typeof v === 'string' ? v.trim().slice(0, max) || null : null;

export interface FamilyMemberInput {
  name: string; relation: string; age: number | null; dateOfBirth: Date | null;
  gender: string | null; bloodGroup: string | null; phone: string | null;
  allergies: string | null; conditions: string | null; isPrimary: boolean;
}

export function validateFamilyMemberInput(body: any): { error?: string; value?: FamilyMemberInput } {
  const b = body || {};
  const name = clean(b.name, 100);
  const relation = clean(b.relation, 50);
  if (!name) return { error: 'Name is required' };
  if (!relation) return { error: 'Relation is required (e.g. Mother, Son, Spouse)' };

  let age: number | null = null;
  if (b.age !== undefined && b.age !== null && b.age !== '') {
    age = Number(b.age);
    if (!Number.isInteger(age) || age < 0 || age > 120) return { error: 'Age must be between 0 and 120' };
  }
  let dateOfBirth: Date | null = null;
  const dobRaw = b.dateOfBirth ?? b.dob;
  if (dobRaw) {
    dateOfBirth = new Date(String(dobRaw));
    if (Number.isNaN(dateOfBirth.getTime()) || dateOfBirth.getTime() > Date.now()) {
      return { error: 'Date of birth must be a valid past date' };
    }
    if (age === null) {
      age = Math.floor((Date.now() - dateOfBirth.getTime()) / (365.25 * 24 * 3600 * 1000));
    }
  }
  const bloodGroup = clean(b.bloodGroup, 10);
  if (bloodGroup && !(BLOOD_GROUPS as readonly string[]).includes(bloodGroup.toUpperCase())) {
    return { error: 'Invalid blood group' };
  }
  const phone = clean(b.phone, 20);
  if (phone && phone.replace(/\D/g, '').length < 10) return { error: 'Phone must have at least 10 digits' };

  return {
    value: {
      name, relation, age, dateOfBirth,
      gender: clean(b.gender, 30),
      bloodGroup: bloodGroup ? bloodGroup.toUpperCase() : null,
      phone,
      allergies: clean(b.allergies, 500),
      conditions: clean(b.conditions, 500),
      isPrimary: b.isPrimary === true || b.isPrimary === 'true',
    },
  };
}

export function validateRecordMeta(body: any): {
  error?: string;
  value?: { title: string; recordType: string; notes: string | null; recordDate: Date | null; externalUrl: string | null };
} {
  const b = body || {};
  const title = clean(b.title, 150);
  if (!title) return { error: 'Title is required (e.g. Blood test report)' };
  const recordType = String(b.recordType || 'OTHER').toUpperCase();
  if (!(RECORD_TYPES as readonly string[]).includes(recordType)) {
    return { error: `recordType must be one of ${RECORD_TYPES.join(', ')}` };
  }
  let recordDate: Date | null = null;
  if (b.recordDate) {
    recordDate = new Date(String(b.recordDate));
    if (Number.isNaN(recordDate.getTime())) return { error: 'recordDate must be a valid date' };
  }
  const externalUrl = clean(b.externalUrl, 1000);
  if (externalUrl && !/^https:\/\//i.test(externalUrl)) {
    return { error: 'externalUrl must be an https:// link' };
  }
  return { value: { title, recordType, notes: clean(b.notes, 1000), recordDate, externalUrl } };
}

/** Strip anything path-like / header-unsafe from a client-supplied file name. */
export function safeFileName(name: string): string {
  const base = String(name || 'record').split(/[\\/]/).pop() || 'record';
  return base.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'record';
}

// ---------------------------------------------------------------------------
// Runtime schema ensure (idempotent; mirrors migration 20270101_family_records)
// ---------------------------------------------------------------------------
let ensurePromise: Promise<void> | null = null;
export function ensureFamilyRecordsSchema(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "family_members" (
        "id" SERIAL PRIMARY KEY,
        "user_id" INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "name" TEXT NOT NULL, "relation" TEXT NOT NULL, "age" INTEGER,
        "date_of_birth" TIMESTAMP(3), "gender" TEXT, "blood_group" TEXT,
        "phone" TEXT, "allergies" TEXT, "conditions" TEXT,
        "is_primary" BOOLEAN NOT NULL DEFAULT false,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "family_members_user_id_idx" ON "family_members"("user_id")`);
      await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "medical_records" (
        "id" SERIAL PRIMARY KEY,
        "user_id" INTEGER NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "family_member_id" INTEGER REFERENCES "family_members"("id") ON DELETE SET NULL,
        "title" TEXT NOT NULL, "record_type" TEXT NOT NULL DEFAULT 'OTHER',
        "file_name" TEXT, "mime_type" TEXT, "file_size" INTEGER, "file_data" BYTEA,
        "external_url" TEXT, "notes" TEXT, "record_date" TIMESTAMP(3),
        "is_shared" BOOLEAN NOT NULL DEFAULT false,
        "shared_with_doctor_id" INTEGER REFERENCES "users"("id") ON DELETE SET NULL,
        "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`);
      await prisma.$executeRawUnsafe(
        `CREATE INDEX IF NOT EXISTS "medical_records_user_id_idx" ON "medical_records"("user_id")`);
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "family_member_id" INTEGER`);
      await prisma.$executeRawUnsafe(
        `ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "patient_name" TEXT`);
      // Null out any dangling family links (created before the FK existed);
      // the patient_name snapshot keeps the history readable.
      await prisma.$executeRawUnsafe(
        `UPDATE "appointments" SET family_member_id = NULL
         WHERE family_member_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM "family_members" fm WHERE fm.id = "appointments".family_member_id)`);
      await prisma.$executeRawUnsafe(`DO $$ BEGIN
        ALTER TABLE "appointments"
          ADD CONSTRAINT "appointments_family_member_id_fkey"
          FOREIGN KEY ("family_member_id") REFERENCES "family_members"("id") ON DELETE SET NULL;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;`);
    })().catch((e: any) => {
      ensurePromise = null; // allow a later request to retry
      throw e;
    });
  }
  return ensurePromise;
}

const FAMILY_COLS = `id, user_id AS "userId", name, relation, age,
  date_of_birth AS "dateOfBirth", gender, blood_group AS "bloodGroup", phone,
  allergies, conditions, is_primary AS "isPrimary",
  created_at AS "createdAt", updated_at AS "updatedAt"`;

const RECORD_COLS = `r.id, r.user_id AS "userId", r.family_member_id AS "familyMemberId",
  fm.name AS "familyMemberName", r.title, r.record_type AS "recordType",
  r.file_name AS "fileName", r.mime_type AS "mimeType", r.file_size AS "fileSize",
  (r.file_data IS NOT NULL) AS "hasFile", r.external_url AS "externalUrl",
  r.notes, r.record_date AS "recordDate", r.is_shared AS "isShared",
  r.shared_with_doctor_id AS "sharedWithDoctorId",
  r.created_at AS "createdAt", r.updated_at AS "updatedAt"`;

async function ownFamilyMember(userId: number, id: number): Promise<any | null> {
  const rows: any[] = await prisma.$queryRawUnsafe(
    `SELECT ${FAMILY_COLS} FROM "family_members" WHERE id = $1 AND user_id = $2`, id, userId);
  return rows[0] || null;
}

function parseId(v: any): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

// ---------------------------------------------------------------------------
// Family members router
// ---------------------------------------------------------------------------
export const familyRouter: Router = express.Router();
familyRouter.use(authMiddleware);

familyRouter.get('/', async (req: Request, res: Response) => {
  try {
    await ensureFamilyRecordsSchema();
    const rows = await prisma.$queryRawUnsafe(
      `SELECT ${FAMILY_COLS} FROM "family_members" WHERE user_id = $1
       ORDER BY is_primary DESC, created_at ASC`, req.user!.userId);
    return res.json({ success: true, data: rows });
  } catch (e) {
    console.error('list family error', e);
    return res.status(500).json({ message: 'Failed to load family members' });
  }
});

familyRouter.post('/', async (req: Request, res: Response) => {
  try {
    await ensureFamilyRecordsSchema();
    const { error, value } = validateFamilyMemberInput(req.body);
    if (error || !value) return res.status(400).json({ message: error });
    const userId = req.user!.userId;
    const countRows: any[] = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::int AS c FROM "family_members" WHERE user_id = $1`, userId);
    if ((countRows[0]?.c ?? 0) >= MAX_FAMILY_MEMBERS) {
      return res.status(400).json({ message: `You can add up to ${MAX_FAMILY_MEMBERS} family members` });
    }
    if (value.isPrimary) {
      await prisma.$executeRawUnsafe(
        `UPDATE "family_members" SET is_primary = false WHERE user_id = $1`, userId);
    }
    const rows: any[] = await prisma.$queryRawUnsafe(
      `INSERT INTO "family_members"
         (user_id, name, relation, age, date_of_birth, gender, blood_group, phone, allergies, conditions, is_primary)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING ${FAMILY_COLS}`,
      userId, value.name, value.relation, value.age, value.dateOfBirth, value.gender,
      value.bloodGroup, value.phone, value.allergies, value.conditions, value.isPrimary);
    return res.status(201).json({ success: true, data: rows[0] });
  } catch (e) {
    console.error('create family error', e);
    return res.status(500).json({ message: 'Failed to add family member' });
  }
});

async function updateFamily(req: Request, res: Response) {
  try {
    await ensureFamilyRecordsSchema();
    const id = parseId(req.params.id ?? req.body?.id);
    if (!id) return res.status(400).json({ message: 'Family member id is required' });
    const userId = req.user!.userId;
    if (!(await ownFamilyMember(userId, id))) return res.status(404).json({ message: 'Family member not found' });
    const { error, value } = validateFamilyMemberInput(req.body);
    if (error || !value) return res.status(400).json({ message: error });
    if (value.isPrimary) {
      await prisma.$executeRawUnsafe(
        `UPDATE "family_members" SET is_primary = false WHERE user_id = $1 AND id <> $2`, userId, id);
    }
    const rows: any[] = await prisma.$queryRawUnsafe(
      `UPDATE "family_members" SET name=$1, relation=$2, age=$3, date_of_birth=$4, gender=$5,
         blood_group=$6, phone=$7, allergies=$8, conditions=$9, is_primary=$10, updated_at=NOW()
       WHERE id=$11 AND user_id=$12 RETURNING ${FAMILY_COLS}`,
      value.name, value.relation, value.age, value.dateOfBirth, value.gender, value.bloodGroup,
      value.phone, value.allergies, value.conditions, value.isPrimary, id, userId);
    return res.json({ success: true, data: rows[0] });
  } catch (e) {
    console.error('update family error', e);
    return res.status(500).json({ message: 'Failed to update family member' });
  }
}
familyRouter.put('/:id', updateFamily);
familyRouter.put('/', updateFamily);

async function deleteFamily(req: Request, res: Response) {
  try {
    await ensureFamilyRecordsSchema();
    const id = parseId(req.params.id ?? req.query.id ?? req.body?.id);
    if (!id) return res.status(400).json({ message: 'Family member id is required' });
    // Appointments/records keep their history: FKs are ON DELETE SET NULL and
    // appointments keep the patient_name snapshot.
    const rows: any[] = await prisma.$queryRawUnsafe(
      `DELETE FROM "family_members" WHERE id = $1 AND user_id = $2 RETURNING id`,
      id, req.user!.userId);
    if (!rows.length) return res.status(404).json({ message: 'Family member not found' });
    return res.json({ success: true, message: 'Family member removed' });
  } catch (e) {
    console.error('delete family error', e);
    return res.status(500).json({ message: 'Failed to remove family member' });
  }
}
familyRouter.delete('/:id', deleteFamily);
familyRouter.delete('/', deleteFamily);

// ---------------------------------------------------------------------------
// Medical records router
// ---------------------------------------------------------------------------
export const recordsRouter: Router = express.Router();
recordsRouter.use(authMiddleware);

const recordUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RECORD_FILE_BYTES, files: 1 },
});

recordsRouter.get('/', async (req: Request, res: Response) => {
  try {
    await ensureFamilyRecordsSchema();
    const familyMemberId = parseId(req.query.familyMemberId);
    const rows = await prisma.$queryRawUnsafe(
      `SELECT ${RECORD_COLS} FROM "medical_records" r
       LEFT JOIN "family_members" fm ON fm.id = r.family_member_id
       WHERE r.user_id = $1 ${familyMemberId ? 'AND r.family_member_id = $2' : ''}
       ORDER BY COALESCE(r.record_date, r.created_at) DESC LIMIT 200`,
      ...(familyMemberId ? [req.user!.userId, familyMemberId] : [req.user!.userId]));
    return res.json({ success: true, data: rows });
  } catch (e) {
    console.error('list records error', e);
    return res.status(500).json({ message: 'Failed to load medical records' });
  }
});

recordsRouter.post('/', (req: Request, res: Response) => {
  recordUpload.single('file')(req, res, async (uploadErr: any) => {
    try {
      if (uploadErr) {
        const msg = uploadErr?.code === 'LIMIT_FILE_SIZE'
          ? 'File must be 5 MB or smaller' : 'Upload failed';
        return res.status(400).json({ message: msg });
      }
      await ensureFamilyRecordsSchema();
      const userId = req.user!.userId;
      const { error, value } = validateRecordMeta(req.body);
      if (error || !value) return res.status(400).json({ message: error });

      let familyMemberId: number | null = null;
      if (req.body?.familyMemberId) {
        familyMemberId = parseId(req.body.familyMemberId);
        if (!familyMemberId || !(await ownFamilyMember(userId, familyMemberId))) {
          return res.status(400).json({ message: 'Family member not found' });
        }
      }

      const file = (req as any).file as
        | { originalname: string; mimetype: string; size: number; buffer: Buffer }
        | undefined;
      if (!file && !value.externalUrl) {
        return res.status(400).json({ message: 'Attach a PDF/image file or provide an https link' });
      }
      let fileName: string | null = null;
      if (file) {
        const fileError = validateRecordFile(file.mimetype, file.originalname, file.size, file.buffer);
        if (fileError) return res.status(400).json({ message: fileError });
        fileName = safeFileName(file.originalname);
      }

      const rows: any[] = await prisma.$queryRawUnsafe(
        `INSERT INTO "medical_records"
           (user_id, family_member_id, title, record_type, file_name, mime_type, file_size,
            file_data, external_url, notes, record_date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         RETURNING id`,
        userId, familyMemberId, value.title, value.recordType, fileName,
        file ? file.mimetype : null, file ? file.size : null,
        file ? file.buffer : null, value.externalUrl, value.notes, value.recordDate);
      const created: any[] = await prisma.$queryRawUnsafe(
        `SELECT ${RECORD_COLS} FROM "medical_records" r
         LEFT JOIN "family_members" fm ON fm.id = r.family_member_id WHERE r.id = $1`,
        rows[0].id);
      return res.status(201).json({ success: true, data: created[0] });
    } catch (e) {
      console.error('create record error', e);
      return res.status(500).json({ message: 'Failed to save medical record' });
    }
  });
});

recordsRouter.get('/:id/download', async (req: Request, res: Response) => {
  try {
    await ensureFamilyRecordsSchema();
    const id = parseId(req.params.id);
    if (!id) return res.status(400).json({ message: 'Invalid record id' });
    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT user_id, shared_with_doctor_id, is_shared, file_name, mime_type, file_data, external_url
       FROM "medical_records" WHERE id = $1`, id);
    const rec = rows[0];
    if (!rec) return res.status(404).json({ message: 'Record not found' });
    const me = req.user!.userId;
    const allowed = rec.user_id === me ||
      (rec.is_shared && rec.shared_with_doctor_id === me) ||
      req.user!.role === 'ADMIN';
    if (!allowed) return res.status(404).json({ message: 'Record not found' });
    if (!rec.file_data) {
      if (rec.external_url) return res.redirect(302, rec.external_url);
      return res.status(404).json({ message: 'This record has no attached file' });
    }
    const data: Buffer = Buffer.isBuffer(rec.file_data) ? rec.file_data : Buffer.from(rec.file_data);
    res.setHeader('Content-Type', rec.mime_type || 'application/octet-stream');
    res.setHeader('Content-Length', String(data.length));
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName(rec.file_name || 'record')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(data);
  } catch (e) {
    console.error('download record error', e);
    return res.status(500).json({ message: 'Failed to download record' });
  }
});

async function updateRecord(req: Request, res: Response) {
  try {
    await ensureFamilyRecordsSchema();
    const id = parseId(req.params.id ?? req.body?.id);
    if (!id) return res.status(400).json({ message: 'Record id is required' });
    const userId = req.user!.userId;
    const existing: any[] = await prisma.$queryRawUnsafe(
      `SELECT id FROM "medical_records" WHERE id = $1 AND user_id = $2`, id, userId);
    if (!existing.length) return res.status(404).json({ message: 'Record not found' });

    const { error, value } = validateRecordMeta(req.body);
    if (error || !value) return res.status(400).json({ message: error });

    let familyMemberId: number | null = null;
    if (req.body?.familyMemberId) {
      familyMemberId = parseId(req.body.familyMemberId);
      if (!familyMemberId || !(await ownFamilyMember(userId, familyMemberId))) {
        return res.status(400).json({ message: 'Family member not found' });
      }
    }

    // Sharing: patient may share with one doctor (or unshare with null).
    let sharedWithDoctorId: number | null = null;
    let isShared = false;
    if (req.body?.sharedWithDoctorId) {
      sharedWithDoctorId = parseId(req.body.sharedWithDoctorId);
      const doc = sharedWithDoctorId
        ? await prisma.user.findUnique({ where: { id: sharedWithDoctorId }, select: { role: true } })
        : null;
      if (!doc || doc.role !== 'DOCTOR') return res.status(400).json({ message: 'Doctor not found' });
      isShared = true;
    }

    await prisma.$executeRawUnsafe(
      `UPDATE "medical_records" SET title=$1, record_type=$2, notes=$3, record_date=$4,
         external_url=$5, family_member_id=$6, is_shared=$7, shared_with_doctor_id=$8, updated_at=NOW()
       WHERE id=$9 AND user_id=$10`,
      value.title, value.recordType, value.notes, value.recordDate, value.externalUrl,
      familyMemberId, isShared, sharedWithDoctorId, id, userId);
    const rows: any[] = await prisma.$queryRawUnsafe(
      `SELECT ${RECORD_COLS} FROM "medical_records" r
       LEFT JOIN "family_members" fm ON fm.id = r.family_member_id WHERE r.id = $1`, id);
    return res.json({ success: true, data: rows[0] });
  } catch (e) {
    console.error('update record error', e);
    return res.status(500).json({ message: 'Failed to update medical record' });
  }
}
recordsRouter.put('/:id', updateRecord);
recordsRouter.put('/', updateRecord);

async function deleteRecord(req: Request, res: Response) {
  try {
    await ensureFamilyRecordsSchema();
    const id = parseId(req.params.id ?? req.query.id ?? req.body?.id);
    if (!id) return res.status(400).json({ message: 'Record id is required' });
    const rows: any[] = await prisma.$queryRawUnsafe(
      `DELETE FROM "medical_records" WHERE id = $1 AND user_id = $2 RETURNING id`,
      id, req.user!.userId);
    if (!rows.length) return res.status(404).json({ message: 'Record not found' });
    return res.json({ success: true, message: 'Record deleted' });
  } catch (e) {
    console.error('delete record error', e);
    return res.status(500).json({ message: 'Failed to delete medical record' });
  }
}
recordsRouter.delete('/:id', deleteRecord);
recordsRouter.delete('/', deleteRecord);
