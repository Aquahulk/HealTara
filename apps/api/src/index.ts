// ============================================================================
// 🏥 DOCPROC API SERVER - MAIN ENTRY POINT
// ============================================================================
// This file contains all the API endpoints for the healthcare appointment system
// It handles user authentication, doctor profiles, appointments, and admin functions
// 
// IMPORTANT: This is the core backend that powers the entire DocProc application
// ============================================================================

// ============================================================================
// 📦 EXTERNAL DEPENDENCIES - What we're importing and why
// ============================================================================
import { prisma } from './db';
import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';                                      // Password hashing for security
import jwt from 'jsonwebtoken';                                     // JWT tokens for user authentication
import cors from 'cors';                                            // Allows frontend to communicate with API
import { authMiddleware } from './middleware/authMiddleware';        // Custom middleware to verify user tokens
import multer from 'multer';
import path from 'path';
import { createServer } from 'http';
import { gzipSync } from 'zlib';
import { Server as SocketIOServer } from 'socket.io';
import { mapQueryToSpecialties, suggestFromDoctors } from './conditionSpecialtyMap';
import { incrementTokenSpecialty, getAllWeights } from './learningStore';
import { getQueue, setQueue, setCurrentToken } from './tokenQueueStore';
import { seedSuggestions, mapQueryToSeedSpecialties } from './suggestionSeeds';
import { getGeocache, setGeocache } from './geocache';
import { whatsappHealth, verifyWebhook, verifyWebhookSignature, sendAppointmentConfirmation, sendAppointmentReminder } from './utils/whatsapp';
import { getJwtSecret, sanitizeJsonResponses, isAllowedOrigin, securityHeaders, rateLimit, clampPage, clampPageSize } from './utils/security';
import { verifyFirebaseIdToken, phonesMatch } from './utils/firebaseAuth';
import { telegramConfigured, verifyTelegramSecret, telegramAllowed, sendTelegram, telegramReply } from './utils/telegram';
import { normalizeIndianPhone, normalizeEmail, phoneVariants, phoneOnlyEmail, isPlaceholderEmail } from './utils/patientIdentity';

// Fast in-memory caches to reduce latency on frequent searches
const DOCTORS_CACHE_MS = 15 * 60 * 1000; // 15 minutes
let cachedDoctors: any[] = [];
let lastDoctorsFetch = 0;
async function getDoctorCandidates(prismaClient: PrismaClient): Promise<any[]> {
  const now = Date.now();
  if (cachedDoctors.length && (now - lastDoctorsFetch) < DOCTORS_CACHE_MS) {
    return cachedDoctors;
  }
  try {
    const doctors = await prismaClient.user.findMany({
      where: { role: 'DOCTOR', status: 'ACTIVE' },
      include: { doctorProfile: { include: { workingHours: true } } },
    });
    // Only expose approved doctors publicly
    cachedDoctors = doctors.filter((d: any) => !!d.doctorProfile && d.doctorProfile.verificationStatus === 'APPROVED');
    lastDoctorsFetch = now;
    return cachedDoctors;
  } catch (error: any) {
    const isDbUnavailable =
      (typeof error?.code === 'string' && error.code === 'P1001') ||
      error?.name === 'PrismaClientInitializationError' ||
      error?.name === 'PrismaClientRustPanicError' ||
      error?.name === 'RustPanic';

    if (isDbUnavailable) {
      console.warn(`⚠️ Database unreachable during doctor fetch. Serving ${cachedDoctors.length} cached items.`);
    } else {
      console.error('❌ Error fetching doctors from DB:', error);
    }
    return cachedDoctors;
  }
}

// Hospital caching for better performance
const HOSPITALS_CACHE_MS = 15 * 60 * 1000; // 15 minutes
let cachedHospitals: any[] = [];
let lastHospitalsFetch = 0;
async function getHospitalCandidates(prismaClient: PrismaClient): Promise<any[]> {
  const now = Date.now();
  if (cachedHospitals.length && (now - lastHospitalsFetch) < HOSPITALS_CACHE_MS) {
    return cachedHospitals;
  }
  
  try {
    console.log(`🔄 Fetching fresh hospitals from database...`);
    
    // Use raw query for efficiency with complex counts and ratings
    const hospitals = await prismaClient.$queryRaw`
      SELECT 
        h.id,
        h.name,
        h.address,
        h.city,
        h.state,
        h.phone,
        h.subdomain,
        h.profile,
        h.status,
        h.latitude,
        h.longitude,
        h.created_at,
        h.updated_at,
        h.admin_id,
        (SELECT COUNT(*)::int FROM "departments" WHERE "hospital_id" = h.id) as dept_count,
        (SELECT COUNT(*)::int FROM "hospital_doctors" WHERE "hospital_id" = h.id) as doc_count,
        (SELECT COUNT(*)::int FROM "appointments" WHERE "doctor_id" IN (SELECT "doctor_id" FROM "hospital_doctors" WHERE "hospital_id" = h.id)) as appt_count,
        (SELECT COUNT(*)::int FROM "comments" WHERE entity_type = 'hospital' AND entity_id = CAST(h.id AS TEXT) AND is_active = true AND parent_id IS NULL AND rating IS NOT NULL) as review_count,
        (SELECT COALESCE(AVG(rating), 0)::float FROM "comments" WHERE entity_type = 'hospital' AND entity_id = CAST(h.id AS TEXT) AND is_active = true AND parent_id IS NULL AND rating IS NOT NULL) as avg_rating
      FROM "hospitals" h
      WHERE h.status = 'ACTIVE' AND h.verification_status = 'APPROVED'
      ORDER BY h.id ASC
    `;

    // Format to match expected frontend structure
    const formattedHospitals = (hospitals as any[]).map(h => ({
      ...h,
      _count: {
        departments: h.dept_count || 0,
        doctors: h.doc_count || 0,
        appointments: h.appt_count || 0,
        reviews: h.review_count || 0
      },
      rating: h.avg_rating || 0,
      totalReviews: h.review_count || 0,
      profile: h.profile || { general: { logoUrl: null, description: "Healthcare facility" } }
    }));

    cachedHospitals = formattedHospitals;
    lastHospitalsFetch = now;
    console.log(`✅ Cached ${formattedHospitals.length} hospitals: ${formattedHospitals.map(h => h.name).join(', ')}`);
    return cachedHospitals;
  } catch (error: any) {
    const isDbUnavailable =
      (typeof error?.code === 'string' && error.code === 'P1001') ||
      error?.name === 'PrismaClientInitializationError' ||
      error?.name === 'PrismaClientRustPanicError' ||
      error?.name === 'RustPanic';

    if (isDbUnavailable) {
      console.warn(`⚠️ Database unreachable during hospital fetch. Serving ${cachedHospitals.length} cached items.`);
    } else {
      console.error('❌ Error fetching hospitals from DB:', error);
    }
    
    // Return stale cache if available, or empty list
    return cachedHospitals;
  }
}

const SEARCH_CACHE_MS = 30 * 1000;
const searchCache = new Map<string, { ts: number; result: any }>();

const AVAIL_CACHE_MS = 2 * 1000;
const availabilityCache = new Map<string, { ts: number; payload: any }>();

