"use client";

/*
 * Modern booking sheet (2027-01-02): live slot availability with instant
 * updates (socket + 15s polling + focus/visibility refresh), date chips,
 * morning/afternoon/evening slot chips, skeleton loading, sticky confirm
 * footer and an in-modal success state.
 * Legacy modal preserved in git history at commit dd38c1e (not deleted).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiClient, Doctor, API_BASE_URL } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { joinDoctorRoom, onAppointmentUpdates, onSlotUpdates } from "@/lib/realtime";

interface BookAppointmentModalProps {
    open?: boolean;
    onClose: () => void;
    doctor?: Doctor | null;
    doctorId?: number | null;
    doctorName?: string;
    onSubmit?: (payload: { doctorId: number; date: string; time: string; reason?: string; familyMemberId?: number }) => Promise<void>;
    patientLoggedIn?: boolean;
    patientRole?: string | null;
    initialDate?: string;
}

type HourAvail = { hour: string; capacity: number; bookedCount: number; isFull: boolean; labelFrom: string; labelTo: string };

const pad = (n: number) => String(n).padStart(2, "0");
const toISODate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fmt12 = (hhmm: string) => {
    const [h, m] = hhmm.split(":").map(Number);
    const suffix = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 === 0 ? 12 : h % 12;
    return `${h12}:${pad(m || 0)} ${suffix}`;
};
const groupOf = (hhmm: string) => {
    const h = Number(hhmm.slice(0, 2));
    return h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening";
};

export default function BookAppointmentModal({
    open, onClose, doctor, doctorId, doctorName, onSubmit, patientLoggedIn, patientRole, initialDate,
}: BookAppointmentModalProps) {
    const { user } = useAuth();
    const effectivePatientLoggedIn = patientLoggedIn ?? !!user;
    const effectivePatientRole = patientRole ?? user?.role ?? null;
    const effectiveDoctorId = (doctorId ?? doctor?.id) ?? null;
    const isOpen = open ?? Boolean(effectiveDoctorId);

    const todayISO = toISODate(new Date());
    const [date, setDate] = useState(initialDate ?? todayISO);
    const [time, setTime] = useState("");
    const [hours, setHours] = useState<HourAvail[] | null>(null);
    const [exactTimes, setExactTimes] = useState<string[]>([]);
    const [loading, setLoading] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [lastUpdated, setLastUpdated] = useState<number | null>(null);
    const [nowTick, setNowTick] = useState(Date.now());
    const [reason, setReason] = useState("");
    const [familyMembers, setFamilyMembers] = useState<any[]>([]);
    const [familyMemberId, setFamilyMemberId] = useState<string>("");
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [booked, setBooked] = useState<any>(null);

    const seqRef = useRef(0);
    const timeRef = useRef(time);
    timeRef.current = time;
    const bcRef = useRef<BroadcastChannel | null>(null);

    const doctorDisplayName = useMemo(() => {
        if (doctorName) return doctorName.replace(/^Dr\.?\s+/i, "");
        const name = (doctor as any)?.name;
        if (name) return String(name).replace(/^Dr\.?\s+/i, "");
        if (doctor?.doctorProfile?.slug) {
            return doctor.doctorProfile.slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();
        }
        return (doctor?.email || "").split("@")[0] || "Doctor";
    }, [doctor, doctorName]);

    const profilePic = useMemo(() => {
        const img = doctor?.doctorProfile?.profileImage;
        if (!img) return null;
        return img.startsWith("http") ? img : `${API_BASE_URL}/uploads/${img}`;
    }, [doctor]);

    const fee = doctor?.doctorProfile?.consultationFee;
    const clinic = doctor?.hospital?.name || doctor?.doctorProfile?.clinicName;

    const dateChips = useMemo(() => Array.from({ length: 14 }, (_, i) => {
        const d = new Date(); d.setDate(d.getDate() + i);
        return {
            iso: toISODate(d),
            dow: d.toLocaleDateString("en-IN", { weekday: "short" }),
            day: d.getDate(),
            mon: d.toLocaleDateString("en-IN", { month: "short" }),
            label: i === 0 ? "Today" : i === 1 ? "Tomorrow" : null,
        };
    }), []);

    const isPastSlot = useCallback((hhmm: string, forDate: string) => {
        if (forDate !== todayISO) return false;
        const now = new Date();
        return hhmm <= `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    }, [todayISO]);

    const fetchAvailability = useCallback(async (silent = false) => {
        if (!effectiveDoctorId || !date) return;
        const mySeq = ++seqRef.current;
        if (silent) setRefreshing(true); else setLoading(true);
        try {
            const [combined, insights] = await Promise.all([
                apiClient.getSlotsAndAvailability({ doctorId: effectiveDoctorId, date }).catch(() => null),
                apiClient.getSlotInsights({ doctorId: effectiveDoctorId, date }).catch(() => null),
            ]);
            if (mySeq !== seqRef.current) return;
            if (!combined && !insights) throw new Error("unavailable");
            const avail: any = (insights as any)?.availability || (combined as any)?.availability;
            const slots: any[] = Array.isArray((combined as any)?.slots) ? (combined as any).slots : [];
            const times = Array.from(new Set(
                slots.filter((s) => s.status === "AVAILABLE").map((s) => String(s.time).slice(0, 5))
            )).sort();
            const hourList: HourAvail[] = Array.isArray(avail?.hours) ? avail.hours : [];
            setExactTimes(times);
            setHours(hourList);
            setLastUpdated(Date.now());
            setLoadError(null);
            // If the selected slot just filled / passed, clear it instantly.
            const sel = timeRef.current;
            if (sel) {
                const stillOk = times.length
                    ? times.includes(sel) && !isPastSlot(sel, date)
                    : hourList.some((h) => h.hour === sel.slice(0, 2) && !h.isFull && !isPastSlot(h.labelTo, date));
                if (!stillOk) {
                    setTime("");
                    setNotice("That slot just became unavailable — pick another time.");
                }
            }
        } catch {
            if (mySeq === seqRef.current && !silent) {
                setLoadError("Couldn't load live slots. Check connection and retry.");
            }
        } finally {
            if (mySeq === seqRef.current) { setLoading(false); setRefreshing(false); }
        }
    }, [effectiveDoctorId, date, isPastSlot]);

    // Reset per doctor/open; fetch fresh on open and on date change.
    useEffect(() => {
        if (!isOpen) return;
        setBooked(null); setError(null); setNotice(null); setTime("");
        setHours(null); setExactTimes([]);
        fetchAvailability(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, effectiveDoctorId]);
    useEffect(() => {
        if (!isOpen) return;
        setTime(""); setNotice(null);
        fetchAvailability(false);
    }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

    // Instant updates: socket events + 15s polling + focus/visibility + cross-tab.
    useEffect(() => {
        if (!isOpen || !effectiveDoctorId) return;
        joinDoctorRoom(effectiveDoctorId);
        const refresh = () => fetchAvailability(true);
        const unbindA = onAppointmentUpdates(refresh);
        const unbindS = onSlotUpdates(refresh);
        const poll = setInterval(refresh, 15000);
        const onVis = () => { if (document.visibilityState === "visible") refresh(); };
        document.addEventListener("visibilitychange", onVis);
        window.addEventListener("focus", refresh);
        let bc: BroadcastChannel | null = null;
        try {
            bc = new BroadcastChannel("appointments-updates");
            bcRef.current = bc;
            bc.onmessage = (ev) => {
                if (Number(ev.data?.payload?.doctorId) === effectiveDoctorId) refresh();
            };
        } catch { /* unsupported */ }
        const onStorage = (ev: StorageEvent) => {
            if (ev.key !== "slots-updated") return;
            try { if (Number(JSON.parse(ev.newValue || "{}").doctorId) === effectiveDoctorId) refresh(); } catch { /* ignore */ }
        };
        window.addEventListener("storage", onStorage);
        return () => {
            unbindA(); unbindS(); clearInterval(poll);
            document.removeEventListener("visibilitychange", onVis);
            window.removeEventListener("focus", refresh);
            window.removeEventListener("storage", onStorage);
            bc?.close(); bcRef.current = null;
        };
    }, [isOpen, effectiveDoctorId, fetchAvailability]);

    useEffect(() => {
        if (!isOpen) return;
        const t = setInterval(() => setNowTick(Date.now()), 1000);
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", onKey);
        return () => { clearInterval(t); window.removeEventListener("keydown", onKey); };
    }, [isOpen, onClose]);

    useEffect(() => {
        if (!isOpen || effectivePatientRole !== "PATIENT") return;
        let cancelled = false;
        apiClient.getFamilyMembers()
            .then((list) => { if (!cancelled) setFamilyMembers(Array.isArray(list) ? list : []); })
            .catch(() => { if (!cancelled) setFamilyMembers([]); });
        return () => { cancelled = true; };
    }, [isOpen, effectivePatientRole]);

    if (!isOpen) return null;

    const updatedLabel = lastUpdated
        ? Math.max(0, Math.round((nowTick - lastUpdated) / 1000)) < 3
            ? "Updated just now"
            : `Updated ${Math.round((nowTick - lastUpdated) / 1000)}s ago`
        : "Loading live slots…";

    const grouped = <T extends { key: string; start: string }>(items: T[]) => {
        const g: Record<string, T[]> = { Morning: [], Afternoon: [], Evening: [] };
        items.forEach((it) => g[groupOf(it.start)].push(it));
        return g;
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null); setNotice(null);
        if (!effectiveDoctorId) { setError("Doctor not specified for booking."); return; }
        if (!effectivePatientLoggedIn) { setError("Please login to book an appointment."); return; }
        if (effectivePatientRole !== "PATIENT") {
            setError(`Only patients can book appointments. You are logged in as: ${effectivePatientRole || "Unknown role"}`);
            return;
        }
        if (!date || !time) { setError("Please pick a date and time slot."); return; }
        if (new Date(`${date}T${time}:00`).getTime() < Date.now()) {
            setError("Cannot book a past time slot. Please choose a future time.");
            fetchAvailability(true);
            return;
        }
        setSubmitting(true);
        try {
            const payload = {
                doctorId: effectiveDoctorId, date, time,
                reason: reason || undefined,
                familyMemberId: familyMemberId ? Number(familyMemberId) : undefined,
            };
            const res: any = onSubmit ? await onSubmit(payload) : await apiClient.bookAppointment(payload);
            try {
                bcRef.current?.postMessage({ type: "appointment-booked", id: res?.appointmentId ?? res?.id, payload });
                localStorage.setItem("slots-updated", JSON.stringify({ doctorId: effectiveDoctorId, at: Date.now() }));
            } catch { /* ignore */ }
            setBooked(res ?? {});
            fetchAvailability(true);
        } catch (err: any) {
            const raw = err?.message || "Failed to book appointment";
            if (/full|already booked|no longer|conflict|not available/i.test(raw)) {
                setError("That slot just filled. Live slots refreshed — please pick another time.");
                setTime("");
                fetchAvailability(true);
            } else if (/invalid token|token has expired|authorization token is required/i.test(raw)) {
                setError("Your session has expired. Please log in again.");
            } else if (raw === "You do not have permission to perform this action.") {
                setError("This doctor's scheduling is managed by hospital staff. Please contact the hospital or choose a different doctor.");
            } else {
                setError(raw);
            }
        } finally {
            setSubmitting(false);
        }
    };

    const slotChip = (opts: { key: string; label: string; sub?: string; disabled: boolean; selected: boolean; onPick: () => void }) => (
        <button
            key={opts.key} type="button" disabled={opts.disabled} onClick={opts.onPick}
            aria-pressed={opts.selected}
            className={`rounded-2xl border px-3 py-2.5 text-left transition active:scale-[0.97] ${
                opts.disabled
                    ? "cursor-not-allowed border-gray-100 bg-gray-50 text-gray-300 line-through"
                    : opts.selected
                        ? "border-teal-600 bg-gradient-to-br from-teal-500 to-blue-600 text-white shadow-lg shadow-teal-600/25"
                        : "border-teal-100 bg-teal-50/60 text-gray-800 hover:border-teal-400 hover:bg-teal-50"
            }`}
        >
            <span className="block text-sm font-bold leading-tight">{opts.label}</span>
            {opts.sub && <span className={`block text-[11px] leading-tight ${opts.selected ? "text-teal-50" : "text-gray-500"}`}>{opts.sub}</span>}
        </button>
    );

    const renderSlots = () => {
        if (loading && !hours && !exactTimes.length) {
            return (
                <div className="grid grid-cols-3 gap-2" aria-label="Loading slots">
                    {Array.from({ length: 9 }).map((_, i) => (
                        <div key={i} className="h-[52px] animate-pulse rounded-2xl bg-gray-100" />
                    ))}
                </div>
            );
        }
        if (loadError && !hours?.length && !exactTimes.length) {
            return (
                <div className="rounded-2xl bg-red-50 p-4 text-center text-sm text-red-700">
                    {loadError}
                    <button type="button" onClick={() => fetchAvailability(false)}
                        className="mt-2 block mx-auto rounded-full bg-red-600 px-4 py-1.5 font-semibold text-white">Retry</button>
                </div>
            );
        }
        if (exactTimes.length) {
            const items = exactTimes.map((t) => ({ key: t, start: t }));
            const g = grouped(items);
            return (["Morning", "Afternoon", "Evening"] as const).map((name) => g[name].length ? (
                <div key={name} className="mb-3">
                    <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-gray-400">{name}</p>
                    <div className="grid grid-cols-3 gap-2">
                        {g[name].map((it) => slotChip({
                            key: it.key, label: fmt12(it.start),
                            disabled: isPastSlot(it.start, date), selected: time === it.start,
                            onPick: () => { setTime(it.start); setNotice(null); },
                        }))}
                    </div>
                </div>
            ) : null);
        }
        if (hours?.length) {
            const items = hours.map((h) => ({ key: h.hour, start: h.labelFrom, h }));
            const g = grouped(items);
            return (["Morning", "Afternoon", "Evening"] as const).map((name) => g[name].length ? (
                <div key={name} className="mb-3">
                    <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-gray-400">{name}</p>
                    <div className="grid grid-cols-3 gap-2">
                        {g[name].map(({ h }) => {
                            const left = Math.max(0, h.capacity - h.bookedCount);
                            const past = isPastSlot(h.labelTo, date);
                            return slotChip({
                                key: h.hour,
                                label: fmt12(h.labelFrom),
                                sub: past ? "Passed" : h.isFull || left === 0 ? "Full" : left <= 2 ? `Only ${left} left` : `${left} slots`,
                                disabled: past || h.isFull || left === 0,
                                selected: time === `${h.hour}:00`,
                                onPick: () => { setTime(`${h.hour}:00`); setNotice(null); },
                            });
                        })}
                    </div>
                </div>
            ) : null);
        }
        return (
            <div className="rounded-2xl bg-gray-50 p-4 text-center text-sm text-gray-500">
                No slots published for this date. Try another day.
            </div>
        );
    };

    const selectedLabel = time
        ? `${new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })} · ${fmt12(time)}`
        : "Pick a slot to continue";

    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
            onClick={onClose} role="dialog" aria-modal="true" aria-label="Book appointment">
            <div className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl bg-white text-gray-900 shadow-2xl sm:rounded-3xl"
                onClick={(e) => e.stopPropagation()}>
                {/* Header */}
                <div className="relative bg-gradient-to-r from-teal-600 via-cyan-600 to-blue-700 px-5 pb-4 pt-5 text-white">
                    <button onClick={onClose} aria-label="Close"
                        className="absolute right-4 top-4 rounded-full bg-white/20 p-1.5 transition hover:bg-white/30">
                        <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                    </button>
                    <div className="flex items-center gap-3">
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white/20 text-2xl ring-2 ring-white/40">
                            {profilePic
                                // eslint-disable-next-line @next/next/no-img-element
                                ? <img src={profilePic} alt={doctorDisplayName} className="h-full w-full object-cover" />
                                : <span className="font-bold">{doctorDisplayName.charAt(0).toUpperCase()}</span>}
                        </div>
                        <div className="min-w-0">
                            <h2 className="truncate text-lg font-bold leading-tight">Dr. {doctorDisplayName}</h2>
                            <p className="truncate text-sm text-teal-50">
                                {doctor?.doctorProfile?.specialization || "Specialist"}{clinic ? ` · ${clinic}` : ""}
                            </p>
                            <div className="mt-1 flex flex-wrap gap-1.5">
                                {typeof fee === "number" && fee > 0 && (
                                    <span className="rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">₹{fee} fee</span>
                                )}
                                <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2 py-0.5 text-xs font-semibold">
                                    <span className={`h-1.5 w-1.5 rounded-full bg-emerald-300 ${refreshing ? "animate-ping" : "animate-pulse"}`} />
                                    Live · {updatedLabel}
                                </span>
                            </div>
                        </div>
                    </div>
                </div>

                {booked ? (
                    <div className="overflow-y-auto px-6 py-10 text-center">
                        <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-100">
                            <svg className="h-10 w-10 text-emerald-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 13l4 4L19 7" />
                            </svg>
                        </div>
                        <h3 className="text-xl font-bold">Appointment booked!</h3>
                        <p className="mt-1 text-sm text-gray-600">
                            Dr. {doctorDisplayName} · {selectedLabel}
                            {booked?.tokenNumber || booked?.token ? ` · Token ${booked.tokenNumber ?? booked.token}` : ""}
                        </p>
                        <p className="mt-2 text-xs text-gray-400">Please reach 10 minutes early. Details are in My Bookings.</p>
                        <div className="mt-6 flex gap-3">
                            <Link href="/dashboard?tab=appointments"
                                className="flex-1 rounded-2xl bg-gradient-to-r from-teal-500 to-blue-600 py-3 font-bold text-white shadow-lg shadow-teal-600/25">
                                View My Bookings
                            </Link>
                            <button onClick={onClose} className="flex-1 rounded-2xl bg-gray-100 py-3 font-semibold text-gray-700">Done</button>
                        </div>
                    </div>
                ) : !effectivePatientLoggedIn ? (
                    <div className="overflow-y-auto px-6 py-10 text-center">
                        <h3 className="text-lg font-bold">Sign in to book</h3>
                        <p className="mt-1 text-sm text-gray-600">Please sign in as a patient to book with Dr. {doctorDisplayName}.</p>
                        <Link
                            href={`/login?redirect=${typeof window !== "undefined" ? encodeURIComponent((() => {
                                const url = new URL(window.location.href);
                                if (effectiveDoctorId) url.searchParams.set("bookDoctorId", String(effectiveDoctorId));
                                return url.toString();
                            })()) : ""}`}
                            className="mt-6 block rounded-2xl bg-gradient-to-r from-teal-500 to-blue-600 py-3 font-bold text-white shadow-lg shadow-teal-600/25">
                            Sign In / Register
                        </Link>
                        <button onClick={onClose} className="mt-3 w-full rounded-2xl bg-gray-100 py-3 font-semibold text-gray-700">Cancel</button>
                    </div>
                ) : effectivePatientRole !== "PATIENT" ? (
                    <div className="overflow-y-auto px-6 py-10 text-center">
                        <h3 className="text-lg font-bold">Patient account needed</h3>
                        <p className="mt-1 text-sm text-gray-600">
                            You are logged in as <strong>{effectivePatientRole}</strong>. Only patient accounts can book appointments.
                        </p>
                        <button onClick={onClose} className="mt-6 w-full rounded-2xl bg-gray-100 py-3 font-semibold text-gray-700">Close</button>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
                        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                            {/* Date chips */}
                            <div className="mb-1 flex items-center justify-between">
                                <p className="text-sm font-bold">Select date</p>
                                <button type="button" onClick={() => fetchAvailability(true)} aria-label="Refresh slots"
                                    className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700">
                                    <svg className={`h-3.5 w-3.5 ${refreshing || loading ? "animate-spin" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h5M20 20v-5h-5M5 9a8 8 0 0114-3l1 2M19 15a8 8 0 01-14 3l-1-2" />
                                    </svg>
                                    Refresh
                                </button>
                            </div>
                            <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                                {dateChips.map((c) => (
                                    <button key={c.iso} type="button" onClick={() => setDate(c.iso)} aria-pressed={date === c.iso}
                                        className={`w-[62px] shrink-0 rounded-2xl border px-2 py-2 text-center transition active:scale-95 ${
                                            date === c.iso
                                                ? "border-teal-600 bg-gradient-to-br from-teal-500 to-blue-600 text-white shadow-lg shadow-teal-600/25"
                                                : "border-gray-200 bg-white text-gray-700 hover:border-teal-300"
                                        }`}>
                                        <span className={`block text-[11px] font-semibold ${date === c.iso ? "text-teal-50" : "text-gray-400"}`}>{c.label ?? c.dow}</span>
                                        <span className="block text-lg font-bold leading-tight">{c.day}</span>
                                        <span className={`block text-[11px] ${date === c.iso ? "text-teal-50" : "text-gray-400"}`}>{c.mon}</span>
                                    </button>
                                ))}
                            </div>

                            <p className="mb-2 mt-2 text-sm font-bold">Available slots <span className="font-medium text-gray-400">(IST)</span></p>
                            {notice && (
                                <div className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-800 ring-1 ring-amber-200">{notice}</div>
                            )}
                            <div className={refreshing ? "opacity-70 transition-opacity" : "transition-opacity"}>
                                {renderSlots()}
                            </div>

                            {familyMembers.length > 0 && (
                                <div className="mt-4">
                                    <p className="mb-1.5 text-sm font-bold">Appointment for</p>
                                    <div className="flex flex-wrap gap-2">
                                        {[{ id: "", name: "Myself", relation: "" }, ...familyMembers].map((m: any) => (
                                            <button key={String(m.id)} type="button" onClick={() => setFamilyMemberId(String(m.id))}
                                                aria-pressed={familyMemberId === String(m.id)}
                                                className={`rounded-full border px-3 py-1.5 text-sm font-semibold transition active:scale-95 ${
                                                    familyMemberId === String(m.id)
                                                        ? "border-teal-600 bg-teal-600 text-white"
                                                        : "border-gray-200 bg-white text-gray-700 hover:border-teal-300"
                                                }`}>
                                                {m.name}{m.relation ? ` (${m.relation})` : ""}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div className="mt-4">
                                <label className="mb-1.5 block text-sm font-bold" htmlFor="booking-reason">
                                    Reason <span className="font-medium text-gray-400">(optional)</span>
                                </label>
                                <textarea id="booking-reason" value={reason} onChange={(e) => setReason(e.target.value)}
                                    placeholder="Describe your concern briefly"
                                    className="min-h-[64px] w-full rounded-2xl border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500" />
                            </div>

                            {error && (
                                <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-700 ring-1 ring-red-200">{error}</div>
                            )}
                        </div>

                        {/* Sticky confirm footer */}
                        <div className="border-t border-gray-100 bg-white px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                            <div className="flex items-center gap-3">
                                <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-bold">{selectedLabel}</p>
                                    <p className="text-xs text-gray-400">{fee ? `Pay ₹${fee} at clinic` : "No advance payment"}</p>
                                </div>
                                <button type="submit" disabled={submitting || !time || !date}
                                    className="rounded-2xl bg-gradient-to-r from-teal-500 to-blue-600 px-6 py-3 font-bold text-white shadow-lg shadow-teal-600/25 transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none">
                                    {submitting ? "Booking…" : "Confirm Booking"}
                                </button>
                            </div>
                        </div>
                    </form>
                )}
            </div>
        </div>
    );
}