function convert12hTo24h(time12h: string): string {
  const parts = time12h.split(' ');
  if (parts.length < 2) return time12h; // already 24h
  const [time, modifier] = parts;
  let [hours, minutes] = time.split(':');
  let h = parseInt(hours, 10);
  if (modifier === 'PM' && h < 12) h += 12;
  if (modifier === 'AM' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${minutes}`;
}

function isDoctorAvailable(doctor: any, timeSlot: string): boolean {
  if (!timeSlot) return true;
  const profile = doctor.doctorProfile;
  if (!profile || !profile.workingHours || profile.workingHours.length === 0) return true; // fallback: always available if no hours set

  const dayOfWeek = new Date().getDay(); // 0-6 (Sun-Sat)
  const reqTime = convert12hTo24h(timeSlot);

  const hours = profile.workingHours.find((h: any) => h.dayOfWeek === dayOfWeek);
  if (!hours) return false; // not working today

  return reqTime >= hours.startTime && reqTime <= hours.endTime;
}

function dayWindowUtc(dateStr: string) {
  const start = new Date(`${dateStr}T00:00:00.000Z`);
  const end = new Date(`${dateStr}T23:59:59.999Z`);
  return { start, end };
}

async function resolveDoctorCapacity(prismaClient: PrismaClient, doctorId: number, targetDate?: Date | string, targetHour?: number, existingProfile?: any) {
  const profile = existingProfile || await prismaClient.doctorProfile.findUnique({ 
    where: { userId: doctorId }, 
    select: { slotPeriodMinutes: true, previousSlotPeriodMinutes: true, slotPeriodUpdatedAt: true } 
  });
  
  let periodMinutes = profile?.slotPeriodMinutes ?? 15;
  
  if (targetDate && targetHour !== undefined && profile?.slotPeriodUpdatedAt && profile?.previousSlotPeriodMinutes !== null) {
    // Apply changes from the next hour of the update
    const updateDate = new Date(profile.slotPeriodUpdatedAt);
    
    // Transition hour is the next full hour after update
    // We'll work with timestamps to avoid timezone issues
    const transitionTime = new Date(updateDate.getTime());
    transitionTime.setMinutes(0, 0, 0);
    transitionTime.setMilliseconds(0);
    transitionTime.setHours(transitionTime.getHours() + 1);
    
    // Construct targetTime in IST (UTC+5:30)
    const dateStr = typeof targetDate === 'string' ? targetDate : targetDate.toISOString().split('T')[0];
    const targetTime = new Date(`${dateStr}T${String(targetHour).padStart(2, '0')}:00:00+05:30`);
    
    if (targetTime.getTime() < transitionTime.getTime()) {
      periodMinutes = profile.previousSlotPeriodMinutes!;
    }
  }
  
  const capacity = Math.max(1, Math.floor(60 / periodMinutes));
  return { periodMinutes, capacity };
}

async function countBookedPerHour(prismaClient: PrismaClient, doctorId: number, start: Date, end: Date) {
  const appts = await prismaClient.appointment.findMany({
    where: { doctorId, status: { not: 'CANCELLED' }, date: { gte: start, lte: end } },
    select: { time: true },
  });
  const counts: Record<number, number> = {};
  for (const a of appts) {
    const h = Number(String(a.time).slice(0, 2));
    if (Number.isFinite(h)) counts[h] = (counts[h] || 0) + 1;
  }
  return counts;
}

// ===== SINGLE SOURCE OF TRUTH: doctor schedule / slots =====
// Working hours live ONLY in doctor_working_hours + doctorProfile.slotPeriodMinutes.
// Every reader (patient booking, walk-in, doctor, hospital, slot-admin) and
// every writer goes through these helpers; /api/slots/availability is the
// one availability API. No hardcoded 10:00-18:00 anywhere else.
function parseHHMM(v: any): number | null {
  const m = String(v || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return mins >= 0 && mins <= 24 * 60 ? mins : null;
}
const fmtHHMM = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

async function getDoctorSchedule(doctorId: number) {
  const profile = await prisma.doctorProfile.findUnique({
    where: { userId: doctorId },
    select: { id: true, slotPeriodMinutes: true, previousSlotPeriodMinutes: true, slotPeriodUpdatedAt: true,
      workingHours: { orderBy: { dayOfWeek: 'asc' }, select: { dayOfWeek: true, startTime: true, endTime: true } } },
  });
  if (!profile) return null;
  return { profile, workingHours: profile.workingHours || [], slotPeriodMinutes: profile.slotPeriodMinutes ?? 15 };
}

function validateWorkingHours(input: any) {
  const list = Array.isArray(input) ? input : input?.hours;
  if (!Array.isArray(list)) return { error: 'hours must be an array' as string | null, hours: [] as any[] };
  const seen = new Set<number>(); const hours: any[] = [];
  for (const h of list) {
    const day = Number(h?.dayOfWeek);
    const start = parseHHMM(h?.startTime); const end = parseHHMM(h?.endTime);
    if (!Number.isInteger(day) || day < 0 || day > 6) return { error: 'dayOfWeek must be 0-6', hours: [] };
    if (start === null && end === null) continue; // day off
    if (start === null || end === null || end <= start) return { error: `Invalid working hours for day ${day}: end must be after start`, hours: [] };
    if (seen.has(day)) return { error: `Duplicate day ${day}`, hours: [] };
    seen.add(day);
    hours.push({ dayOfWeek: day, startTime: fmtHHMM(start), endTime: fmtHHMM(end) });
  }
  return { error: null as string | null, hours };
}

// Replace-all save: days omitted from payload become OFF (deleted), so
// toggling a day off in any UI actually closes that day everywhere.
async function saveDoctorWorkingHours(doctorId: number, input: any) {
  const { error, hours } = validateWorkingHours(input);
  if (error) return { error, hours: null as any };
  const profile = await prisma.doctorProfile.findUnique({ where: { userId: doctorId }, select: { id: true } });
  if (!profile) return { error: 'Doctor profile not found', hours: null as any };
  await prisma.$transaction(async (tx: any) => {
    await tx.doctorWorkingHours.deleteMany({ where: { doctorProfileId: profile.id } });
    for (const h of hours) await tx.doctorWorkingHours.create({ data: { doctorProfileId: profile.id, ...h } });
  });
  await broadcastScheduleUpdated(doctorId);
  const saved = await prisma.doctorWorkingHours.findMany({ where: { doctorProfileId: profile.id }, orderBy: { dayOfWeek: 'asc' } });
  return { error: null as string | null, hours: saved };
}

async function broadcastScheduleUpdated(doctorId: number) {
  for (const k of Array.from(availabilityCache.keys())) if (k.startsWith(`${doctorId}:`)) availabilityCache.delete(k);
  const payload = { doctorId, scheduleUpdated: true, at: new Date().toISOString() };
  try {
    broadcastDoctorEvent(doctorId, 'slots:updated', payload);
    broadcastDoctorEvent(doctorId, 'slots:period-updated', payload);
    const memberships = await prisma.hospitalDoctor.findMany({ where: { doctorId }, select: { hospitalId: true } });
    for (const m of memberships) {
      broadcastHospitalEvent(m.hospitalId, 'slots:updated', { ...payload, hospitalId: m.hospitalId });
      broadcastHospitalEvent(m.hospitalId, 'slots:period-updated', { ...payload, hospitalId: m.hospitalId });
    }
  } catch (_) {}
}

// THE availability computation. Hours come from that weekday's working
// hours (e.g. Saturday 09:00-22:00 => evening slots exist); a weekday with
// no row is closed. Only doctors with NO working hours configured at all
// fall back to legacy 10:00-18:00 so old accounts keep working.
async function getDoctorAvailability(doctorId: number, dateStr: string) {
  const cacheKey = `${doctorId}:${dateStr}`;
  const cached = availabilityCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < AVAIL_CACHE_MS) return cached.payload;
  const schedule = await getDoctorSchedule(doctorId);
  const dayOfWeek = new Date(`${dateStr}T00:00:00.000Z`).getUTCDay();
  const dayHours = schedule?.workingHours.find((h: any) => h.dayOfWeek === dayOfWeek);
  const configured = (schedule?.workingHours.length || 0) > 0;
  const startMin = dayHours ? parseHHMM(dayHours.startTime) : configured ? null : 10 * 60;
  const endMin = dayHours ? parseHHMM(dayHours.endTime) : configured ? null : 18 * 60;
  const isOpen = startMin !== null && endMin !== null && endMin > startMin;
  const { start: dayStart, end: dayEnd } = dayWindowUtc(dateStr);
  const [counts, appts, slotRows] = await Promise.all([
    countBookedPerHour(prisma, doctorId, dayStart, dayEnd),
    prisma.appointment.findMany({ where: { doctorId, status: { not: 'CANCELLED' }, date: { gte: dayStart, lte: dayEnd } }, select: { time: true } }),
    prisma.slot.findMany({ where: { doctorId, date: { gte: dayStart, lte: dayEnd } }, select: { time: true, status: true } }).catch(() => [] as any[]),
  ]);
  const bookedTimes = new Set(appts.map((a: any) => String(a.time).slice(0, 5)));
  const blockedTimes = new Set(slotRows.filter((r: any) => String(r.status).toUpperCase() !== 'AVAILABLE').map((r: any) => String(r.time).slice(0, 5)));
  const hours: any[] = []; const times: string[] = []; let periodMinutes = schedule?.slotPeriodMinutes ?? 15;
  if (isOpen) {
    for (let h = Math.floor(startMin! / 60); h * 60 < endMin!; h++) {
      const cap = await resolveDoctorCapacity(prisma, doctorId, dateStr, h, schedule?.profile);
      periodMinutes = cap.periodMinutes;
      const bookedCount = counts[h] || 0;
      hours.push({ hour: String(h).padStart(2, '0'), labelFrom: fmtHHMM(Math.max(startMin!, h * 60)), labelTo: fmtHHMM(Math.min(endMin!, (h + 1) * 60)), capacity: cap.capacity, bookedCount, isFull: bookedCount >= cap.capacity });
    }
    for (let t = startMin!; t < endMin!; t += Math.max(1, periodMinutes)) {
      const label = fmtHHMM(t);
      const hourInfo = hours.find((x) => Number(x.hour) === Math.floor(t / 60));
      if (!bookedTimes.has(label) && !blockedTimes.has(label) && hourInfo && !hourInfo.isFull) times.push(label);
    }
  }
  const payload = {
    slots: times.map((time) => ({ doctorId, date: dateStr, time, status: 'AVAILABLE' })),
    availability: {
      periodMinutes, hours, times, isOpen, dayOfWeek,
      startTime: isOpen ? fmtHHMM(startMin!) : null, endTime: isOpen ? fmtHHMM(endMin!) : null,
      workingHours: schedule?.workingHours || [], source: configured ? 'working-hours' : 'legacy-default',
    },
  };
  availabilityCache.set(cacheKey, { ts: Date.now(), payload });
  return payload;
}

async function isWithinWorkingHours(doctorId: number, dateStr: string, time: string) {
  const avail = await getDoctorAvailability(doctorId, dateStr);
  const t = parseHHMM(time);
  if (!avail.availability.isOpen || t === null) return false;
  return t >= parseHHMM(avail.availability.startTime)! && t < parseHHMM(avail.availability.endTime)!;
}

// ============================================================================
// 🔐 TYPE DEFINITIONS - Extending Express Request to include user data
// ============================================================================
// This tells TypeScript that after authentication, req.user will contain user info
// This is added by our authMiddleware when a valid JWT token is provided
declare global {
  namespace Express {
    interface Request {
      user?: {
        userId: number;                                    // Unique user ID from database
        email: string;                                     // User's email address
        role: 'PATIENT' | 'DOCTOR' | 'ADMIN' | 'HOSPITAL_ADMIN' | 'SLOT_ADMIN';             // User's role in the system
        doctorCode?: string;                               // Doctor's unique ID (HLT-DOC-XXXXXX)
      };
    }
  }
}

// ============================================================================
// 🚀 SERVER INITIALIZATION - Setting up the Express server
// ============================================================================
// const prisma = new PrismaClient();                        // Removed duplicate, using singleton from db.ts
const app = express();                                     // Create Express application
const port = process.env.PORT || 3001;                    // Use environment port or default to 3001

// ── Feature flag types & helpers ──────────────────────────────────────────────
interface DoctorFeatures {
  onlineBooking: boolean;     // Patients can book online
  microsite: boolean;         // Doctor microsite / public profile page
  reviews: boolean;           // Patients can leave reviews/ratings
  analytics: boolean;         // Doctor can see analytics in dashboard
  walkin: boolean;            // Walk-in reservation allowed
  slotManagement: boolean;    // Doctor can manage their own slots
  tokenQueue: boolean;        // Token queue system enabled
}
interface HospitalFeatures {
  onlineBooking: boolean;     // Patients can book online through hospital
  microsite: boolean;         // Hospital public microsite
  reviews: boolean;           // Reviews/ratings on hospital
  analytics: boolean;         // Hospital analytics dashboard
  departments: boolean;       // Department management
  patientPortal: boolean;     // Patient portal access
  multiDoctor: boolean;       // Multiple doctors management
}
const getDefaultDoctorFeatures = (f: Partial<DoctorFeatures> = {}): DoctorFeatures => ({
  onlineBooking:   f.onlineBooking   ?? true,
  microsite:       f.microsite       ?? true,
  reviews:         f.reviews         ?? true,
  analytics:       f.analytics       ?? true,
  walkin:          f.walkin          ?? true,
  slotManagement:  f.slotManagement  ?? true,
  tokenQueue:      f.tokenQueue      ?? true,
});
const getDefaultHospitalFeatures = (f: Partial<HospitalFeatures> = {}): HospitalFeatures => ({
  onlineBooking:  f.onlineBooking  ?? true,
  microsite:      f.microsite      ?? true,
  reviews:        f.reviews        ?? true,
  analytics:      f.analytics      ?? true,
  departments:    f.departments    ?? true,
  patientPortal:  f.patientPortal  ?? true,
  multiDoctor:    f.multiDoctor    ?? true,
});

// Initialize HTTP server and Socket.IO for realtime WebSocket updates
const server = createServer(app);
const io = new SocketIOServer(server, {
  cors: {
    origin: (origin, callback) => {
      if (isAllowedOrigin(origin)) callback(null, true);
      else callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
  },
});

// Realtime rooms: public-* rooms carry only non-personal updates
// (slot availability, token number, ratings) and may be joined by
// anyone. Private rooms (doctor:/hospital:/patient:) carry appointment
// payloads and require a verified JWT plus a relationship to the room.
const PUBLIC_SOCKET_EVENTS = new Set(['slots:updated', 'slots:period-updated', 'token:updated', 'rating:updated']);
io.use((socket, next) => {
  try {
    const token =
      (socket.handshake.auth && (socket.handshake.auth as any).token) ||
      String(socket.handshake.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (token) {
      const decoded: any = jwt.verify(token, getJwtSecret());
      (socket.data as any).user = { userId: decoded.userId, email: decoded.email, role: decoded.role };
    }
  } catch (_) {
    // Invalid/expired token: treat as anonymous (public rooms only).
  }
  next();
});

async function canJoinPrivateRoom(user: any, kind: string, id: number): Promise<boolean> {
  if (!user || !Number.isFinite(id) || id <= 0) return false;
  if (user.role === 'ADMIN') return true;
  try {
    if (kind === 'patient') return user.role === 'PATIENT' && user.userId === id;
    if (kind === 'doctor') {
      if (user.role === 'DOCTOR' && user.userId === id) return true;
      if (user.role === 'SLOT_ADMIN') {
        const me: any = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedDoctorProfileId: true } });
        if (me?.managedDoctorProfileId) {
          const profile = await prisma.doctorProfile.findUnique({ where: { id: me.managedDoctorProfileId }, select: { userId: true } });
          if (profile?.userId === id) return true;
        }
        const assignment = await prisma.staffAssignment.findFirst({
          where: { status: 'ACTIVE', doctorId: id, staff: { userId: user.userId } },
          select: { id: true },
        }).catch(() => null);
        return !!assignment;
      }
      if (user.role === 'HOSPITAL_ADMIN') {
        const link = await prisma.hospitalDoctor.findFirst({
          where: { doctorId: id, hospital: { adminId: user.userId } },
          select: { id: true },
        });
        return !!link;
      }
      return false;
    }
    if (kind === 'hospital') {
      if (user.role === 'HOSPITAL_ADMIN') {
        const hospital = await prisma.hospital.findUnique({ where: { id }, select: { adminId: true } });
        if (hospital?.adminId === user.userId) return true;
        const me: any = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } });
        return me?.managedHospitalId === id;
      }
      if (user.role === 'DOCTOR') {
        const link = await prisma.hospitalDoctor.findFirst({ where: { hospitalId: id, doctorId: user.userId }, select: { id: true } });
        return !!link;
      }
      if (user.role === 'SLOT_ADMIN') {
        const me: any = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedDoctorProfileId: true, managedHospitalId: true } });
        if (me?.managedHospitalId === id) return true;
        if (me?.managedDoctorProfileId) {
          const profile = await prisma.doctorProfile.findUnique({ where: { id: me.managedDoctorProfileId }, select: { userId: true } });
          if (profile) {
            const link = await prisma.hospitalDoctor.findFirst({ where: { hospitalId: id, doctorId: profile.userId }, select: { id: true } });
            if (link) return true;
          }
        }
        const assignment = await prisma.staffAssignment.findFirst({
          where: { status: 'ACTIVE', hospitalId: id, staff: { userId: user.userId } },
          select: { id: true },
        }).catch(() => null);
        return !!assignment;
      }
      return false;
    }
  } catch (_) {
    return false;
  }
  return false;
}

io.on('connection', (socket) => {
  const user = (socket.data as any).user;
  socket.on('join-hospital', async (hospitalId: any) => {
    const id = Number(hospitalId);
    if (!Number.isFinite(id) || id <= 0) return;
    socket.join(`public-hospital:${id}`);
    if (await canJoinPrivateRoom(user, 'hospital', id)) socket.join(`hospital:${id}`);
  });
  socket.on('join-doctor', async (doctorId: any) => {
    const id = Number(doctorId);
    if (!Number.isFinite(id) || id <= 0) return;
    socket.join(`public-doctor:${id}`);
    if (await canJoinPrivateRoom(user, 'doctor', id)) socket.join(`doctor:${id}`);
  });
  socket.on('join-patient', async (patientId: any) => {
    const id = Number(patientId);
    if (!Number.isFinite(id) || id <= 0) return;
    if (await canJoinPrivateRoom(user, 'patient', id)) socket.join(`patient:${id}`);
  });
});

// Make io accessible to route handlers via req.app.get('io')
app.set('io', io);

// ============================================================================
// ⚙️ MIDDLEWARE SETUP - Functions that run before your routes
// ============================================================================
const corsOptions = {
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    if (isAllowedOrigin(origin)) callback(null, true);
    else {
      console.warn(`CORS blocked origin: ${origin}`);
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
};
app.disable('x-powered-by');
app.set('trust proxy', 1); // Render/Vercel sit behind one proxy hop; needed for rate-limit IPs
app.use(securityHeaders);
app.use(sanitizeJsonResponses); // never serialise password hashes
app.use(cors(corsOptions));                                           // Allow cross-origin requests (frontend ↔ backend)
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (err && err.message === 'Not allowed by CORS') {
    return res.status(403).json({ message: 'Origin not allowed' });
  }
  return next(err);
});
app.use(express.json({ limit: '10mb', verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
// Rate limits (generous; slow credential stuffing / write spam only)
app.use('/api/login', rateLimit({ windowMs: 15 * 60 * 1000, max: 60, keyPrefix: 'login' }));
app.use('/api/register', rateLimit({ windowMs: 60 * 60 * 1000, max: 60, keyPrefix: 'register' }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, max: 60, keyPrefix: 'auth' }));
app.use('/api/staff/register', rateLimit({ windowMs: 60 * 60 * 1000, max: 60, keyPrefix: 'staff-register' }));
app.use('/api/comments', rateLimit({ windowMs: 60 * 1000, max: 120, keyPrefix: 'comments' }));
app.use('/api/analytics', rateLimit({ windowMs: 60 * 1000, max: 300, keyPrefix: 'analytics' }));

// Cache public, non-personal GET listings at browser/CDN edge; everything else no-store.
const PUBLIC_CACHEABLE: Array<[RegExp, number]> = [
  [/^\/api\/homepage$/, 300],
  [/^\/api\/doctors$/, 60],
  [/^\/api\/hospitals$/, 60],
  [/^\/api\/search\//, 30],
];
app.use('/api', (req, res, next) => {
  const hit = req.method === 'GET' && !req.headers.authorization
    ? PUBLIC_CACHEABLE.find(([re]) => re.test(String(req.originalUrl || req.path).split('?')[0])) : undefined;
  if (hit) {
    res.setHeader('Cache-Control', `public, max-age=${hit[1]}, s-maxage=${hit[1]}, stale-while-revalidate=300`);
    res.removeHeader('Pragma'); res.removeHeader('Expires');
  } else {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

// Free gzip compression using Node zlib (no new dependency). JSON/text >1KB only.
app.use((req, res, next) => {
  if (!/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) return next();
  const origSend = res.send.bind(res);
  (res as any).send = (body: any) => {
    try {
      const type = String(res.getHeader('Content-Type') || '');
      if (typeof body === 'string' && body.length > 1024 && /json|text/.test(type) && !res.getHeader('Content-Encoding')) {
        const gz = gzipSync(Buffer.from(body));
        if (gz.length < body.length) {
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.removeHeader('Content-Length');
          return origSend(gz);
        }
      }
    } catch (_) { /* fall through uncompressed */ }
    return origSend(body);
  };
  next();
});

// ============================================================================
// 📦 ROUTE IMPORTS - Modular route handlers
// ============================================================================
import staffRoutes from './routes/staffRoutes';
import { familyRouter, recordsRouter, ensureFamilyRecordsSchema } from './routes/patientFamilyRecords';
import staffAssignmentRoutes from './routes/staffAssignmentRoutes';

// ============================================================================
// 🩺 HEALTH CHECK - Keep the server alive
// ============================================================================

// ============================================================================
// 👥 STAFF & ASSIGNMENT ROUTES - Slot Administrator System
// ============================================================================
app.use('/api/staff', staffRoutes);
app.use('/api/patient/family', familyRouter);
app.use('/api/patient/records', recordsRouter);
app.use('/api/staff/assignments', staffAssignmentRoutes);

// Static file serving for uploads (logos, photos)
const uploadsDir = path.resolve(__dirname, '../uploads');
app.use('/uploads', express.static(uploadsDir, {
  setHeaders: (res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'public, max-age=86400');
  },
}));

// --- SSE: Hospital & Patient appointment events ---
// Maintain per-hospital and per-patient client sets for real-time updates
interface SseClient { res: Response; heartbeat: NodeJS.Timeout }
const hospitalSseClients = new Map<number, Set<SseClient>>();
const patientSseClients = new Map<number, Set<SseClient>>();
const doctorSseClients = new Map<number, Set<SseClient>>();

function broadcastHospitalEvent(hospitalId: number, event: string, payload: any) {
  const set = hospitalSseClients.get(hospitalId);
  if (PUBLIC_SOCKET_EVENTS.has(event)) {
    try { io.to(`public-hospital:${hospitalId}`).emit(event, payload); } catch (_) {}
  }
  if (!set) {
    try { io.to(`hospital:${hospitalId}`).emit(event, payload); } catch (_) {}
    return;
  }
  const data = JSON.stringify(payload);
  for (const client of set) {
    try {
      client.res.write(`event: ${event}\n`);
      client.res.write(`data: ${data}\n\n`);
    } catch (_) {
      // ignore broken pipe errors
    }
  }
  try { io.to(`hospital:${hospitalId}`).emit(event, payload); } catch (_) {}
}

function broadcastPatientEvent(patientId: number | undefined | null, event: string, payload: any) {
  if (!patientId) return;
  const set = patientSseClients.get(patientId);
  const data = JSON.stringify(payload);
  if (set) {
    for (const client of set) {
      try {
        client.res.write(`event: ${event}\n`);
        client.res.write(`data: ${data}\n\n`);
      } catch (_) {}
    }
  }
  try { io.to(`patient:${patientId}`).emit(event, payload); } catch (_) {}
}

function broadcastDoctorEvent(doctorId: number | undefined | null, event: string, payload: any) {
  const id = Number(doctorId);
  if (!Number.isFinite(id) || id <= 0) return;
  const set = doctorSseClients.get(id);
  const data = JSON.stringify(payload);
  if (set) {
    for (const client of set) {
      try {
        client.res.write(`event: ${event}\n`);
        client.res.write(`data: ${data}\n\n`);
      } catch (_) {}
    }
  }
  try {
    io.to(`doctor:${id}`).emit(event, payload);
    if (PUBLIC_SOCKET_EVENTS.has(event)) io.to(`public-doctor:${id}`).emit(event, payload);
  } catch (_) {}
}

// Subscribe to hospital appointment events
app.get('/api/hospitals/:hospitalId/appointments/events', authMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  const user = req.user!;
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  if (!(await canJoinPrivateRoom(user, 'hospital', hospitalId))) {
    return res.status(403).json({ message: 'Forbidden' });
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  // Initial handshake
  res.write(`event: connected\n`);
  res.write(`data: ${JSON.stringify({ hospitalId })}\n\n`);
  const heartbeat = setInterval(() => {
    try { res.write(':\n\n'); } catch (_) {}
  }, 30000);
  const client: SseClient = { res, heartbeat };
  let set = hospitalSseClients.get(hospitalId);
  if (!set) { set = new Set<SseClient>(); hospitalSseClients.set(hospitalId, set); }
  set.add(client);
  req.on('close', () => {
    clearInterval(heartbeat);
    const s = hospitalSseClients.get(hospitalId);
    if (s) {
      s.delete(client);
      if (s.size === 0) hospitalSseClients.delete(hospitalId);
    }
  });
});

// Subscribe to patient appointment events
app.get('/api/patients/:patientId/appointments/events', authMiddleware, (req: Request, res: Response) => {
  const patientId = Number(req.params.patientId);
  const user = req.user!;
  if (!Number.isFinite(patientId)) {
    return res.status(400).json({ message: 'Invalid patientId' });
  }
  if (user.role !== 'ADMIN' && !(user.role === 'PATIENT' && user.userId === patientId)) {
    return res.status(403).json({ message: 'Forbidden: Patients can only subscribe to their own events' });
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.write(`event: connected\n`);
  res.write(`data: ${JSON.stringify({ patientId })}\n\n`);
  const heartbeat = setInterval(() => {
    try { res.write(':\n\n'); } catch (_) {}
  }, 30000);
  const client: SseClient = { res, heartbeat };
  let set = patientSseClients.get(patientId);
  if (!set) { set = new Set<SseClient>(); patientSseClients.set(patientId, set); }
  set.add(client);
  req.on('close', () => {
    clearInterval(heartbeat);
    const s = patientSseClients.get(patientId);
    if (s) {
      s.delete(client);
      if (s.size === 0) patientSseClients.delete(patientId);
    }
  });
});

// Subscribe to doctor appointment events
app.get('/api/doctors/:doctorId/appointments/events', authMiddleware, async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  const user = req.user!;
  if (!Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid doctorId' });
  }
  if (!(await canJoinPrivateRoom(user, 'doctor', doctorId))) {
    return res.status(403).json({ message: 'Forbidden' });
  }
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.write(`event: connected\n`);
  res.write(`data: ${JSON.stringify({ doctorId })}\n\n`);
  const heartbeat = setInterval(() => {
    try { res.write(':\n\n'); } catch (_) {}
  }, 30000);
  const client: SseClient = { res, heartbeat };
  let set = doctorSseClients.get(doctorId);
  if (!set) { set = new Set<SseClient>(); doctorSseClients.set(doctorId, set); }
  set.add(client);
  req.on('close', () => {
    clearInterval(heartbeat);
    const s = doctorSseClients.get(doctorId);
    if (s) {
      s.delete(client);
      if (s.size === 0) doctorSseClients.delete(doctorId);
    }
  });
});

// Multer storage configuration for file uploads.
// Images only, extension derived from the validated type (never from the
// client filename), random stored name, magic-byte check after upload so
// a renamed script/SVG cannot be stored and served from /uploads.
const IMAGE_TYPES: Record<string, { ext: string; magic: (b: Buffer) => boolean }> = {
  'image/png': { ext: 'png', magic: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  'image/jpeg': { ext: 'jpg', magic: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/webp': { ext: 'webp', magic: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
  'image/gif': { ext: 'gif', magic: (b) => b.length > 6 && ['GIF87a', 'GIF89a'].includes(b.toString('ascii', 0, 6)) },
};
const storage = multer.diskStorage({
  destination: (req: Request, file: any, cb: any) => cb(null, uploadsDir),
  filename: (req: Request, file: any, cb: any) => {
    const ext = IMAGE_TYPES[file.mimetype]?.ext || 'bin';
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req: Request, file: any, cb: any) => {
    if (IMAGE_TYPES[file.mimetype]) cb(null, true);
    else cb(new Error('Only PNG, JPEG, WebP or GIF images are allowed'));
  },
});
function uploadImage(field: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    upload.single(field)(req, res, async (err: any) => {
      if (err) return res.status(400).json({ message: err.message || 'Upload failed' });
      const file = (req as any).file;
      if (file) {
        try {
          const fs = await import('fs');
          const head = Buffer.alloc(16);
          const fd = fs.openSync(file.path, 'r');
          fs.readSync(fd, head, 0, 16, 0);
          fs.closeSync(fd);
          if (!IMAGE_TYPES[file.mimetype]?.magic(head)) {
            try { fs.unlinkSync(file.path); } catch {}
            return res.status(400).json({ message: 'File content does not match an allowed image type' });
          }
        } catch {
          return res.status(400).json({ message: 'Upload validation failed' });
        }
      }
      return next();
    });
  };
}

// ============================================================================
// 👤 USER REGISTRATION ENDPOINT - Creates new user accounts
// ============================================================================
// Route: POST /api/register
// Purpose: Allows new users to create accounts (patients, doctors, admins)
// Security: No authentication required (public endpoint)
app.post('/api/register', async (req: Request, res: Response) => {
  const { password, role, name, phone } = req.body;
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';

  if (!email || !password || !role) {
    return res.status(400).json({ message: 'Email, password, and role are required' });
  }
  // Public registration can never create privileged accounts.
  if (!['PATIENT', 'DOCTOR', 'HOSPITAL_ADMIN'].includes(String(role))) {
    return res.status(403).json({ message: 'This role cannot be registered publicly' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ message: 'Password must be at least 6 characters' });
  }

  // For patients, phone is mandatory and must be proven via a verified
  // Firebase ID token (OTP). Client-supplied phone alone is not trusted.
  if (role === 'PATIENT') {
    if (!phone) {
      return res.status(400).json({ message: 'Phone number is required for patient registration' });
    }
    try {
      const claims = await verifyFirebaseIdToken(req.body?.firebaseIdToken);
      if (!claims.phoneNumber || !phonesMatch(claims.phoneNumber, String(phone))) {
        return res.status(401).json({ message: 'Phone verification failed. Please verify the OTP again.' });
      }
    } catch {
      return res.status(401).json({ message: 'Phone verification failed. Please verify the OTP again.' });
    }
  }

  try {
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res.status(400).json({ message: 'User with this email already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const initialStatus = ['DOCTOR', 'HOSPITAL_ADMIN'].includes(String(role)) ? 'PENDING' : 'ACTIVE';

    const newUser = await prisma.user.create({
      data: { email, password: hashedPassword, role, status: initialStatus },
    });

    // Provider verification hold: create the PENDING profile/hospital now so
    // admin sees the registration in Pending Verifications immediately.
    // No login/access until admin approves (enforced in /api/login and
    // authMiddleware); public listings already require APPROVED + ACTIVE.
    if (role === 'DOCTOR') {
      await prisma.doctorProfile.create({
        data: {
          userId: newUser.id,
          specialization: 'General Practice',
          qualifications: '',
          experience: 0,
          clinicName: (typeof name === 'string' && name.trim()) ? name.trim() : `Clinic of ${email.split('@')[0]}`,
          clinicAddress: 'Not provided',
          city: '', state: '', phone: typeof phone === 'string' ? phone : '',
          consultationFee: 0,
          verificationSubmitted: true,
          verificationStatus: 'PENDING',
        },
      }).catch(() => {});
    } else if (role === 'HOSPITAL_ADMIN') {
      await prisma.hospital.create({
        data: {
          name: (typeof name === 'string' && name.trim()) ? name.trim() : `Hospital of ${email.split('@')[0]}`,
          address: '', city: '', state: '', phone: typeof phone === 'string' ? phone : '',
          adminId: newUser.id, status: 'PENDING',
          verificationSubmitted: true, verificationStatus: 'PENDING',
        },
      }).catch(() => {});
    }
    const onHold = initialStatus === 'PENDING';
    res.status(201).json({
      message: onHold
        ? 'Registration received. Your account is on hold until HealTara admin verifies and approves it. You will be able to log in after approval.'
        : 'User created successfully',
      status: initialStatus,
      user: { id: newUser.id, email: newUser.email, role: newUser.role, status: newUser.status }
    });
  } catch (error: any) {
    console.error('❌ REGISTER ERROR:', error);
    res.status(500).json({ message: 'An error occurred while creating the user' });
  }
});

// ============================================================================
// 🔑 USER LOGIN ENDPOINT - Authenticates users and provides JWT tokens
// ============================================================================
// Purpose: Verifies user credentials and returns authentication token
// Security: No authentication required (public endpoint)
app.post('/api/login', async (req: Request, res: Response) => {
  const { email, password } = req.body;                    // Extract login credentials
  
  // ============================================================================
  // ✅ INPUT VALIDATION - Check if credentials are provided
  // ============================================================================
  if (!email || !password) {
    return res.status(400).json({ message: 'Email and password are required' });
  }
  
  try {
    // ============================================================================
    // 🔍 USER LOOKUP - Find user in database by email
    // ============================================================================
    const user = await prisma.user.findUnique({ where: { email: String(email).trim() } });
    if (!user || !user.password) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }

    // ============================================================================
    // 🔐 PASSWORD VERIFICATION - Compare input password with stored hash
    // ============================================================================
    let isPasswordValid = false;
    try {
      isPasswordValid = await bcrypt.compare(password, user.password);
    } catch {
      return res.status(401).json({ message: 'Invalid credentials' });
    }
    if (!isPasswordValid) {
      return res.status(401).json({ message: 'Invalid credentials' });
    }
    if ((user as any).canLogin === false || user.status === 'SUSPENDED') {
      return res.status(403).json({ message: 'Account is inactive. Please contact support.' });
    }
    // Verification hold: doctors/hospital admins get no access until an
    // admin approves their registration (status ACTIVE).
    if (['DOCTOR', 'HOSPITAL_ADMIN'].includes(user.role) && user.status !== 'ACTIVE') {
      return res.status(403).json({
        code: 'ACCOUNT_PENDING_VERIFICATION',
        message: 'Your account is on hold for verification. HealTara admin will review and approve it; you can log in after approval.',
      });
    }
    
    // ============================================================================
    // 🎫 JWT TOKEN GENERATION - Create secure authentication token
    // ============================================================================
    // JWT contains: user ID, email, role, doctorCode (if doctor), and expiration time
    // This token will be used for all future authenticated requests
    const jwtSecret = getJwtSecret();
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role, doctorCode: user.doctorCode },
      jwtSecret,
      { expiresIn: '24h' }
    );
    
    res.status(200).json({ message: 'Login successful', token: token });
  } catch (error: any) {
    console.error('❌ LOGIN ERROR:', error?.message || error);
    if (String(error?.message || '').includes('JWT_SECRET')) {
      return res.status(503).json({ message: 'Login is temporarily unavailable. Please try again shortly.' });
    }
    res.status(500).json({ message: 'An error occurred during login' });
  }
});

// ============================================================================
// 📱 FIREBASE PHONE OTP LOGIN - Patient login via phone number
// ============================================================================
app.post('/api/auth/firebase-phone', async (req: Request, res: Response) => {
  // Identity comes only from the verified Firebase ID token. The old
  // contract trusted client-supplied firebaseUid+phone, letting anyone
  // log in as any patient by phone number.
  let claims;
  try {
    claims = await verifyFirebaseIdToken(req.body?.firebaseIdToken || req.body?.idToken);
  } catch {
    return res.status(401).json({ message: 'Phone verification failed. Please verify the OTP again.' });
  }
  if (!claims.phoneNumber) {
    return res.status(401).json({ message: 'Verified token has no phone number.' });
  }
  const { name } = req.body as { name?: string };

  try {
    const normalised = claims.phoneNumber.trim();
    const phoneEmail = `${normalised.replace(/\D/g, '')}@phone.healtara`;

    let user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: phoneEmail },
          { email: normalised },
        ],
        role: 'PATIENT',
      },
    });

    if (!user) {
      const dummyPassword = await bcrypt.hash(claims.uid, 10);
      user = await prisma.user.create({
        data: {
          email: phoneEmail,
          password: dummyPassword,
          role: 'PATIENT',
          status: 'ACTIVE',
          canLogin: true,
        },
      });
      if (name?.trim()) {
        await prisma.patientProfile.create({
          data: { userId: user.id, name: name.trim().slice(0, 100), phone: normalised },
        }).catch(() => {});
      }
    }

    if (!user.canLogin || user.status !== 'ACTIVE') {
      return res.status(403).json({ message: 'Account is inactive. Please contact support.' });
    }

    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      getJwtSecret(),
      { expiresIn: '7d' }
    );

    res.status(200).json({ token, user: { id: user.id, email: user.email, role: user.role } });
  } catch (error: any) {
    console.error('Firebase phone auth error:', error?.message);
    res.status(500).json({ message: 'Authentication failed. Please try again.' });
  }
});

// ============================================================================
// 👨‍⚕️ CREATE DOCTOR PROFILE ENDPOINT - Allows doctors to set up their profiles
// ============================================================================
// Route: POST /api/doctor/profile
// Purpose: Doctors create professional profiles with clinic information
// Security: Requires authentication + DOCTOR role
app.post('/api/doctor/profile', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;                                  // User data from authMiddleware
  
  // ============================================================================
  // 🚫 ROLE VERIFICATION - Ensure only doctors can create profiles
  // ============================================================================
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only users with DOCTOR role can create a profile.' });
  }
  
  // ============================================================================
  // 📝 PROFILE DATA EXTRACTION - Get all profile information from request
  // ============================================================================
  const { specialization, qualifications, experience, clinicName, clinicAddress, city, state, phone, consultationFee, slug } = req.body;
  
  // ============================================================================
  // ✅ REQUIRED FIELD VALIDATION - Check if essential fields are provided
  // ============================================================================
  if (!specialization || !clinicAddress || !phone || !consultationFee) {
    return res.status(400).json({ message: 'Required profile fields are missing.' });
  }
  
  try {
    // ============================================================================
    // 🔍 EXISTING PROFILE CHECK - Prevent duplicate profiles for same doctor
    // ============================================================================
    const existingProfile = await prisma.doctorProfile.findUnique({
      where: { userId: user.userId },
    });
    if (existingProfile) {
      return res.status(409).json({ message: 'Profile for this doctor already exists.' });
    }
    
    // ============================================================================
    // 💾 PROFILE CREATION - Save doctor profile to database
    // ============================================================================
    // Auto-generate slug if missing and ensure uniqueness
    const slugify = (s: string) =>
      String(s).toLowerCase()
        .replace(/[^\w\s-]/g, '') // Keep alphanumeric, spaces, and hyphens
        .replace(/\s+/g, '-') // Replace spaces with single hyphens
        .replace(/-+/g, '-') // Replace multiple hyphens with single hyphen
        .replace(/^-+|-+$/g, ''); // Remove leading/trailing hyphens
    let profileSlug = slug ? slugify(slug) : slugify(clinicName || user.email || `doctor-${user.userId}`);
    let uniqueSlug = profileSlug;
    let suffix = 0;
    while (true) {
      const exists = await prisma.doctorProfile.findUnique({ where: { slug: uniqueSlug }, select: { id: true } });
      if (!exists) break;
      suffix++;
      uniqueSlug = `${profileSlug}-${suffix}`;
    }

    const newProfile = await prisma.doctorProfile.create({
      data: {
        specialization, qualifications, experience, clinicName, clinicAddress, city, state, phone, consultationFee, slug: uniqueSlug,
        user: { connect: { id: user.userId } },              // Link profile to the authenticated user
      },
    });
    
    // ============================================================================
    // ✅ SUCCESS RESPONSE - Return the created profile
    // ============================================================================
    res.status(201).json({ message: 'Doctor profile created successfully', profile: newProfile });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while creating the profile.' });
  }
});

// ============================================================================
// 👨‍⚕️ GET DOCTOR PROFILE ENDPOINT - Fetch the authenticated doctor's profile
// ============================================================================
// Route: GET /api/doctor/profile
// Purpose: Return the doctor's existing profile so they can manage it
// Security: Requires authentication + DOCTOR role
app.get('/api/doctor/profile', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only users with DOCTOR role can view a doctor profile.' });
  }
  
  try {
    const profile = await prisma.doctorProfile.findUnique({
      where: { userId: user.userId },
    });
    if (!profile) {
      return res.status(404).json({ message: 'Doctor profile not found.' });
    }
    res.status(200).json(profile);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching the profile.' });
  }
});

// --- Doctor: Submit verification details ---
app.post('/api/doctor/verification', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only doctors can submit verification.' });
  }
  try {
    const { registrationNumber, phone, specialization, clinicAddress, consultationFee } = (req.body || {}) as { 
      registrationNumber?: string; 
      phone?: string; 
      specialization?: string; 
      clinicAddress?: string; 
      consultationFee?: number;
    };
    let profile = await prisma.doctorProfile.findUnique({ where: { userId: user.userId } });
    if (!profile) {
      const defaultName = `Clinic of ${user.email.split('@')[0]}`;
      profile = await prisma.doctorProfile.create({
        data: {
          userId: user.userId,
          specialization: specialization || 'General Practice',
          qualifications: '',
          experience: 0,
          clinicName: defaultName,
          clinicAddress: clinicAddress || 'Not provided',
          city: '',
          state: '',
          phone: phone || '',
          consultationFee: Number.isFinite(consultationFee as number) ? Number(consultationFee) : 0,
          registrationNumber: registrationNumber || null,
          verificationSubmitted: true,
          verificationStatus: 'PENDING'
        }
      });
    } else {
      profile = await prisma.doctorProfile.update({
        where: { userId: user.userId },
        data: {
          registrationNumber: registrationNumber ?? profile.registrationNumber ?? null,
          phone: phone ?? profile.phone,
          verificationSubmitted: true,
          verificationStatus: 'PENDING'
        }
      });
    }
    await prisma.user.update({ where: { id: user.userId }, data: { status: 'PENDING' } });
    await prisma.adminAuditLog.create({
      data: { adminId: user.userId, action: 'DOCTOR_VERIFICATION_SUBMIT', entityType: 'USER', entityId: user.userId, details: registrationNumber || '' }
    }).catch(() => {});
    return res.status(200).json({ success: true, profile });
  } catch (error) {
    console.error('Doctor verification submit error:', error);
    return res.status(500).json({ message: 'Failed to submit verification' });
  }
});

// ============================================================================
// 📊 DOCTOR STATS ENDPOINT - Dashboard statistics for the authenticated doctor
// ============================================================================
// Route: GET /api/doctor/stats
// Purpose: Provide key metrics for the doctor's dashboard
// Security: Requires authentication + DOCTOR role
app.get('/api/doctor/stats', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only users with DOCTOR role can view stats.' });
  }
  
  try {
    // Compute date range for current month
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    const [
      totalAppointments,
      pendingAppointments,
      completedAppointments,
      distinctPatients,
      doctorProfile
    ] = await Promise.all([
      prisma.appointment.count({ where: { doctorId: user.userId } }),
      prisma.appointment.count({ where: { doctorId: user.userId, status: 'PENDING' } }),
      prisma.appointment.count({ where: { doctorId: user.userId, status: 'COMPLETED' } }),
      prisma.appointment.findMany({
        where: { doctorId: user.userId },
        distinct: ['patientId'],
        select: { patientId: true },
      }),
      prisma.doctorProfile.findUnique({ where: { userId: user.userId } })
    ]);

    // Monthly revenue: number of completed appointments this month × consultationFee
    const completedThisMonth = await prisma.appointment.count({
      where: {
        doctorId: user.userId,
        status: 'COMPLETED',
        date: { gte: startOfMonth, lte: endOfMonth },
      }
    });
    const consultationFee = doctorProfile?.consultationFee || 0;
    const monthlyRevenue = completedThisMonth * consultationFee;
    const totalPatients = distinctPatients.length;

    res.status(200).json({
      totalAppointments,
      pendingAppointments,
      completedAppointments,
      totalPatients,
      monthlyRevenue,
      websiteViews: 0,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching doctor stats.' });
  }
});

// ============================================================================
// 🏥 DOCTOR HOSPITAL CONTEXT - Get doctor's hospital affiliation
// ============================================================================
// Route: GET /api/doctor/hospital-context
// Purpose: Return hospital affiliation data for authenticated doctor
// Security: Requires authentication + DOCTOR role
app.get('/api/doctor/hospital-context', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only users with DOCTOR role can access this.' });
  }
  
  try {
    const hospitalLinks = await prisma.hospitalDoctor.findMany({
      where: { doctorId: user.userId },
      include: {
        hospital: {
          select: {
            id: true,
            name: true,
            subdomain: true,
            city: true,
            state: true,
            phone: true,
            status: true
          }
        },
        department: {
          select: {
            id: true,
            name: true,
            description: true
          }
        }
      }
    });
    
    const hospitalLink = hospitalLinks[0];
    if (!hospitalLink) {
      return res.status(200).json({
        linked: false,
        hospital: null,
        hospitals: [],
        department: null,
        permissions: {
          canManageOwnSlots: true,
          hospitalCanOverride: false
        }
      });
    }
    
    const todayStart = new Date(); todayStart.setHours(0,0,0,0);
    const todayEnd = new Date(); todayEnd.setHours(23,59,59,999);
    const [todaysAppointments, totalAppointments] = await Promise.all([
      prisma.appointment.count({ where: { doctorId: user.userId, status: { not: 'CANCELLED' }, date: { gte: todayStart, lte: todayEnd } } }),
      prisma.appointment.count({ where: { doctorId: user.userId, status: { not: 'CANCELLED' } } }),
    ]);
    res.status(200).json({
      linked: true,
      hospitals: hospitalLinks.map((l: any) => ({ id: l.hospital.id, name: l.hospital.name, subdomain: l.hospital.subdomain, city: l.hospital.city, state: l.hospital.state, phone: l.hospital.phone, status: l.hospital.status, department: l.department ? { id: l.department.id, name: l.department.name } : null, linkedAt: l.createdAt })),
      sync: { todaysAppointments, totalAppointments, appointmentsSharedWithHospitals: true, slotsSharedWithHospitals: true },
      hospital: {
        id: hospitalLink.hospital.id,
        name: hospitalLink.hospital.name,
        subdomain: hospitalLink.hospital.subdomain,
        city: hospitalLink.hospital.city,
        state: hospitalLink.hospital.state,
        phone: hospitalLink.hospital.phone,
        status: hospitalLink.hospital.status
      },
      department: hospitalLink.department ? {
        id: hospitalLink.department.id,
        name: hospitalLink.department.name,
        description: hospitalLink.department.description
      } : null,
      permissions: {
        canManageOwnSlots: true,
        hospitalCanOverride: true
      },
      linkedAt: hospitalLink.createdAt
    });
  } catch (error) {
    console.error('Error fetching doctor hospital context:', error);
    res.status(500).json({ message: 'An error occurred while fetching hospital context.' });
  }
});

// ============================================================================
// 💾 SAVED ITEMS ENDPOINTS - Bookmark doctors & hospitals
// ============================================================================

// Save an item
app.post('/api/saved', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { entityType, entityId } = req.body;

  if (!entityType || !entityId) {
    return res.status(400).json({ message: 'entityType and entityId are required' });
  }

  try {
    const saved = await prisma.savedItem.create({
      data: {
        userId,
        entityType,
        entityId: Number(entityId)
      }
    });
    res.status(201).json(saved);
  } catch (error: any) {
    // Check for unique constraint violation (already saved)
    if (error.code === 'P2002') {
      return res.status(409).json({ message: 'Item already saved' });
    }
    console.error('Error saving item:', error);
    res.status(500).json({ message: 'Failed to save item' });
  }
});

// Remove a saved item
app.delete('/api/saved', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { entityType, entityId } = req.query;

  if (!entityType || !entityId) {
    return res.status(400).json({ message: 'entityType and entityId are required' });
  }

  try {
    await prisma.savedItem.deleteMany({
      where: {
        userId,
        entityType: String(entityType),
        entityId: Number(entityId)
      }
    });
    res.status(200).json({ message: 'Item removed' });
  } catch (error) {
    console.error('Error removing saved item:', error);
    res.status(500).json({ message: 'Failed to remove saved item' });
  }
});

// Check if an item is saved
app.get('/api/saved/check', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const { entityType, entityId } = req.query;

  if (!entityType || !entityId) {
    return res.status(400).json({ message: 'entityType and entityId are required' });
  }
  
  try {
    const item = await prisma.savedItem.findUnique({
      where: {
        userId_entityType_entityId: {
          userId,
          entityType: String(entityType),
          entityId: Number(entityId)
        }
      }
    });
    res.status(200).json({ saved: !!item });
  } catch (error) {
    console.error('Error checking saved status:', error);
    res.status(500).json({ message: 'Failed to check status' });
  }
});

// Get all saved items
app.get('/api/saved', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.user!.userId;

  try {
    const savedItems = await prisma.savedItem.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' }
    });

    // Enhance items with details
    const enhancedItems = await Promise.all(savedItems.map(async (item: any) => {
      let details = null;
      if (item.entityType === 'doctor') {
        const doctor = await prisma.user.findUnique({
          where: { id: item.entityId },
          include: { doctorProfile: true }
        });
        if (doctor) {
          details = {
            id: doctor.id,
            name: `Dr. ${doctor.email.split('@')[0]}`,
            email: doctor.email,
            specialization: doctor.doctorProfile?.specialization,
            image: doctor.doctorProfile?.profileImage,
            city: doctor.doctorProfile?.city,
            fee: doctor.doctorProfile?.consultationFee,
            slug: doctor.doctorProfile?.slug,
            experience: doctor.doctorProfile?.experience,
            clinicName: doctor.doctorProfile?.clinicName
          };
        }
      } else if (item.entityType === 'hospital') {
        const hospital = await prisma.hospital.findUnique({
          where: { id: item.entityId },
          include: { departments: true } // Include some departments for context
        });
        if (hospital) {
          details = {
            id: hospital.id,
            name: hospital.name,
            city: hospital.city,
            image: (hospital.profile as any)?.general?.logoUrl,
            subdomain: hospital.subdomain,
            departmentCount: hospital.departments.length
          };
        }
      }
      return { ...item, details };
    }));

    res.status(200).json(enhancedItems.filter(i => i.details));
  } catch (error) {
    console.error('Error fetching saved items:', error);
    res.status(500).json({ message: 'Failed to fetch saved items' });
  }
});

// ============================================================================
// 👤 PATIENT PROFILE - Create/Update and Fetch
// ============================================================================
// Fetch patient profile
app.get('/api/patient/profile', authMiddleware, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const profile: any = await prisma.patientProfile.findUnique({ where: { userId }, select: { id: true, userId: true, name: true, age: true, gender: true, phone: true, address: true, city: true, state: true, bloodGroup: true, allergies: true, createdAt: true, updatedAt: true } });
    let whatsappOptIn = false;
    try { const rows: any[] = await prisma.$queryRaw`SELECT whatsapp_opt_in FROM patient_profiles WHERE user_id = ${userId}`; whatsappOptIn = Boolean(rows?.[0]?.whatsapp_opt_in); } catch (_) {}
    if (profile) profile.whatsappOptIn = whatsappOptIn;
    const fields = ['name','age','gender','phone','city','state','bloodGroup','allergies'] as const;
    const filled = profile ? fields.filter((f) => profile[f] !== null && profile[f] !== undefined && String(profile[f]).trim() !== '').length : 0;
    res.status(200).json({ ...(profile || {}), profileCompleteness: Math.round((filled / fields.length) * 100) });
  } catch (error) {
    console.error('Error fetching patient profile:', error);
    res.status(500).json({ message: 'Failed to fetch patient profile' });
  }
});

// Create or update patient profile
app.post('/api/patient/profile', authMiddleware, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const {
      name,
      age,
      gender,
      phone,
      address,
      city,
      state,
      bloodGroup,
      allergies,
      whatsappOptIn,
    } = req.body || {};

    const clean = (v: any, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) || null : null);
    const ageNum = age === undefined || age === null || age === '' ? null : Number(age);
    if (ageNum !== null && (!Number.isFinite(ageNum) || ageNum < 0 || ageNum > 120)) {
      return res.status(400).json({ message: 'Age must be between 0 and 120' });
    }
    const phoneClean = clean(phone, 20);
    if (phoneClean && phoneClean.replace(/\D/g, '').length < 10) {
      return res.status(400).json({ message: 'Phone must have at least 10 digits' });
    }
    const data = {
      name: clean(name, 100), age: ageNum, gender: clean(gender, 30), phone: phoneClean,
      address: clean(address, 300), city: clean(city, 80), state: clean(state, 80),
      bloodGroup: clean(bloodGroup, 10), allergies: clean(allergies, 500),
    };

    const profile: any = await prisma.patientProfile.upsert({
      where: { userId },
      update: data,
      create: { userId, ...data },
      select: { id: true, userId: true, name: true, age: true, gender: true, phone: true, address: true, city: true, state: true, bloodGroup: true, allergies: true, createdAt: true, updatedAt: true },
    });
    if (typeof whatsappOptIn === 'boolean') {
      try {
        await prisma.$executeRaw`UPDATE patient_profiles SET whatsapp_opt_in = ${whatsappOptIn}, whatsapp_opt_in_at = ${whatsappOptIn ? new Date() : null} WHERE user_id = ${userId}`;
        profile.whatsappOptIn = whatsappOptIn;
      } catch (_) { profile.whatsappOptIn = false; profile.whatsappOptInPendingMigration = true; }
    }
    res.status(200).json({ success: true, profile });
  } catch (error) {
    console.error('Error saving patient profile:', error);
    res.status(500).json({ message: 'Failed to save patient profile' });
  }
});


// --- WhatsApp Business Cloud API (ready-to-activate, utility only) ---
async function notifyAppointmentWhatsApp(appointment: any, kind: 'confirmation' | 'reminder') {
  try {
    const patient: any = await prisma.patientProfile.findUnique({
      where: { userId: appointment.patientId },
      select: { name: true, phone: true },
    });
    if (!patient?.phone) return { status: 'skipped', reason: 'no_phone' };
    let optedIn = false;
    try {
      const rows: any[] = await prisma.$queryRaw`SELECT whatsapp_opt_in FROM patient_profiles WHERE user_id = ${appointment.patientId}`;
      optedIn = Boolean(rows?.[0]?.whatsapp_opt_in);
    } catch (_) { return { status: 'skipped', reason: 'opt_in_column_pending_migration' }; }
    const doctorProfile: any = await prisma.doctorProfile.findUnique({
      where: { userId: appointment.doctorId },
      select: { specialization: true, clinicName: true },
    });
    const details = {
      patientPhone: patient.phone,
      patientName: patient.name,
      doctorName: doctorProfile?.clinicName || doctorProfile?.specialization || 'your doctor',
      date: new Date(appointment.date).toISOString().slice(0, 10),
      time: String(appointment.time || ''),
      optedIn,
    };
    const result = kind === 'confirmation' ? await sendAppointmentConfirmation(details) : await sendAppointmentReminder(details);
    console.log(`WhatsApp ${kind} appointment ${appointment.id}: ${result.status}${result.status !== 'sent' ? ' (' + (result as any).reason + ')' : ''}`);
    return result;
  } catch (e: any) {
    console.warn('WhatsApp notify failed:', e?.message);
    return { status: 'failed', reason: 'internal' };
  }
}



let tgTableReady=false;
async function tgEnsureTable(){
  if(tgTableReady) return;
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS telegram_messages (id SERIAL PRIMARY KEY, update_id BIGINT, message_id BIGINT, chat_id BIGINT, user_id BIGINT, username TEXT, chat_title TEXT, chat_type TEXT, direction TEXT, text TEXT, created_at TIMESTAMPTZ DEFAULT now())`);
  await prisma.$executeRawUnsafe(`ALTER TABLE telegram_messages ADD COLUMN IF NOT EXISTS chat_title TEXT`);
  await prisma.$executeRawUnsafe(`ALTER TABLE telegram_messages ADD COLUMN IF NOT EXISTS chat_type TEXT`);
  tgTableReady=true;
}
async function tgLog(direction:string, chatId:any, userId:any, username:any, text:string, messageId?:any, updateId?:any, chatTitle?:any, chatType?:any){
 try{
  await tgEnsureTable();
  await prisma.$executeRaw`INSERT INTO telegram_messages(update_id,message_id,chat_id,user_id,username,chat_title,chat_type,direction,text) VALUES (${updateId?BigInt(updateId):null},${messageId?BigInt(messageId):null},${chatId?BigInt(chatId):null},${userId?BigInt(userId):null},${username||null},${chatTitle||null},${chatType||null},${direction},${text})`;
 }catch(e:any){ console.warn('telegram log failed',e?.message); }
}
function tgAdmin(req:Request){ return verifyTelegramSecret(req.header('x-telegram-admin-secret')||req.header('x-telegram-bot-api-secret-token')); }
app.get('/api/telegram/messages', async (req:Request,res:Response)=>{
 if(!tgAdmin(req)) return res.status(403).json({message:'Invalid secret'});
 const limit=Math.min(200,Math.max(1,parseInt(String(req.query.limit||'50'))||50));
 const since=parseInt(String(req.query.since_id||'0'))||0;
 try{ await tgEnsureTable();
  const rows:any[]=await prisma.$queryRaw`SELECT id,update_id::text AS update_id,message_id::text AS message_id,chat_id::text AS chat_id,user_id::text AS user_id,username,chat_title,chat_type,direction,text,created_at FROM telegram_messages WHERE id>${since} ORDER BY id DESC LIMIT ${limit}`;
  return res.json({ok:true,messages:rows.reverse()});
 }catch(e:any){ return res.status(500).json({message:'Failed to read messages'}); }
});
app.post('/api/telegram/reply', async (req:Request,res:Response)=>{
 if(!tgAdmin(req)) return res.status(403).json({message:'Invalid secret'});
 const {chatId,text,replyTo}=req.body||{};
 if(!chatId||!text) return res.status(400).json({message:'chatId and text required'});
 const r=await sendTelegram(chatId,String(text),replyTo?Number(replyTo):undefined);
 await tgLog('out',chatId,null,'Healtara_bot',String(text),replyTo);
 return res.json({ok:r.ok,status:r.status});
});

app.get('/api/telegram/health', (_req: Request, res: Response) => res.json({ ok: true, configured: telegramConfigured() }));
app.post('/api/telegram/webhook', async (req: Request, res: Response) => {
  if (!verifyTelegramSecret(req.header('x-telegram-bot-api-secret-token'))) return res.status(403).json({ message: 'Invalid secret' });
  const msg = req.body?.message || req.body?.edited_message || req.body?.channel_post || req.body?.edited_channel_post;
  const chatId = msg?.chat?.id, userId = msg?.from?.id;
  // Log EVERY member message, including non-text ones (photo/caption, sticker,
  // voice, document...). Previously `!text` returned before logging, so such
  // messages from team members never reached the log Muse reads.
  const kind = ['photo','video','document','voice','audio','sticker','animation','video_note','location','contact','poll','dice','new_chat_members','left_chat_member','pinned_message'].find(k => msg?.[k]);
  const text = String(msg?.text || msg?.caption || (kind ? `[${kind}]` : '[message]'));
  if (!chatId) return res.json({ received: true });
  const sender = msg.from?.username || [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || msg.sender_chat?.title;
  await tgLog('in',chatId,userId,sender,text,msg.message_id,req.body?.update_id,msg.chat?.title||msg.chat?.first_name,msg.chat?.type);
  if (!telegramAllowed(chatId, userId)) return res.json({ received: true, ignored: true });
  let counts: any;
  if (text.trim().toLowerCase().startsWith('/status')) {
    try { counts = { doctors: await prisma.user.count({ where: { role: 'DOCTOR' } }), hospitals: await prisma.hospital.count(), appointments: await prisma.appointment.count() }; } catch (_) {}
  }
  const reply = telegramReply(text, counts) || (msg.chat.type === 'private' ? 'Got it ✅ Send /help for HealTara commands.' : null);
  if (reply) { try { await sendTelegram(chatId, reply, msg.message_id); await tgLog('out',chatId,null,'Healtara_bot',reply,msg.message_id,req.body?.update_id,msg.chat?.title||msg.chat?.first_name,msg.chat?.type); } catch (_) {} }
  return res.json({ received: true });
});

app.get('/api/whatsapp/health', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, ...whatsappHealth() });
});

app.get('/api/whatsapp/webhook', (req: Request, res: Response) => {
  const challenge = verifyWebhook(req.query as any);
  if (challenge !== null) return res.status(200).send(challenge);
  return res.status(403).json({ message: 'Webhook verification failed or WHATSAPP_VERIFY_TOKEN not set' });
});

app.post('/api/whatsapp/webhook', (req: Request, res: Response) => {
  const signature = req.header('x-hub-signature-256');
  if (!verifyWebhookSignature((req as any).rawBody || JSON.stringify(req.body || {}), signature)) {
    return res.status(403).json({ message: 'Invalid signature' });
  }
  // Ack quickly; only log event types, never message content/PII.
  try {
    const entries = req.body?.entry || [];
    for (const entry of entries) {
      for (const change of entry?.changes || []) {
        const value = change?.value || {};
        if (value.statuses) console.log('WhatsApp status update:', value.statuses.map((s: any) => s.status).join(','));
        if (value.messages) console.log('WhatsApp inbound message received (content not logged)');
      }
    }
  } catch (_) {}
  return res.status(200).json({ received: true });
});

app.post('/api/whatsapp/opt-in', authMiddleware, async (req: Request, res: Response) => {
  const userId = req.user!.userId;
  const optIn = req.body?.optIn === true;
  try {
    const existing = await prisma.patientProfile.findUnique({ where: { userId }, select: { id: true } });
    if (!existing) return res.status(400).json({ message: 'Save your patient profile with phone number first' });
    await prisma.$executeRaw`UPDATE patient_profiles SET whatsapp_opt_in = ${optIn}, whatsapp_opt_in_at = ${optIn ? new Date() : null} WHERE user_id = ${userId}`;
    return res.status(200).json({ success: true, whatsappOptIn: optIn });
  } catch (_) {
    return res.status(503).json({ message: 'WhatsApp opt-in pending database migration' });
  }
});

// Admin-triggered reminder run for tomorrow's appointments (opted-in only).
app.post('/api/whatsapp/reminders/run', authMiddleware, async (req: Request, res: Response) => {
  if (req.user!.role !== 'ADMIN') return res.status(403).json({ message: 'Admin only' });
  const tomorrow = new Date(); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const dayStart = new Date(Date.UTC(tomorrow.getUTCFullYear(), tomorrow.getUTCMonth(), tomorrow.getUTCDate()));
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000 - 1);
  const appointments = await prisma.appointment.findMany({
    where: { date: { gte: dayStart, lte: dayEnd }, status: { not: 'CANCELLED' } },
    take: 500,
  });
  let sent = 0, skipped = 0, failed = 0;
  for (const a of appointments) {
    const r: any = await notifyAppointmentWhatsApp(a, 'reminder');
    if (r.status === 'sent') sent++; else if (r.status === 'failed') failed++; else skipped++;
  }
  return res.status(200).json({ success: true, total: appointments.length, sent, skipped, failed });
});

// --- Get All Doctors Endpoint (Public) ---
app.get('/api/doctors', async (req: Request, res: Response) => {
  try {
    const page = clampPage(req.query.page);
    const pageSize = clampPageSize(req.query.pageSize, 30, 100);
    const sort = String(req.query.sort ?? 'default');
    const timeSlot = String(req.query.time ?? '');
    const availabilityOnly = req.query.availabilityOnly === 'true';
    const skip = (page - 1) * pageSize;

    // First get candidate IDs (we'll filter them if needed)
    let candidates = await getDoctorCandidates(prisma);
    
    // Apply availability filter if requested
    if (availabilityOnly || timeSlot) {
      candidates = candidates.filter(d => isDoctorAvailable(d, timeSlot));
    }
    
    const candidateIds = candidates.map(d => d.id);
    if (candidateIds.length === 0 && (availabilityOnly || timeSlot)) {
      return res.status(200).json({ success: true, data: [], count: 0 });
    }

    // Use raw query for efficient sorting and counting with ratings
    // Filter by candidateIds if availability filter was applied
    const whereClause = candidateIds.length > 0 
      ? `AND u.id IN (${candidateIds.join(',')})`
      : '';

    const doctorsSql = `
      SELECT 
        u.id,
        u.email,
        u.status,
        dp.id as profile_id,
        dp.specialization,
        dp.qualifications,
        dp.experience,
        dp.clinic_name,
        dp.clinic_address,
        dp.city,
        dp.state,
        dp.phone,
        dp.consultation_fee,
        dp.slug,
        dp.profile_image,
        (SELECT COUNT(*)::int FROM "appointments" WHERE "doctor_id" = u.id) as appt_count,
        (SELECT COUNT(*)::int FROM "comments" WHERE entity_type = 'doctor' AND entity_id = CAST(u.id AS TEXT) AND is_active = true AND parent_id IS NULL AND rating IS NOT NULL) as review_count,
        (SELECT COALESCE(AVG(rating), 0)::float FROM "comments" WHERE entity_type = 'doctor' AND entity_id = CAST(u.id AS TEXT) AND is_active = true AND parent_id IS NULL AND rating IS NOT NULL) as avg_rating,
        (
          SELECT json_build_object(
            'id', h.id,
            'name', h.name,
            'subdomain', h.subdomain
          )
          FROM "hospital_doctors" hd
          JOIN "hospitals" h ON hd.hospital_id = h.id
          WHERE hd.doctor_id = u.id
          LIMIT 1
        ) as hospital_link
      FROM "users" u
        JOIN "doctor_profiles" dp ON u.id = dp.user_id
        WHERE u.role = 'DOCTOR' AND u.status = 'ACTIVE' AND dp.verification_status = 'APPROVED' ${whereClause}
        ORDER BY 
          ${sort === 'trending' ? 'appt_count DESC,' : ''}
          ${sort === 'experience' ? 'dp.experience DESC,' : ''}
          u.created_at DESC
        LIMIT $1 OFFSET $2
      `;
  
      const rows = await prisma.$queryRawUnsafe(doctorsSql, pageSize, skip);
      const totalCountSql = `SELECT COUNT(*)::int as count FROM "users" u JOIN "doctor_profiles" dp ON u.id = dp.user_id WHERE u.role = 'DOCTOR' AND u.status = 'ACTIVE' AND dp.verification_status = 'APPROVED' ${whereClause}`;
    const totalCountRow: any[] = await prisma.$queryRawUnsafe(totalCountSql);
    const totalCount = totalCountRow[0]?.count || 0;

    const formattedDoctors = (rows as any[]).map(row => {
      const emailPrefix = row.email.split('@')[0];
      const derivedName = emailPrefix.charAt(0).toUpperCase() + emailPrefix.slice(1).replace(/[._-]/g, ' ');
      
      return {
        id: row.id,
        email: row.email,
        status: row.status,
        name: derivedName,
        doctorProfile: {
          id: row.profile_id,
          specialization: row.specialization,
          qualifications: row.qualifications,
          experience: row.experience,
          clinicName: row.clinic_name,
          clinicAddress: row.clinic_address,
          city: row.city,
          state: row.state,
          phone: row.phone,
          consultationFee: row.consultation_fee,
          slug: row.slug,
          profileImage: row.profile_image
        },
        hospital: row.hospital_link || null,
        rating: row.avg_rating || 0,
        totalReviews: row.review_count || 0,
        _count: {
          appointments: row.appt_count || 0,
          reviews: row.review_count || 0
        }
      };
    });

    res.status(200).json({
      success: true,
      data: formattedDoctors,
      count: totalCount
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: 'An error occurred while fetching doctors.' });
  }
});

// ============================================================================
// ⭐ REVIEWS / COMMENTS / RATINGS
// Reading is public. Writing requires auth; the reviewer's name/email/userId
// always come from the JWT + DB, never from the request body. One active
// top-level review per user per doctor/hospital (re-posting updates it).
// is_verified is true only when the reviewer has a completed or past
// (non-cancelled) appointment with that doctor / a doctor of that hospital.
// Aggregates count only top-level rated reviews, never replies.
// ============================================================================
async function ensureCommentsSchema() {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "public"."comments" (
    id SERIAL PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    user_id INTEGER,
    parent_id INTEGER,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    rating INTEGER,
    comment TEXT NOT NULL,
    is_verified BOOLEAN DEFAULT false,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
  // Older installs may have entity_id as INTEGER, which breaks every
  // `entity_id = CAST(id AS TEXT)` aggregate; normalise it to TEXT.
  await prisma.$executeRawUnsafe(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'comments'
                 AND column_name = 'entity_id' AND data_type = 'integer') THEN
      ALTER TABLE "public"."comments" ALTER COLUMN entity_id TYPE TEXT USING entity_id::text;
    END IF;
  END $$;`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."comments" ADD COLUMN IF NOT EXISTS user_id INTEGER`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."comments" ADD COLUMN IF NOT EXISTS parent_id INTEGER`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."comments" ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT false`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."comments" ALTER COLUMN is_verified SET DEFAULT false`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."comments" ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true`);
  await prisma.$executeRawUnsafe(`ALTER TABLE "public"."comments" ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "public"."comment_reactions" (
    id SERIAL PRIMARY KEY,
    comment_id INTEGER NOT NULL,
    user_id INTEGER,
    reaction_type TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(`DO $$ BEGIN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_comment_reaction ON "public"."comment_reactions"(comment_id, user_id, reaction_type);
  EXCEPTION WHEN others THEN NULL; END $$;`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_comments_entity ON "public"."comments"(entity_type, entity_id, is_active, created_at)`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS idx_comments_user_entity ON "public"."comments"(user_id, entity_type, entity_id)`);
}

function parseReviewRating(v: any): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

async function reviewerIdentity(userId: number): Promise<{ name: string; email: string } | null> {
  const u: any = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, patientProfile: { select: { name: true } } },
  });
  if (!u) return null;
  const fromEmail = String(u.email || '').split('@')[0].replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (c: string) => c.toUpperCase());
  return { name: u.patientProfile?.name || fromEmail || 'Patient', email: u.email };
}

async function hasVerifiedVisit(userId: number, entityType: string, entityId: number): Promise<boolean> {
  try {
    if (entityType === 'doctor') {
      const appt = await prisma.appointment.findFirst({
        where: {
          patientId: userId, doctorId: entityId,
          OR: [{ status: 'COMPLETED' }, { status: { not: 'CANCELLED' }, date: { lt: new Date() } }],
        },
        select: { id: true },
      });
      return !!appt;
    }
    const rows: any[] = await prisma.$queryRaw`
      SELECT a.id FROM "appointments" a
      JOIN "hospital_doctors" hd ON hd.doctor_id = a.doctor_id
      WHERE a.user_id = ${userId} AND hd.hospital_id = ${entityId}
        AND (a.status = 'COMPLETED'
             OR (a.status <> 'CANCELLED' AND a.appointment_date < NOW()))
      LIMIT 1`;
    return rows.length > 0;
  } catch (_) {
    return false;
  }
}

async function ratingAggregate(entityType: string, entityId: number) {
  const rows: any[] = await prisma.$queryRaw`
    SELECT COALESCE(AVG(rating), 0)::float AS average_rating,
           COUNT(*)::int AS total_reviews,
           COUNT(*) FILTER (WHERE rating = 1)::int AS rating_1,
           COUNT(*) FILTER (WHERE rating = 2)::int AS rating_2,
           COUNT(*) FILTER (WHERE rating = 3)::int AS rating_3,
           COUNT(*) FILTER (WHERE rating = 4)::int AS rating_4,
           COUNT(*) FILTER (WHERE rating = 5)::int AS rating_5
    FROM "public"."comments"
    WHERE entity_type = ${entityType} AND entity_id = ${String(entityId)}
      AND is_active = true AND parent_id IS NULL AND rating IS NOT NULL`;
  const r = rows[0] || {};
  return {
    averageRating: Math.round((Number(r.average_rating) || 0) * 10) / 10,
    totalReviews: Number(r.total_reviews) || 0,
    ratingDistribution: {
      1: Number(r.rating_1) || 0, 2: Number(r.rating_2) || 0, 3: Number(r.rating_3) || 0,
      4: Number(r.rating_4) || 0, 5: Number(r.rating_5) || 0,
    },
    entityType, entityId: String(entityId),
  };
}

function broadcastRating(entityType: string, entityId: number) {
  try {
    io.to(`${entityType}:${entityId}`).emit('rating:updated', { entityType, entityId: String(entityId) });
    io.emit('rating:updated', { entityType, entityId: String(entityId) });
  } catch (_) {}
}

app.get('/api/comments', async (req: Request, res: Response) => {
  try {
    await ensureCommentsSchema();
    const entityType = String(req.query.entityType || '');
    const entityId = parseInt(String(req.query.entityId || ''), 10);
    if (!['doctor', 'hospital'].includes(entityType)) return res.status(400).json({ error: 'entityType must be "doctor" or "hospital"' });
    if (!Number.isFinite(entityId) || entityId <= 0) return res.status(400).json({ error: 'entityId must be a number' });
    const safePage = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '10'), 10) || 10));
    const offset = (safePage - 1) * safeLimit;
    const topLevelOnly = String(req.query.topLevel || '') === 'true';
    // Never expose reviewer email publicly.
    const rows = await prisma.$queryRawUnsafe(
      `SELECT c.id, c.entity_type, c.entity_id, c.user_id, c.name, c.rating, c.comment,
              c.is_verified, c.created_at, c.updated_at, c.parent_id,
              COALESCE(pp.name, c.name) AS user_name, NULL::text AS user_avatar,
              (SELECT COUNT(*)::int FROM "public"."comments" WHERE parent_id = c.id AND is_active = true) AS reply_count
       FROM "public"."comments" c
       LEFT JOIN "public"."users" u ON c.user_id = u.id
       LEFT JOIN "public"."patient_profiles" pp ON pp.user_id = u.id
       WHERE c.entity_type = $1 AND c.entity_id = $2 AND c.is_active = true
         ${topLevelOnly ? 'AND c.parent_id IS NULL' : ''}
       ORDER BY c.created_at DESC LIMIT $3 OFFSET $4`,
      entityType, String(entityId), safeLimit, offset);
    const countRows: any[] = await prisma.$queryRawUnsafe(
      `SELECT COUNT(*)::int AS total FROM "public"."comments"
       WHERE entity_type = $1 AND entity_id = $2 AND is_active = true
         ${topLevelOnly ? 'AND parent_id IS NULL' : ''}`,
      entityType, String(entityId));
    const total = countRows[0]?.total ?? 0;
    const aggregate = await ratingAggregate(entityType, entityId);
    return res.json({
      success: true, data: rows, aggregate,
      pagination: { page: safePage, limit: safeLimit, total, totalPages: Math.ceil(total / safeLimit) },
    });
  } catch (e) {
    console.error('get comments error', e);
    return res.status(500).json({ error: 'Failed to fetch comments' });
  }
});

app.get('/api/ratings', async (req: Request, res: Response) => {
  try {
    await ensureCommentsSchema();
    const entityType = String(req.query.entityType || '');
    const entityId = parseInt(String(req.query.entityId || ''), 10);
    if (!['doctor', 'hospital'].includes(entityType)) return res.status(400).json({ error: 'entityType must be "doctor" or "hospital"' });
    if (!Number.isFinite(entityId) || entityId <= 0) return res.status(400).json({ error: 'entityId must be a number' });
    return res.json({ success: true, data: await ratingAggregate(entityType, entityId) });
  } catch (e) {
    console.error('get ratings error', e);
    return res.status(500).json({ error: 'Failed to fetch ratings' });
  }
});

app.post('/api/comments', authMiddleware, async (req: Request, res: Response) => {
  try {
    await ensureCommentsSchema();
    const userId = req.user!.userId;
    // name/email/userId/isVerified from the client are deliberately ignored.
    const { entityType, entityId: entityIdRaw, rating, comment, parentId } = req.body || {};
    if (!['doctor', 'hospital'].includes(String(entityType))) {
      return res.status(400).json({ error: 'entityType must be "doctor" or "hospital"' });
    }
    const entityId = parseInt(String(entityIdRaw), 10);
    if (!Number.isFinite(entityId) || entityId <= 0) return res.status(400).json({ error: 'entityId must be a number' });
    const text = typeof comment === 'string' ? comment.trim().slice(0, 2000) : '';
    if (!text) return res.status(400).json({ error: 'Review text is required' });

    const identity = await reviewerIdentity(userId);
    if (!identity) return res.status(401).json({ error: 'User not found' });

    const parent = parentId ? parseInt(String(parentId), 10) : null;
    if (parent) {
      const parents: any[] = await prisma.$queryRaw`
        SELECT id FROM "public"."comments"
        WHERE id = ${parent} AND entity_type = ${String(entityType)}
          AND entity_id = ${String(entityId)} AND is_active = true`;
      if (!parents.length) return res.status(404).json({ error: 'Parent comment not found' });
      const rows: any[] = await prisma.$queryRaw`
        INSERT INTO "public"."comments"
          (entity_type, entity_id, user_id, parent_id, name, email, rating, comment, is_verified, is_active, created_at, updated_at)
        VALUES (${String(entityType)}, ${String(entityId)}, ${userId}, ${parent},
                ${identity.name}, ${identity.email}, NULL, ${text}, false, true, NOW(), NOW())
        RETURNING id, entity_type, entity_id, user_id, name, rating, comment, created_at, updated_at, is_verified, parent_id`;
      return res.status(201).json({ success: true, data: rows[0], message: 'Reply posted successfully' });
    }

    const r = parseReviewRating(rating);
    if (r === null) return res.status(400).json({ error: 'Rating must be a whole number between 1 and 5' });

    // The reviewed doctor/hospital must exist.
    if (entityType === 'doctor') {
      const doc = await prisma.user.findUnique({ where: { id: entityId }, select: { role: true } });
      if (!doc || doc.role !== 'DOCTOR') return res.status(404).json({ error: 'Doctor not found' });
    } else {
      const hosp = await prisma.hospital.findUnique({ where: { id: entityId }, select: { id: true } });
      if (!hosp) return res.status(404).json({ error: 'Hospital not found' });
    }

    const isVerified = await hasVerifiedVisit(userId, String(entityType), entityId);

    // One review per user per entity: re-posting updates the existing review.
    const existing: any[] = await prisma.$queryRaw`
      SELECT id FROM "public"."comments"
      WHERE user_id = ${userId} AND entity_type = ${String(entityType)}
        AND entity_id = ${String(entityId)} AND parent_id IS NULL AND is_active = true
      ORDER BY created_at DESC LIMIT 1`;
    let rows: any[];
    let updated = false;
    if (existing.length) {
      updated = true;
      rows = await prisma.$queryRaw`
        UPDATE "public"."comments"
        SET rating = ${r}, comment = ${text}, name = ${identity.name}, email = ${identity.email},
            is_verified = ${isVerified}, updated_at = NOW()
        WHERE id = ${existing[0].id}
        RETURNING id, entity_type, entity_id, user_id, name, rating, comment, created_at, updated_at, is_verified, parent_id`;
    } else {
      rows = await prisma.$queryRaw`
        INSERT INTO "public"."comments"
          (entity_type, entity_id, user_id, parent_id, name, email, rating, comment, is_verified, is_active, created_at, updated_at)
        VALUES (${String(entityType)}, ${String(entityId)}, ${userId}, NULL,
                ${identity.name}, ${identity.email}, ${r}, ${text}, ${isVerified}, true, NOW(), NOW())
        RETURNING id, entity_type, entity_id, user_id, name, rating, comment, created_at, updated_at, is_verified, parent_id`;
    }
    broadcastRating(String(entityType), entityId);
    return res.status(updated ? 200 : 201).json({
      success: true, data: rows[0], updated,
      aggregate: await ratingAggregate(String(entityType), entityId),
      message: updated ? 'Your review has been updated' : 'Review posted successfully',
    });
  } catch (e) {
    console.error('post comment error', e);
    return res.status(500).json({ error: 'Failed to post review' });
  }
});

// PATCH = reply (back-compat) or, with { action: 'edit' }, edit own review.
app.patch('/api/comments', authMiddleware, async (req: Request, res: Response) => {
  try {
    await ensureCommentsSchema();
    const userId = req.user!.userId;
    const { commentId, comment, rating, action } = req.body || {};
    const cid = parseInt(String(commentId), 10);
    const text = typeof comment === 'string' ? comment.trim().slice(0, 2000) : '';
    if (!Number.isFinite(cid) || !text) return res.status(400).json({ error: 'commentId and comment are required' });
    const identity = await reviewerIdentity(userId);
    if (!identity) return res.status(401).json({ error: 'User not found' });

    if (action === 'edit') {
      const rows0: any[] = await prisma.$queryRaw`
        SELECT id, user_id, entity_type, entity_id, parent_id FROM "public"."comments"
        WHERE id = ${cid} AND is_active = true`;
      if (!rows0.length) return res.status(404).json({ error: 'Review not found' });
      if (rows0[0].user_id !== userId && req.user!.role !== 'ADMIN') {
        return res.status(403).json({ error: 'You can only edit your own review' });
      }
      const isTopLevel = rows0[0].parent_id === null;
      const r = rating === undefined ? null : parseReviewRating(rating);
      if (isTopLevel && rating !== undefined && r === null) {
        return res.status(400).json({ error: 'Rating must be a whole number between 1 and 5' });
      }
      const isVerified = isTopLevel
        ? await hasVerifiedVisit(rows0[0].user_id, rows0[0].entity_type, parseInt(rows0[0].entity_id, 10))
        : false;
      const rows: any[] = await prisma.$queryRawUnsafe(
        `UPDATE "public"."comments"
         SET comment = $1, rating = COALESCE($2, rating), is_verified = $3, updated_at = NOW()
         WHERE id = $4
         RETURNING id, entity_type, entity_id, user_id, name, rating, comment, created_at, updated_at, is_verified, parent_id`,
        text, isTopLevel ? r : null, isVerified, cid);
      broadcastRating(rows0[0].entity_type, parseInt(rows0[0].entity_id, 10));
      return res.json({ success: true, data: rows[0], message: 'Review updated' });
    }

    const parentRows: any[] = await prisma.$queryRaw`
      SELECT entity_type, entity_id FROM "public"."comments" WHERE id = ${cid} AND is_active = true`;
    if (!parentRows.length) return res.status(404).json({ error: 'Parent comment not found' });
    const rows: any[] = await prisma.$queryRaw`
      INSERT INTO "public"."comments"
        (entity_type, entity_id, parent_id, user_id, name, email, rating, comment, is_verified, is_active, created_at, updated_at)
      VALUES (${parentRows[0].entity_type}, ${String(parentRows[0].entity_id)}, ${cid}, ${userId},
              ${identity.name}, ${identity.email}, NULL, ${text}, false, true, NOW(), NOW())
      RETURNING id, entity_type, entity_id, user_id, name, rating, comment, created_at, updated_at, is_verified, parent_id`;
    return res.status(201).json({ success: true, data: rows[0], message: 'Reply posted successfully' });
  } catch (e) {
    console.error('reply/edit comment error', e);
    return res.status(500).json({ error: 'Failed to save comment' });
  }
});

// PUT /api/comments = reaction (back-compat, now authenticated).
// PUT /api/comments/:id = edit own review. DELETE = soft-delete own/admin.
app.put('/api/comments', authMiddleware, async (req: Request, res: Response) => {
  try {
    await ensureCommentsSchema();
    const { commentId, reactionType } = req.body || {};
    const cid = parseInt(String(commentId), 10);
    if (!Number.isFinite(cid) || !reactionType) return res.status(400).json({ error: 'commentId and reactionType are required' });
    if (!['helpful', 'not_helpful', 'spam'].includes(String(reactionType))) {
      return res.status(400).json({ error: 'reactionType must be "helpful", "not_helpful", or "spam"' });
    }
    const exists: any[] = await prisma.$queryRaw`
      SELECT id FROM "public"."comments" WHERE id = ${cid} AND is_active = true`;
    if (!exists.length) return res.status(404).json({ error: 'Comment not found' });
    await prisma.$executeRaw`
      INSERT INTO "public"."comment_reactions" (comment_id, user_id, reaction_type)
      VALUES (${cid}, ${req.user!.userId}, ${String(reactionType)})
      ON CONFLICT (comment_id, user_id, reaction_type) DO UPDATE SET created_at = CURRENT_TIMESTAMP`;
    return res.json({ success: true, message: 'Reaction added successfully' });
  } catch (e) {
    console.error('add reaction error', e);
    return res.status(500).json({ error: 'Failed to add reaction' });
  }
});

app.put('/api/comments/:id', authMiddleware, async (req: Request, res: Response) => {
  req.body = { ...(req.body || {}), commentId: req.params.id, action: 'edit' };
  // Re-dispatch through the PATCH handler logic by direct invocation is not
  // possible; replicate the ownership-checked update here via fetch-free path:
  try {
    await ensureCommentsSchema();
    const userId = req.user!.userId;
    const cid = parseInt(String(req.params.id), 10);
    const text = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 2000) : '';
    if (!Number.isFinite(cid) || !text) return res.status(400).json({ error: 'comment is required' });
    const rows0: any[] = await prisma.$queryRaw`
      SELECT id, user_id, entity_type, entity_id, parent_id FROM "public"."comments"
      WHERE id = ${cid} AND is_active = true`;
    if (!rows0.length) return res.status(404).json({ error: 'Review not found' });
    if (rows0[0].user_id !== userId && req.user!.role !== 'ADMIN') {
      return res.status(403).json({ error: 'You can only edit your own review' });
    }
    const isTopLevel = rows0[0].parent_id === null;
    const r = req.body?.rating === undefined ? null : parseReviewRating(req.body.rating);
    if (isTopLevel && req.body?.rating !== undefined && r === null) {
      return res.status(400).json({ error: 'Rating must be a whole number between 1 and 5' });
    }
    const isVerified = isTopLevel
      ? await hasVerifiedVisit(rows0[0].user_id, rows0[0].entity_type, parseInt(rows0[0].entity_id, 10))
      : false;
    const rows: any[] = await prisma.$queryRawUnsafe(
      `UPDATE "public"."comments"
       SET comment = $1, rating = COALESCE($2, rating), is_verified = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING id, entity_type, entity_id, user_id, name, rating, comment, created_at, updated_at, is_verified, parent_id`,
      text, isTopLevel ? r : null, isVerified, cid);
    broadcastRating(rows0[0].entity_type, parseInt(rows0[0].entity_id, 10));
    return res.json({ success: true, data: rows[0], message: 'Review updated' });
  } catch (e) {
    console.error('edit comment error', e);
    return res.status(500).json({ error: 'Failed to update review' });
  }
});

async function deleteCommentHandler(req: Request, res: Response) {
  try {
    await ensureCommentsSchema();
    const cid = parseInt(String(req.params.id ?? req.query.id ?? req.body?.commentId ?? ''), 10);
    if (!Number.isFinite(cid)) return res.status(400).json({ error: 'Comment id is required' });
    const rows0: any[] = await prisma.$queryRaw`
      SELECT id, user_id, entity_type, entity_id FROM "public"."comments"
      WHERE id = ${cid} AND is_active = true`;
    if (!rows0.length) return res.status(404).json({ error: 'Review not found' });
    if (rows0[0].user_id !== req.user!.userId && req.user!.role !== 'ADMIN') {
      return res.status(403).json({ error: 'You can only delete your own review' });
    }
    await prisma.$executeRaw`
      UPDATE "public"."comments" SET is_active = false, updated_at = NOW() WHERE id = ${cid}`;
    broadcastRating(rows0[0].entity_type, parseInt(rows0[0].entity_id, 10));
    return res.json({ success: true, message: 'Review deleted' });
  } catch (e) {
    console.error('delete comment error', e);
    return res.status(500).json({ error: 'Failed to delete review' });
  }
}
app.delete('/api/comments/:id', authMiddleware, deleteCommentHandler);
app.delete('/api/comments', authMiddleware, deleteCommentHandler);

// Fast suggestion cache
const SUGGESTION_CACHE_MS = 60 * 1000; // 1 minute
const suggestionCache = new Map<string, { ts: number; suggestions: string[] }>();

// Smart Hybrid Search: Combine FTS, Medical Intent, and Ratings
app.get('/api/search/doctors', async (req: Request, res: Response) => {
  const qRaw = String(req.query.q ?? '').trim();
  const timeSlot = String(req.query.time ?? '');
  const availabilityOnly = req.query.availabilityOnly === 'true';
  
  if (!qRaw) {
    return res.status(200).json({ query: '', doctors: [], suggestions: [] });
  }

  const { normalizedQuery, conditions, specialties: mappedSpecialties } = mapQueryToSpecialties(qRaw);
  const specialties = Array.from(new Set([...mappedSpecialties, ...mapQueryToSeedSpecialties(normalizedQuery)]));
  const tsQuery = normalizedQuery.split(' ').filter(Boolean).join(' & ');

  try {
    // 1. Check cache
    const cacheKey = `${normalizedQuery}:${timeSlot}:${availabilityOnly}`;
    const cached = searchCache.get(cacheKey);
    const now = Date.now();
    if (cached && (now - cached.ts) < SEARCH_CACHE_MS) {
      return res.status(200).json(cached.result);
    }

    // 2. Perform Hybrid Search via Raw SQL
    // This query combines:
    // - Full-Text Search (ts_rank)
    // - Medical Intent (specialty match bonus)
    // - Quality (avg rating)
    // - Reliability (review count logarithmic boost)
    
    const specialtyList = specialties.length > 0 ? specialties.map(s => `'${s.replace(/'/g, "''")}'`).join(',') : "''";
    
    const hybridSearchSql = `
      WITH candidates AS (
        SELECT 
          u.id,
          u.email,
          u.status,
          dp.id as profile_id,
          dp.specialization,
          dp.qualifications,
          dp.experience,
          dp.clinic_name,
          dp.clinic_address,
          dp.city,
          dp.state,
          dp.phone,
          dp.consultation_fee,
          dp.slug,
          dp.profile_image,
          -- Full-Text Search Rank
          ts_rank(
            setweight(to_tsvector('english', COALESCE(dp.specialization, '')), 'A') ||
            setweight(to_tsvector('english', COALESCE(dp.clinic_name, '')), 'B') ||
            setweight(to_tsvector('english', COALESCE(dp.city, '') || ' ' || COALESCE(dp.state, '') || ' ' || COALESCE(dp.clinic_address, '') || ' ' || COALESCE(dp.qualifications, '')), 'B') ||
            setweight(to_tsvector('english', COALESCE(u.email, '')), 'C'),
            to_tsquery('english', $1)
          ) as text_rank,
          -- Medical Intent Match (1.0 bonus if in mapped specialties)
          CASE WHEN dp.specialization IN (${specialtyList}) THEN 1.0 ELSE 0.0 END as intent_match,
          -- Quality Score (Avg Rating)
          (SELECT COALESCE(AVG(rating), 0)::float FROM "comments" WHERE entity_type = 'doctor' AND entity_id = CAST(u.id AS TEXT) AND is_active = true AND parent_id IS NULL AND rating IS NOT NULL) as avg_rating,
          -- Reliability Score (Review count)
          (SELECT COUNT(*)::int FROM "comments" WHERE entity_type = 'doctor' AND entity_id = CAST(u.id AS TEXT) AND is_active = true AND parent_id IS NULL AND rating IS NOT NULL) as review_count
        FROM "users" u
        JOIN "doctor_profiles" dp ON u.id = dp.user_id
        WHERE u.role = 'DOCTOR' AND u.status = 'ACTIVE' AND dp.verification_status = 'APPROVED'
      )
      SELECT *,
        -- Final Hybrid Rank Calculation
        ((text_rank * 2.0) + (intent_match * 1.5) + (avg_rating * 0.2) + (ln(review_count + 1) * 0.1)) as final_rank
      FROM candidates
      WHERE text_rank > 0 OR intent_match > 0
        OR $3 = true
        OR specialization ILIKE $2 OR clinic_name ILIKE $2 OR clinic_address ILIKE $2
        OR city ILIKE $2 OR state ILIKE $2 OR email ILIKE $2
      ORDER BY final_rank DESC
      LIMIT 50;
    `;

    const genericDoctorQuery = ['doctor', 'doctors', 'dr'].includes(normalizedQuery);
    const rows = await prisma.$queryRawUnsafe(hybridSearchSql, tsQuery || normalizedQuery, `%${normalizedQuery}%`, genericDoctorQuery);
    let results = rows as any[];

    // 3. Post-filter for availability (needs complex logic not easily done in SQL)
    if (availabilityOnly || timeSlot) {
      // We need working hours for this, which were not in the flat raw query
      // For efficiency, we'll fetch them for the candidate set
      const ids = results.map(r => r.id);
      const doctorsWithHours = await prisma.user.findMany({
        where: { id: { in: ids } },
        include: { doctorProfile: { include: { workingHours: true } } }
      });
      
      results = results.filter((r: any) => {
        const doc = doctorsWithHours.find((d: any) => d.id === r.id);
        return isDoctorAvailable(doc, timeSlot);
      });
    }

    // 4. Format for frontend
    const formattedResults = results.map(row => ({
      id: row.id,
      email: row.email,
      status: row.status,
      name: row.email.split('@')[0].charAt(0).toUpperCase() + row.email.split('@')[0].slice(1),
      doctorProfile: {
        id: row.profile_id,
        specialization: row.specialization,
        qualifications: row.qualifications,
        experience: row.experience,
        clinicName: row.clinic_name,
        clinicAddress: row.clinic_address,
        city: row.city,
        state: row.state,
        phone: row.phone,
        consultationFee: row.consultation_fee,
        slug: row.slug,
        profileImage: row.profile_image
      },
      rating: row.avg_rating || 0,
      totalReviews: row.review_count || 0,
      _count: { reviews: row.review_count || 0 }
    }));

    // 5. Suggestions logic (optimized with cache)
    let suggestions: string[] = [];
    let seedSpecs: string[] = [];
    const sugCached = suggestionCache.get(normalizedQuery);
    if (sugCached && (now - sugCached.ts) < SUGGESTION_CACHE_MS) {
      suggestions = sugCached.suggestions;
      seedSpecs = mapQueryToSeedSpecialties(normalizedQuery); // still needed for payload
    } else {
      const candidatesForSuggestions = await getDoctorCandidates(prisma);
      const doctorSuggestions = suggestFromDoctors(normalizedQuery, candidatesForSuggestions);
      seedSpecs = mapQueryToSeedSpecialties(normalizedQuery);
      const seedMappedSuggestions = seedSuggestions(normalizedQuery);
      suggestions = Array.from(new Set([
        ...specialties.map(s => `${s} (specialization)`),
        ...seedMappedSuggestions,
        ...doctorSuggestions
      ])).slice(0, 10);
      suggestionCache.set(normalizedQuery, { ts: now, suggestions });
    }

    const payload = {
      query: qRaw,
      normalizedQuery,
      matchedConditions: conditions,
      matchedSpecialties: Array.from(new Set([...specialties, ...seedSpecs])),
      doctors: formattedResults,
      suggestions,
      meta: { 
        strategy: 'hybrid-fts-intent-quality',
        ftsQuery: tsQuery
      }
    };

    searchCache.set(cacheKey, { ts: Date.now(), result: payload });
    res.status(200).json(payload);
  } catch (error) {
    console.error('Hybrid Search error:', error);
    // Fallback to simpler search if FTS fails (e.g. invalid query syntax)
    try {
      const candidates = await getDoctorCandidates(prisma);
      const filtered = candidates.filter((d: any) => {
        const spec = String(d.doctorProfile?.specialization || '').toLowerCase();
        const handle = String(d.email || '').toLowerCase();
        return spec.includes(normalizedQuery) || handle.includes(normalizedQuery);
      });
      res.status(200).json({
        query: qRaw,
        doctors: filtered.slice(0, 20),
        suggestions: [],
        meta: { strategy: 'fallback-text' }
      });
    } catch (fallbackError) {
      res.status(500).json({ message: 'Search failed' });
    }
  }
});

// Analytics: capture search query to improve token→specialty mapping
app.post('/api/analytics/search', async (req: Request, res: Response) => {
  try {
    const { query, matchedSpecialties = [], matchedConditions = [], topDoctorIds = [] } = req.body || {};
    const qRaw = String(query ?? '');
    const { normalizedQuery } = mapQueryToSpecialties(qRaw);
    const tokens = normalizedQuery.split(' ').filter(Boolean);
    const tokensPlus = normalizedQuery && normalizedQuery.includes(' ') ? [...tokens, normalizedQuery] : tokens;

    // Learn from mapped specialties (curated suggestions)
    for (const t of tokensPlus) {
      for (const spec of matchedSpecialties) {
        incrementTokenSpecialty(t, String(spec), 1);
      }
    }

    // Learn from top doctor IDs (clicked or highly ranked results)
    const ids: number[] = Array.isArray(topDoctorIds) ? topDoctorIds.map((x: any) => Number(x)).filter(Number.isFinite) : [];
    if (ids.length > 0) {
      try {
        const profiles: Array<{ specialization: string | null }> = await prisma.doctorProfile.findMany({
          where: { userId: { in: ids } },
          select: { specialization: true }
        });
        const specs: string[] = Array.from(
          new Set(
            (profiles || [])
              .map((p: { specialization: string | null }) => String(p.specialization ?? '').trim())
              .filter((s: string) => s.length > 0)
          )
        );
        for (const t of tokensPlus) {
          for (const spec of specs) {
            incrementTokenSpecialty(String(t), spec, 2); // stronger signal for doctor-based learning
          }
        }
      } catch (_) {}
    }

    // Persist analytics if DB table exists
    try {
      await (prisma as any).searchAnalytics?.create?.({
        data: {
          query: qRaw,
          normalizedQuery,
          matchedConditions,
          matchedSpecialties,
          topRankedDoctorId: ids[0] || null,
        }
      });
    } catch (_) {}

    return res.status(200).json({ ok: true, tokens: tokensPlus, updated: matchedSpecialties.length });
  } catch (error) {
    console.error('Analytics error:', error);
    res.status(500).json({ message: 'Analytics save failed' });
  }
});

// Analytics: doctor click → learn query→specialization
app.post('/api/analytics/doctor/click', async (req: Request, res: Response) => {
  try {
    const { doctorId, action, query } = req.body || {};
    const idNum = Number(doctorId);
    if (!Number.isFinite(idNum)) {
      return res.status(400).json({ message: 'Invalid doctorId' });
    }

    // Find doctor specialization
    const profile = await prisma.doctorProfile.findUnique({
      where: { userId: idNum },
      select: { specialization: true }
    });
    const spec = String(profile?.specialization || '').trim();

    const qRaw = String(query || '');

    // Optional: learn from query if provided
    if (query && spec) {
      const { normalizedQuery } = mapQueryToSpecialties(qRaw);
      const tokens = normalizedQuery.split(' ').filter(Boolean);
      const tokensPlus = normalizedQuery && normalizedQuery.includes(' ') ? [...tokens, normalizedQuery] : tokens;
      for (const t of tokensPlus) {
        incrementTokenSpecialty(t, spec, 3); // strongest signal: explicit click
      }
    }

    // Persist click analytics if table exists
    if (qRaw) {
      try {
        await (prisma as any).searchAnalytics?.create?.({
          data: { 
            query: qRaw,
            normalizedQuery: mapQueryToSpecialties(qRaw).normalizedQuery,
            matchedSpecialties: [spec],
            clickedDoctorId: idNum 
          }
        });
      } catch (_) {}
    }

    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Doctor click analytics error:', error);
    res.status(500).json({ message: 'Doctor click analytics failed' });
  }
});

// Analytics: doctor view (minimal endpoint to avoid client errors)
app.post('/api/analytics/doctor/view', async (req: Request, res: Response) => {
  try {
    const { doctorId } = req.body || {};
    const idNum = Number(doctorId);
    if (!Number.isFinite(idNum)) {
      return res.status(400).json({ message: 'Invalid doctorId' });
    }
    try {
      await (prisma as any).doctorViewAnalytics?.create?.({ data: { doctorId: idNum } });
    } catch (_) {}
    return res.status(200).json({ ok: true });
  } catch (error) {
    console.error('Doctor view analytics error:', error);
    res.status(500).json({ message: 'Doctor view analytics failed' });
  }
});

// --- Get Doctor by Slug Endpoint (Public) ---
app.get('/api/doctors/slug/:slug', async (req: Request, res: Response) => {
  const { slug } = req.params;
  try {
    // 1. Try to find by exact slug
    let doctorProfile = await prisma.doctorProfile.findUnique({
      where: { slug: slug.toLowerCase() },
      include: { user: true },
    });

    // 2. Fallback: Search all doctors and match by slugified name
    if (!doctorProfile) {
      const allProfiles = await prisma.doctorProfile.findMany({
        include: { user: true }
      });
      doctorProfile = allProfiles.find((p: any) => {
        const name = p.user?.name || p.user?.email?.split('@')[0] || '';
        return slugifyHospitalName(name) === slug.toLowerCase();
      }) || null;
    }

    if (!doctorProfile) {
      return res.status(404).json({ message: 'Doctor not found' });
    }
    
    // Get hospital affiliation if exists
    const hospitalLink = await prisma.hospitalDoctor.findFirst({
      where: { doctorId: doctorProfile.userId },
      include: {
        hospital: {
          select: {
            id: true,
            name: true,
            subdomain: true,
            city: true,
            state: true
          }
        },
        department: {
          select: {
            id: true,
            name: true
          }
        }
      }
    });
    
    // Return the data in the format expected by the frontend
    res.status(200).json({
      id: doctorProfile.userId,
      email: doctorProfile.user.email,
      hospital: hospitalLink ? {
        id: hospitalLink.hospital.id,
        name: hospitalLink.hospital.name,
        subdomain: hospitalLink.hospital.subdomain,
        city: hospitalLink.hospital.city,
        state: hospitalLink.hospital.state,
        department: hospitalLink.department ? {
          id: hospitalLink.department.id,
          name: hospitalLink.department.name
        } : null
      } : null,
      doctorProfile: {
        slug: doctorProfile.slug,
        specialization: doctorProfile.specialization,
        clinicName: doctorProfile.clinicName,
        clinicAddress: doctorProfile.clinicAddress,
        city: doctorProfile.city,
        state: doctorProfile.state,
        phone: doctorProfile.phone,
        consultationFee: doctorProfile.consultationFee,
        workingHours: doctorProfile.workingHours || null,
        profileImage: (doctorProfile as any).profileImage || null,
        about: (doctorProfile as any).about || null,
        services: (doctorProfile as any).services || null,
      }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching the doctor.' });
  }
});

// --- Create Appointment Endpoint (Protected, Patient Role) ---
app.post('/api/appointments', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'PATIENT') {
    return res.status(403).json({ message: 'Forbidden: Only patients can book appointments.' });
  }
  const { doctorId, date, reason, notes, time, familyMemberId } = req.body;
  const patientId = user.userId;
  if (!doctorId || !date || !time) {
    return res.status(400).json({ message: 'Doctor ID, date and time are required.' });
  }
  try {
    // Check if doctor or their hospital is suspended
    const doctor = await prisma.user.findUnique({
      where: { id: Number(doctorId) },
      select: { status: true }
    });

    if (doctor?.status === 'SUSPENDED') {
      return res.status(403).json({ message: 'Booking failed: Doctor is currently suspended.' });
    }

    const hospitalMembership = await prisma.hospitalDoctor.findFirst({
      where: { doctorId: Number(doctorId) },
      include: { hospital: { select: { status: true } } }
    });

    if (hospitalMembership?.hospital?.status === 'SUSPENDED') {
      return res.status(403).json({ message: 'Booking failed: Hospital is currently suspended.' });
    }

    if (!(await isWithinWorkingHours(Number(doctorId), String(date).slice(0, 10), String(time)))) {
      return res.status(409).json({ message: 'Slot unavailable: outside doctor working hours for that day.' });
    }
    // Capacity enforcement per hour based on doctor's slot period
    const hour = Number(String(time).slice(0, 2));
    const doctorProfile = await prisma.doctorProfile.findUnique({
      where: { userId: Number(doctorId) },
      select: { slotPeriodMinutes: true },
    });
    const periodMinutes = doctorProfile?.slotPeriodMinutes ?? 15;
    const capacity = Math.max(1, Math.floor(60 / periodMinutes));

    // Count existing bookings in the same hour for the given date (excluding cancelled)
    const dayStart = new Date(`${date}T00:00:00.000Z`);
    const dayEnd = new Date(`${date}T23:59:59.999Z`);

    const existingCount = await prisma.appointment.count({
      where: {
        doctorId: Number(doctorId),
        status: { not: 'CANCELLED' },
        date: { gte: dayStart, lte: dayEnd },
        time: { startsWith: String(hour).padStart(2, '0') },
      },
    });

    if (existingCount >= capacity) {
      return res.status(409).json({ message: 'Slot unavailable: capacity reached for this hour.' });
    }

    // Family booking: the appointment may be for a family member. Ownership
    // is validated against the logged-in patient; the name is snapshotted so
    // history survives later edits/removal of the family member.
    let familyMember: { id: number; name: string } | null = null;
    let patientNameSnapshot: string | null = null;
    if (familyMemberId !== undefined && familyMemberId !== null && familyMemberId !== '') {
      const fmId = Number(familyMemberId);
      if (!Number.isInteger(fmId) || fmId <= 0) {
        return res.status(400).json({ message: 'Invalid family member.' });
      }
      await ensureFamilyRecordsSchema();
      const fmRows: any[] = await prisma.$queryRawUnsafe(
        `SELECT id, name FROM "family_members" WHERE id = $1 AND user_id = $2`, fmId, patientId);
      if (!fmRows.length) {
        return res.status(400).json({ message: 'Family member not found.' });
      }
      familyMember = fmRows[0];
      patientNameSnapshot = fmRows[0].name;
    } else {
      const profile = await prisma.patientProfile.findUnique({
        where: { userId: patientId }, select: { name: true },
      }).catch(() => null);
      patientNameSnapshot = profile?.name || null;
    }

    const newAppointment: any = await prisma.appointment.create({
      data: {
        date: new Date(date),
        time: String(time),
        notes: notes ?? reason ?? null,
        doctor: { connect: { id: Number(doctorId) } },
        patient: { connect: { id: patientId } },
      },
    });
    // Persist family link + snapshot via raw SQL so booking still succeeds if
    // the migration has not run yet (ensure above creates the columns).
    try {
      await ensureFamilyRecordsSchema();
      await prisma.$executeRawUnsafe(
        `UPDATE "appointments" SET family_member_id = $1, patient_name = $2 WHERE id = $3`,
        familyMember ? familyMember.id : null, patientNameSnapshot, newAppointment.id);
      newAppointment.familyMemberId = familyMember ? familyMember.id : null;
      newAppointment.patientName = patientNameSnapshot;
    } catch (e) {
      console.warn('family booking snapshot pending migration:', (e as any)?.message);
    }

    // Clear availability cache for this doctor and date so next fetch is fresh
    availabilityCache.delete(`${doctorId}:${date}`);

    // Broadcast booking event to relevant rooms for realtime updates
    try {
      // hospital rooms (all hospitals the doctor belongs to)
      const memberships = await prisma.hospitalDoctor.findMany({
        where: { doctorId: Number(doctorId) },
        select: { hospitalId: true },
      });
      for (const m of memberships) {
        broadcastHospitalEvent(m.hospitalId, 'appointment-booked', { doctorId: Number(doctorId), appointmentId: newAppointment.id });
        broadcastHospitalEvent(m.hospitalId, 'slots:updated', { doctorId: Number(doctorId), date });
      }
      // doctor room
      broadcastDoctorEvent(Number(doctorId), 'appointment-booked', { doctorId: Number(doctorId), appointmentId: newAppointment.id });
      broadcastDoctorEvent(Number(doctorId), 'slots:updated', { doctorId: Number(doctorId), date });
      // patient room
      broadcastPatientEvent(Number(patientId), 'appointment-booked', { doctorId: Number(doctorId), appointmentId: newAppointment.id });
    } catch (_) {}

    notifyAppointmentWhatsApp(newAppointment, 'confirmation').catch(() => {});
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.status(201).json({ message: 'Appointment booked successfully', appointment: newAppointment });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while booking the appointment.' });
  }
});
// =================================================================

// --- Get Appointments for the Logged-In User (Patient or Doctor) ---
app.get('/api/my-appointments', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Pragma', 'no-cache');
  try {
    // Load appointments from 60 days ago to 90 days in the future for better performance
    const sixtyDaysAgo = new Date();
    sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);
    const ninetyDaysLater = new Date();
    ninetyDaysLater.setDate(ninetyDaysLater.getDate() + 90);

    const appointments = await prisma.appointment.findMany({
      where: {
        OR: [
          { patientId: user.userId },
          { doctorId: user.userId },
        ],
        date: {
          gte: sixtyDaysAgo,
          lte: ninetyDaysLater
        }
      },
      include: {
        doctor: {
          select: { id: true, email: true, doctorProfile: true }
        },
        patient: {
          select: { id: true, email: true }
        }
      },
      orderBy: {
        date: 'asc',
      },
      take: 1000 // Limit for performance
    });
    res.status(200).json(appointments);
  } catch (error: any) {
    console.error('❌ ERROR FETCHING MY APPOINTMENTS:', error);
    
    // Check if it's a database connectivity issue
    const isDbUnavailable =
      (typeof error?.code === 'string' && error.code === 'P1001') ||
      error?.name === 'PrismaClientInitializationError' ||
      error?.name === 'PrismaClientRustPanicError' ||
      error?.name === 'RustPanic';

    if (isDbUnavailable) {
      return res.status(503).json({ 
        message: 'Database unavailable. Please check DATABASE_URL and connectivity.',
        error: error?.message || String(error)
      });
    }

    res.status(500).json({ 
      message: 'An error occurred while fetching appointments.',
      error: error?.message || String(error)
    });
  }
});

// --- Patient: Cancel own appointment ---
app.patch('/api/my-appointments/:appointmentId/cancel', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const appointmentId = Number(req.params.appointmentId);
  if (!Number.isFinite(appointmentId)) {
    return res.status(400).json({ message: 'Invalid appointment ID' });
  }
  try {
    const appointment = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      select: { id: true, patientId: true, doctorId: true, status: true }
    });
    if (!appointment) return res.status(404).json({ message: 'Appointment not found' });
    if (appointment.patientId !== user.userId) return res.status(403).json({ message: 'You can only cancel your own appointments' });
    if (appointment.status === 'CANCELLED') return res.status(400).json({ message: 'Already cancelled' });
    if (appointment.status === 'COMPLETED') return res.status(400).json({ message: 'Cannot cancel a completed appointment' });

    const updated = await prisma.appointment.update({
      where: { id: appointmentId },
      data: { status: 'CANCELLED' }
    });

    // Broadcast to doctor
    broadcastDoctorEvent(appointment.doctorId, 'appointment-cancelled', { appointment: updated });
    return res.status(200).json({ message: 'Appointment cancelled', appointment: updated });
  } catch (error: any) {
    console.error('Patient cancel error:', error?.message);
    return res.status(500).json({ message: 'Failed to cancel appointment' });
  }
});

// --- Update Doctor Profile Endpoint (Protected) ---
app.put('/api/doctor/profile', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only users with DOCTOR role can update a profile.' });
  }
  const { specialization, qualifications, experience, clinicName, clinicAddress, city, state, phone, consultationFee, slug } = req.body;
  if (!specialization || !clinicAddress || !phone || !consultationFee) {
    return res.status(400).json({ message: 'Required profile fields are missing.' });
  }
  try {
    const existingProfile = await prisma.doctorProfile.findUnique({
      where: { userId: user.userId },
    });
    if (!existingProfile) {
      return res.status(404).json({ message: 'Profile not found. Please create a profile first.' });
    }
    // Preserve current slug unless a new one is provided (ensure uniqueness)
    const slugify = (s: string) =>
      String(s).toLowerCase()
        .replace(/[^\w\s-]/g, '') // Keep alphanumeric, spaces, and hyphens
        .replace(/\s+/g, '-') // Replace spaces with single hyphens
        .replace(/-+/g, '-') // Replace multiple hyphens with single hyphen
        .replace(/^-+|-+$/g, ''); // Remove leading/trailing hyphens
    let desiredSlug = existingProfile.slug;
    if (slug) {
      let base = slugify(slug);
      if (base !== existingProfile.slug) {
        let uniqueSlug = base;
        let suffix = 0;
        while (true) {
          const exists = await prisma.doctorProfile.findUnique({ where: { slug: uniqueSlug }, select: { id: true } });
          if (!exists) break;
          suffix++;
          uniqueSlug = `${base}-${suffix}`;
        }
        desiredSlug = uniqueSlug;
      }
    }

    const updatedProfile = await prisma.doctorProfile.update({
      where: { userId: user.userId },
      data: {
        specialization, qualifications, experience, clinicName, clinicAddress, city, state, phone, consultationFee, slug: desiredSlug,
      },
    });

    // Auto-geocode if address/city changed and no manual coordinates set
    if ((city || clinicAddress)) {
      try {
        const existingCoords: any[] = await prisma.$queryRaw`SELECT latitude FROM "doctor_profiles" WHERE "user_id" = ${user.userId}`;
        if (!existingCoords[0]?.latitude) {
          const query = [clinicAddress, city, state].filter(Boolean).join(', ');
          const geoRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1`, { headers: { 'User-Agent': 'healtara/1.0' } });
          const geoData = await geoRes.json();
          if (geoData?.[0]?.lat && geoData?.[0]?.lon) {
            await prisma.$executeRaw`UPDATE "doctor_profiles" SET "latitude" = ${parseFloat(geoData[0].lat)}, "longitude" = ${parseFloat(geoData[0].lon)} WHERE "user_id" = ${user.userId}`;
          }
        }
      } catch {} // Non-critical
    }

    res.status(200).json({ message: 'Doctor profile updated successfully', profile: updatedProfile });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while updating the profile.' });
  }
});

// --- Doctor: Set location coordinates (manual pin drop OR auto-geocode) ---
app.put('/api/doctor/location', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') return res.status(403).json({ message: 'Forbidden' });
  const { latitude, longitude, autoGeocode } = req.body;

  try {
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: user.userId } });
    if (!profile) return res.status(404).json({ message: 'Profile not found' });

    if (autoGeocode) {
      // Auto-geocode from address
      const query = [profile.clinicAddress, profile.city, profile.state].filter(Boolean).join(', ');
      const geoRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1`, { headers: { 'User-Agent': 'healtara/1.0' } });
      const geoData = await geoRes.json();
      if (!geoData?.[0]?.lat) return res.status(400).json({ message: 'Could not geocode your address. Try manual pin drop.' });
      const lat = parseFloat(geoData[0].lat);
      const lon = parseFloat(geoData[0].lon);
      await prisma.$executeRaw`UPDATE "doctor_profiles" SET "latitude" = ${lat}, "longitude" = ${lon} WHERE "user_id" = ${user.userId}`;
      return res.status(200).json({ latitude: lat, longitude: lon });
    }

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return res.status(400).json({ message: 'Valid latitude and longitude required' });
    }
    await prisma.$executeRaw`UPDATE "doctor_profiles" SET "latitude" = ${latitude}, "longitude" = ${longitude} WHERE "user_id" = ${user.userId}`;
    return res.status(200).json({ latitude, longitude });
  } catch (error: any) {
    console.error('Location update error:', error?.message);
    return res.status(500).json({ message: 'Failed to update location' });
  }
});

// --- Hospital: Set location coordinates ---
app.put('/api/hospitals/:hospitalId/location', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) return res.status(400).json({ message: 'Invalid hospitalId' });
  const { latitude, longitude, autoGeocode } = req.body;

  try {
    const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId } });
    if (!hospital) return res.status(404).json({ message: 'Hospital not found' });
    // Auth check
    if (user.role !== 'ADMIN' && hospital.adminId !== user.userId) return res.status(403).json({ message: 'Forbidden' });

    if (autoGeocode) {
      const query = [hospital.address, hospital.city, hospital.state].filter(Boolean).join(', ');
      const geoRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=1`, { headers: { 'User-Agent': 'healtara/1.0' } });
      const geoData = await geoRes.json();
      if (!geoData?.[0]?.lat) return res.status(400).json({ message: 'Could not geocode address. Try manual pin drop.' });
      const lat = parseFloat(geoData[0].lat);
      const lon = parseFloat(geoData[0].lon);
      await prisma.$executeRaw`UPDATE "hospitals" SET "latitude" = ${lat}, "longitude" = ${lon} WHERE "id" = ${hospitalId}`;
      cachedHospitals = []; lastHospitalsFetch = 0;
      return res.status(200).json({ latitude: lat, longitude: lon });
    }

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return res.status(400).json({ message: 'Valid latitude and longitude required' });
    }
    // Use raw SQL to avoid Prisma client needing regeneration for new columns
    await prisma.$executeRaw`UPDATE "hospitals" SET "latitude" = ${latitude}, "longitude" = ${longitude} WHERE "id" = ${hospitalId}`;
    cachedHospitals = []; lastHospitalsFetch = 0;
    return res.status(200).json({ latitude, longitude });
  } catch (error: any) {
    console.error('Hospital location update error:', error?.message);
    return res.status(500).json({ message: 'Failed to update location' });
  }
});

// --- Doctor: Get slot period (Protected, Doctor role) ---
app.get('/api/doctor/slot-period', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only doctors can access slot period.' });
  }
  try {
    const profile = await prisma.doctorProfile.findUnique({
      where: { userId: user.userId },
      select: { slotPeriodMinutes: true },
    });
    if (!profile) {
      return res.status(404).json({ message: 'Doctor profile not found.' });
    }
    return res.status(200).json({ slotPeriodMinutes: profile.slotPeriodMinutes ?? 15 });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while fetching slot period.' });
  }
});

// --- Doctor: Update slot period (Protected, Doctor role) ---
app.patch('/api/doctor/slot-period', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only doctors can update slot period.' });
  }
  const { minutes } = req.body as { minutes?: number };
  const value = Math.floor(Number(minutes));
  if (!Number.isFinite(value) || value < 1) {
    return res.status(400).json({ message: 'Invalid minutes. Must be at least 1.' });
  }
  try {
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: user.userId }, select: { id: true, slotPeriodMinutes: true } });
    if (!profile) {
      return res.status(404).json({ message: 'Doctor profile not found.' });
    }
    await prisma.doctorProfile.update({ 
      where: { userId: user.userId }, 
      data: { 
        previousSlotPeriodMinutes: profile.slotPeriodMinutes,
        slotPeriodMinutes: value,
        slotPeriodUpdatedAt: new Date()
      } 
    });
    await broadcastScheduleUpdated(user.userId);
    return res.status(200).json({ message: 'Slot period updated', slotPeriodMinutes: value });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while updating slot period.' });
  }
});

// --- Doctor working hours: delegate to single schedule source ---
app.get('/api/doctor/working-hours', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') return res.status(403).json({ message: 'Forbidden' });
  try {
    const schedule = await getDoctorSchedule(user.userId);
    if (!schedule) return res.status(404).json({ message: 'Doctor profile not found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(schedule.workingHours);
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to load working hours' }); }
});
app.put('/api/doctor/working-hours', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') return res.status(403).json({ message: 'Forbidden' });
  try {
    const { error, hours } = await saveDoctorWorkingHours(user.userId, req.body);
    if (error) return res.status(error.includes('not found') ? 404 : 400).json({ message: error });
    return res.status(200).json(hours);
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to save working hours' }); }
});

// --- Walk-in patient identity -------------------------------------------
// A walk-in is identified by their real phone and/or email so their records
// can be fetched later (e.g. when messaging them). The old code created a
// throwaway `walkin.<doctor>.<ts>@local` user every time; that is removed.
async function findPatientByContact(phone: string | null, email: string | null) {
  let byEmail: any = null; let byPhone: any = null;
  if (email) byEmail = await prisma.user.findUnique({ where: { email }, include: { patientProfile: true } });
  if (phone) {
    byPhone = await prisma.user.findFirst({
      where: { role: 'PATIENT', patientProfile: { phone: { in: phoneVariants(phone) } } },
      include: { patientProfile: true }, orderBy: { id: 'asc' },
    });
    // Phone-only walk-ins created earlier carry the deterministic placeholder.
    if (!byPhone) byPhone = await prisma.user.findUnique({ where: { email: phoneOnlyEmail(phone) }, include: { patientProfile: true } });
  }
  return { byEmail, byPhone };
}

// Fetch a patient's records by phone/email (for messaging / front desk).
// Doctor: own appointments + records shared with them. Slot admin: managed
// doctor's appointments. Hospital admin: their hospitals' doctors. Admin: all.
app.get('/api/patient-records/lookup', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['DOCTOR', 'HOSPITAL_ADMIN', 'SLOT_ADMIN', 'ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden' });
  }
  const phone = normalizeIndianPhone(String(req.query.phone || ''));
  const email = normalizeEmail(String(req.query.email || ''));
  if (!phone && !email) return res.status(400).json({ message: 'Provide a valid phone or email.' });
  try {
    const { byEmail, byPhone } = await findPatientByContact(phone, email);
    const patient: any = byEmail || byPhone;
    if (!patient || patient.role !== 'PATIENT') return res.status(404).json({ message: 'No patient found for this phone/email.' });
    let doctorIds: number[] | null = null; // null = all (admin)
    if (user.role === 'DOCTOR') doctorIds = [user.userId];
    else if (user.role === 'SLOT_ADMIN') {
      const staffProfile = await prisma.staffProfile.findUnique({ where: { userId: user.userId } }).catch(() => null);
      const assignment = staffProfile ? await prisma.staffAssignment.findFirst({ where: { staffId: staffProfile.id, status: 'ACTIVE' } }).catch(() => null) : null;
      doctorIds = assignment?.doctorId ? [assignment.doctorId] : [];
    } else if (user.role === 'HOSPITAL_ADMIN') {
      const hospitals = await prisma.hospital.findMany({ where: { adminId: user.userId }, select: { id: true } });
      const links = await prisma.hospitalDoctor.findMany({ where: { hospitalId: { in: hospitals.map((h: any) => h.id) } }, select: { doctorId: true } });
      doctorIds = links.map((l: any) => l.doctorId);
    }
    const appointments = await prisma.appointment.findMany({
      where: { patientId: patient.id, ...(doctorIds ? { doctorId: { in: doctorIds } } : {}) },
      orderBy: { date: 'desc' }, take: 50,
      include: { doctor: { select: { id: true, doctorProfile: { select: { specialization: true, clinicName: true } } } } },
    });
    let records: any[] = [];
    try {
      records = await (prisma as any).medicalRecord.findMany({
        where: { userId: patient.id, ...(user.role === 'DOCTOR' ? { sharedWithDoctorId: user.userId } : user.role === 'ADMIN' ? {} : { id: -1 }) },
        orderBy: { createdAt: 'desc' }, take: 50,
        select: { id: true, title: true, recordType: true, recordDate: true, createdAt: true, familyMemberId: true },
      });
    } catch {}
    return res.status(200).json({
      patient: {
        id: patient.id, name: patient.patientProfile?.name || null,
        phone: patient.patientProfile?.phone || phone,
        email: isPlaceholderEmail(patient.email) ? null : patient.email,
        isWalkInOnly: patient.canLogin === false,
      },
      appointments, records,
    });
  } catch (error) {
    console.error('patient lookup error', error);
    return res.status(500).json({ message: 'Failed to fetch patient records' });
  }
});

// --- Doctor: Reserve a walk-in slot (Protected, Doctor role) ---
app.post('/api/doctor/walk-in/reserve', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only doctors can reserve walk-in slots.' });
  }
  const { name, date, time, phone: rawPhone, email: rawEmail } = (req.body || {}) as { name?: string; date?: string; time?: string; phone?: string; email?: string };
  if (!name?.trim() || !date || !time) {
    return res.status(400).json({ message: 'Name, date (YYYY-MM-DD) and time (HH:mm) are required.' });
  }
  const phone = normalizeIndianPhone(rawPhone);
  const email = normalizeEmail(rawEmail);
  if (rawPhone && !phone) return res.status(400).json({ message: 'Enter a valid 10-digit mobile number.' });
  if (rawEmail && !email) return res.status(400).json({ message: 'Enter a valid email address.' });
  if (!phone && !email) {
    return res.status(400).json({ message: 'Phone number or email is required for a walk-in, so their records can be fetched later.' });
  }
  try {
    const { byEmail, byPhone } = await findPatientByContact(phone, email);
    if (byEmail && byEmail.role !== 'PATIENT') return res.status(409).json({ message: 'This email belongs to a doctor/hospital account.' });
    if (byEmail && byPhone && byEmail.id !== byPhone.id) return res.status(409).json({ message: 'Phone and email belong to different patients. Check and retry.' });
    if (!(await isWithinWorkingHours(user.userId, String(date).slice(0, 10), String(time)))) {
      return res.status(409).json({ message: 'Outside your working hours for that day. Update Working Hours first.' });
    }
    const { start: dayStart, end: dayEnd } = dayWindowUtc(String(date));
    const hour = Number(String(time).slice(0, 2));
    const { capacity } = await resolveDoctorCapacity(prisma, user.userId, date, hour);
    const existingCount = await prisma.appointment.count({
      where: { doctorId: user.userId, status: { not: 'CANCELLED' }, date: { gte: dayStart, lte: dayEnd }, time: { startsWith: String(hour).padStart(2, '0') } },
    });
    if (existingCount >= capacity) return res.status(409).json({ message: 'Capacity reached for this hour.' });
    let slot = await prisma.slot.findFirst({ where: { doctorId: user.userId, date: { gte: dayStart, lte: dayEnd }, time: String(time) } });
    if (slot?.status === 'BOOKED') return res.status(409).json({ message: 'Slot already booked.' });

    // Reuse the existing patient for this phone/email; otherwise create one
    // proper identity (real email, or phone-derived placeholder + real phone).
    let patient: any = byEmail || byPhone;
    const matchedExisting = !!patient;
    if (!patient) {
      patient = await prisma.user.create({
        data: {
          email: email || phoneOnlyEmail(phone!),
          password: await bcrypt.hash(Math.random().toString(36).slice(2) + Date.now(), 10),
          role: 'PATIENT', canLogin: false,
          patientProfile: { create: { name: String(name).trim(), phone: phone || undefined } },
        },
        include: { patientProfile: true },
      });
    } else {
      // Fill in missing contact details, never overwrite existing identity.
      const profileData: any = {};
      if (phone && !patient.patientProfile?.phone) profileData.phone = phone;
      if (!patient.patientProfile?.name) profileData.name = String(name).trim();
      if (Object.keys(profileData).length) {
        if (patient.patientProfile) await prisma.patientProfile.update({ where: { userId: patient.id }, data: profileData });
        else await prisma.patientProfile.create({ data: { userId: patient.id, ...profileData } });
      }
      if (email && isPlaceholderEmail(patient.email)) {
        await prisma.user.update({ where: { id: patient.id }, data: { email } }).catch(() => {});
      }
    }
    if (!slot) slot = await prisma.slot.create({ data: { doctorId: user.userId, date: new Date(date), time: String(time), status: 'BOOKED' } });
    else slot = await prisma.slot.update({ where: { id: slot.id }, data: { status: 'BOOKED' } });
    const newAppointment = await prisma.appointment.create({
      data: {
        date: new Date(date), time: String(time), status: 'CONFIRMED', notes: 'WALK_IN',
        patientName: String(name).trim(),
        doctor: { connect: { id: user.userId } }, patient: { connect: { id: patient.id } },
      },
    });
    try {
      broadcastDoctorEvent(user.userId, 'appointment-booked', { doctorId: user.userId, appointmentId: newAppointment.id });
      broadcastDoctorEvent(user.userId, 'slots:updated', { doctorId: user.userId, date, time });
      const memberships = await prisma.hospitalDoctor.findMany({ where: { doctorId: user.userId }, select: { hospitalId: true } });
      for (const m of memberships) {
        broadcastHospitalEvent(m.hospitalId, 'appointment-booked', { doctorId: user.userId, appointmentId: newAppointment.id });
        broadcastHospitalEvent(m.hospitalId, 'slots:updated', { doctorId: user.userId, date, time });
      }
    } catch {}
    return res.status(201).json({
      message: matchedExisting ? 'Walk-in reserved for existing patient' : 'Walk-in slot reserved',
      appointment: newAppointment,
      patient: { id: patient.id, name: String(name).trim(), phone, email, matchedExisting },
    });
  } catch (error) {
    console.error('walk-in reserve error', error);
    return res.status(500).json({ message: 'Failed to reserve walk-in slot' });
  }
});
// =================================================================
// --- ADMIN ENDPOINTS ---
// =================================================================

// --- Admin Middleware ---
const adminMiddleware = (req: Request, res: Response, next: NextFunction) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Unauthorized: User not authenticated.' });
  }
  
  if (req.user.role !== 'ADMIN') {
    return res.status(403).json({ message: 'Forbidden: Admin access required.' });
  }
  next();
};

// --- Homepage Content (Admin) ---
// Fast in-memory cache for homepage content
const HOMEPAGE_CACHE_MS = 10 * 60 * 1000; // 10 minutes
let cachedHomepage: any = null;
let lastHomepageFetch = 0;

const DEFAULT_HOMEPAGE_CONTENT = {
  hero: { slides: [{ title: 'Find trusted doctors near you', subtitle: 'Book appointments with verified doctors and hospitals.', ctaText: 'Find a Doctor', ctaLink: '/doctors' }] },
  trustedBy: { title: 'Trusted healthcare, made simple', subtitle: 'Search doctors, compare hospitals, and book in minutes.', stats: { doctors: 0, patients: 0, cities: 0 } },
};

// Strip large inline data-URIs (e.g. 1.7MB base64 logo) from homepage payload.
function sanitizeHomepageContent(value: any, key = ''): any {
  if (typeof value === 'string') {
    if (value.startsWith('data:') && value.length > 2048) {
      return /logo/i.test(key) ? '/logo.svg' : null;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => sanitizeHomepageContent(v, key));
  if (value && typeof value === 'object') {
    const out: any = {};
    for (const [k, v] of Object.entries(value)) out[k] = sanitizeHomepageContent(v, k);
    return out;
  }
  return value;
}
app.get('/api/homepage', async (req: Request, res: Response) => {
  try {
    const now = Date.now();
    if (cachedHomepage && (now - lastHomepageFetch) < HOMEPAGE_CACHE_MS) {
      return res.status(200).json(cachedHomepage);
    }

    console.log('🔍 API - Loading homepage content...');
    
    const latest = await prisma.adminAuditLog.findFirst({
      where: { entityType: 'HOMEPAGE', action: 'HOMEPAGE_SAVE' },
      orderBy: { createdAt: 'desc' },
      select: { details: true, createdAt: true, adminId: true }
    });
    
    if (!latest || !latest.details) {
      console.log('🔍 API - No homepage content found, returning empty');
      return res.status(200).json(DEFAULT_HOMEPAGE_CONTENT);
    }
    
    try {
      const content = JSON.parse(latest.details);
      cachedHomepage = sanitizeHomepageContent(content || {});
      lastHomepageFetch = now;
      console.log('🔍 API - Parsed and cached homepage content');
      return res.status(200).json(cachedHomepage);
    } catch (parseError) {
      console.error('🔍 API - Error parsing homepage content:', parseError);
      return res.status(200).json(DEFAULT_HOMEPAGE_CONTENT);
    }
  } catch (error) {
    console.error('Failed to load homepage content:', error);
    return res.status(200).json(DEFAULT_HOMEPAGE_CONTENT);
  }
});

app.patch('/api/admin/homepage-content', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const adminId = req.user!.userId;
    const payload = req.body || {};
    const details = JSON.stringify(payload);
    
    await prisma.adminAuditLog.create({
      data: {
        adminId,
        action: 'HOMEPAGE_SAVE',
        entityType: 'HOMEPAGE',
        entityId: null,
        details
      }
    });
    
    // Invalidate cache on update
    cachedHomepage = sanitizeHomepageContent(payload);
    lastHomepageFetch = Date.now();
    
    console.log('🔍 API - Homepage content saved and cache updated');
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('Failed to save homepage content:', error);
    return res.status(500).json({ message: 'Failed to save homepage content' });
  }
});

// --- Admin: View learning weights ---
app.get('/api/admin/learning/weights', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const weights = getAllWeights();
    return res.status(200).json({ weights });
  } catch (error) {
    console.error('Failed to get learning weights:', error);
    return res.status(500).json({ message: 'Failed to retrieve learning weights' });
  }
});

// --- Get Dashboard Stats (Admin Only) ---
app.get('/api/admin/dashboard', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const [totalUsers, totalDoctors, totalPatients, totalAppointments, pendingAppointments] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { role: 'DOCTOR' } }),
      prisma.user.count({ where: { role: 'PATIENT' } }),
      prisma.appointment.count(),
      prisma.appointment.count({ where: { status: 'PENDING' } }),
    ]);

    res.status(200).json({
      stats: {
        totalUsers,
        totalDoctors,
        totalPatients,
        totalAppointments,
        pendingAppointments,
      }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching dashboard stats.' });
  }
});

app.get('/api/admin/metrics', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const dau: any[] = await prisma.$queryRaw`SELECT COUNT(DISTINCT "user_id")::int AS dau FROM "appointments" WHERE "created_at" >= NOW() - INTERVAL '1 day'`;
    const mau: any[] = await prisma.$queryRaw`SELECT COUNT(DISTINCT "user_id")::int AS mau FROM "appointments" WHERE "created_at" >= NOW() - INTERVAL '30 day'`;
    const totalPatients = await prisma.user.count({ where: { role: 'PATIENT' } });
    const totalDoctors = await prisma.user.count({ where: { role: 'DOCTOR' } });
    const totalAppointments = await prisma.appointment.count();
    const confirmedAppointments = await prisma.appointment.count({ where: { status: 'CONFIRMED' } });
    const cancelledAppointments = await prisma.appointment.count({ where: { status: 'CANCELLED' } });
    const revenueRows: any[] = await prisma.$queryRaw`
      SELECT COALESCE(SUM(dp.consultation_fee), 0)::float AS revenue
      FROM "appointments" a
      JOIN "doctor_profiles" dp ON dp.user_id = a.doctor_id
      WHERE a.status = 'CONFIRMED'
    `;
    const revenueByCity: any[] = await prisma.$queryRaw`
      SELECT COALESCE(dp.city, 'Unknown') AS city, COALESCE(SUM(dp.consultation_fee),0)::float AS revenue, COUNT(*)::int AS count
      FROM "appointments" a
      JOIN "doctor_profiles" dp ON dp.user_id = a.doctor_id
      WHERE a.status = 'CONFIRMED'
      GROUP BY city
      ORDER BY revenue DESC
      LIMIT 12
    `;
    const revenueBySpecialty: any[] = await prisma.$queryRaw`
      SELECT COALESCE(dp.specialization, 'General') AS specialty, COALESCE(SUM(dp.consultation_fee),0)::float AS revenue, COUNT(*)::int AS count
      FROM "appointments" a
      JOIN "doctor_profiles" dp ON dp.user_id = a.doctor_id
      WHERE a.status = 'CONFIRMED'
      GROUP BY specialty
      ORDER BY revenue DESC
      LIMIT 12
    `;
    const revenueByTier: any[] = await prisma.$queryRaw`
      SELECT
        CASE
          WHEN dp.consultation_fee < 300 THEN 'Tier 1'
          WHEN dp.consultation_fee BETWEEN 300 AND 600 THEN 'Tier 2'
          ELSE 'Tier 3'
        END AS tier,
        COALESCE(SUM(dp.consultation_fee),0)::float AS revenue,
        COUNT(*)::int AS count
      FROM "appointments" a
      JOIN "doctor_profiles" dp ON dp.user_id = a.doctor_id
      WHERE a.status = 'CONFIRMED'
      GROUP BY tier
      ORDER BY revenue DESC
    `;
    const bookingsByState: any[] = await prisma.$queryRaw`
      SELECT COALESCE(dp.state, 'Unknown') AS state, COUNT(*)::int AS count
      FROM "appointments" a
      JOIN "doctor_profiles" dp ON dp.user_id = a.doctor_id
      GROUP BY state
      ORDER BY count DESC
      LIMIT 20
    `;
    const topCities: any[] = await prisma.$queryRaw`
      SELECT COALESCE(dp.city, 'Unknown') AS city, COUNT(*)::int AS count
      FROM "appointments" a
      JOIN "doctor_profiles" dp ON dp.user_id = a.doctor_id
      GROUP BY city
      ORDER BY count DESC
      LIMIT 10
    `;
    const doctorDensity: any[] = await prisma.$queryRaw`
      SELECT COALESCE(dp.state, 'Unknown') AS state, COUNT(*)::int AS doctors
      FROM "doctor_profiles" dp
      GROUP BY state
      ORDER BY doctors DESC
      LIMIT 20
    `;
    const revenueTodayRows: any[] = await prisma.$queryRaw`
      SELECT COALESCE(SUM(dp.consultation_fee),0)::float AS revenue
      FROM "appointments" a
      JOIN "doctor_profiles" dp ON dp.user_id = a.doctor_id
      WHERE a.status = 'CONFIRMED' AND DATE(a.created_at) = CURRENT_DATE
    `;
    const liveAppointmentsRows: any[] = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS live
      FROM "appointments" a
      WHERE a.status = 'CONFIRMED' AND a.created_at >= NOW() - INTERVAL '60 minute'
    `;
    const doctorsUpcomingRows: any[] = await prisma.$queryRaw`
      SELECT COUNT(DISTINCT a.doctor_id)::int AS count
      FROM "appointments" a
      WHERE a.created_at >= NOW() - INTERVAL '120 minute'
    `;
    const dauVal = dau[0]?.dau || 0;
    const mauVal = mau[0]?.mau || 0;
    const totalRevenue = revenueRows[0]?.revenue || 0;
    const revenueToday = revenueTodayRows[0]?.revenue || 0;
    const liveAppointments = liveAppointmentsRows[0]?.live || 0;
    const doctorsOnline = doctorsUpcomingRows[0]?.count || 0;
    const avgBookingValue = confirmedAppointments ? totalRevenue / confirmedAppointments : 0;
    const conversionRate = totalAppointments ? Math.round((confirmedAppointments / Math.max(1, totalAppointments)) * 100) : 0;
    const refundRate = totalAppointments ? Math.round((cancelledAppointments / Math.max(1, totalAppointments)) * 100) : 0;
    res.status(200).json({
      core: {
        totalPatients,
        totalDoctors,
        dau: dauVal,
        mau: mauVal,
        totalAppointments,
        conversionRate,
        revenue: totalRevenue
      },
      revenue: {
        totalRevenue,
        revenueByCity,
        revenueBySpecialty,
        revenueByTier,
        avgBookingValue,
        refundRate,
        paymentFailureRate: 0
      },
      operational: {
        appointmentSuccessRate: totalAppointments ? Math.round((confirmedAppointments / Math.max(1, totalAppointments)) * 100) : 0,
        noShowRate: 0,
        cancellationTrend: cancelledAppointments
      },
      geographic: {
        bookingsByState,
        topCities,
        doctorDensity
      },
      realtime: {
        liveAppointments,
        doctorsOnline,
        usersBrowsing: dauVal,
        revenueToday
      }
    });
  } catch (error) {
    console.error('admin metrics error', error);
    res.status(500).json({ message: 'Failed to compute admin metrics' });
  }
});
// --- Get All Users (Admin Only) ---
app.get('/api/admin/users', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        email: true,
        role: true,
        canLogin: true,
        createdAt: true,
        doctorProfile: {
          select: {
            id: true,
            specialization: true,
            clinicName: true,
            slug: true,
          }
        },
        _count: {
          select: {
            doctorAppointments: true,
            patientAppointments: true,
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    // Map canLogin -> isActive to match frontend expectations
    const transformed = users.map((u: any) => {
      const { canLogin, ...rest } = u;
      return { ...rest, isActive: !!canLogin };
    });

    res.status(200).json(transformed);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching users.' });
  }
});

// --- Update User Status (Admin Only) ---
app.patch('/api/admin/users/:userId/status', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const { userId } = req.params;
  const { isActive } = req.body;
  
  try {
    const user = await prisma.user.update({
      where: { id: parseInt(userId) },
      data: { canLogin: Boolean(isActive) },
    });
    
    // Log the action
    await prisma.adminAuditLog.create({
      data: {
        adminId: req.user!.userId,
        action: isActive ? 'ACTIVATE' : 'DEACTIVATE',
        entityType: 'USER',
        entityId: parseInt(userId),
        details: JSON.stringify({ email: user.email, isActive: Boolean(isActive) }),
      },
    });
    
    res.json({ message: 'User status updated successfully', user });
  } catch (error) {
    console.error('Error updating user status:', error);
    res.status(500).json({ message: 'Failed to update user status' });
  }
});

// --- Update user role (admin only)
app.patch('/api/admin/users/:userId/role', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const { userId } = req.params;
  const { role } = req.body;
  
  // Validate role
  if (!['PATIENT', 'DOCTOR', 'ADMIN'].includes(role)) {
    return res.status(400).json({ message: 'Invalid role. Must be PATIENT, DOCTOR, or ADMIN' });
  }
  
  try {
    const user = await prisma.user.update({
      where: { id: parseInt(userId) },
      data: { role },
    });
    
    // Log the action
    await prisma.adminAuditLog.create({
      data: {
        adminId: req.user!.userId,
        action: 'UPDATE',
        entityType: 'USER',
        entityId: parseInt(userId),
        details: JSON.stringify({ email: user.email, oldRole: user.role, newRole: role }),
      },
    });
    
    res.json({ message: 'User role updated successfully', user });
  } catch (error) {
    console.error('Error updating user role:', error);
    res.status(500).json({ message: 'Failed to update user role' });
  }
});

// --- Get All Appointments (Admin Only) ---
app.get('/api/admin/appointments', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const appointments = await prisma.appointment.findMany({
      include: {
        doctor: {
          select: { id: true, email: true, doctorProfile: { select: { clinicName: true } } }
        },
        patient: {
          select: { id: true, email: true }
        }
      },
      orderBy: { date: 'desc' }
    });
    res.status(200).json(appointments);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching appointments.' });
  }
});

// --- Admin: List all doctors with status and basic info ---
app.get('/api/admin/doctors', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const page = clampPage(req.query.page);
    const limit = clampPageSize(req.query.limit, 10, 100);
    const skip = (page - 1) * limit;
    const search = String(req.query.search ?? '').trim();

    const where: any = { role: 'DOCTOR' };
    if (search) {
      where.OR = [
        { email: { contains: search, mode: 'insensitive' } },
        { doctorProfile: { specialization: { contains: search, mode: 'insensitive' } } },
        { doctorProfile: { clinicName: { contains: search, mode: 'insensitive' } } }
      ];
    }

    const [doctors, total] = await Promise.all([
      prisma.user.findMany({
        where,
        include: { 
          doctorProfile: {
            select: {
              id: true, specialization: true, qualifications: true, experience: true,
              clinicName: true, city: true, state: true, phone: true,
              consultationFee: true, slug: true, profileImage: true,
              registrationNumber: true, verificationStatus: true, userId: true
            }
          },
          hospitalMemberships: {
            include: { hospital: { select: { name: true } } }
          }
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      }),
      prisma.user.count({ where })
    ]);

    res.status(200).json({
      items: doctors,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to fetch doctors list' });
  }
});

app.get('/api/admin/doctors/:doctorId/details', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
  try {
    const user = await prisma.user.findUnique({
      where: { id: doctorId },
      include: {
        doctorProfile: {
          select: {
            id: true, specialization: true, qualifications: true, experience: true,
            clinicName: true, clinicAddress: true, city: true, state: true, phone: true,
            consultationFee: true, slug: true, profileImage: true, registrationNumber: true,
            verificationStatus: true, micrositeEnabled: true, userId: true
          }
        },
        hospitalMemberships: {
          include: { hospital: { select: { id: true, name: true, city: true } } }
        }
      }
    });
    if (!user || user.role !== 'DOCTOR') return res.status(404).json({ message: 'Doctor not found' });
    const appointments = await prisma.appointment.findMany({
      where: { doctorId },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: { patient: { select: { id: true, email: true } } }
    });
    const totalAppointments = await prisma.appointment.count({ where: { doctorId } });
    res.status(200).json({ doctor: user, totalAppointments, recentAppointments: appointments });
  } catch (error: any) {
    console.error('Doctor details error:', error?.message);
    res.status(500).json({ message: 'Failed to fetch doctor details' });
  }
});

// --- Get Doctor Details (accessible by authenticated users, including hospital admins) ---
app.get('/api/doctors/:doctorId/details', authMiddleware, async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
  
  try {
    const user = await prisma.user.findUnique({
      where: { id: doctorId },
      include: {
        doctorProfile: {
          select: {
            id: true, slug: true, specialization: true, qualifications: true, experience: true,
            clinicName: true, clinicAddress: true, city: true, state: true, phone: true,
            consultationFee: true, about: true, services: true, workingHours: true,
            profileImage: true, websiteTheme: true, verificationStatus: true, 
            micrositeEnabled: true, slotPeriodMinutes: true
          }
        },
        hospitalMemberships: {
          include: { 
            hospital: { select: { id: true, name: true } },
            department: { select: { id: true, name: true } }
          }
        }
      }
    });
    
    if (!user || user.role !== 'DOCTOR') {
      return res.status(404).json({ message: 'Doctor not found' });
    }
    
    // Check if requester has access (admin, the doctor themselves, or hospital admin of their hospital)
    const requesterId = req.user?.userId;
    const requesterRole = req.user?.role;
    
    // Hospital admin authorization check
    if (requesterRole === 'HOSPITAL_ADMIN' && requesterId !== doctorId) {
      // Find the hospitals this admin manages
      const adminHospitals = await prisma.hospital.findMany({
        where: { adminId: requesterId },
        select: { id: true }
      });
      const adminHospitalIds = adminHospitals.map((h: any) => h.id);
      
      // Check if doctor is in any of admin's hospitals
      const isInAdminHospital = user.hospitalMemberships.some((m: any) => 
        adminHospitalIds.includes(m.hospitalId)
      );
      
      if (!isInAdminHospital) {
        return res.status(403).json({ message: 'Not authorized to view this doctor' });
      }
    }
    
    // Format response with membership info
    const membership = user.hospitalMemberships[0];
    const response = {
      id: user.id,
      email: user.email,
      role: user.role,
      hospitalId: membership?.hospitalId,
      departmentId: membership?.departmentId,
      departmentName: membership?.department?.name,
      doctorProfile: user.doctorProfile
    };
    
    res.status(200).json(response);
  } catch (error: any) {
    console.error('Doctor details error:', error?.message);
    res.status(500).json({ message: 'Failed to fetch doctor details' });
  }
});

// --- Get Doctor Appointments (accessible by authenticated users with permission) ---
app.get('/api/doctors/:doctorId/appointments', authMiddleware, async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
  
  try {
    // Check authorization
    const requesterId = req.user?.userId;
    const requesterRole = req.user?.role;
    
    // Allow admin, the doctor themselves, or hospital admin who manages this doctor
    if (requesterRole !== 'ADMIN' && requesterId !== doctorId) {
      if (requesterRole === 'HOSPITAL_ADMIN') {
        // Hospital admin check - verify doctor is in their hospital
        const adminHospitals = await prisma.hospital.findMany({
          where: { adminId: requesterId },
          select: { id: true }
        });
        const adminHospitalIds = adminHospitals.map((h: any) => h.id);
        
        const membership = await prisma.hospitalDoctor.findFirst({
          where: { 
            doctorId, 
            hospitalId: { in: adminHospitalIds }
          }
        });
        
        if (!membership) {
          return res.status(403).json({ message: 'Not authorized to view these appointments' });
        }
      } else {
        return res.status(403).json({ message: 'Not authorized' });
      }
    }
    
    const appointments = await prisma.appointment.findMany({
      where: { doctorId },
      orderBy: { createdAt: 'desc' },
      include: { 
        patient: { select: { id: true, email: true, patientProfile: { select: { name: true } } } },
        doctor: { select: { id: true, email: true } }
      }
    });
    
    res.status(200).json(appointments.map((a: any) => ({ ...a, reason: a.notes ?? null, patient: { id: a.patient.id, email: a.patient.email, name: a.patient.patientProfile?.name ?? null } })));
  } catch (error: any) {
    console.error('Doctor appointments error:', error?.message);
    res.status(500).json({ message: 'Failed to fetch doctor appointments' });
  }
});

// --- Admin: List all hospitals with status and stats ---
app.get('/api/admin/hospitals', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const page = parseInt(String(req.query.page ?? '1'), 10);
    const limit = parseInt(String(req.query.limit ?? '10'), 10);
    const skip = (page - 1) * limit;
    const search = String(req.query.search ?? '').trim();

    const where: any = {};
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { city: { contains: search, mode: 'insensitive' } }
      ];
    }

    const [hospitals, total] = await Promise.all([
      prisma.hospital.findMany({
        where,
        include: {
          _count: {
            select: {
              departments: true,
              doctors: true
            }
          }
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit
      }),
      prisma.hospital.count({ where })
    ]);

    res.status(200).json({
      items: hospitals,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to fetch hospitals list' });
  }
});

// --- Admin: Get hospital details (departments and doctors) ---
app.get('/api/admin/hospitals/:hospitalId/full-details', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) return res.status(400).json({ message: 'Invalid hospitalId' });

  try {
    // Try full details with all relations
    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      include: {
        admin: { select: { id: true, email: true } },
        departments: {
          include: {
            doctors: {
              include: {
                doctor: {
                  select: { id: true, email: true, status: true, doctorProfile: { select: { specialization: true } } }
                }
              }
            }
          }
        },
        doctors: {
          include: {
            doctor: {
              select: { id: true, email: true, status: true, doctorProfile: { select: { specialization: true } } }
            }
          }
        }
      }
    });

    if (!hospital) return res.status(404).json({ message: 'Hospital not found' });
    res.status(200).json(hospital);
  } catch (error: any) {
    console.error('full-details error:', error?.message || error);
    // Return basic info even if full details fail
    try {
      const basic = await prisma.hospital.findUnique({
        where: { id: hospitalId },
        include: { admin: { select: { id: true, email: true } } }
      });
      if (basic) return res.status(200).json({ ...basic, departments: [], doctors: [] });
    } catch {}
    res.status(500).json({ message: 'Failed to fetch hospital details' });
  }
});

app.get('/api/admin/hospitals/:hospitalId/appointments', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  const limit = Number(req.query.limit ?? 10);
  if (!Number.isFinite(hospitalId)) return res.status(400).json({ message: 'Invalid hospitalId' });
  try {
    const memberships = await prisma.hospitalDoctor.findMany({
      where: { hospitalId },
      select: { doctorId: true }
    });
    const doctorIds = memberships.map((m: { doctorId: number }) => m.doctorId);
    if (!doctorIds.length) return res.status(200).json([]);
    const appts = await prisma.appointment.findMany({
      where: { doctorId: { in: doctorIds } },
      orderBy: { createdAt: 'desc' },
      take: Math.max(1, Math.min(100, limit)),
      include: {
        doctor: { select: { id: true, email: true } },
        patient: { select: { id: true, email: true } }
      }
    });
    res.status(200).json(appts);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to fetch hospital appointments' });
  }
});
// --- Admin: Update doctor status (suspend/unsuspend) ---
app.patch('/api/admin/doctors/:doctorId/status', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  const { status } = req.body; // ACTIVE, SUSPENDED

  if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
  if (!['ACTIVE', 'SUSPENDED'].includes(status)) return res.status(400).json({ message: 'Invalid status' });

  try {
    const updated = await prisma.user.update({
      where: { id: doctorId },
      data: { status }
    });
    // Update verification status on profile
    try {
      await prisma.doctorProfile.update({
        where: { userId: doctorId },
        data: { verificationStatus: status === 'ACTIVE' ? 'APPROVED' : 'REJECTED' }
      });
    } catch {}

    await prisma.adminAuditLog.create({
      data: {
        adminId: req.user!.userId,
        action: status === 'SUSPENDED' ? 'DOCTOR_SUSPEND' : 'DOCTOR_UNSUSPEND',
        entityType: 'USER',
        entityId: doctorId,
        details: `Doctor status updated to ${status}`
      }
    }).catch(() => {});

    // Clear doctor cache so homepage reflects the change immediately
    cachedDoctors = [];
    lastDoctorsFetch = 0;

    res.status(200).json({ message: `Doctor ${status.toLowerCase()}ed successfully`, user: updated });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to update doctor status' });
  }
});

app.get('/api/admin/verifications/pending', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const doctors = await prisma.user.findMany({
      where: { role: 'DOCTOR', OR: [{ status: 'PENDING' }, { doctorProfile: { verificationStatus: 'PENDING' } }] },
      select: {
        id: true,
        email: true,
        status: true,
        doctorProfile: {
          select: {
            registrationNumber: true,
            phone: true,
            verificationSubmitted: true,
            verificationStatus: true,
            specialization: true,
            clinicName: true,
            city: true,
            state: true
          }
        }
      },
      orderBy: { createdAt: 'desc' }
    });
    const hospitals = await prisma.hospital.findMany({
      where: { OR: [{ status: 'PENDING' }, { verificationStatus: 'PENDING' }] },
      select: {
        id: true,
        name: true,
        status: true,
        registrationNumberGov: true,
        phone: true,
        address: true,
        city: true,
        state: true,
        admin: { select: { email: true } },
        verificationSubmitted: true,
        verificationStatus: true
      },
      orderBy: { createdAt: 'desc' }
    });
    res.status(200).json({ doctors, hospitals });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to fetch pending verifications' });
  }
});

app.patch('/api/admin/verifications/doctor/:doctorId', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  const decision = String(req.body?.decision || '').toUpperCase();
  if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
  if (!['APPROVE', 'REJECT'].includes(decision)) return res.status(400).json({ message: 'Invalid decision' });
  try {
    if (decision === 'APPROVE') {
      await prisma.user.update({ where: { id: doctorId }, data: { status: 'ACTIVE' } });
      await prisma.doctorProfile.update({ where: { userId: doctorId }, data: { verificationStatus: 'APPROVED' } });
    } else {
      await prisma.user.update({ where: { id: doctorId }, data: { status: 'SUSPENDED' } });
      await prisma.doctorProfile.update({ where: { userId: doctorId }, data: { verificationStatus: 'REJECTED' } });
    }
    // Clear doctor cache so homepage reflects the change immediately
    cachedDoctors = [];
    lastDoctorsFetch = 0;
    res.status(200).json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to update doctor verification' });
  }
});

app.patch('/api/admin/verifications/hospital/:hospitalId', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  const decision = String(req.body?.decision || '').toUpperCase();
  if (!Number.isFinite(hospitalId)) return res.status(400).json({ message: 'Invalid hospitalId' });
  if (!['APPROVE', 'REJECT'].includes(decision)) return res.status(400).json({ message: 'Invalid decision' });
  try {
    const hospitalRow = await prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true } });
    if (decision === 'APPROVE') {
      await prisma.hospital.update({ where: { id: hospitalId }, data: { status: 'ACTIVE', verificationStatus: 'APPROVED' } });
      if (hospitalRow?.adminId) await prisma.user.update({ where: { id: hospitalRow.adminId }, data: { status: 'ACTIVE' } }).catch(() => {});
    } else {
      await prisma.hospital.update({ where: { id: hospitalId }, data: { status: 'SUSPENDED', verificationStatus: 'REJECTED' } });
      if (hospitalRow?.adminId) await prisma.user.update({ where: { id: hospitalRow.adminId }, data: { status: 'SUSPENDED' } }).catch(() => {});
    }
    // Clear hospital cache so homepage reflects the change immediately
    cachedHospitals = [];
    lastHospitalsFetch = 0;
    res.status(200).json({ success: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to update hospital verification' });
  }
});
// --- Admin: Update hospital status (suspend/unsuspend) ---
app.patch('/api/admin/hospitals/:hospitalId/status', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  const { status } = req.body; // ACTIVE, SUSPENDED

  if (!Number.isFinite(hospitalId)) return res.status(400).json({ message: 'Invalid hospitalId' });
  if (!['ACTIVE', 'SUSPENDED'].includes(status)) return res.status(400).json({ message: 'Invalid status' });

  try {
    const updated = await prisma.hospital.update({
      where: { id: hospitalId },
      data: { status }
    });
    // Update verification status - suspended means REJECTED, active means APPROVED
    try {
      await prisma.hospital.update({
        where: { id: hospitalId },
        data: { verificationStatus: status === 'ACTIVE' ? 'APPROVED' : 'REJECTED' }
      });
    } catch {}

    await prisma.adminAuditLog.create({
      data: {
        adminId: req.user!.userId,
        action: status === 'SUSPENDED' ? 'HOSPITAL_SUSPEND' : 'HOSPITAL_UNSUSPEND',
        entityType: 'HOSPITAL',
        entityId: hospitalId,
        details: `Hospital status updated to ${status}`
      }
    }).catch(() => {});

    // Clear hospital cache so homepage reflects the change immediately
    cachedHospitals = [];
    lastHospitalsFetch = 0;

    res.status(200).json({ message: `Hospital ${status.toLowerCase()}ed successfully`, hospital: updated });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to update hospital status' });
  }
});

// --- Update Appointment Status (Admin Only) ---
app.patch('/api/admin/appointments/:appointmentId/status', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const { appointmentId } = req.params;
  const { status } = req.body as { status: string };
  const admin = req.user!;

  try {
    const appointment = await prisma.appointment.findUnique({
      where: { id: parseInt(appointmentId) },
      include: { patient: { select: { id: true } } }
    });

    if (!appointment) {
      return res.status(404).json({ message: 'Appointment not found.' });
    }

    // Broadcast optimistic update to hospital(s), patient, and doctor
    try {
      const optimisticPayload: any = {
        id: appointment.id,
        status,
        date: appointment.date,
        time: appointment.time,
        doctorId: appointment.doctorId,
        patient: { id: appointment.patient?.id },
        doctor: { id: appointment.doctorId },
        optimistic: true,
      };
      const memberships = await prisma.hospitalDoctor.findMany({
        where: { doctorId: appointment.doctorId },
        select: { hospitalId: true },
      });
      for (const m of memberships) {
        broadcastHospitalEvent(m.hospitalId, 'appointment-updated-optimistic', optimisticPayload);
      }
      broadcastPatientEvent(appointment.patient?.id, 'appointment-updated-optimistic', optimisticPayload);
      broadcastDoctorEvent(appointment.doctorId, 'appointment-updated-optimistic', optimisticPayload);
    } catch (_) {}

    const updatedAppointment = await prisma.appointment.update({
      where: { id: parseInt(appointmentId) },
      data: { status },
      include: {
        doctor: { select: { id: true, email: true } },
        patient: { select: { id: true, email: true } },
      },
    });

    // Log admin action
    await prisma.adminAuditLog.create({
      data: {
        adminId: admin.userId,
        action: 'UPDATE',
        entityType: 'APPOINTMENT',
        entityId: parseInt(appointmentId),
        details: JSON.stringify({ oldStatus: appointment.status, newStatus: status })
      }
    });

    // Broadcast final update to all subscribers
    try {
      const memberships = await prisma.hospitalDoctor.findMany({
        where: { doctorId: updatedAppointment.doctorId },
        select: { hospitalId: true },
      });
      for (const m of memberships) {
        broadcastHospitalEvent(m.hospitalId, 'appointment-updated', updatedAppointment);
      }
      broadcastPatientEvent(updatedAppointment.patient?.id, 'appointment-updated', updatedAppointment);
      broadcastDoctorEvent(updatedAppointment.doctor?.id ?? updatedAppointment.doctorId, 'appointment-updated', updatedAppointment);
    } catch (_) {}

    res.status(200).json({ message: 'Appointment status updated successfully', appointment: updatedAppointment });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while updating appointment status.' });
  }
});

// --- Get Admin Audit Logs (Admin Only) ---
app.get('/api/admin/audit-logs', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    const logs = await prisma.adminAuditLog.findMany({
      include: {
        admin: {
          select: { id: true, email: true }
        }
      },
      orderBy: { createdAt: 'desc' },
      take: 100 // Limit to last 100 logs
    });
    res.status(200).json(logs);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching audit logs.' });
  }
});

// --- Update Appointment Status (Protected, Doctor Role) ---
app.patch('/api/appointments/:appointmentId/status', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const { appointmentId } = req.params;
  const { status } = req.body as { status: string };
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only doctors can update appointment status.' });
  }
  const validStatuses = ['PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED'];
  if (!status || !validStatuses.includes(status)) {
    return res.status(400).json({ message: 'Invalid status provided.' });
  }
  try {
    const appointmentToUpdate = await prisma.appointment.findFirst({
      where: {
        id: parseInt(appointmentId),
        doctorId: user.userId,
      },
      include: { patient: { select: { id: true } } }
    });
    if (!appointmentToUpdate) {
      return res.status(404).json({ message: 'Appointment not found or you do not have permission to update it.' });
    }

    // Broadcast optimistic update to doctor, patient, and hospitals (instant UI)
    try {
      const optimisticPayload: any = {
        id: appointmentToUpdate.id,
        status,
        date: appointmentToUpdate.date,
        time: appointmentToUpdate.time,
        doctorId: appointmentToUpdate.doctorId,
        patient: { id: appointmentToUpdate.patient?.id },
        doctor: { id: appointmentToUpdate.doctorId },
        optimistic: true,
      };
      const memberships = await prisma.hospitalDoctor.findMany({
        where: { doctorId: appointmentToUpdate.doctorId },
        select: { hospitalId: true },
      });
      for (const m of memberships) {
        broadcastHospitalEvent(m.hospitalId, 'appointment-updated-optimistic', optimisticPayload);
      }
      broadcastPatientEvent(appointmentToUpdate.patient?.id, 'appointment-updated-optimistic', optimisticPayload);
      broadcastDoctorEvent(appointmentToUpdate.doctorId, 'appointment-updated-optimistic', optimisticPayload);
    } catch (_) {}

    const updatedAppointment = await prisma.appointment.update({
      where: { id: parseInt(appointmentId) },
      data: { status },
      include: {
        doctor: { select: { id: true, email: true } },
        patient: { select: { id: true, email: true } },
      },
    });

    // Broadcast final update to all subscribers
    try {
      const memberships = await prisma.hospitalDoctor.findMany({
        where: { doctorId: updatedAppointment.doctorId },
        select: { hospitalId: true },
      });
      for (const m of memberships) {
        broadcastHospitalEvent(m.hospitalId, 'appointment-updated', updatedAppointment);
      }
      broadcastPatientEvent(updatedAppointment.patient?.id, 'appointment-updated', updatedAppointment);
      broadcastDoctorEvent(updatedAppointment.doctor?.id ?? updatedAppointment.doctorId, 'appointment-updated', updatedAppointment);
    } catch (_) {}

    res.status(200).json({ message: 'Appointment status updated successfully', appointment: updatedAppointment });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while updating the appointment.' });
  }
});

// --- Doctor: Reschedule appointment (update date/time without hospital) ---
app.patch('/api/appointments/:appointmentId', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const appointmentId = Number(req.params.appointmentId);
  if (!Number.isFinite(appointmentId)) {
    return res.status(400).json({ message: 'Invalid appointmentId' });
  }
  try {
    const appointment = await prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: { patient: { select: { id: true } } }
    });
    if (!appointment) {
      return res.status(404).json({ message: 'Appointment not found.' });
    }
    if (appointment.doctorId !== user.userId) {
      return res.status(403).json({ message: 'Forbidden: Only the owning doctor can reschedule this appointment.' });
    }
    const { date, time, status } = req.body as { date?: string; time?: string; status?: string };

    const updateData: any = {};
    if (status) {
      const validStatuses = ['PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED'];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ message: 'Invalid status provided.' });
      }
      updateData.status = status;
    }
    if (date) updateData.date = new Date(date);
    if (time) updateData.time = String(time);

    // If date or time is changing, enforce capacity at target hour
    if (updateData.date || updateData.time) {
      const targetDate: Date = updateData.date ? new Date(updateData.date) : appointment.date;
      const targetTime: string = updateData.time ?? (appointment.time ?? '');
      const hourPrefix = String(targetTime).slice(0, 2); // e.g., "10"
      // Determine doctor's slot period and capacity
      const doctorProfile = await prisma.doctorProfile.findUnique({
        where: { userId: user.userId },
        select: { slotPeriodMinutes: true }
      });
      const periodMinutes = doctorProfile?.slotPeriodMinutes ?? 15;
      const capacity = Math.max(1, Math.floor(60 / periodMinutes));

      const dayStart = new Date(targetDate); dayStart.setHours(0, 0, 0, 0);
      const dayEnd = new Date(targetDate); dayEnd.setHours(23, 59, 59, 999);

      const existingCount = await prisma.appointment.count({
        where: {
          doctorId: user.userId,
          status: { not: 'CANCELLED' },
          date: { gte: dayStart, lte: dayEnd },
          time: { startsWith: hourPrefix },
          id: { not: appointmentId }
        },
      });

      if (existingCount >= capacity) {
        return res.status(409).json({ message: 'Slot unavailable: capacity reached for this hour.' });
      }
    }

    // Broadcast optimistic update to connected clients (instant UI across dashboards)
    try {
      const optimisticPayload: any = {
        id: appointment.id,
        status: updateData.status ?? appointment.status,
        date: updateData.date ?? appointment.date,
        time: updateData.time ?? appointment.time,
        doctorId: appointment.doctorId,
        patient: { id: appointment.patient?.id },
        doctor: { id: appointment.doctorId },
        optimistic: true,
      };
      // Patient channel
      broadcastPatientEvent(appointment.patient?.id, 'appointment-updated-optimistic', optimisticPayload);
      // Doctor channel
      broadcastDoctorEvent(appointment.doctorId, 'appointment-updated-optimistic', optimisticPayload);
      // Hospital channels for all hospitals the doctor belongs to (if any)
      try {
        const memberships = await prisma.hospitalDoctor.findMany({ where: { doctorId: user.userId }, select: { hospitalId: true } });
        for (const m of memberships) {
          broadcastHospitalEvent(m.hospitalId, 'appointment-updated-optimistic', optimisticPayload);
        }
      } catch (_) {}
    } catch (_) {}

    const updatedAppointment = await prisma.appointment.update({
      where: { id: appointmentId },
      data: updateData
    });

    // Notify patient, doctor, and hospitals via SSE (final commit)
    try {
      broadcastPatientEvent(appointment.patient?.id, 'appointment-updated', updatedAppointment);
      broadcastDoctorEvent(updatedAppointment?.doctorId, 'appointment-updated', updatedAppointment);
      try {
        const memberships = await prisma.hospitalDoctor.findMany({ where: { doctorId: updatedAppointment?.doctorId }, select: { hospitalId: true } });
        for (const m of memberships) {
          broadcastHospitalEvent(m.hospitalId, 'appointment-updated', updatedAppointment);
        }
      } catch {}
    } catch {}

    res.status(200).json(updatedAppointment);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while updating the appointment.' });
  }
});

// --- Start the server ---

// --- Admin: Update hospital profile ---
app.put('/api/admin/hospitals/:hospitalId/profile', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const id = Number(req.params.hospitalId);
  const updates = req.body || {};
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  try {
    const hospital = await prisma.hospital.findUnique({ where: { id }, select: { profile: true } });
    const currentProfile = (hospital?.profile as any) ?? {};
    const updatedProfile = { ...currentProfile, ...updates };
    await prisma.hospital.update({ where: { id }, data: { profile: updatedProfile } });
    const adminId = req.user!.userId;
    await prisma.adminAuditLog.create({
      data: {
        adminId,
        action: 'HOSPITAL_PROFILE_UPDATE',
        entityType: 'HOSPITAL',
        entityId: id,
        details: JSON.stringify(Object.keys(updates))
      }
    }).catch(() => {});
    res.status(200).json({ profile: updatedProfile });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while updating hospital profile.' });
  }
});

// --- Admin: Upload site logo ---
app.post('/api/admin/upload-logo', authMiddleware, adminMiddleware, uploadImage('logo'), async (req: Request, res: Response) => {
  const uploadedFile = (req as any).file;
  if (!uploadedFile) {
    return res.status(400).json({ message: 'Logo file is required' });
  }
  // Convert to base64 data URL so it persists in the database (not ephemeral disk)
  try {
    const fs = await import('fs');
    const filePath = uploadedFile.path;
    const fileBuffer = fs.readFileSync(filePath);
    const base64 = fileBuffer.toString('base64');
    const mimeType = uploadedFile.mimetype || 'image/png';
    const dataUrl = `data:${mimeType};base64,${base64}`;
    // Clean up the uploaded file from disk
    try { fs.unlinkSync(filePath); } catch {}
    return res.status(200).json({ url: dataUrl });
  } catch (err: any) {
    // Fallback to file path if base64 conversion fails
    const url = `/uploads/${uploadedFile.filename}`;
    return res.status(200).json({ url });
  }
});

// --- Admin: Upload hospital logo ---
app.post('/api/admin/hospitals/:hospitalId/logo', authMiddleware, adminMiddleware, uploadImage('logo'), async (req: Request, res: Response) => {
  const id = Number(req.params.hospitalId);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  const uploadedFile = (req as any).file;
  if (!uploadedFile) {
    return res.status(400).json({ message: 'Logo file is required' });
  }
  const url = `/uploads/${uploadedFile.filename}`;
  try {
    const hospital = await prisma.hospital.findUnique({ where: { id }, select: { profile: true } });
    const currentProfile = (hospital?.profile as any) ?? {};
    const updatedProfile = { ...currentProfile, logoUrl: url };
    await prisma.hospital.update({ where: { id }, data: { profile: updatedProfile } });
    const adminId = req.user!.userId;
    await prisma.adminAuditLog.create({
      data: { adminId, action: 'HOSPITAL_LOGO_UPLOAD', entityType: 'HOSPITAL', entityId: id, details: url }
    }).catch(() => {});
    res.status(200).json({ url });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while uploading hospital logo.' });
  }
});

// --- Hospital Admin: Upload hospital logo ---
app.post('/api/hospitals/:hospitalId/logo', authMiddleware, uploadImage('logo'), async (req: Request, res: Response) => {
  const id = Number(req.params.hospitalId);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  const user = req.user!;
  if (!['HOSPITAL_ADMIN', 'ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required' });
  }
  if (user.role === 'HOSPITAL_ADMIN') {
    let hospital = await prisma.hospital.findFirst({ where: { adminId: user.userId } });
    if (!hospital) {
      const me = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } });
      if (me?.managedHospitalId) hospital = await prisma.hospital.findUnique({ where: { id: me.managedHospitalId } });
    }
    if (!hospital || hospital.id !== id) return res.status(403).json({ message: 'You do not manage this hospital.' });
  }

  const uploadedFile = (req as any).file;
  if (!uploadedFile) {
    return res.status(400).json({ message: 'Logo file is required' });
  }
  const url = `/uploads/${uploadedFile.filename}`;
  try {
    const hospital = await prisma.hospital.findUnique({ where: { id }, select: { profile: true } });
    const currentProfile = (hospital?.profile as any) ?? {};
    const updatedProfile = { ...currentProfile, logoUrl: url };
    await prisma.hospital.update({ where: { id }, data: { profile: updatedProfile } });
    res.status(200).json({ url });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while uploading hospital logo.' });
  }
});

// --- Admin: Upload doctor photo ---
app.post('/api/admin/doctors/:doctorId/photo', authMiddleware, adminMiddleware, uploadImage('photo'), async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid doctorId' });
  }
  const uploadedFile = (req as any).file;
  if (!uploadedFile) {
    return res.status(400).json({ message: 'Photo file is required' });
  }
  const url = `/uploads/${uploadedFile.filename}`;
  try {
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: doctorId }, select: { id: true } });
    if (!profile) {
      return res.status(404).json({ message: 'Doctor profile not found' });
    }
    await prisma.doctorProfile.update({ where: { id: profile.id }, data: { profileImage: url } });
    const adminId = req.user!.userId;
    await prisma.adminAuditLog.create({
      data: { adminId, action: 'DOCTOR_PHOTO_UPLOAD', entityType: 'DOCTOR', entityId: doctorId, details: url }
    }).catch(() => {});
    res.status(200).json({ url });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while uploading doctor photo.' });
  }
});

// --- Admin: Delete a hospital ---
app.delete('/api/admin/hospitals/:hospitalId', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  try {
    // Remove doctor memberships to avoid foreign key constraint issues
    await prisma.hospitalDoctor.deleteMany({ where: { hospitalId } });

    // Delete the hospital record
    await prisma.hospital.delete({ where: { id: hospitalId } });

    // Audit log (best-effort)
    const adminId = req.user!.userId;
    await prisma.adminAuditLog.create({
      data: { adminId, action: 'HOSPITAL_DELETE', entityType: 'HOSPITAL', entityId: hospitalId }
    }).catch(() => {});

    return res.status(200).json({ ok: true });
  } catch (error: any) {
    if (error?.code === 'P2025') {
      return res.status(404).json({ message: 'Hospital not found' });
    }
    console.error(error);
    return res.status(500).json({ message: 'Failed to delete hospital' });
  }
});

// --- Admin: Delete a user ---
app.delete('/api/admin/users/:userId', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const userId = Number(req.params.userId);
  if (!Number.isFinite(userId)) {
    return res.status(400).json({ message: 'Invalid userId' });
  }
  try {
    await prisma.user.delete({ where: { id: userId } });
    const adminId = req.user!.userId;
    await prisma.adminAuditLog.create({
      data: { adminId, action: 'USER_DELETE', entityType: 'USER', entityId: userId }
    }).catch(() => {});
    res.status(200).json({ message: 'User deleted' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while deleting user.' });
  }
});

// --- Admin: Bulk import hospitals and doctors ---
app.post('/api/admin/import', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const body = req.body || {};
  const hospitals = Array.isArray(body.hospitals) ? body.hospitals : [];
  const doctors = Array.isArray(body.doctors) ? body.doctors : [];
  const adminId = req.user!.userId;

  const results: { hospitals: any[]; doctors: any[] } = { hospitals: [], doctors: [] };

  // Import hospitals
  for (const h of hospitals) {
    try {
      const data: any = { name: String(h.name || '').trim() };
      if (!data.name) throw new Error('hospital.name is required');
      if (h.address) data.address = String(h.address);
      if (h.city) data.city = String(h.city);
      if (h.state) data.state = String(h.state);
      if (h.phone) data.phone = String(h.phone);
      if (h.profile) data.profile = h.profile;

      if (h.adminEmail) {
        const adminUser = await prisma.user.findUnique({ where: { email: String(h.adminEmail) } });
        if (!adminUser) throw new Error(`adminEmail not found: ${h.adminEmail}`);
        data.admin = { connect: { id: adminUser.id } };
      }

      // try to find by name + optional city to avoid dupes
      let existing = null as any;
      if (data.city) {
        existing = await prisma.hospital.findFirst({ where: { name: data.name, city: data.city } });
      } else {
        existing = await prisma.hospital.findFirst({ where: { name: data.name } });
      }

      let hospital: any;
      if (existing) {
        hospital = await prisma.hospital.update({ where: { id: existing.id }, data });
        results.hospitals.push({ id: hospital.id, name: hospital.name, action: 'updated' });
      } else {
        hospital = await prisma.hospital.create({ data });
        results.hospitals.push({ id: hospital.id, name: hospital.name, action: 'created' });
      }

      await prisma.adminAuditLog.create({
        data: { adminId, action: 'IMPORT_HOSPITAL', entityType: 'HOSPITAL', entityId: hospital.id, details: hospital.name }
      }).catch(() => {});
    } catch (err: any) {
      results.hospitals.push({ error: err?.message || String(err), input: h });
    }
  }

  // Import doctors (users + optional profiles + optional hospital membership)
  for (const d of doctors) {
    try {
      const email = String(d.email || '').trim();
      if (!email) throw new Error('doctor.email is required');
      let user = await prisma.user.findUnique({ where: { email } });
      let createdUser = false;
      if (!user) {
        const rawPassword = d.password || `${email}-Temp123!`;
        const hashedPassword = await bcrypt.hash(String(rawPassword), 10);
        const role = d.role && typeof d.role === 'string' ? d.role : 'DOCTOR';
        user = await prisma.user.create({ data: { email, password: hashedPassword, role } });
        createdUser = true;
      } else if (d.role && typeof d.role === 'string' && user.role !== d.role) {
        user = await prisma.user.update({ where: { id: user.id }, data: { role: d.role } });
      }

      // Optional doctor profile creation
      if (d.profile) {
        const p = d.profile;
        const required = ['specialization', 'clinicAddress', 'phone', 'consultationFee'] as const;
        for (const key of required) {
          if (!p[key]) throw new Error(`doctor.profile.${key} is required`);
        }
        const existingProfile = await prisma.doctorProfile.findUnique({ where: { userId: user.id } });
        if (!existingProfile) {
          const slugify = (s: string) => String(s).toLowerCase()
        .replace(/[^\w\s-]/g, '') // Keep alphanumeric, spaces, and hyphens
        .replace(/\s+/g, '-') // Replace spaces with single hyphens
        .replace(/-+/g, '-') // Replace multiple hyphens with single hyphen
        .replace(/^-+|-+$/g, ''); // Remove leading/trailing hyphens
          const base = String(p.slug || p.clinicName || email);
          let slug = slugify(base);
          let suffix = 0;
          while (true) {
            const exists = await prisma.doctorProfile.findUnique({ where: { slug }, select: { id: true } });
            if (!exists) break;
            suffix++;
            slug = `${slugify(base)}-${suffix}`;
          }
          await prisma.doctorProfile.create({
            data: {
              specialization: String(p.specialization),
              qualifications: p.qualifications ? String(p.qualifications) : undefined,
              experience: Number.isFinite(Number(p.experience)) ? Number(p.experience) : undefined,
              clinicName: p.clinicName ? String(p.clinicName) : undefined,
              clinicAddress: String(p.clinicAddress),
              city: p.city ? String(p.city) : undefined,
              state: p.state ? String(p.state) : undefined,
              phone: String(p.phone),
              consultationFee: Number(p.consultationFee),
              slug,
              user: { connect: { id: user.id } },
            }
          });
        }
      }

      // Optional hospital membership
      let hospitalId = d.hospitalId;
      if (!hospitalId && d.hospitalName) {
        const found = await prisma.hospital.findFirst({ where: { name: String(d.hospitalName) } });
        hospitalId = found?.id;
      }
      if (hospitalId && Number.isFinite(Number(hospitalId))) {
        const hid = Number(hospitalId);
        const membership = await prisma.hospitalDoctor.findFirst({ where: { hospitalId: hid, doctorId: user.id }, select: { id: true } });
        if (!membership) {
          await prisma.hospitalDoctor.create({ data: { hospitalId: hid, doctorId: user.id } });
        }
      }

      await prisma.adminAuditLog.create({
        data: { adminId, action: 'IMPORT_DOCTOR', entityType: 'USER', entityId: user.id, details: email }
      }).catch(() => {});

      results.doctors.push({ id: user.id, email, action: createdUser ? 'created' : 'updated' });
    } catch (err: any) {
      results.doctors.push({ error: err?.message || String(err), input: d });
    }
  }

  return res.status(200).json(results);
});

// ============================================================================
// 🕒 SLOT ADMIN API ENDPOINTS - For slot admin panel functionality
// ============================================================================

// Middleware to verify slot admin role
const slotAdminMiddleware = (req: Request, res: Response, next: NextFunction) => {
  const user = req.user!;
  if (!['SLOT_ADMIN', 'ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Slot admin access required' });
  }
  next();
};

// Helper function to get active assignment for SLOT_ADMIN
async function getActiveAssignment(userId: number) {
  const staffProfile = await prisma.staffProfile.findUnique({
    where: { userId }
  });

  if (!staffProfile) return null;

  const assignment = await prisma.staffAssignment.findFirst({
    where: {
      staffId: staffProfile.id,
      status: 'ACTIVE'
    },
    include: {
      doctor: {
        select: {
          id: true,
          email: true,
          doctorCode: true,
          doctorProfile: {
            select: {
              id: true,
              specialization: true,
              clinicName: true,
              city: true
            }
          }
        }
      },
      hospital: {
        select: {
          id: true,
          name: true,
          hospitalCode: true
        }
      }
    },
    orderBy: { activatedAt: 'asc' }
  });

  return assignment;
}


// Enforce staff permission toggles: if staff has an active assignment, the
// permission must be granted; legacy slot admins without assignment keep access.
const requireStaffPermission = (permission: string) => async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = req.user!;
    if (user.role === 'ADMIN') return next();
    const assignment:any = await getActiveAssignment(user.userId).catch(()=>null);
    if (!assignment) return next();
    const row = await prisma.staffAssignmentPermission.findUnique({
      where:{ assignmentId_permission:{ assignmentId:assignment.id, permission } } }).catch(()=>null);
    if (row && !row.granted) return res.status(403).json({ message:`Permission not granted: ${permission}`, permission });
    next();
  } catch { next(); }
};

// Get slot admin context (doctor and hospital info)
app.get('/api/slot-admin/context', authMiddleware, slotAdminMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  try {
    let doctor = null;
    let hospital = null;

    if (user.role === 'SLOT_ADMIN') {
      const assignment = await getActiveAssignment(user.userId);
      
      if (assignment) {
        if (assignment.doctor) {
          doctor = {
            id: assignment.doctor.id,
            email: assignment.doctor.email,
            doctorProfileId: assignment.doctor.doctorProfile?.id || null,
            doctorCode: assignment.doctor.doctorCode
          };
        }

        if (assignment.hospital) {
          hospital = assignment.hospital;
        }
      }
    }

    let permissions: string[] = [];
    if (user.role === 'SLOT_ADMIN') {
      const a:any = await getActiveAssignment(user.userId).catch(()=>null);
      if (a) { const rows = await prisma.staffAssignmentPermission.findMany({ where:{assignmentId:a.id, granted:true} }).catch(()=>[] as any[]);
        permissions = rows.map((r:any)=>r.permission); }
    }
    res.status(200).json({ doctor, hospital, permissions });
  } catch (error: any) {
    console.error('[Context] Error:', error.message);
    res.status(500).json({ message: 'Failed to load context', error: error.message });
  }
});

// Get appointments for slot admin
app.get('/api/slot-admin/appointments', authMiddleware, slotAdminMiddleware, requireStaffPermission('APPOINTMENT_VIEW'), async (req: Request, res: Response) => {
  const user = req.user!;
  try {
    let doctorId = null;

    if (user.role === 'SLOT_ADMIN') {
      const assignment = await getActiveAssignment(user.userId);
      doctorId = assignment?.doctorId;
    }

    if (!doctorId) {
      return res.status(404).json({ message: 'No managed doctor found' });
    }

    // Load appointments from 30 days ago to 90 days in the future
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const ninetyDaysLater = new Date();
    ninetyDaysLater.setDate(ninetyDaysLater.getDate() + 90);

    const appointments = await prisma.appointment.findMany({
      where: { 
        doctorId,
        date: {
          gte: thirtyDaysAgo,
          lte: ninetyDaysLater
        }
      },
      include: {
        doctor: { select: { id: true, email: true } },
        patient: { select: { id: true, email: true } }
      },
      orderBy: { date: 'asc' },
      take: 1000 // Limit to 1000 appointments for performance
    });

    res.status(200).json(appointments);
  } catch (error: any) {
    console.error('[Appointments] Error:', error.message);
    res.status(500).json({ message: 'Failed to load appointments', error: error.message });
  }
});

// Get slots for slot admin
app.get('/api/slot-admin/slots', authMiddleware, slotAdminMiddleware, requireStaffPermission('SLOT_VIEW'), async (req: Request, res: Response) => {
  const user = req.user!;
  try {
    let doctorId = null;

    if (user.role === 'SLOT_ADMIN') {
      const assignment = await getActiveAssignment(user.userId);
      doctorId = assignment?.doctorId;
    }

    if (!doctorId) {
      return res.status(404).json({ message: 'No managed doctor found' });
    }

    // Only load slots from 7 days ago to 90 days in the future to avoid loading thousands of old slots
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    sevenDaysAgo.setHours(0, 0, 0, 0); // Start of day
    
    const ninetyDaysLater = new Date();
    ninetyDaysLater.setDate(ninetyDaysLater.getDate() + 90);
    ninetyDaysLater.setHours(23, 59, 59, 999); // End of day

    const slots = await prisma.slot.findMany({
      where: { 
        doctorId,
        date: {
          gte: sevenDaysAgo,
          lte: ninetyDaysLater
        }
      },
      orderBy: { date: 'asc' },
      take: 500 // Limit to 500 slots max for performance
    });

    res.status(200).json({ slots });
  } catch (error: any) {
    console.error('[Slots] Error:', error.message);
    res.status(500).json({ message: 'Failed to load slots', error: error.message });
  }
});

// Slot-admin schedule: SAME doctor_working_hours table as doctor/hospital.
async function slotAdminDoctorId(user: any, requested?: any) {
  if (user.role === 'SLOT_ADMIN') {
    const assignment = await getActiveAssignment(user.userId);
    return assignment?.doctorId || null; // staff can only touch assigned doctor
  }
  const q = Number(requested);
  return Number.isFinite(q) && q > 0 ? q : null;
}
app.get('/api/slot-admin/working-hours', authMiddleware, slotAdminMiddleware, requireStaffPermission('SLOT_VIEW'), async (req: Request, res: Response) => {
  try {
    const doctorId = await slotAdminDoctorId(req.user!, req.query.doctorId);
    if (!doctorId) return res.status(400).json({ message: 'No managed doctor found' });
    const schedule = await getDoctorSchedule(doctorId);
    if (!schedule) return res.status(404).json({ message: 'Doctor not found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(schedule.workingHours);
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to load working hours' }); }
});
app.put('/api/slot-admin/working-hours', authMiddleware, slotAdminMiddleware, requireStaffPermission('SLOT_MANAGE'), async (req: Request, res: Response) => {
  try {
    const doctorId = await slotAdminDoctorId(req.user!, req.body?.doctorId);
    if (!doctorId) return res.status(400).json({ message: 'No managed doctor found' });
    const { error, hours } = await saveDoctorWorkingHours(doctorId, req.body);
    if (error) return res.status(error.includes('not found') ? 404 : 400).json({ message: error });
    return res.status(200).json(hours);
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to save working hours' }); }
});
app.get('/api/slot-admin/slot-period', authMiddleware, slotAdminMiddleware, requireStaffPermission('SLOT_VIEW'), async (req: Request, res: Response) => {
  try {
    const doctorId = await slotAdminDoctorId(req.user!, req.query.doctorId);
    if (!doctorId) return res.status(400).json({ message: 'No managed doctor found' });
    const schedule = await getDoctorSchedule(doctorId);
    if (!schedule) return res.status(404).json({ message: 'Doctor not found' });
    return res.status(200).json({ slotPeriodMinutes: schedule.slotPeriodMinutes });
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to load slot period' }); }
});
app.put('/api/slot-admin/slot-period', authMiddleware, slotAdminMiddleware, requireStaffPermission('SLOT_MANAGE'), async (req: Request, res: Response) => {
  try {
    const doctorId = await slotAdminDoctorId(req.user!, req.body?.doctorId);
    const value = Math.floor(Number(req.body?.slotPeriodMinutes ?? req.body?.minutes));
    if (!doctorId) return res.status(400).json({ message: 'No managed doctor found' });
    if (!Number.isFinite(value) || value < 1) return res.status(400).json({ message: 'Invalid minutes' });
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: doctorId }, select: { slotPeriodMinutes: true } });
    if (!profile) return res.status(404).json({ message: 'Doctor not found' });
    await prisma.doctorProfile.update({ where: { userId: doctorId }, data: { previousSlotPeriodMinutes: profile.slotPeriodMinutes, slotPeriodMinutes: value, slotPeriodUpdatedAt: new Date() } });
    await broadcastScheduleUpdated(doctorId);
    return res.status(200).json({ slotPeriodMinutes: value });
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to save slot period' }); }
});

// Get time-off for slot admin
app.get('/api/slot-admin/time-off', authMiddleware, slotAdminMiddleware, requireStaffPermission('SLOT_VIEW'), async (req: Request, res: Response) => {
  const user = req.user!;
  try {
    let doctorProfileId = null;

    if (user.role === 'SLOT_ADMIN') {
      const assignment = await getActiveAssignment(user.userId);
      doctorProfileId = assignment?.doctor?.doctorProfile?.id || null;
    }

    const queryDoctorProfileId = req.query.doctorProfileId ? Number(req.query.doctorProfileId) : doctorProfileId;

    if (!queryDoctorProfileId) {
      return res.status(400).json({ message: 'Doctor profile ID required' });
    }

    // For now, return empty time-off since we don't have a time-off table
    res.status(200).json([]);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to load time-off' });
  }
});

// Cancel slot
app.patch('/api/slot-admin/slots/:slotId/cancel', authMiddleware, slotAdminMiddleware, requireStaffPermission('SLOT_MANAGE'), async (req: Request, res: Response) => {
  const user = req.user!;
  const slotId = Number(req.params.slotId);
  const { reason } = req.body;

  if (!Number.isFinite(slotId)) {
    return res.status(400).json({ message: 'Invalid slot ID' });
  }

  try {
    let doctorId = null;

    if (user.role === 'SLOT_ADMIN') {
      const assignment = await getActiveAssignment(user.userId);
      doctorId = assignment?.doctorId;
    }

    if (!doctorId) {
      return res.status(404).json({ message: 'No managed doctor found' });
    }

    // Verify slot belongs to managed doctor
    const slot = await prisma.slot.findFirst({
      where: { id: slotId, doctorId }
    });

    if (!slot) {
      return res.status(404).json({ message: 'Slot not found or not authorized' });
    }

    // Update slot status to cancelled
    await prisma.slot.update({
      where: { id: slotId },
      data: { 
        status: 'CANCELLED',
        // Add reason to notes if available
        ...(reason && { notes: reason })
      }
    });

    res.status(200).json({ message: 'Slot cancelled successfully' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to cancel slot' });
  }
});

// Update appointment status
app.patch('/api/slot-admin/appointments/:appointmentId/status', authMiddleware, slotAdminMiddleware, requireStaffPermission('APPOINTMENT_MANAGE'), async (req: Request, res: Response) => {
  const user = req.user!;
  const appointmentId = Number(req.params.appointmentId);
  const { status } = req.body;

  if (!Number.isFinite(appointmentId)) {
    return res.status(400).json({ message: 'Invalid appointment ID' });
  }

  if (!['PENDING', 'CONFIRMED', 'COMPLETED', 'CANCELLED'].includes(status)) {
    return res.status(400).json({ message: 'Invalid status' });
  }

  try {
    let doctorId = null;

    if (user.role === 'SLOT_ADMIN') {
      const assignment = await getActiveAssignment(user.userId);
      doctorId = assignment?.doctorId;
    }

    if (!doctorId) {
      return res.status(404).json({ message: 'No managed doctor found' });
    }

    // Verify appointment belongs to managed doctor
    const appointment = await prisma.appointment.findFirst({
      where: { id: appointmentId, doctorId }
    });

    if (!appointment) {
      return res.status(404).json({ message: 'Appointment not found or not authorized' });
    }

    // Update appointment status
    const updatedAppointment = await prisma.appointment.update({
      where: { id: appointmentId },
      data: { status },
      include: {
        doctor: { select: { id: true, email: true } },
        patient: { select: { id: true, email: true } }
      }
    });

    // Clear availability cache for this doctor and date so next fetch is fresh
    if (updatedAppointment.date) {
      const dStr = updatedAppointment.date.toISOString().split('T')[0];
      availabilityCache.delete(`${updatedAppointment.doctorId}:${dStr}`);
    }

    // Broadcast real-time update
    broadcastDoctorEvent(doctorId, 'appointment-updated', { appointment: updatedAppointment });
    if (updatedAppointment.date) {
      const dStr = updatedAppointment.date.toISOString().split('T')[0];
      broadcastDoctorEvent(doctorId, 'slots:updated', { doctorId, date: dStr });
      const memberships = await prisma.hospitalDoctor.findMany({ where: { doctorId }, select: { hospitalId: true } });
      for (const m of memberships) broadcastHospitalEvent(m.hospitalId, 'slots:updated', { doctorId, date: dStr });
    }
    if (appointment.patientId) {
      broadcastPatientEvent(appointment.patientId, 'appointment-updated', { appointment: updatedAppointment });
    }

    res.status(200).json(updatedAppointment);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to update appointment status' });
  }
});

// Cancel appointment
app.patch('/api/slot-admin/appointments/:appointmentId/cancel', authMiddleware, slotAdminMiddleware, requireStaffPermission('APPOINTMENT_MANAGE'), async (req: Request, res: Response) => {
  const user = req.user!;
  const appointmentId = Number(req.params.appointmentId);
  const { reason } = req.body;

  if (!Number.isFinite(appointmentId)) {
    return res.status(400).json({ message: 'Invalid appointment ID' });
  }

  try {
    let doctorId = null;

    if (user.role === 'SLOT_ADMIN') {
      const assignment = await getActiveAssignment(user.userId);
      doctorId = assignment?.doctorId;
    }

    if (!doctorId) {
      return res.status(404).json({ message: 'No managed doctor found' });
    }

    // Verify appointment belongs to managed doctor
    const appointment = await prisma.appointment.findFirst({
      where: { id: appointmentId, doctorId }
    });

    if (!appointment) {
      return res.status(404).json({ message: 'Appointment not found or not authorized' });
    }

    // Update appointment status to cancelled
    const updatedAppointment = await prisma.appointment.update({
      where: { id: appointmentId },
      data: { 
        status: 'CANCELLED',
        ...(reason && { notes: reason }) // Store cancellation reason in notes field
      },
      include: {
        doctor: { select: { id: true, email: true } },
        patient: { select: { id: true, email: true } }
      }
    });

    // Clear availability cache for this doctor and date so next fetch is fresh
    if (updatedAppointment.date) {
      const dStr = updatedAppointment.date.toISOString().split('T')[0];
      availabilityCache.delete(`${updatedAppointment.doctorId}:${dStr}`);
    }

    // Broadcast real-time update
    broadcastDoctorEvent(doctorId, 'appointment-cancelled', { appointment: updatedAppointment });
    if (updatedAppointment.date) {
      const dStr = updatedAppointment.date.toISOString().split('T')[0];
      broadcastDoctorEvent(doctorId, 'slots:updated', { doctorId, date: dStr });
      const memberships = await prisma.hospitalDoctor.findMany({ where: { doctorId }, select: { hospitalId: true } });
      for (const m of memberships) broadcastHospitalEvent(m.hospitalId, 'slots:updated', { doctorId, date: dStr });
    }
    if (appointment.patientId) {
      broadcastPatientEvent(appointment.patientId, 'appointment-cancelled', { appointment: updatedAppointment });
    }

    res.status(200).json(updatedAppointment);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to cancel appointment' });
  }
});

// Update appointment (for allotting pending appointments)
app.patch('/api/slot-admin/appointments/:appointmentId', authMiddleware, slotAdminMiddleware, requireStaffPermission('APPOINTMENT_MANAGE'), async (req: Request, res: Response) => {
  const user = req.user!;
  const appointmentId = Number(req.params.appointmentId);
  const { date, time, status } = req.body;

  if (!Number.isFinite(appointmentId)) {
    return res.status(400).json({ message: 'Invalid appointment ID' });
  }

  try {
    let doctorId = null;

    if (user.role === 'SLOT_ADMIN') {
      const assignment = await getActiveAssignment(user.userId);
      doctorId = assignment?.doctorId;
    }

    if (!doctorId) {
      return res.status(404).json({ message: 'No managed doctor found' });
    }

    // Verify appointment belongs to managed doctor
    const appointment = await prisma.appointment.findFirst({
      where: { id: appointmentId, doctorId }
    });

    if (!appointment) {
      return res.status(404).json({ message: 'Appointment not found or not authorized' });
    }

    // Prepare update data
    const updateData: any = {};
    if (date) updateData.date = new Date(date);
    if (time) updateData.time = time;
    if (status) updateData.status = status;

    // Update appointment
    const updatedAppointment = await prisma.appointment.update({
      where: { id: appointmentId },
      data: updateData,
      include: {
        doctor: { select: { id: true, email: true } },
        patient: { select: { id: true, email: true } }
      }
    });

    // Clear availability cache for this doctor and date so next fetch is fresh
    if (updatedAppointment.date) {
      const dStr = updatedAppointment.date.toISOString().split('T')[0];
      availabilityCache.delete(`${updatedAppointment.doctorId}:${dStr}`);
    }

    // Broadcast real-time update
    broadcastDoctorEvent(doctorId, 'appointment-updated', { appointment: updatedAppointment });
    if (updatedAppointment.date) {
      const dStr = updatedAppointment.date.toISOString().split('T')[0];
      broadcastDoctorEvent(doctorId, 'slots:updated', { doctorId, date: dStr });
      const memberships = await prisma.hospitalDoctor.findMany({ where: { doctorId }, select: { hospitalId: true } });
      for (const m of memberships) broadcastHospitalEvent(m.hospitalId, 'slots:updated', { doctorId, date: dStr });
    }
    if (appointment.patientId) {
      broadcastPatientEvent(appointment.patientId, 'appointment-updated', { appointment: updatedAppointment });
    }

    res.status(200).json({ appointment: updatedAppointment });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Failed to update appointment' });
  }
});

// Ensure family/records/comments schema before serving (production may not
// have run the latest migration yet). Guarded + time-boxed: a DB outage at
// boot must not prevent the server from starting; handlers re-ensure lazily.
Promise.race([
  Promise.allSettled([ensureFamilyRecordsSchema(), ensureCommentsSchema()]),
  new Promise((resolve) => setTimeout(resolve, 8000)),
]).finally(() => {
  server.listen(port, () => {
    console.log(`[server]: API Server running at http://localhost:${port}`);
  });
});

// --- Geocoding proxy using Nominatim (OSM) with simple file cache ---
app.get('/api/geo/geocode', async (req: Request, res: Response) => {
  const query = String(req.query.query || '').trim();
  if (!query) return res.status(400).json({ message: 'query required' });
  try {
    const cached = getGeocache(query);
    if (cached) return res.status(200).json({ lat: cached.lat, lon: cached.lon, cached: true });
    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}`;
    const resp = await fetch(url, { headers: { 'User-Agent': 'healtara/1.0' } });
    const arr = await resp.json();
    const first = Array.isArray(arr) && arr.length ? arr[0] : null;
    if (!first) return res.status(404).json({ message: 'not found' });
    const lat = Number(first.lat), lon = Number(first.lon);
    if (Number.isFinite(lat) && Number.isFinite(lon)) setGeocache(query, lat, lon);
    return res.status(200).json({ lat, lon, cached: false });
  } catch (error) {
    return res.status(500).json({ message: 'Geocode failed' });
  }
});

function haversine(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// --- Admin: Get/Set feature flags for a doctor ---
app.get('/api/admin/doctors/:doctorId/features', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
  try {
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: doctorId }, select: { features: true } });
    if (!profile) return res.status(404).json({ message: 'Doctor profile not found' });
    const features = (profile.features as any) || {};
    return res.status(200).json(getDefaultDoctorFeatures(features));
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to fetch features' }); }
});

app.patch('/api/admin/doctors/:doctorId/features', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
  try {
    const patch = req.body as Partial<DoctorFeatures>;
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: doctorId }, select: { features: true } });
    if (!profile) return res.status(404).json({ message: 'Doctor profile not found' });
    const current = getDefaultDoctorFeatures((profile.features as any) || {});
    const updated = { ...current, ...patch };
    await prisma.doctorProfile.update({ where: { userId: doctorId }, data: { features: updated } });
    await prisma.adminAuditLog.create({ data: { adminId: req.user!.userId, action: 'DOCTOR_FEATURES_UPDATE', entityType: 'USER', entityId: doctorId, details: JSON.stringify(updated) } }).catch(() => {});
    return res.status(200).json(updated);
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to update features' }); }
});

// --- Admin: Get/Set feature flags for a hospital ---
app.get('/api/admin/hospitals/:hospitalId/features', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) return res.status(400).json({ message: 'Invalid hospitalId' });
  try {
    const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId }, select: { features: true } });
    if (!hospital) return res.status(404).json({ message: 'Hospital not found' });
    const features = (hospital.features as any) || {};
    return res.status(200).json(getDefaultHospitalFeatures(features));
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to fetch features' }); }
});

app.patch('/api/admin/hospitals/:hospitalId/features', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) return res.status(400).json({ message: 'Invalid hospitalId' });
  try {
    const patch = req.body as Partial<HospitalFeatures>;
    const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId }, select: { features: true } });
    if (!hospital) return res.status(404).json({ message: 'Hospital not found' });
    const current = getDefaultHospitalFeatures((hospital.features as any) || {});
    const updated = { ...current, ...patch };
    await prisma.hospital.update({ where: { id: hospitalId }, data: { features: updated } });
    await prisma.adminAuditLog.create({ data: { adminId: req.user!.userId, action: 'HOSPITAL_FEATURES_UPDATE', entityType: 'HOSPITAL', entityId: hospitalId, details: JSON.stringify(updated) } }).catch(() => {});
    return res.status(200).json(updated);
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to update features' }); }
});


app.get('/api/doctors/:doctorId/working-hours', async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
  try {
    const schedule = await getDoctorSchedule(doctorId);
    if (!schedule) return res.status(404).json({ message: 'Doctor not found' });
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(schedule.workingHours);
  } catch (error) { console.error(error); return res.status(500).json({ message: 'Failed to load working hours' }); }
});

// --- Doctors near lat/lon (km) with lazy geocoding of clinic address ---
app.get('/api/doctors/near', async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const radiusKm = Number(req.query.radiusKm ?? 10);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ message: 'lat and lon required' });
  }
  try {
    const doctors = await prisma.user.findMany({
      where: { role: 'DOCTOR' },
      select: {
        id: true, email: true,
        doctorProfile: { select: { clinicName: true, clinicAddress: true, city: true, state: true, phone: true, specialization: true } }
      }
    });
    const enriched: Array<any> = [];
    for (const d of doctors) {
      const dp = d.doctorProfile;
      if (!dp) continue;
      const q = [dp.clinicAddress, dp.city, dp.state].filter(Boolean).join(', ');
      if (!q) continue;
      let entry = getGeocache(q);
      if (!entry) {
        try {
          const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(q)}`;
          const resp = await fetch(url, { headers: { 'User-Agent': 'healtara/1.0' } });
          const arr = await resp.json();
          const first = Array.isArray(arr) && arr.length ? arr[0] : null;
          if (first) {
            const glat = Number(first.lat), glon = Number(first.lon);
            if (Number.isFinite(glat) && Number.isFinite(glon)) {
              setGeocache(q, glat, glon);
              entry = { query: q, lat: glat, lon: glon, ts: Date.now() } as any;
            }
          }
        } catch {}
      }
      if (!entry) continue;
      const dist = haversine(lat, lon, entry.lat, entry.lon);
      if (dist <= radiusKm) {
        enriched.push({
          id: d.id,
          email: d.email,
          profile: dp,
          lat: entry.lat,
          lon: entry.lon,
          distanceKm: Number(dist.toFixed(2))
        });
      }
    }
    enriched.sort((a, b) => a.distanceKm - b.distanceKm);
    return res.status(200).json({ doctors: enriched });
  } catch (error) {
    return res.status(500).json({ message: 'Failed to search nearby doctors' });
  }
});

// --- Doctor Daily Token Queue ---
app.get('/api/doctors/:doctorId/tokens/today', async (req: Request, res: Response) => {
  try {
    const doctorId = Number(req.params.doctorId);
    if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const { start: dayStart, end: dayEnd } = dayWindowUtc(todayStr);
    const appts = await prisma.appointment.findMany({
      where: { doctorId, status: { not: 'CANCELLED' }, date: { gte: dayStart, lte: dayEnd } },
      select: { id: true, patientId: true, time: true },
      orderBy: [{ time: 'asc' }, { id: 'asc' }]
    });
    const tokens = appts.map(
      (a: { id: number; patientId: number; time: string }, idx: number) => ({
        token: idx + 1,
        appointmentId: a.id,
        patientId: a.patientId,
        time: a.time
      })
    );
    const existing = getQueue(doctorId, todayStr);
    let currentToken = existing?.currentToken ?? 0;
    const state = { currentToken, tokens };
    setQueue(doctorId, todayStr, state);
    return res.status(200).json(state);
  } catch (error) {
    console.error('tokens today error', error);
    return res.status(500).json({ message: 'Failed to compute tokens' });
  }
});

app.post('/api/doctors/:doctorId/tokens/start', authMiddleware, async (req: Request, res: Response) => {
  try {
    const doctorId = Number(req.params.doctorId);
    if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
    const user = req.user!;
    const allowed = ['ADMIN', 'HOSPITAL_ADMIN', 'SLOT_ADMIN', 'DOCTOR'];
    if (!allowed.includes(user.role)) return res.status(403).json({ message: 'Forbidden' });
    if (user.role === 'DOCTOR' && user.userId !== doctorId) return res.status(403).json({ message: 'Forbidden: doctor mismatch' });
    
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const existing = getQueue(doctorId, todayStr);
    
    if (existing && existing.currentToken > 0) {
      return res.status(400).json({ message: 'Queue already started for today' });
    }

    const { start: dayStart, end: dayEnd } = dayWindowUtc(todayStr);
    const appts = await prisma.appointment.findMany({
      where: { doctorId, status: { not: 'CANCELLED' }, date: { gte: dayStart, lte: dayEnd } },
      select: { id: true, patientId: true, time: true },
      orderBy: [{ time: 'asc' }, { id: 'asc' }]
    });

    if (appts.length === 0) {
      return res.status(400).json({ message: 'No appointments today. Cannot start token queue.' });
    }

    const tokens = appts.map((a: any, idx: number) => ({
      token: idx + 1,
      appointmentId: a.id,
      patientId: a.patientId,
      time: a.time
    }));

    const newToken = 1; // Always start at 1 if not already started
    setQueue(doctorId, todayStr, { currentToken: newToken, tokens });
    setCurrentToken(doctorId, todayStr, newToken);

    try {
      broadcastDoctorEvent(doctorId, 'token:updated', { doctorId, date: todayStr, currentToken: newToken });
      const patientIds = Array.from(new Set(tokens.map((t: any) => t.patientId))).filter(Number.isFinite) as number[];
      for (const pid of patientIds) {
        broadcastPatientEvent(pid, 'token:updated', { doctorId, date: todayStr, currentToken: newToken });
      }
    } catch {}

    return res.status(200).json({ currentToken: newToken, tokens });
  } catch (error) {
    console.error('tokens start error', error);
    return res.status(500).json({ message: 'Failed to start token queue' });
  }
});

app.post('/api/doctors/:doctorId/tokens/next', authMiddleware, async (req: Request, res: Response) => {
  try {
    const doctorId = Number(req.params.doctorId);
    if (!Number.isFinite(doctorId)) return res.status(400).json({ message: 'Invalid doctorId' });
    const user = req.user!;
    const allowed = ['ADMIN', 'HOSPITAL_ADMIN', 'SLOT_ADMIN', 'DOCTOR'];
    if (!allowed.includes(user.role)) return res.status(403).json({ message: 'Forbidden' });
    if (user.role === 'DOCTOR' && user.userId !== doctorId) return res.status(403).json({ message: 'Forbidden: doctor mismatch' });
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const { start: dayStart, end: dayEnd } = dayWindowUtc(todayStr);
    const appts = await prisma.appointment.findMany({
      where: { doctorId, status: { not: 'CANCELLED' }, date: { gte: dayStart, lte: dayEnd } },
      select: { id: true, patientId: true, time: true },
      orderBy: [{ time: 'asc' }, { id: 'asc' }]
    });
    const tokens = appts.map(
      (a: { id: number; patientId: number; time: string }, idx: number) => ({
        token: idx + 1,
        appointmentId: a.id,
        patientId: a.patientId,
        time: a.time
      })
    );
    const existing = getQueue(doctorId, todayStr);
    const current = existing?.currentToken ?? 0;
    const next = tokens.find((t: { token: number }) => t.token > current);
    const newToken = next ? next.token : current;
    setQueue(doctorId, todayStr, { currentToken: newToken, tokens });
    setCurrentToken(doctorId, todayStr, newToken);
    try {
      broadcastDoctorEvent(doctorId, 'token:updated', { doctorId, date: todayStr, currentToken: newToken });
      const patientIds = Array.from(
        new Set(tokens.map((t: { patientId: number }) => t.patientId))
      ).filter(Number.isFinite) as number[];
      for (const pid of patientIds) {
        broadcastPatientEvent(pid, 'token:updated', { doctorId, date: todayStr, currentToken: newToken });
      }
      const memberships = await prisma.hospitalDoctor.findMany({ where: { doctorId }, select: { hospitalId: true } });
      for (const m of memberships) {
        broadcastHospitalEvent(m.hospitalId, 'token:updated', { doctorId, date: todayStr, currentToken: newToken });
      }
    } catch {}
    return res.status(200).json({ currentToken: newToken, tokens });
  } catch (error) {
    console.error('tokens next error', error);
    return res.status(500).json({ message: 'Failed to advance token' });
  }
});
// --- Doctor Slot Admin Endpoints ---
// Get current slot admin for the logged-in doctor
app.get('/api/doctor/slot-admin', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only doctors can manage slot admin.' });
  }
  try {
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: user.userId }, select: { id: true } });
    if (!profile) return res.status(404).json({ message: 'Doctor profile not found' });
    const admin = await prisma.user.findFirst({ where: { managedDoctorProfileId: profile.id, role: 'SLOT_ADMIN' }, select: { email: true } });
    if (!admin) return res.status(200).json({ slotAdmin: null });
    return res.status(200).json({ slotAdmin: { email: admin.email } });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while fetching slot admin.' });
  }
});

// Create or update slot admin for the logged-in doctor
app.post('/api/doctor/slot-admin', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden: Only doctors can manage slot admin.' });
  }
  const { email, password } = req.body as { email?: string; password?: string };
  if (!email || !password) return res.status(400).json({ message: 'Email and password are required.' });
  try {
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: user.userId }, select: { id: true } });
    if (!profile) return res.status(404).json({ message: 'Doctor profile not found' });

    const hashed = await bcrypt.hash(password, 10);

    // Find existing slot admin for this doctor
    const existing = await prisma.user.findFirst({ where: { managedDoctorProfileId: profile.id, role: 'SLOT_ADMIN' } });
    // Never repurpose an existing account: turning a patient/doctor/admin
    // account into a slot admin (with a password chosen here) is account
    // takeover. The email must be unused or belong to this slot admin.
    const byEmail = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (byEmail && byEmail.id !== existing?.id) {
      return res.status(409).json({ message: 'An account with this email already exists. Use a different email for the slot admin.' });
    }
    if (existing) {
      const updated = await prisma.user.update({
        where: { id: existing.id },
        data: { email, password: hashed, role: 'SLOT_ADMIN', canLogin: true },
        select: { email: true }
      });
      return res.status(200).json({ slotAdmin: { email: updated.email } });
    }

    // Otherwise create a fresh slot admin user
    const created = await prisma.user.create({
      data: { email, password: hashed, role: 'SLOT_ADMIN', managedDoctorProfileId: profile.id, canLogin: true },
      select: { email: true }
    });
    return res.status(201).json({ slotAdmin: { email: created.email } });
  } catch (error) {
    console.error(error);
  return res.status(500).json({ message: 'An error occurred while upserting slot admin.' });
  }
});

// --- Hospital Admin: Get/Upsert Slot Admin for a Doctor ---
app.get('/api/hospitals/slot-admin', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['HOSPITAL_ADMIN', 'ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required' });
  }
  const doctorId = Number((req.query as any)?.doctorId);
  if (!Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid doctorId' });
  }
  try {
    if (user.role === 'HOSPITAL_ADMIN') {
      // Verify the doctor is linked to the admin's hospital
      let hospital = await prisma.hospital.findFirst({ where: { adminId: user.userId } });
      if (!hospital) {
        const me = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } });
        if (me?.managedHospitalId) hospital = await prisma.hospital.findUnique({ where: { id: me.managedHospitalId } });
      }
      if (!hospital) return res.status(404).json({ message: 'No hospital found for this admin.' });
      const membership = await prisma.hospitalDoctor.findFirst({ where: { hospitalId: hospital.id, doctorId } });
      if (!membership) return res.status(403).json({ message: 'Doctor not linked to your hospital.' });
    }
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: doctorId }, select: { id: true } });
    if (!profile) return res.status(200).json({ slotAdmin: null });
    const admin = await prisma.user.findFirst({ where: { managedDoctorProfileId: profile.id, role: 'SLOT_ADMIN' }, select: { email: true } });
    return res.status(200).json({ slotAdmin: admin ? { email: admin.email } : null });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while fetching slot admin.' });
  }
});

app.post('/api/hospitals/slot-admin', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['HOSPITAL_ADMIN', 'ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required' });
  }
  const { doctorId, email, password } = (req.body || {}) as { doctorId?: number; email?: string; password?: string };
  if (!Number.isFinite(Number(doctorId))) return res.status(400).json({ message: 'Invalid doctorId' });
  if (!email || !password) return res.status(400).json({ message: 'Email and password are required.' });
  try {
    if (user.role === 'HOSPITAL_ADMIN') {
      let hospital = await prisma.hospital.findFirst({ where: { adminId: user.userId } });
      if (!hospital) {
        const me = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } });
        if (me?.managedHospitalId) hospital = await prisma.hospital.findUnique({ where: { id: me.managedHospitalId } });
      }
      if (!hospital) return res.status(404).json({ message: 'No hospital found for this admin.' });
      const membership = await prisma.hospitalDoctor.findFirst({ where: { hospitalId: hospital.id, doctorId: Number(doctorId) } });
      if (!membership) return res.status(403).json({ message: 'Doctor not linked to your hospital.' });
    }
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: Number(doctorId) }, select: { id: true } });
    if (!profile) return res.status(404).json({ message: 'Doctor profile not found' });
    const hashed = await bcrypt.hash(password, 10);
    const existing = await prisma.user.findFirst({ where: { managedDoctorProfileId: profile.id, role: 'SLOT_ADMIN' } });
    const byEmail = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (byEmail && byEmail.id !== existing?.id) {
      return res.status(409).json({ message: 'An account with this email already exists. Use a different email for the slot admin.' });
    }
    if (existing) {
      const updated = await prisma.user.update({ where: { id: existing.id }, data: { email, password: hashed, role: 'SLOT_ADMIN', canLogin: true }, select: { email: true } });
      return res.status(200).json({ slotAdmin: { email: updated.email } });
    }
    const created = await prisma.user.create({ data: { email, password: hashed, role: 'SLOT_ADMIN', managedDoctorProfileId: profile.id, canLogin: true }, select: { email: true } });
    return res.status(201).json({ slotAdmin: { email: created.email } });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while upserting slot admin.' });
  }
});

// --- Me: Hospital for current admin ---
app.get('/api/me/hospital', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['ADMIN', 'HOSPITAL_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required' });
  }
  try {
    let hospital = await prisma.hospital.findFirst({ where: { adminId: user.userId } });
    if (!hospital) {
      const me = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } });
      if (me?.managedHospitalId) {
        hospital = await prisma.hospital.findUnique({ where: { id: me.managedHospitalId } });
      }
    }
    if (!hospital) {
      return res.status(404).json({ message: 'No hospital found for this admin.' });
    }
    return res.status(200).json({
      id: hospital.id,
      name: hospital.name,
      address: hospital.address ?? undefined,
      city: hospital.city ?? undefined,
      state: hospital.state ?? undefined,
      phone: hospital.phone ?? undefined,
      subdomain: hospital.subdomain ?? undefined,
      status: hospital.status,
      verificationStatus: hospital.verificationStatus,
      verificationSubmitted: hospital.verificationSubmitted,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while fetching hospital.' });
  }
});

// Create a hospital and link to current admin
app.post('/api/hospitals', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['ADMIN', 'HOSPITAL_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required' });
  }
  const { name, address, city, state, phone } = (req.body || {}) as { name?: string; address?: string; city?: string; state?: string; phone?: string };
  if (!name || typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ message: 'Hospital name is required.' });
  }
  try {
    const created = await prisma.hospital.create({
      data: { name: name.trim(), address, city, state, phone, adminId: user.userId, status: 'PENDING', verificationSubmitted: false, verificationStatus: 'PENDING' },
      select: { id: true }
    });
    cachedHospitals = [];
    lastHospitalsFetch = 0;
    // Audit log for traceability
    await prisma.adminAuditLog.create({ data: { adminId: user.userId, action: 'CREATE_HOSPITAL', entityType: 'Hospital', entityId: created.id } });
    return res.status(201).json({ id: created.id });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while creating hospital.' });
  }
});

// --- Hospital Admin: Submit verification details ---
app.post('/api/hospital/verification', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['HOSPITAL_ADMIN', 'ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required' });
  }
  try {
    let hospital = await prisma.hospital.findFirst({ where: { adminId: user.userId } });
    if (!hospital) {
      const me = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true, email: true } });
      if (me?.managedHospitalId) {
        hospital = await prisma.hospital.findUnique({ where: { id: me.managedHospitalId } });
      }
    }
    const { registrationNumberGov, phone, address, city, state, name } = (req.body || {}) as { registrationNumberGov?: string; phone?: string; address?: string; city?: string; state?: string; name?: string };
    if (!hospital) {
      const derivedName = name || `Hospital of ${user.email.split('@')[0]}`;
      hospital = await prisma.hospital.create({
        data: {
          name: derivedName,
          address: address || '',
          city: city || '',
          state: state || '',
          phone: phone || '',
          adminId: user.userId,
          status: 'PENDING',
          verificationSubmitted: false,
          verificationStatus: 'PENDING',
          registrationNumberGov: null
        }
      });
    }
    const updated = await prisma.hospital.update({
      where: { id: hospital.id },
      data: {
        registrationNumberGov: registrationNumberGov ?? hospital.registrationNumberGov ?? null,
        phone: phone ?? hospital.phone,
        address: address ?? hospital.address,
        city: city ?? hospital.city,
        state: state ?? hospital.state,
        verificationSubmitted: true,
        verificationStatus: 'PENDING',
        status: 'PENDING'
      }
    });
    await prisma.adminAuditLog.create({
      data: { adminId: user.userId, action: 'HOSPITAL_VERIFICATION_SUBMIT', entityType: 'HOSPITAL', entityId: updated.id, details: registrationNumberGov || '' }
    }).catch(() => {});
    return res.status(200).json({ success: true, hospital: { id: updated.id } });
  } catch (error) {
    console.error('Hospital verification submit error:', error);
    return res.status(500).json({ message: 'Failed to submit hospital verification' });
  }
});
// --- Debug endpoint for hospital cache ---
app.get('/api/debug/hospitals', authMiddleware, adminMiddleware, async (req: Request, res: Response) => {
  try {
    console.log('🔍 Manual hospital cache debug triggered');
    
    // Force refresh hospital cache
    const hospitals = await getHospitalCandidates(prisma);
    
    res.status(200).json({
      message: 'Hospital cache debug complete',
      count: hospitals.length,
      hospitals: hospitals.map(h => ({
        id: h.id,
        name: h.name,
        hasProfile: !!h.profile
      }))
    });
  } catch (err: any) {
    console.error('Debug endpoint error:', err);
    res.status(500).json({ 
      message: 'Debug failed', 
      error: err && err.message ? String(err.message) : String(err) 
    });
  }
});

// --- Subdomain utilities and endpoints ---
const RESERVED_SUBDOMAINS = new Set(['www','api','admin','doctor','doctors','hospital','hospitals']);
function normalizeSubdomain(s: string): string {
  return String(s || '').toLowerCase().trim();
}
function isValidSubdomain(s: string): boolean {
  const v = normalizeSubdomain(s);
  if (!v) return false;
  if (RESERVED_SUBDOMAINS.has(v)) return false;
  if (v.length < 2 || v.length > 63) return false;
  // Support both subdomains and custom domains
  if (!/^[a-z0-9.-]+$/.test(v)) return false;
  if (v.startsWith('.') || v.endsWith('.')) return false;
  if (v.startsWith('-') || v.endsWith('-')) return false;
  return true;
}

// Check availability
app.get('/api/hospitals/subdomain-available/:name', async (req: Request, res: Response) => {
  const raw = String(req.params.name || '').toLowerCase();
  if (!isValidSubdomain(raw)) {
    return res.status(400).json({ available: false, message: 'Invalid subdomain format' });
  }
  const existing = await prisma.hospital.findFirst({ where: { subdomain: raw }, select: { id: true } });
  return res.status(200).json({ available: !existing });
});

// Resolve hospital by subdomain
app.get('/api/hospitals/subdomain/:name', async (req: Request, res: Response) => {
  const raw = String(req.params.name || '').toLowerCase();
  const item = await prisma.hospital.findFirst({ where: { subdomain: raw }, select: { id: true, name: true, subdomain: true } });
  if (!item) return res.status(404).json({ message: 'Hospital not found' });
  return res.status(200).json(item);
});

// Set/update hospital subdomain
app.patch('/api/hospitals/:hospitalId/subdomain', authMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) return res.status(400).json({ message: 'Invalid hospitalId' });
  const desired = normalizeSubdomain((req.body || {}).subdomain);

  try {
    const user = req.user!;
    // Authorization: admin or owning hospital admin / managedHospitalId
    let authorized = user.role === 'ADMIN';
    if (!authorized && user.role === 'HOSPITAL_ADMIN') {
      const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true } });
      if (hospital?.adminId === user.userId) authorized = true;
      if (!authorized) {
        const me = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } });
        if (me?.managedHospitalId === hospitalId) authorized = true;
      }
    }
    if (!authorized) return res.status(403).json({ message: 'Forbidden' });

    if (desired && !isValidSubdomain(desired)) {
      return res.status(400).json({ message: 'Invalid subdomain. Use a-z, 0-9, - only.' });
    }
    if (desired) {
      const existing = await prisma.hospital.findFirst({ where: { subdomain: desired, NOT: { id: hospitalId } }, select: { id: true } });
      if (existing) return res.status(409).json({ message: 'Subdomain already taken' });
    }
    const updated = await prisma.hospital.update({ where: { id: hospitalId }, data: { subdomain: desired || null }, select: { id: true, subdomain: true } });
    cachedHospitals = [];
    lastHospitalsFetch = 0;
    await prisma.adminAuditLog.create({ data: { adminId: user.userId, action: 'SET_HOSPITAL_SUBDOMAIN', entityType: 'Hospital', entityId: hospitalId, details: desired || '' } }).catch(() => {});
    return res.status(200).json(updated);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ message: 'Failed to set subdomain' });
  }
});

// --- Hospital Endpoints (Public) ---
app.get('/api/hospitals', async (req: Request, res: Response) => {
  try {
    const page = clampPage(req.query.page);
    const limitParam = String(req.query.limit ?? '100');
    const allHospitals = await getHospitalCandidates(prisma);
    const limit = limitParam.toLowerCase() === 'all' ? allHospitals.length : clampPageSize(limitParam, 100, 500);
    const skip = (page - 1) * limit;
    const city = String(req.query.city ?? '').trim().toLowerCase();
    const state = String(req.query.state ?? '').trim().toLowerCase();
    const q = String(req.query.q ?? '').trim().toLowerCase();
    let filtered = allHospitals;
    if (city) {
      filtered = filtered.filter((h: any) => String(h.city || '').toLowerCase().includes(city));
    }
    if (state) {
      filtered = filtered.filter((h: any) => String(h.state || '').toLowerCase().includes(state));
    }
    if (q) {
      filtered = filtered.filter((h: any) => {
        const name = String(h.name || '').toLowerCase();
        const c = String(h.city || '').toLowerCase();
        const s = String(h.state || '').toLowerCase();
        return name.includes(q) || c.includes(q) || s.includes(q);
      });
    }
    // Apply pagination to filtered cached data
    const paginatedHospitals = filtered.slice(skip, skip + limit);
    
    console.log(`🏥 API: Returning ${paginatedHospitals.length} hospitals (Total: ${allHospitals.length})`);
    
    res.status(200).json({
      success: true,
      data: paginatedHospitals,
      count: filtered.length
    });
  } catch (err: any) {
    const isDbUnavailable =
      (typeof err?.code === 'string' && err.code === 'P1001') ||
      err?.name === 'PrismaClientInitializationError' ||
      err?.name === 'PrismaClientRustPanicError' ||
      err?.name === 'RustPanic';

    if (!isDbUnavailable) {
      console.error('❌ Hospital fetch error:', err);
    }
    
    res.status(isDbUnavailable ? 503 : 500).json({ 
      success: false, 
      message: isDbUnavailable ? 'Database unavailable' : 'An error occurred while fetching hospitals.' 
    });
  }
});

// Resolve hospital by slug (slugified name)
function slugifyHospitalName(input: string): string {
  const s = (input || '').toLowerCase().trim();
  // Handle spaces and special characters properly
  return s.replace(/[^\w\s-]/g, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '');
}

app.get('/api/hospitals/slug/:slug/profile', async (req: Request, res: Response) => {
  const slug = String(req.params.slug || '').toLowerCase();
  try {
    // Optimization: Use cached hospitals if available
    let match = null;
    
    // 1. Try to treat slug as ID first
    const id = parseInt(slug);
    if (!isNaN(id)) {
      match = await prisma.hospital.findUnique({
        where: { id },
        select: { id: true, name: true, profile: true }
      });
    }

    // 2. If not found by ID, try to match by slug in cached hospitals
    if (!match) {
      const allHospitals = await getHospitalCandidates(prisma);
      match = allHospitals.find((h: any) => slugifyHospitalName(h.name) === slug || String(h.subdomain || '').toLowerCase() === slug);
    }

    // 3. If still not found, try a direct DB search (fallback)
    if (!match) {
      const items = await prisma.hospital.findMany({ select: { id: true, name: true, profile: true, subdomain: true } });
      match = items.find((h: any) => slugifyHospitalName(h.name) === slug || String(h.subdomain || '').toLowerCase() === slug);
    }

    if (!match) return res.status(404).json({ message: 'Hospital not found' });
    return res.status(200).json({ hospitalId: match.id, name: match.name, profile: match.profile ?? null });
  } catch (err: any) {
    const isDbUnavailable =
      (typeof err?.code === 'string' && err.code === 'P1001') ||
      err?.name === 'PrismaClientInitializationError' ||
      err?.name === 'PrismaClientRustPanicError' ||
      err?.name === 'RustPanic';

    if (!isDbUnavailable) {
      console.error('❌ Hospital slug resolution error:', err);
    }
    return res.status(isDbUnavailable ? 503 : 500).json({ 
      message: isDbUnavailable ? 'Database unavailable' : 'An error occurred while resolving hospital by slug.' 
    });
  }
});

app.get('/api/hospitals/slug/:slug', async (req: Request, res: Response) => {
  const slug = String(req.params.slug || '').toLowerCase();
  try {
    // Optimization: Similar logic for full details
    let match = null;
    const id = parseInt(slug);
    
    if (!isNaN(id)) {
      match = await prisma.hospital.findUnique({
        where: { id },
        select: { id: true, name: true, profile: true }
      });
    }

    if (!match) {
      const allHospitals = await getHospitalCandidates(prisma);
      match = allHospitals.find((h: any) => slugifyHospitalName(h.name) === slug || String(h.subdomain || '').toLowerCase() === slug);
    }

    if (!match) {
      const items = await prisma.hospital.findMany({ select: { id: true, name: true, profile: true, subdomain: true } });
      match = items.find((h: any) => slugifyHospitalName(h.name) === slug || String(h.subdomain || '').toLowerCase() === slug);
    }

    if (!match) return res.status(404).json({ message: 'Hospital not found' });
    
    const hospitalId = match.id;
    const hospital = { id: hospitalId, name: match.name, profile: match.profile } as { id: number; name: string; profile: any | null };
    
    // Fetch departments and doctors in parallel
    const [departmentsResult, links] = await Promise.all([
      prisma.department.findMany({ where: { hospitalId }, select: { id: true, name: true } }),
      prisma.hospitalDoctor.findMany({
        where: { hospitalId },
        select: {
          departmentId: true,
          doctor: {
            select: {
              id: true,
              email: true,
              doctorProfile: true,
            }
          },
          department: { select: { id: true, name: true } },
        },
      })
    ]);

    const departments = Array.isArray((hospital.profile as any)?.departments)
      ? (hospital.profile as any).departments
      : departmentsResult;

    // Skip the expensive auto-healing logic if we already have links
    // This logic seems to be for one-time setup or data correction
    // and shouldn't run on every page load if possible.
    
    const doctors = links.map((l: any) => ({ doctor: l.doctor, department: l.department || null }));
    return res.status(200).json({ 
      id: hospital.id, 
      name: hospital.name, 
      profile: hospital.profile, // Include profile in full details
      departments, 
      doctors 
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while resolving hospital by slug.' });
  }
});

// --- Public hospital details ---
app.get('/api/hospitals/:hospitalId/details', async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  try {
    let hospital: any = null;
    try {
      hospital = await prisma.hospital.findUnique({
        where: { id: hospitalId },
        select: {
          id: true,
          name: true,
          address: true,
          city: true,
          state: true,
          phone: true,
          subdomain: true,
          profile: true,
          doctors: {
            select: {
              doctor: {
                select: {
                  id: true,
                  email: true,
                  role: true,
                  doctorProfile: {
                    select: {
                      slug: true,
                      specialization: true,
                      clinicName: true,
                      city: true,
                      slotPeriodMinutes: true,
                    }
                  }
                }
              }
            }
          }
        }
      });
    } catch (e: any) {
      if (e && e.code === 'P2022') {
        hospital = await prisma.hospital.findUnique({
          where: { id: hospitalId },
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            phone: true,
            subdomain: true,
            profile: true,
          }
        });
      } else {
        throw e;
      }
    }
    if (!hospital) {
      return res.status(404).json({ message: 'Hospital not found' });
    }
    res.status(200).json(hospital);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching hospital details.' });
  }
});

// --- Public hospital full details expected by microsite consumers ---
app.get('/api/hospitals/:hospitalId', async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  try {
    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { id: true, name: true, profile: true, subdomain: true },
    });
    if (!hospital) return res.status(404).json({ message: 'Hospital not found' });
    const departments = Array.isArray((hospital.profile as any)?.departments)
      ? (hospital.profile as any).departments
      : [];
    let links: Array<{ departmentId: number | null; doctor: { id: number; email: string; doctorProfile: any | null }; department: { id: number; name: string } | null }> = await prisma.hospitalDoctor.findMany({
      where: { hospitalId },
      select: {
        departmentId: true,
        doctor: {
          select: {
            id: true,
            email: true,
            doctorProfile: true,
          }
        },
        department: { select: { id: true, name: true } },
      },
    });

    // Auto-heal missing department links from profile.doctors when exactly one department is assigned
    try {
      const profile: any = hospital.profile || {};
      const profileDoctors: any[] = Array.isArray(profile.doctors) ? profile.doctors : [];
      const deptByDoctorId = new Map<number, string>();
      const doctorIdsInProfile: number[] = [];
      for (const d of profileDoctors) {
        const did = Number(d?.doctorId);
        const deptName = Array.isArray(d?.departments) && d.departments[0] ? String(d.departments[0]).trim() : '';
        if (Number.isFinite(did)) doctorIdsInProfile.push(did);
        if (Number.isFinite(did) && deptName) deptByDoctorId.set(did, deptName);
      }
      {
        const existingIds = new Set<number>(links.map((l) => l.doctor.id));
        const missing = doctorIdsInProfile.filter((id) => !existingIds.has(id));
        for (const did of missing) {
          try {
            await prisma.hospitalDoctor.create({ data: { hospitalId, doctorId: did } });
          } catch (_) {}
        }
        if (missing.length > 0) {
          links = await prisma.hospitalDoctor.findMany({
            where: { hospitalId },
            select: {
              departmentId: true,
              doctor: { select: { id: true, email: true, doctorProfile: true } },
              department: { select: { id: true, name: true } },
            }
          });
        }
      }
      const toFix = links.filter((l) => !l.departmentId && deptByDoctorId.has(l.doctor.id));
      for (const l of toFix) {
        const name = deptByDoctorId.get(l.doctor.id)!;
        let dep = await prisma.department.findFirst({ where: { hospitalId, name } });
        if (!dep) dep = await prisma.department.create({ data: { hospitalId, name } });
        await prisma.hospitalDoctor.update({ where: { hospitalId_doctorId: { hospitalId, doctorId: l.doctor.id } }, data: { departmentId: dep.id } });
      }
      if (toFix.length > 0) {
        links = await prisma.hospitalDoctor.findMany({
          where: { hospitalId },
          select: {
            departmentId: true,
            doctor: { select: { id: true, email: true, doctorProfile: true } },
            department: { select: { id: true, name: true } },
          }
        });
      }
    } catch {}
    const doctors = links.map((l) => ({ doctor: l.doctor, department: l.department || null }));
    return res.status(200).json({ 
      id: hospital.id, 
      name: hospital.name, 
      profile: hospital.profile, 
      subdomain: hospital.subdomain,
      departments, 
      doctors 
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while fetching hospital details.' });
  }
});

// ============================================================================
// 🏥 GET HOSPITAL DOCTORS - Public endpoint for hospital profile page
// ============================================================================
// Route: GET /api/hospitals/:hospitalId/doctors
// Purpose: Return all doctors linked to a hospital with their profiles
// Security: Public (no auth required)
app.get('/api/hospitals/:hospitalId/doctors', async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  
  try {
    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { id: true, name: true, status: true }
    });
    
    if (!hospital) {
      return res.status(404).json({ message: 'Hospital not found' });
    }
    
    // Fetch all doctors linked to this hospital
    const doctorLinks = await prisma.hospitalDoctor.findMany({
      where: { hospitalId },
      include: {
        doctor: {
          select: {
            id: true,
            email: true,
            status: true,
            doctorProfile: {
              select: {
                slug: true,
                specialization: true,
                qualifications: true,
                experience: true,
                clinicName: true,
                consultationFee: true,
                profileImage: true,
                city: true,
                state: true,
                phone: true
              }
            }
          }
        },
        department: {
          select: {
            id: true,
            name: true,
            description: true
          }
        }
      },
      orderBy: {
        createdAt: 'desc'
      }
    });
    
    // Filter out suspended/inactive doctors
    const activeDoctors = doctorLinks.filter((link: any) => 
      link.doctor.status === 'ACTIVE' && hospital.status === 'ACTIVE'
    );
    
    return res.status(200).json({
      success: true,
      hospital: {
        id: hospital.id,
        name: hospital.name
      },
      doctors: activeDoctors,
      count: activeDoctors.length
    });
  } catch (error) {
    console.error('Error fetching hospital doctors:', error);
    return res.status(500).json({ message: 'An error occurred while fetching hospital doctors.' });
  }
});

// --- Hospital Admin: Create and link a real doctor account (bookable) ---
app.post('/api/hospitals/:hospitalId/doctors', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['ADMIN', 'HOSPITAL_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required.' });
  }
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  const { name, primarySpecialty, subSpecialty, departmentId: reqDepartmentId, departmentName } = (req.body || {}) as { name?: string; primarySpecialty?: string; subSpecialty?: string; departmentId?: number; departmentName?: string };
  try {
    const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true, address: true, phone: true, profile: true, name: true } });
    if (!hospital) return res.status(404).json({ message: 'Hospital not found' });
    if (user.role !== 'ADMIN' && hospital.adminId !== user.userId) {
      return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
    }
    let resolvedDepartmentId: number | null = null;
    if (typeof reqDepartmentId === 'number' && Number.isFinite(reqDepartmentId)) {
      const dep = await prisma.department.findUnique({ where: { id: Number(reqDepartmentId) } });
      if (!dep || dep.hospitalId !== hospitalId) {
        return res.status(400).json({ message: 'Invalid departmentId for this hospital.' });
      }
      resolvedDepartmentId = dep.id;
    } else if (typeof departmentName === 'string' && departmentName.trim().length > 0) {
      const depName = departmentName.trim();
      let dep = await prisma.department.findFirst({ where: { hospitalId, name: depName } });
      if (!dep) {
        dep = await prisma.department.create({ data: { hospitalId, name: depName } });
      }
      resolvedDepartmentId = dep.id;
    }
    const base = (name || 'doctor').toString().trim().toLowerCase().replace(/\s+/g, '.').replace(/[^a-z0-9.]/g, '');
    const hospitalSlug = (hospital.name || 'hospital').toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9]/g, '').slice(0, 15);
    const rnd = Math.floor(1000 + Math.random() * 9000);
    const email = `dr.${base || 'doctor'}@${hospitalSlug}.${rnd}`;
    const password = Math.random().toString(36).slice(2, 10);
    const hashed = await bcrypt.hash(password, 10);
    const createdUser = await prisma.user.create({ data: { email, password: hashed, role: 'DOCTOR', canLogin: false } });
    const profile = await prisma.doctorProfile.create({
      data: {
        userId: createdUser.id,
        specialization: primarySpecialty || 'General',
        qualifications: subSpecialty || null,
        clinicName: name || null,
        clinicAddress: hospital.address || 'Not provided',
        city: hospital.city || null,
        state: hospital.state || null,
        phone: hospital.phone || 'N/A',
        consultationFee: 500,
        slotPeriodMinutes: 15,
      },
    });
    await prisma.hospitalDoctor.create({ data: { hospitalId, doctorId: createdUser.id, departmentId: resolvedDepartmentId } });

    // Ensure hospital.profile.departments includes this department name for microsite rendering
    try {
      if (resolvedDepartmentId) {
        const dep = await prisma.department.findUnique({ where: { id: resolvedDepartmentId } });
        const depName = dep?.name?.trim();
        if (depName) {
          const currentProfile: any = hospital.profile || {};
          const list: any[] = Array.isArray(currentProfile?.departments) ? currentProfile.departments : [];
          const exists = list.some((d: any) => String(d?.name || '').trim().toLowerCase() === depName.toLowerCase());
          if (!exists) {
            const updated = { ...(currentProfile || {}) };
            updated.departments = [...list, { name: depName }];
            await prisma.hospital.update({ where: { id: hospitalId }, data: { profile: updated } });
          }
        }
      }
    } catch (_) {}

    return res.status(201).json({ doctor: { id: createdUser.id, email: createdUser.email, name: name || null, profileId: profile.id }, departmentId: resolvedDepartmentId });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while creating and linking doctor.' });
  }
});

// --- Hospital Admin: Update a linked doctor's department ---
app.patch('/api/hospitals/:hospitalId/doctors/:doctorId/department', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['ADMIN', 'HOSPITAL_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required.' });
  }
  const hospitalId = Number(req.params.hospitalId);
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(hospitalId) || !Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid hospitalId or doctorId' });
  }
  const { departmentId: reqDepartmentId, departmentName } = (req.body || {}) as { departmentId?: number; departmentName?: string };
  try {
    const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true, profile: true } });
    if (!hospital) return res.status(404).json({ message: 'Hospital not found' });
    if (user.role !== 'ADMIN' && hospital.adminId !== user.userId) {
      return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
    }
    const membership = await prisma.hospitalDoctor.findUnique({ where: { hospitalId_doctorId: { hospitalId, doctorId } } });
    if (!membership) return res.status(404).json({ message: 'Doctor not linked to this hospital' });

    let resolvedDepartmentId: number | null = null;
    if (typeof reqDepartmentId === 'number' && Number.isFinite(reqDepartmentId)) {
      const dep = await prisma.department.findUnique({ where: { id: Number(reqDepartmentId) } });
      if (!dep || dep.hospitalId !== hospitalId) {
        return res.status(400).json({ message: 'Invalid departmentId for this hospital.' });
      }
      resolvedDepartmentId = dep.id;
    } else if (typeof departmentName === 'string' && departmentName.trim().length > 0) {
      const depName = departmentName.trim();
      let dep = await prisma.department.findFirst({ where: { hospitalId, name: depName } });
      if (!dep) {
        dep = await prisma.department.create({ data: { hospitalId, name: depName } });
      }
      resolvedDepartmentId = dep.id;
    } else {
      return res.status(400).json({ message: 'Provide departmentId or departmentName.' });
    }

    const updated = await prisma.hospitalDoctor.update({
      where: { hospitalId_doctorId: { hospitalId, doctorId } },
      data: { departmentId: resolvedDepartmentId },
      include: { department: { select: { id: true, name: true } } }
    });

    // Ensure hospital profile contains department name so microsite shows the card
    try {
      if (resolvedDepartmentId) {
        const dep = await prisma.department.findUnique({ where: { id: resolvedDepartmentId } });
        const depName = dep?.name?.trim();
        if (depName) {
          const currentProfile: any = hospital.profile || {};
          const list: any[] = Array.isArray(currentProfile?.departments) ? currentProfile.departments : [];
          const exists = list.some((d: any) => String(d?.name || '').trim().toLowerCase() === depName.toLowerCase());
          if (!exists) {
            const updatedProfile = { ...(currentProfile || {}) };
            updatedProfile.departments = [...list, { name: depName }];
            await prisma.hospital.update({ where: { id: hospitalId }, data: { profile: updatedProfile } });
          }
        }
      }
    } catch (_) {}
    return res.status(200).json({ ok: true, membership: updated });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'Failed to update doctor department' });
  }
});

// --- Hospital Admin: Link existing doctor by doctorCode ---
app.post('/api/hospitals/:hospitalId/link-doctor', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['ADMIN', 'HOSPITAL_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required.' });
  }
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  const { doctorCode, departmentId: reqDepartmentId, departmentName } = (req.body || {}) as { doctorCode?: string; departmentId?: number; departmentName?: string };
  
  if (!doctorCode || typeof doctorCode !== 'string' || doctorCode.trim().length === 0) {
    return res.status(400).json({ message: 'doctorCode is required' });
  }

  try {
    const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true, name: true } });
    if (!hospital) return res.status(404).json({ message: 'Hospital not found' });
    if (user.role !== 'ADMIN' && hospital.adminId !== user.userId) {
      return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
    }

    // Find doctor by doctorCode
    const doctor = await prisma.user.findFirst({
      where: {
        doctorCode: doctorCode.trim(),
        role: 'DOCTOR'
      },
      include: {
        doctorProfile: {
          select: {
            id: true,
            clinicName: true,
            specialization: true,
            verificationStatus: true
          }
        }
      }
    });

    if (!doctor) {
      return res.status(404).json({ message: 'Doctor not found with this code. Please check the doctor code and try again.' });
    }

    // Check if doctor is approved
    if (doctor.doctorProfile?.verificationStatus !== 'APPROVED') {
      return res.status(400).json({ message: 'This doctor is not yet approved. Only approved doctors can be linked to hospitals.' });
    }

    // Check if already linked
    const existing = await prisma.hospitalDoctor.findUnique({
      where: { hospitalId_doctorId: { hospitalId, doctorId: doctor.id } }
    });

    if (existing) {
      return res.status(400).json({ message: 'This doctor is already linked to your hospital.' });
    }

    // Resolve department
    let resolvedDepartmentId: number | null = null;
    if (typeof reqDepartmentId === 'number' && Number.isFinite(reqDepartmentId)) {
      const dep = await prisma.department.findUnique({ where: { id: Number(reqDepartmentId) } });
      if (!dep || dep.hospitalId !== hospitalId) {
        return res.status(400).json({ message: 'Invalid departmentId for this hospital.' });
      }
      resolvedDepartmentId = dep.id;
    } else if (typeof departmentName === 'string' && departmentName.trim().length > 0) {
      const depName = departmentName.trim();
      let dep = await prisma.department.findFirst({ where: { hospitalId, name: depName } });
      if (!dep) {
        dep = await prisma.department.create({ data: { hospitalId, name: depName } });
      }
      resolvedDepartmentId = dep.id;
    }

    // Create the link
    const link = await prisma.hospitalDoctor.create({
      data: {
        hospitalId,
        doctorId: doctor.id,
        departmentId: resolvedDepartmentId
      },
      include: {
        doctor: {
          select: {
            id: true,
            email: true,
            doctorCode: true,
            doctorProfile: {
              select: {
                id: true,
                clinicName: true,
                specialization: true
              }
            }
          }
        },
        department: {
          select: {
            id: true,
            name: true
          }
        }
      }
    });

    // Ensure hospital.profile.departments includes this department name
    try {
      if (resolvedDepartmentId) {
        const dep = await prisma.department.findUnique({ where: { id: resolvedDepartmentId } });
        const depName = dep?.name?.trim();
        if (depName) {
          const currentProfile: any = hospital.profile || {};
          const list: any[] = Array.isArray(currentProfile?.departments) ? currentProfile.departments : [];
          const exists = list.some((d: any) => String(d?.name || '').trim().toLowerCase() === depName.toLowerCase());
          if (!exists) {
            const updatedProfile = { ...(currentProfile || {}) };
            updatedProfile.departments = [...list, { name: depName }];
            await prisma.hospital.update({ where: { id: hospitalId }, data: { profile: updatedProfile } });
          }
        }
      }
    } catch (_) {}

    return res.status(201).json({
      message: 'Doctor linked successfully',
      link: {
        id: link.id,
        doctor: link.doctor,
        department: link.department
      }
    });
  } catch (error) {
    console.error('Error linking doctor:', error);
    return res.status(500).json({ message: 'An error occurred while linking doctor.' });
  }
});

// ============================================================================
// 🔗 UNLINK DOCTOR FROM HOSPITAL - Hospital Admin only
// ============================================================================
// Route: DELETE /api/hospitals/:hospitalId/doctors/:doctorId
// Purpose: Remove doctor link from hospital
// Security: Hospital Admin or Admin only
app.delete('/api/hospitals/:hospitalId/doctors/:doctorId', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['ADMIN', 'HOSPITAL_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required.' });
  }
  
  const hospitalId = Number(req.params.hospitalId);
  const doctorId = Number(req.params.doctorId);
  
  if (!Number.isFinite(hospitalId) || !Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid hospitalId or doctorId' });
  }
  
  try {
    const hospital = await prisma.hospital.findUnique({ 
      where: { id: hospitalId }, 
      select: { adminId: true, name: true } 
    });
    
    if (!hospital) {
      return res.status(404).json({ message: 'Hospital not found' });
    }
    
    if (user.role !== 'ADMIN' && hospital.adminId !== user.userId) {
      return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
    }
    
    // Check if link exists
    const link = await prisma.hospitalDoctor.findUnique({
      where: { hospitalId_doctorId: { hospitalId, doctorId } },
      include: {
        doctor: {
          select: {
            doctorProfile: {
              select: { clinicName: true, specialization: true }
            }
          }
        }
      }
    });
    
    if (!link) {
      return res.status(404).json({ message: 'Doctor is not linked to this hospital.' });
    }
    
    // Delete the link
    await prisma.hospitalDoctor.delete({
      where: { hospitalId_doctorId: { hospitalId, doctorId } }
    });
    
    return res.status(200).json({
      success: true,
      message: `Doctor ${link.doctor.doctorProfile?.clinicName || 'Unknown'} has been unlinked from ${hospital.name}`,
      doctorId,
      hospitalId
    });
  } catch (error) {
    console.error('Error unlinking doctor:', error);
    return res.status(500).json({ message: 'An error occurred while unlinking doctor.' });
  }
});

// ============================================================================
// 📝 UPDATE DOCTOR DEPARTMENT - Hospital Admin only
// ============================================================================
// Route: PATCH /api/hospitals/:hospitalId/doctors/:doctorId/department
// Purpose: Update department assignment for a linked doctor
// Security: Hospital Admin or Admin only
app.patch('/api/hospitals/:hospitalId/doctors/:doctorId/department', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (!['ADMIN', 'HOSPITAL_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital admin access required.' });
  }
  
  const hospitalId = Number(req.params.hospitalId);
  const doctorId = Number(req.params.doctorId);
  const { departmentId, departmentName } = req.body;
  
  if (!Number.isFinite(hospitalId) || !Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid hospitalId or doctorId' });
  }
  
  try {
    const hospital = await prisma.hospital.findUnique({ 
      where: { id: hospitalId }, 
      select: { adminId: true } 
    });
    
    if (!hospital) {
      return res.status(404).json({ message: 'Hospital not found' });
    }
    
    if (user.role !== 'ADMIN' && hospital.adminId !== user.userId) {
      return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
    }
    
    // Check if link exists
    const link = await prisma.hospitalDoctor.findUnique({
      where: { hospitalId_doctorId: { hospitalId, doctorId } }
    });
    
    if (!link) {
      return res.status(404).json({ message: 'Doctor is not linked to this hospital.' });
    }
    
    // Resolve department
    let resolvedDepartmentId: number | null = null;
    
    if (departmentId === null) {
      // Remove department assignment
      resolvedDepartmentId = null;
    } else if (typeof departmentId === 'number' && Number.isFinite(departmentId)) {
      const dep = await prisma.department.findUnique({ where: { id: departmentId } });
      if (!dep || dep.hospitalId !== hospitalId) {
        return res.status(400).json({ message: 'Invalid departmentId for this hospital.' });
      }
      resolvedDepartmentId = dep.id;
    } else if (typeof departmentName === 'string' && departmentName.trim().length > 0) {
      const depName = departmentName.trim();
      let dep = await prisma.department.findFirst({ where: { hospitalId, name: depName } });
      if (!dep) {
        dep = await prisma.department.create({ data: { hospitalId, name: depName } });
      }
      resolvedDepartmentId = dep.id;
    }
    
    // Update the link
    const updatedLink = await prisma.hospitalDoctor.update({
      where: { hospitalId_doctorId: { hospitalId, doctorId } },
      data: { departmentId: resolvedDepartmentId },
      include: {
        department: { select: { id: true, name: true } }
      }
    });
    
    return res.status(200).json({
      success: true,
      message: 'Department assignment updated successfully',
      link: updatedLink
    });
  } catch (error) {
    console.error('Error updating department:', error);
    return res.status(500).json({ message: 'An error occurred while updating department.' });
  }
});

// --- Get hospital departments ---
app.get('/api/hospitals/:hospitalId/departments', authMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  try {
    const departments = await prisma.department.findMany({
      where: { hospitalId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' }
    });
    return res.status(200).json(departments);
  } catch (error) {
    console.error('Error fetching departments:', error);
    return res.status(500).json({ message: 'Failed to fetch departments' });
  }
});

// --- Hospital ↔ Doctor: Get slot period (Protected, Hospital Admin / Slot Admin / Admin) ---
app.get('/api/hospitals/:hospitalId/doctors/:doctorId/slot-period', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const hospitalId = Number(req.params.hospitalId);
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(hospitalId) || !Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid hospitalId or doctorId' });
  }
  if (!['ADMIN', 'HOSPITAL_ADMIN', 'SLOT_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital or slot admin required.' });
  }
  try {
    // Ensure doctor belongs to hospital
    const membership = await prisma.hospitalDoctor.findUnique({
      where: { hospitalId_doctorId: { hospitalId, doctorId } },
      select: { id: true },
    });
    if (!membership) {
      return res.status(404).json({ message: 'Doctor not linked to this hospital' });
    }
    // Authorization: if not ADMIN, ensure user manages this hospital
    if (user.role !== 'ADMIN') {
      const [hospital, userRecord] = await Promise.all([
        prisma.hospital.findUnique({
          where: { id: hospitalId },
          select: { adminId: true, slotAdmins: { select: { id: true } } },
        }),
        prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } }),
      ]);
      const isManager = !!hospital && (hospital.adminId === user.userId || (hospital.slotAdmins || []).some((sa: { id: number }) => sa.id === user.userId));
      const hasManagedRelation = userRecord?.managedHospitalId === hospitalId;
      if (!isManager && !hasManagedRelation) {
        return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
      }
    }
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: doctorId }, select: { slotPeriodMinutes: true } });
    if (!profile) {
      return res.status(404).json({ message: 'Doctor profile not found' });
    }
    return res.status(200).json({ slotPeriodMinutes: profile.slotPeriodMinutes ?? 15 });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while fetching slot period.' });
  }
});

// --- Hospital ↔ Doctor: Update slot period (Protected, Hospital Admin / Slot Admin / Admin) ---
app.patch('/api/hospitals/:hospitalId/doctors/:doctorId/slot-period', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const hospitalId = Number(req.params.hospitalId);
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(hospitalId) || !Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid hospitalId or doctorId' });
  }
  if (!['ADMIN', 'HOSPITAL_ADMIN', 'SLOT_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Hospital or slot admin required.' });
  }
  const { minutes } = req.body as { minutes?: number };
  const value = Math.floor(Number(minutes));
  if (!Number.isFinite(value) || value < 1) {
    return res.status(400).json({ message: 'Invalid minutes. Must be at least 1.' });
  }
  try {
    // Ensure doctor belongs to hospital
    const membership = await prisma.hospitalDoctor.findUnique({ where: { hospitalId_doctorId: { hospitalId, doctorId } }, select: { id: true } });
    if (!membership) {
      return res.status(404).json({ message: 'Doctor not linked to this hospital' });
    }
    // Authorization: if not ADMIN, ensure user manages this hospital
    if (user.role !== 'ADMIN') {
      const [hospital, userRecord] = await Promise.all([
        prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true, slotAdmins: { select: { id: true } } } }),
        prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } }),
      ]);
      const isManager = !!hospital && (hospital.adminId === user.userId || (hospital.slotAdmins || []).some((sa: { id: number }) => sa.id === user.userId));
      const hasManagedRelation = userRecord?.managedHospitalId === hospitalId;
      if (!isManager && !hasManagedRelation) {
        return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
      }
    }
    const profile = await prisma.doctorProfile.findUnique({ where: { userId: doctorId }, select: { id: true, slotPeriodMinutes: true } });
    if (!profile) {
      return res.status(404).json({ message: 'Doctor profile not found' });
    }
    await prisma.doctorProfile.update({ 
      where: { userId: doctorId }, 
      data: { 
        previousSlotPeriodMinutes: profile.slotPeriodMinutes,
        slotPeriodMinutes: value,
        slotPeriodUpdatedAt: new Date()
      } 
    });
    await broadcastScheduleUpdated(doctorId);
    return res.status(200).json({ message: 'Slot period updated', slotPeriodMinutes: value });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while updating slot period.' });
  }
});

// --- Hospital ↔ Doctor working hours: same single schedule table ---
async function hospitalDoctorScheduleAuth(req: Request, res: Response) {
  const user = req.user!; const hospitalId = Number(req.params.hospitalId); const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(hospitalId) || !Number.isFinite(doctorId)) { res.status(400).json({ message: 'Invalid hospitalId or doctorId' }); return null; }
  if (!['ADMIN', 'HOSPITAL_ADMIN', 'SLOT_ADMIN'].includes(user.role)) { res.status(403).json({ message: 'Forbidden' }); return null; }
  const membership = await prisma.hospitalDoctor.findUnique({ where: { hospitalId_doctorId: { hospitalId, doctorId } }, select: { id: true } });
  if (!membership) { res.status(404).json({ message: 'Doctor not linked to this hospital' }); return null; }
  if (user.role !== 'ADMIN') {
    const [hospital, userRecord] = await Promise.all([
      prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true, slotAdmins: { select: { id: true } } } }),
      prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } }),
    ]);
    const ok = !!hospital && (hospital.adminId === user.userId || (hospital.slotAdmins || []).some((sa: any) => sa.id === user.userId) || userRecord?.managedHospitalId === hospitalId);
    if (!ok) { res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' }); return null; }
  }
  return { hospitalId, doctorId };
}
app.get('/api/hospitals/:hospitalId/doctors/:doctorId/working-hours', authMiddleware, async (req: Request, res: Response) => {
  try { const ctx = await hospitalDoctorScheduleAuth(req, res); if (!ctx) return;
    const schedule = await getDoctorSchedule(ctx.doctorId);
    if (!schedule) return res.status(404).json({ message: 'Doctor not found' });
    res.setHeader('Cache-Control', 'no-store'); return res.status(200).json(schedule.workingHours);
  } catch (e) { console.error(e); return res.status(500).json({ message: 'Failed to load working hours' }); }
});
app.put('/api/hospitals/:hospitalId/doctors/:doctorId/working-hours', authMiddleware, async (req: Request, res: Response) => {
  try { const ctx = await hospitalDoctorScheduleAuth(req, res); if (!ctx) return;
    const { error, hours } = await saveDoctorWorkingHours(ctx.doctorId, req.body);
    if (error) return res.status(error.includes('not found') ? 404 : 400).json({ message: error });
    return res.status(200).json(hours);
  } catch (e) { console.error(e); return res.status(500).json({ message: 'Failed to save working hours' }); }
});

// --- Hospital ↔ Doctor: Update appointment (status/date/time and optional reassignment) ---
app.patch('/api/hospitals/:hospitalId/doctors/:doctorId/appointments/:appointmentId', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const hospitalId = Number(req.params.hospitalId);
  const targetDoctorId = Number(req.params.doctorId);
  const appointmentId = Number(req.params.appointmentId);
  if (!Number.isFinite(hospitalId) || !Number.isFinite(targetDoctorId) || !Number.isFinite(appointmentId)) {
    return res.status(400).json({ message: 'Invalid hospitalId, doctorId, or appointmentId' });
  }

  const allowedRoles = ['ADMIN', 'HOSPITAL_ADMIN', 'SLOT_ADMIN', 'DOCTOR'];
  if (!allowedRoles.includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Unauthorized role' });
  }

  try {
    // Ensure target doctor belongs to hospital
    const membership = await prisma.hospitalDoctor.findUnique({ where: { hospitalId_doctorId: { hospitalId, doctorId: targetDoctorId } }, select: { id: true } });
    if (!membership) {
      return res.status(404).json({ message: 'Target doctor not linked to this hospital' });
    }

    // Authorization: doctors can only reschedule within their own doctorId
    if (user.role === 'DOCTOR' && user.userId !== targetDoctorId) {
      return res.status(403).json({ message: 'Forbidden: Doctors can only reschedule their own appointments.' });
    }

    // Non-admins must manage the hospital
    if (!['ADMIN'].includes(user.role) && user.role !== 'DOCTOR') {
      const [hospital, userRecord] = await Promise.all([
        prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true, slotAdmins: { select: { id: true } } } }),
        prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } }),
      ]);
      const isManager = !!hospital && (hospital.adminId === user.userId || (hospital.slotAdmins || []).some((sa: { id: number }) => sa.id === user.userId));
      const hasManagedRelation = userRecord?.managedHospitalId === hospitalId;
      if (!isManager && !hasManagedRelation) {
        return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
      }
    }

    const appointment = await prisma.appointment.findUnique({ where: { id: appointmentId }, select: { id: true, doctorId: true, status: true, patient: { select: { id: true } }, date: true, time: true } });
    if (!appointment) {
      return res.status(404).json({ message: 'Appointment not found' });
    }

    const { status, date, time } = req.body as { status?: string; date?: string; time?: string };

    // Build update object
    const updateData: any = {};
    if (typeof status === 'string' && status.length > 0) {
      const validStatuses = ['PENDING', 'CONFIRMED', 'CANCELLED', 'COMPLETED'];
      if (!validStatuses.includes(status)) {
        return res.status(400).json({ message: 'Invalid status provided.' });
      }
      updateData.status = status;
    }
    if (typeof date === 'string' && date.length > 0) {
      updateData.date = date;
    }
    if (typeof time === 'string' && time.length > 0) {
      updateData.time = String(time);
    }

    // If target doctor differs, reassign appointment (admins/managers only)
    if (appointment.doctorId !== targetDoctorId) {
      if (user.role === 'DOCTOR') {
        return res.status(403).json({ message: 'Forbidden: Doctors cannot reassign to another doctor.' });
      }
      updateData.doctor = { connect: { id: targetDoctorId } };
    }

    // Broadcast optimistic update before committing to DB
    try {
      const optimisticPayload: any = {
        id: appointment.id,
        status: updateData.status ?? appointment.status,
        date: updateData.date ?? appointment.date,
        time: updateData.time ?? appointment.time,
        doctorId: targetDoctorId,
        patient: { id: appointment.patient?.id },
        doctor: { id: targetDoctorId },
        optimistic: true,
      };
      broadcastHospitalEvent(hospitalId, 'appointment-updated-optimistic', optimisticPayload);
      broadcastPatientEvent(appointment.patient?.id, 'appointment-updated-optimistic', optimisticPayload);
      broadcastDoctorEvent(targetDoctorId, 'appointment-updated-optimistic', optimisticPayload);
    } catch (_) {}

    const updated = await prisma.appointment.update({
      where: { id: appointmentId },
      data: updateData,
      include: {
        doctor: { select: { id: true, email: true } },
        patient: { select: { id: true, email: true } },
      },
    });

    // Broadcast real-time updates to hospital, patient, and doctor subscribers
    try {
      broadcastHospitalEvent(hospitalId, 'appointment-updated', updated);
      broadcastPatientEvent(updated.patient?.id, 'appointment-updated', updated);
      broadcastDoctorEvent(updated.doctor?.id ?? updated.doctorId, 'appointment-updated', updated);
    } catch (_) {}

    return res.status(200).json(updated);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while updating the appointment.' });
  }
});

// --- Hospital ↔ Doctor: List appointments (Protected, Hospital Admin / Slot Admin / Admin / Doctor) ---
app.get('/api/hospitals/:hospitalId/doctors/:doctorId/appointments', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const hospitalId = Number(req.params.hospitalId);
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(hospitalId) || !Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid hospitalId or doctorId' });
  }

  const allowedRoles = ['ADMIN', 'HOSPITAL_ADMIN', 'SLOT_ADMIN', 'DOCTOR'];
  if (!allowedRoles.includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Unauthorized role' });
  }

  try {
    // Ensure doctor belongs to hospital
    const membership = await prisma.hospitalDoctor.findUnique({
      where: { hospitalId_doctorId: { hospitalId, doctorId } },
      select: { id: true }
    });
    if (!membership) {
      return res.status(404).json({ message: 'Doctor not linked to this hospital' });
    }

    // Authorization: doctors can only view their own appointments
    if (user.role === 'DOCTOR' && user.userId !== doctorId) {
      return res.status(403).json({ message: 'Forbidden: Doctors can only view their own appointments.' });
    }

    // Non-admins must manage the hospital to view
    if (!['ADMIN'].includes(user.role) && user.role !== 'DOCTOR') {
      const [hospital, userRecord] = await Promise.all([
        prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true, slotAdmins: { select: { id: true } } } }),
        prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } }),
      ]);
      const isManager = !!hospital && (hospital.adminId === user.userId || (hospital.slotAdmins || []).some((sa: { id: number }) => sa.id === user.userId));
      const hasManagedRelation = userRecord?.managedHospitalId === hospitalId;
      if (!isManager && !hasManagedRelation) {
        return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
      }
    }

    const appointments = await prisma.appointment.findMany({
      where: { doctorId },
      include: {
        doctor: { select: { id: true, email: true, doctorProfile: { select: { slug: true } } } },
        patient: { select: { id: true, email: true } },
      },
      orderBy: { date: 'asc' },
    });

    return res.status(200).json(appointments);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while fetching appointments.' });
  }
});

// --- Hospital: Aggregate stats (Protected: Admin / Hospital Admin / Slot Admin) ---
app.get('/api/hospitals/:hospitalId/stats', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }

  if (!['ADMIN', 'HOSPITAL_ADMIN', 'SLOT_ADMIN'].includes(user.role)) {
    return res.status(403).json({ message: 'Forbidden: Unauthorized role' });
  }

  try {
    if (user.role !== 'ADMIN') {
      const [hospital, userRecord] = await Promise.all([
        prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true, slotAdmins: { select: { id: true } } } }),
        prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } }),
      ]);
      const isManager = !!hospital && (hospital.adminId === user.userId || (hospital.slotAdmins || []).some((sa: { id: number }) => sa.id === user.userId));
      const hasManagedRelation = userRecord?.managedHospitalId === hospitalId;
      if (!isManager && !hasManagedRelation) {
        return res.status(403).json({ message: 'Forbidden: You do not manage this hospital.' });
      }
    }

    const links = await prisma.hospitalDoctor.findMany({ where: { hospitalId }, select: { doctorId: true } });
    const doctorIds = links
      .map((l: { doctorId: number | null }) => l.doctorId)
      .filter((id: number | null): id is number => Number.isFinite(id as any));
    if (doctorIds.length === 0) {
      return res.status(200).json({
        totalAppointments: 0,
        pendingAppointments: 0,
        completedAppointments: 0,
        totalPatients: 0,
        todaysBookings: 0,
        monthlyRevenue: 0,
        websiteViews: 0,
      });
    }

    const now = new Date();
    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const { start: dayStart, end: dayEnd } = dayWindowUtc(todayStr);

    const [
      totalAppointments,
      pendingAppointments,
      completedAppointments,
      distinctPatients,
      todaysBookings
    ] = await Promise.all([
      prisma.appointment.count({ where: { doctorId: { in: doctorIds } } }),
      prisma.appointment.count({ where: { doctorId: { in: doctorIds }, status: 'PENDING' } }),
      prisma.appointment.count({ where: { doctorId: { in: doctorIds }, status: 'COMPLETED' } }),
      prisma.appointment.findMany({ where: { doctorId: { in: doctorIds }, status: { not: 'CANCELLED' } }, distinct: ['patientId'], select: { patientId: true } }),
      prisma.appointment.count({ where: { doctorId: { in: doctorIds }, status: { not: 'CANCELLED' }, date: { gte: dayStart, lte: dayEnd } } }),
    ]);

    return res.status(200).json({
      totalAppointments,
      pendingAppointments,
      completedAppointments,
      totalPatients: distinctPatients.length,
      todaysBookings,
      monthlyRevenue: 0,
      websiteViews: 0,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ message: 'An error occurred while fetching hospital stats.' });
  }
});

// ============================================================================
// 📊 HOSPITAL BUSINESS INTELLIGENCE ENDPOINT
// Returns all data needed for the hospital ops control center dashboard
// ============================================================================
app.get('/api/hospitals/:hospitalId/bi', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) return res.status(400).json({ message: 'Invalid hospitalId' });
  if (!['ADMIN', 'HOSPITAL_ADMIN', 'SLOT_ADMIN'].includes(user.role)) return res.status(403).json({ message: 'Forbidden' });

  try {
    const nowIST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
    const todayStr = nowIST.format(new Date());
    const ystStr = nowIST.format(new Date(Date.now() - 86400000));

    // Week and month boundaries (UTC-based but aligned to IST midnight)
    const istOffset = 5.5 * 60 * 60 * 1000;
    const nowUtc = Date.now();
    const nowIstMs = nowUtc + istOffset;
    const todayIstStart = new Date(Math.floor(nowIstMs / 86400000) * 86400000 - istOffset);
    const weekStart = new Date(todayIstStart.getTime() - 6 * 86400000);
    const monthStart = new Date(todayIstStart.getTime() - 29 * 86400000);
    const ystStart = new Date(todayIstStart.getTime() - 86400000);
    const ystEnd = new Date(todayIstStart.getTime() - 1);

    // Get all doctor IDs for this hospital
    const links = await prisma.hospitalDoctor.findMany({
      where: { hospitalId },
      include: {
        doctor: { include: { doctorProfile: { select: { consultationFee: true, specialization: true, slotPeriodMinutes: true, profileImage: true, slug: true } } } },
        department: { select: { id: true, name: true } },
      }
    });
    const doctorIds = links.map((l: any) => l.doctorId).filter((id: any) => Number.isFinite(id));

    if (doctorIds.length === 0) {
      return res.status(200).json({
        todayRevenue: 0, yesterdayRevenue: 0, weekRevenue: 0, monthRevenue: 0,
        todayPatients: 0, yesterdayPatients: 0, weekPatients: 0,
        todayAppts: 0, pendingAppts: 0, confirmedAppts: 0, completedAppts: 0,
        noShowAppts: 0, noShowLost: 0, totalAppts: 0,
        avgConsultFee: 0, activeDoctors: 0, totalDoctors: 0,
        healtaraToday: 0, healtaraMonth: 0, healtaraRevenue: 0,
        departments: [], doctors: [], recentAppts: [], upcomingAppts: [],
      });
    }

    // Build fee map
    const feeMap: Record<number, number> = {};
    links.forEach((l: any) => { feeMap[l.doctorId] = l.doctor?.doctorProfile?.consultationFee || 0; });

    // Fetch all appointments in parallel
    const [todayAppts, ystAppts, weekAppts, monthAppts, allAppts, recentRaw] = await Promise.all([
      prisma.appointment.findMany({ where: { doctorId: { in: doctorIds }, date: { gte: todayIstStart, lt: new Date(todayIstStart.getTime() + 86400000) } }, include: { patient: { select: { id: true, email: true } }, doctor: { select: { id: true, email: true } } } }),
      prisma.appointment.findMany({ where: { doctorId: { in: doctorIds }, date: { gte: ystStart, lt: todayIstStart } } }),
      prisma.appointment.findMany({ where: { doctorId: { in: doctorIds }, date: { gte: weekStart } } }),
      prisma.appointment.findMany({ where: { doctorId: { in: doctorIds }, date: { gte: monthStart } } }),
      prisma.appointment.findMany({ where: { doctorId: { in: doctorIds } } }),
      prisma.appointment.findMany({ where: { doctorId: { in: doctorIds } }, orderBy: { createdAt: 'desc' }, take: 10, include: { patient: { select: { id: true, email: true } }, doctor: { select: { id: true, email: true, doctorProfile: { select: { specialization: true } } } } } }),
    ]);

    const revOf = (appts: any[]) => appts.filter((a: any) => a.status === 'COMPLETED').reduce((s: number, a: any) => s + (feeMap[a.doctorId] || 0), 0);
    const patientsOf = (appts: any[]) => new Set(appts.filter((a: any) => a.status !== 'CANCELLED').map((a: any) => a.patientId)).size;

    // Today breakdowns
    const todayCompleted = todayAppts.filter((a: any) => a.status === 'COMPLETED').length;
    const todayPending = todayAppts.filter((a: any) => a.status === 'PENDING').length;
    const todayConfirmed = todayAppts.filter((a: any) => a.status === 'CONFIRMED').length;
    const todayCancelled = todayAppts.filter((a: any) => a.status === 'CANCELLED').length;
    const noShow = allAppts.filter((a: any) => a.status === 'NO_SHOW').length;
    const booked = allAppts.filter((a: any) => a.status !== 'CANCELLED').length;
    const attended = allAppts.filter((a: any) => ['COMPLETED', 'CONFIRMED'].includes(a.status)).length;

    // Healtara contribution (all patients who booked via the platform — all are from Healtara)
    const healtaraToday = new Set(todayAppts.filter((a: any) => a.status !== 'CANCELLED').map((a: any) => a.patientId)).size;
    const healtaraMonth = new Set(monthAppts.filter((a: any) => a.status !== 'CANCELLED').map((a: any) => a.patientId)).size;
    const healtaraRevenue = revOf(monthAppts);

    // Per-department stats
    const deptMap = new Map<string, { id: number | null; doctors: number; todayAppts: number; todayRevenue: number; monthAppts: number; monthRevenue: number }>();
    links.forEach((l: any) => {
      const dName = l.department?.name || 'General';
      const dId = l.department?.id || null;
      const entry = deptMap.get(dName) || { id: dId, doctors: 0, todayAppts: 0, todayRevenue: 0, monthAppts: 0, monthRevenue: 0 };
      entry.doctors++;
      const dTodayAppts = todayAppts.filter((a: any) => a.doctorId === l.doctorId);
      const dMonthAppts = monthAppts.filter((a: any) => a.doctorId === l.doctorId);
      entry.todayAppts += dTodayAppts.filter((a: any) => a.status !== 'CANCELLED').length;
      entry.todayRevenue += dTodayAppts.filter((a: any) => a.status === 'COMPLETED').reduce((s: number, a: any) => s + (feeMap[a.doctorId] || 0), 0);
      entry.monthAppts += dMonthAppts.filter((a: any) => a.status !== 'CANCELLED').length;
      entry.monthRevenue += revOf(dMonthAppts);
      deptMap.set(dName, entry);
    });

    // Per-doctor stats
    const doctors = links.map((l: any) => {
      const dAppts = allAppts.filter((a: any) => a.doctorId === l.doctorId);
      const dToday = todayAppts.filter((a: any) => a.doctorId === l.doctorId);
      const dMonth = monthAppts.filter((a: any) => a.doctorId === l.doctorId);
      const totalSlots = dAppts.filter((a: any) => a.status !== 'CANCELLED').length;
      const completed = dAppts.filter((a: any) => a.status === 'COMPLETED').length;
      // Utilization: completed / total booked (rough estimate)
      const utilization = totalSlots > 0 ? Math.round((completed / totalSlots) * 100) : 0;
      const email = l.doctor?.email || '';
      const prefix = email.split('@')[0] || '';
      const name = 'Dr. ' + (prefix.charAt(0).toUpperCase() + prefix.slice(1).replace(/[._-]/g, ' '));
      return {
        id: l.doctorId,
        name,
        email,
        specialization: l.doctor?.doctorProfile?.specialization || '',
        consultationFee: feeMap[l.doctorId] || 0,
        department: l.department?.name || 'General',
        departmentId: l.department?.id || null,
        profileImage: l.doctor?.doctorProfile?.profileImage || null,
        slug: l.doctor?.doctorProfile?.slug || null,
        todayAppts: dToday.filter((a: any) => a.status !== 'CANCELLED').length,
        todayPending: dToday.filter((a: any) => a.status === 'PENDING').length,
        todayCompleted: dToday.filter((a: any) => a.status === 'COMPLETED').length,
        monthAppts: dMonth.filter((a: any) => a.status !== 'CANCELLED').length,
        monthRevenue: revOf(dMonth),
        totalAppts: totalSlots,
        utilization,
        avgRating: 0, // can hook into comments later
      };
    });

    const avgFee = doctorIds.length > 0 ? Math.round(Object.values(feeMap).reduce((s: number, f: number) => s + f, 0) / doctorIds.length) : 0;

    // Upcoming appointments (next 24h)
    const next24h = new Date(Date.now() + 86400000);
    const upcomingAppts = allAppts
      .filter((a: any) => a.status !== 'CANCELLED' && new Date(a.date) >= new Date() && new Date(a.date) <= next24h)
      .sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .slice(0, 10);

    return res.status(200).json({
      // Revenue
      todayRevenue: revOf(todayAppts),
      yesterdayRevenue: revOf(ystAppts),
      weekRevenue: revOf(weekAppts),
      monthRevenue: revOf(monthAppts),
      // Patients
      todayPatients: patientsOf(todayAppts),
      yesterdayPatients: patientsOf(ystAppts),
      weekPatients: patientsOf(weekAppts),
      // Appointments
      todayAppts: todayAppts.filter((a: any) => a.status !== 'CANCELLED').length,
      todayCompleted, todayPending, todayConfirmed, todayCancelled,
      pendingAppts: allAppts.filter((a: any) => a.status === 'PENDING').length,
      confirmedAppts: allAppts.filter((a: any) => a.status === 'CONFIRMED').length,
      completedAppts: allAppts.filter((a: any) => a.status === 'COMPLETED').length,
      totalAppts: allAppts.filter((a: any) => a.status !== 'CANCELLED').length,
      // No-show
      bookedTotal: booked, attendedTotal: attended,
      noShowAppts: noShow,
      noShowLost: noShow * avgFee,
      noShowRate: booked > 0 ? Math.round((noShow / booked) * 100) : 0,
      // Doctors
      activeDoctors: doctorIds.length,
      totalDoctors: doctorIds.length,
      avgConsultFee: avgFee,
      // Healtara contribution
      healtaraToday, healtaraMonth, healtaraRevenue,
      // Structured data
      departments: Array.from(deptMap.entries()).map(([name, d]) => ({ name, ...d })),
      doctors,
      recentAppts: recentRaw,
      upcomingAppts,
    });
  } catch (error: any) {
    console.error('BI error:', error?.message);
    return res.status(500).json({ message: 'Failed to fetch business intelligence data.' });
  }
});

// --- Public hospital profile JSON ---
app.get('/api/hospitals/:hospitalId/profile', async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  try {
    const hospital = await prisma.hospital.findUnique({
      where: { id: hospitalId },
      select: { profile: true }
    });
    if (!hospital || hospital.profile == null) {
      return res.status(404).json({ message: 'Hospital profile not found' });
    }
    res.status(200).json(hospital.profile);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching hospital profile.' });
  }
});

// Update hospital profile (authorized: ADMIN or owning HOSPITAL_ADMIN)
app.put('/api/hospitals/:hospitalId/profile', authMiddleware, async (req: Request, res: Response) => {
  const hospitalId = Number(req.params.hospitalId);
  const updates = req.body || {};
  if (!Number.isFinite(hospitalId)) {
    return res.status(400).json({ message: 'Invalid hospitalId' });
  }
  try {
    const user = req.user!;
    let authorized = false;

    if (user.role === 'ADMIN') {
      authorized = true;
    } else if (user.role === 'HOSPITAL_ADMIN') {
      const hospital = await prisma.hospital.findUnique({ where: { id: hospitalId }, select: { adminId: true } });
      if (hospital?.adminId === user.userId) {
        authorized = true;
      } else {
        const me = await prisma.user.findUnique({ where: { id: user.userId }, select: { managedHospitalId: true } });
        if (me?.managedHospitalId === hospitalId) authorized = true;
      }
    }

    if (!authorized) {
      return res.status(403).json({ message: 'Forbidden: You are not allowed to update this hospital profile.' });
    }

    const current = await prisma.hospital.findUnique({ where: { id: hospitalId }, select: { profile: true } });
    if (!current) {
      return res.status(404).json({ message: 'Hospital not found' });
    }
    const currentProfile = (current.profile as any) ?? {};
    const updatedProfile: any = { ...currentProfile, ...updates };

    // Safe merge for departments: union by name (case-insensitive), updates override fields, keep existing others
    if (Array.isArray(updates?.departments)) {
      const existing: any[] = Array.isArray(currentProfile?.departments) ? currentProfile.departments : [];
      const incoming: any[] = Array.isArray(updates.departments) ? updates.departments : [];
      if (incoming.length === 0) {
        // Do not clear existing departments when client sends empty list
        updatedProfile.departments = existing;
      } else {
        const map = new Map<string, any>();
        for (const d of existing) {
          const key = String(d?.name || '').trim().toLowerCase();
          if (key) map.set(key, d);
        }
        const result: any[] = [];
        const seen = new Set<string>();
        for (const d of incoming) {
          const key = String(d?.name || '').trim().toLowerCase();
          if (!key) continue;
          const base = map.get(key) || {};
          const merged = { ...base, ...d };
          result.push(merged);
          seen.add(key);
          map.delete(key);
        }
        // Append existing departments not touched by incoming
        for (const [key, d] of map.entries()) {
          if (!seen.has(key)) result.push(d);
        }
        updatedProfile.departments = result;
      }
    }

    // Safe merge for doctors list: merge by doctorId if present, else by name (case-insensitive)
    if (Array.isArray(updates?.doctors)) {
      const existing: any[] = Array.isArray(currentProfile?.doctors) ? currentProfile.doctors : [];
      const incoming: any[] = Array.isArray(updates.doctors) ? updates.doctors : [];
      if (incoming.length === 0) {
        updatedProfile.doctors = existing;
      } else {
        const keyOf = (d: any) => (Number.isFinite(d?.doctorId) && d.doctorId) ? `id:${d.doctorId}` : `name:${String(d?.name || '').trim().toLowerCase()}`;
        const map = new Map<string, any>();
        for (const d of existing) map.set(keyOf(d), d);
        const result: any[] = [];
        const seen = new Set<string>();
        for (const d of incoming) {
          const k = keyOf(d);
          const base = map.get(k) || {};
          const merged = { ...base, ...d };
          result.push(merged);
          seen.add(k);
          map.delete(k);
        }
        for (const [k, d] of map.entries()) {
          if (!seen.has(k)) result.push(d);
        }
        updatedProfile.doctors = result;
      }
    }

    await prisma.hospital.update({ where: { id: hospitalId }, data: { profile: updatedProfile } });

    // Best-effort audit log entry
    const adminId = user.userId;
    await prisma.adminAuditLog.create({
      data: {
        adminId,
        action: 'HOSPITAL_PROFILE_UPDATE',
        entityType: 'HOSPITAL',
        entityId: hospitalId,
        details: JSON.stringify(Object.keys(updates))
      }
    }).catch(() => {});

    res.status(200).json({ profile: updatedProfile });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while updating hospital profile.' });
  }
});

// --- Find hospital by doctor ---
app.get('/api/hospitals/by-doctor/:doctorId', async (req: Request, res: Response) => {
  const doctorId = Number(req.params.doctorId);
  if (!Number.isFinite(doctorId)) {
    return res.status(400).json({ message: 'Invalid doctorId' });
  }
  try {
    const hd = await prisma.hospitalDoctor.findFirst({
      where: { doctorId },
      include: {
        hospital: {
          select: {
            id: true,
            name: true,
            address: true,
            city: true,
            state: true,
            phone: true,
            subdomain: true,
          }
        }
      }
    });
    if (!hd || !hd.hospital) {
      return res.status(404).json({ message: 'Hospital not found for the given doctor.' });
    }
    res.status(200).json(hd.hospital);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'An error occurred while fetching hospital by doctor.' });
  }
});

// THE slot availability API (booking, walk-in, doctor, hospital, slot-admin).
app.get('/api/slots/availability', async (req: Request, res: Response) => {
  const doctorId = Number(req.query.doctorId); const dateStr = String(req.query.date || '');
  if (!Number.isFinite(doctorId) || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return res.status(400).json({ message: 'doctorId and date (YYYY-MM-DD) are required.' });
  }
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    return res.status(200).json(await getDoctorAvailability(doctorId, dateStr));
  } catch (error) { console.error(error); return res.status(500).json({ message: 'An error occurred while fetching availability.' }); }
});
// Legacy alias kept for old clients; delegates to the same computation.
app.get('/api/slots/insights', async (req: Request, res: Response) => {
  const doctorId = Number(req.query.doctorId); const dateStr = String(req.query.date || '');
  if (!Number.isFinite(doctorId) || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return res.status(400).json({ message: 'doctorId and date (YYYY-MM-DD) are required.' });
  }
  try {
    const payload = await getDoctorAvailability(doctorId, dateStr);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ availability: payload.availability });
  } catch (error) { console.error(error); return res.status(500).json({ message: 'An error occurred while fetching insights.' }); }
});

app.get('/api/doctor/patients', authMiddleware, async (req: Request, res: Response) => {
  const user = req.user!;
  if (user.role !== 'DOCTOR') {
    return res.status(403).json({ message: 'Forbidden' });
  }
  try {
    const appts = await prisma.appointment.findMany({
      where: { doctorId: user.userId, status: { not: 'CANCELLED' } },
      select: { patientId: true, date: true, patient: { select: { id: true, email: true } } },
    });
    const m = new Map<number, { patientId: number; email: string; count: number; lastDate: string }>();
    for (const a of appts) {
      const pid = Number(a.patientId);
      if (!Number.isFinite(pid)) continue;
      const email = (a as any).patient?.email || '';
      const d = a.date instanceof Date ? a.date : new Date(a.date as any);
      const iso = d.toISOString();
      const prev = m.get(pid);
      if (!prev) m.set(pid, { patientId: pid, email, count: 1, lastDate: iso });
      else {
        prev.count += 1;
        if (iso > prev.lastDate) prev.lastDate = iso;
      }
    }
    const items = Array.from(m.values()).sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate));
    return res.status(200).json({ items });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ message: 'An error occurred while fetching patients.' });
  }
});
