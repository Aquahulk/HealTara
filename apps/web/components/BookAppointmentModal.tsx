"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiClient, Doctor, API_BASE_URL } from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { getSocket, joinDoctorRoom, onAppointmentUpdates, onSlotUpdates } from "@/lib/realtime";

interface BookAppointmentModalProps {
    // Optional: if omitted, modal shows when a doctor/doctorId is provided
    open?: boolean;
    onClose: () => void;
    // Support both direct doctor object and plain doctorId
    doctor?: Doctor | null;
    doctorId?: number | null;
    doctorName?: string;
    // Optional: if not provided, booking can be handled externally or we skip
    onSubmit?: (payload: { doctorId: number; date: string; time: string; reason?: string; familyMemberId?: number }) => Promise<void>;
    // Deprecated: the modal reads auth internally now; props kept for compatibility
    patientLoggedIn?: boolean;
    patientRole?: string | null;
    initialDate?: string;
}

export default function BookAppointmentModal({
    open,
    onClose,
    doctor,
    doctorId,
    doctorName,
    onSubmit,
    patientLoggedIn,
    patientRole,
    initialDate,
}: BookAppointmentModalProps) {
    const { user } = useAuth();
    const effectivePatientLoggedIn = patientLoggedIn ?? !!user;
    const effectivePatientRole = patientRole ?? user?.role ?? null;
    const [date, setDate] = useState(initialDate ?? "");
    const [time, setTime] = useState("");
    const [availableTimes, setAvailableTimes] = useState<string[]>([]);
    const [workingHoursForDay, setWorkingHoursForDay] = useState<{ start: string; end: string } | null>(null);
    const [loadingAvail, setLoadingAvail] = useState<boolean>(false);
    type HourAvailabilityData = { periodMinutes: number; hours: { hour: string; capacity: number; bookedCount: number; isFull: boolean; labelFrom: string; labelTo: string }[] };
    const [hourAvailability, setHourAvailability] = useState<HourAvailabilityData | null>(null);
    const [reason, setReason] = useState("");
    const [familyMembers, setFamilyMembers] = useState<any[]>([]);
    const [familyMemberId, setFamilyMemberId] = useState<string>("");
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);

    // Local caches to avoid re-fetching for the same doctor/date
    const cacheRef = useRef<{ slots: Map<string, any[]>; availability: Map<string, HourAvailabilityData> }>({
        slots: new Map(),
        availability: new Map(),
    });
    const fetchSeqRef = useRef(0);
    const bcRef = useRef<BroadcastChannel | null>(null);
    const socketRef = useRef<any>(null);
    useEffect(() => {
        const bc = new BroadcastChannel('appointments-updates');
        bcRef.current = bc;
        return () => bc.close();
    }, []);

    const effectiveDoctorId = (doctorId ?? doctor?.id) ?? null;
    const effectiveDoctorName = doctorName ?? doctor?.doctorProfile?.clinicName ?? undefined;

    // Derive doctor display name and profile image
    const doctorDisplayName = useMemo(() => {
        if (doctorName) return doctorName;
        if (doctor?.doctorProfile?.slug) {
            return doctor.doctorProfile.slug
                .replace(/[-_]+/g, ' ')
                .replace(/\b\w/g, (c) => c.toUpperCase()).trim();
        }
        return (doctor?.email || "").split("@")[0] || "Doctor";
    }, [doctor, doctorName]);

    const profilePic = useMemo(() => {
        if (doctor?.doctorProfile?.profileImage) {
            const img = doctor.doctorProfile.profileImage;
            if (img.startsWith('http')) return img;
            return `${API_BASE_URL}/uploads/${img}`;
        }
        return null;
    }, [doctor]);

    const isOpen = open ?? Boolean(effectiveDoctorId);

    useEffect(() => {
        if (!isOpen || effectivePatientRole !== "PATIENT") return;
        let cancelled = false;
        apiClient.getFamilyMembers()
            .then((list) => { if (!cancelled) setFamilyMembers(Array.isArray(list) ? list : []); })
            .catch(() => { if (!cancelled) setFamilyMembers([]); });
        return () => { cancelled = true; };
    }, [isOpen, effectivePatientRole]);

    if (!isOpen) return null;

    // Set default date to today for instant grid rendering
    useEffect(() => {
        try {
            if (!date) {
                const d = new Date();
                const yyyy = d.getFullYear();
                const mm = String(d.getMonth() + 1).padStart(2, '0');
                const dd = String(d.getDate()).padStart(2, '0');
                setDate(`${yyyy}-${mm}-${dd}`);
            }
        } catch {}
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    // Lightweight realtime: listen for bookings and refresh availability
    useEffect(() => {
        if (!effectiveDoctorId || !date) return;
        
        // INSTANT FEEDBACK: Show loading immediately
        setLoadingAvail(true);
        setAvailableTimes([]); // Clear previous times instantly
        setHourAvailability(null); // Clear previous availability
        
        const refresh = async () => {
            try {
                const [dateOnly] = date.includes('T') ? date.split('T') : [date];
                const key = `${effectiveDoctorId}:${dateOnly}`;
                
                // OPTIMISTIC: Check cache first for instant display
                const cachedSlots = cacheRef.current.slots.get(key);
                const cachedAvail = cacheRef.current.availability.get(key);
                
                if (cachedSlots && cachedAvail) {
                    // Show cached data instantly while fetching fresh
                    const times = cachedSlots
                        .filter((s: any) => s.status === 'AVAILABLE')
                        .map((s: any) => String(s.time).slice(0,5));
                    setAvailableTimes(Array.from(new Set(times as string[])).sort((a: string, b: string) => a.localeCompare(b)));
                    setHourAvailability(cachedAvail);
                    setLoadingAvail(false); // Hide loading instantly
                } else {
                    // 🚀 NEW USER FALLBACK: Show instant placeholder while loading
                    const defaultHours = Array.from({ length: 8 }, (_, i) => {
                        const hour = 10 + i; // 10 AM to 6 PM
                        return {
                            hour: String(hour).padStart(2, '0'),
                            capacity: 4, // Default capacity
                            bookedCount: 0,
                            isFull: false,
                            labelFrom: `${String(hour).padStart(2, '0')}:00`,
                            labelTo: `${String(hour + 1).padStart(2, '0')}:00`,
                        };
                    });
                    setHourAvailability({
                        periodMinutes: 15,
                        hours: defaultHours
                    });
                }
                
                // PARALLEL FETCH: Get fresh data in background
                const [combined, insights] = await Promise.all([
                    apiClient.getSlotsAndAvailability({ doctorId: effectiveDoctorId, date: dateOnly }).catch(() => null),
                    apiClient.getSlotInsights({ doctorId: effectiveDoctorId, date: dateOnly }).catch(() => null),
                ]);
                
                const slots = Array.isArray((combined as any).slots) ? (combined as any).slots : [];
                const times = slots
                    .filter((s: any) => s.status === 'AVAILABLE')
                    .map((s: any) => String(s.time).slice(0,5));
                cacheRef.current.slots.set(key, slots);
                const avail = (insights as any)?.availability || (combined as any)?.availability;
                if (avail) cacheRef.current.availability.set(key, avail);
                
                // Update with fresh data
                setAvailableTimes(Array.from(new Set(times as string[])).sort((a: string, b: string) => a.localeCompare(b)));
                setHourAvailability(avail as any);
                setLoadingAvail(false);
                
            } catch (error) {
                console.error('Error fetching availability:', error);
                setError('Unable to load available times. Please try again.');
                setLoadingAvail(false);
            }
        };

        // Real-time updates via WebSockets
        if (effectiveDoctorId) {
            joinDoctorRoom(effectiveDoctorId);
        }

        const unbindAppt = onAppointmentUpdates(() => {
            refresh();
        });

        const unbindSlot = onSlotUpdates(() => {
            refresh();
        });

        // BroadcastChannel and Storage events for local tab sync
        const bc = bcRef.current;
        const onMsg = (ev: MessageEvent) => {
            try {
                const msg: any = ev.data;
                const did = Number(msg?.payload?.doctorId);
                if (did === effectiveDoctorId) {
                    refresh();
                }
            } catch {}
        };

        const onStorage = (ev: StorageEvent) => {
            if (ev.key === 'slots-updated') {
                try {
                    const data = JSON.parse(ev.newValue || '{}');
                    if (Number(data.doctorId) === effectiveDoctorId) {
                        refresh();
                    }
                } catch {}
            }
        };

        if (bc) bc.addEventListener('message', onMsg);
        window.addEventListener('storage', onStorage);
        refresh();

        return () => {
            unbindAppt();
            unbindSlot();
            if (bc) bc.removeEventListener('message', onMsg);
            window.removeEventListener('storage', onStorage);
        };
    }, [effectiveDoctorId, date]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError(null);
        setSuccess(null);
        if (!effectiveDoctorId) {
            setError("Doctor not specified for booking.");
            return;
        }
    
        // Debug information
        console.log('Booking attempt:', {
            patientLoggedIn: effectivePatientLoggedIn,
            patientRole: effectivePatientRole,
            doctorId: effectiveDoctorId,
            date,
            reason
        });
    
        if (!effectivePatientLoggedIn) {
            setError("Please login to book an appointment.");
            return;
        }
    
        if (effectivePatientRole !== "PATIENT") {
            setError(`Only patients can book appointments. You are logged in as: ${effectivePatientRole || 'Unknown role'}`);
            return;
        }
    
        // Prevent booking in the past (include hour/minute if selected)
        const selectedDateOnly = date;
        if (!selectedDateOnly) {
            setError("Please select a valid date and time.");
            return;
        }
        const selectedDateTimeStr = time ? `${selectedDateOnly}T${time}:00` : `${selectedDateOnly}T00:00:00`;
        const selectedDateTime = new Date(selectedDateTimeStr);
        if (isNaN(selectedDateTime.getTime())) {
            setError("Please select a valid date and time.");
            return;
        }
        if (selectedDateTime.getTime() < Date.now()) {
            setError("Cannot book a past time slot. Please choose a future time.");
            return;
        }
    
        setSubmitting(true);
        try {
            // Extract date and time from inputs to match backend expectations
            // date: YYYY-MM-DD, time: HH:mm
            const [dateOnly] = selectedDateOnly.includes('T') ? selectedDateOnly.split('T') : [selectedDateOnly];
            const payload = {
                doctorId: effectiveDoctorId,
                date: dateOnly,
                time: (time || selectedDateTime.toTimeString().slice(0,5)),
                reason: reason || undefined,
                familyMemberId: familyMemberId ? Number(familyMemberId) : undefined
            };
    
            const bc = bcRef.current;
            const bookingPromise = onSubmit ? onSubmit(payload) : apiClient.bookAppointment(payload);
            const timeoutMs = 2000; // fast confirm within 2s
    
            const outcome: any = await Promise.race([
                bookingPromise.then((res: any) => ({ kind: 'ok', res })).catch((err: any) => ({ kind: 'err', err })),
                new Promise((resolve) => setTimeout(() => resolve({ kind: 'timeout' }), timeoutMs)),
            ]);
    
            if (outcome.kind === 'ok') {
                try {
                    bc?.postMessage({
                        type: 'appointment-booked',
                        id: outcome?.res?.appointmentId,
                        payload: {
                            doctorId: effectiveDoctorId,
                            doctorName: effectiveDoctorName,
                            date: dateOnly,
                            time: (time || selectedDateTime.toTimeString().slice(0,5)),
                            reason: reason || undefined,
                        },
                    });
                } catch {}
                try {
                    const key = `${effectiveDoctorId}:${dateOnly}`;
                    const localStorageKey = `slots_${key}`;
                    localStorage.removeItem(localStorageKey);
                    localStorage.removeItem(`${localStorageKey}_timestamp`);
                } catch {}
                // Removed inline success text; close quickly after broadcast
                setDate("");
                setReason("");
                onClose();
            } else if (outcome.kind === 'timeout') {
                // Optimistic quick close; keep booking in background
                try {
                    bc?.postMessage({
                        type: 'appointment-pending',
                        payload: {
                            doctorId: effectiveDoctorId,
                            doctorName: effectiveDoctorName,
                            date: dateOnly,
                            time: (time || selectedDateTime.toTimeString().slice(0,5)),
                            reason: reason || undefined,
                        },
                    });
                } catch {}
                // Removed inline "confirming" text; close and rely on status bar
                setDate("");
                setReason("");
                setTimeout(() => onClose(), 300);
                bookingPromise
                    .then((res: any) => {
                        try {
                            bc?.postMessage({
                                type: 'appointment-booked',
                                id: res?.appointmentId,
                                payload: {
                                    doctorId: effectiveDoctorId,
                                    date: dateOnly,
                                    time: (time || selectedDateTime.toTimeString().slice(0,5)),
                                    reason: reason || undefined,
                                },
                            });
                        } catch {}
                        try {
                            const key = `${effectiveDoctorId}:${dateOnly}`;
                            const localStorageKey = `slots_${key}`;
                            localStorage.removeItem(localStorageKey);
                            localStorage.removeItem(`${localStorageKey}_timestamp`);
                        } catch {}
                    })
                    .catch((err: any) => {
                        try {
                            bc?.postMessage({
                                type: 'appointment-failed',
                                error: err?.message || 'Booking failed',
                                payload: {
                                    doctorId: effectiveDoctorId,
                                    date: dateOnly,
                                    time: (time || selectedDateTime.toTimeString().slice(0,5)),
                                    reason: reason || undefined,
                                },
                            });
                        } catch {}
                    });
            } else {
                const raw = outcome?.err?.message || "Failed to book appointment";
                let friendly = raw;
                if (raw === 'You do not have permission to perform this action.') {
                    friendly = 'This doctor’s scheduling is managed by hospital staff. Please contact the hospital or choose a different doctor.';
                } else if (/invalid token|token has expired|authorization token is required/i.test(raw)) {
                    friendly = 'Your session has expired. Please log in again.';
                }
                setError(friendly);
            }
        } catch (err: any) {
            const raw = err?.message || "Failed to book appointment";
            let friendly = raw;
            if (raw === 'You do not have permission to perform this action.') {
                friendly = 'This doctor’s scheduling is managed by hospital staff. Please contact the hospital or choose a different doctor.';
            } else if (/invalid token|token has expired|authorization token is required/i.test(raw)) {
                friendly = 'Your session has expired. Please log in again.';
            }
            setError(friendly);
        } finally {
            setSubmitting(false);
        }
        };

    // Optimized time slot loading with aggressive caching and parallel requests
    useEffect(() => {
        const run = async () => {
            // Show an instant placeholder grid while fetching
            const mkLabel = (h: number) => ({
                hour: String(h).padStart(2, '0'),
                capacity: -1,
                bookedCount: 0,
                isFull: false,
                labelFrom: `${String(h).padStart(2, '0')}:00`,
                labelTo: `${String(h + 1).padStart(2, '0')}:00`,
            });
            const placeholder = Array.from({ length: 8 }, (_, i) => mkLabel(10 + i));
            setHourAvailability({ periodMinutes: 60, hours: placeholder });
            setAvailableTimes([]);
            setTime("");
            if (!effectiveDoctorId || !date) return;
            const [dateOnly] = date.includes('T') ? date.split('T') : [date];
            const key = `${effectiveDoctorId}:${dateOnly}`;

            // Check localStorage cache first (persistent across sessions)
            const localStorageKey = `slots_${key}`;
            const cachedData = localStorage.getItem(localStorageKey);
            const cacheTimestamp = localStorage.getItem(`${localStorageKey}_timestamp`);
            const isCacheValid = cacheTimestamp && (Date.now() - parseInt(cacheTimestamp)) < 10 * 60 * 1000; // 10 minutes cache

            if (isCacheValid && cachedData) {
                try {
                    const parsedData = JSON.parse(cachedData);
                    if (parsedData.slots) {
                        const times = parsedData.slots
                            .filter((s: any) => s.status === 'AVAILABLE')
                            .map((s: any) => String(s.time).slice(0,5));
                        setAvailableTimes(Array.from(new Set(times)).sort() as string[]);
                    }
                    if (parsedData.availability) {
                        setHourAvailability(parsedData.availability);
                    }
                    // Show cached instantly, but continue to fetch fresh in background
                } catch (e) {
                    console.warn('Invalid cached slot data, fetching fresh');
                }
            }

            // Serve in-memory cached data instantly if available
            const cachedSlots = cacheRef.current.slots.get(key);
            const cachedAvail = cacheRef.current.availability.get(key);
            if (cachedSlots || cachedAvail) {
                if (cachedSlots) {
                    const times = cachedSlots
                        .filter((s: any) => s.status === 'AVAILABLE')
                        .map((s: any) => String(s.time).slice(0,5));
                    setAvailableTimes(Array.from(new Set(times)).sort());
                }
                if (cachedAvail) setHourAvailability(cachedAvail);
            }

            setLoadingAvail(true);
            const mySeq = ++fetchSeqRef.current;

            // Instant fallback: show a generic hour grid so users can pick quickly
            if (!hourAvailability) {
                const mkLabel = (h: number) => ({
                    hour: String(h).padStart(2, '0'),
                    capacity: -1,
                    bookedCount: 0,
                    isFull: false,
                    labelFrom: `${String(h).padStart(2, '0')}:00`,
                    labelTo: `${String(h + 1).padStart(2, '0')}:00`,
                });
                const fallbackHours = Array.from({ length: 8 }, (_, i) => mkLabel(10 + i)); // 10:00–18:00
                setHourAvailability({ periodMinutes: 60, hours: fallbackHours });
            }
            
            // Retry mechanism for failed requests - OPTIMIZED for speed
            const fetchWithRetry = async (retries = 1) => { // Reduced from 2 to 1 retry
                for (let attempt = 0; attempt <= retries; attempt++) {
                    try {
                        const combinedData = await Promise.race([
                            Promise.all([
                                apiClient.getSlotsAndAvailability({ doctorId: effectiveDoctorId, date: dateOnly }).catch(() => null),
                                apiClient.getSlotInsights({ doctorId: effectiveDoctorId, date: dateOnly }).catch(() => null),
                            ]).then(([avail, insights]) => ({ avail, insights })),
                            new Promise((_, reject) => 
                                setTimeout(() => reject(new Error('Request timeout')), 2000) // Reduced from 3s to 2s
                            )
                        ]);
                        return combinedData;
                    } catch (error) {
                        if (attempt === retries) throw error;
                        console.warn(`Attempt ${attempt + 1} failed, retrying...`, error);
                        await new Promise(resolve => setTimeout(resolve, 500)); // Reduced from 1s to 500ms
                    }
                }
            };
            
            try {
                const combinedData = await fetchWithRetry() as any;
                
                if (mySeq !== fetchSeqRef.current) return; // ignore stale responses
                
                // Cache the data in memory
                const slotsArr = Array.isArray(combinedData?.avail?.slots) ? combinedData.avail.slots : [];
                cacheRef.current.slots.set(key, slotsArr);
                const availToUse: HourAvailabilityData | null = (combinedData?.insights?.availability) || (combinedData?.avail?.availability) || null;
                if (availToUse) cacheRef.current.availability.set(key, availToUse);
                
                // Cache in localStorage for persistence
                const cacheData = {
                    slots: slotsArr,
                    availability: availToUse
                };
                localStorage.setItem(localStorageKey, JSON.stringify(cacheData));
                localStorage.setItem(`${localStorageKey}_timestamp`, Date.now().toString());
                
                // Fetch doctor working hours and filter available times to fit day window
                const dayIdx = new Date(dateOnly).getDay();
                let whForDay: { start: string; end: string } | null = null;
                try {
                    const whList = await apiClient.getPublicDoctorWorkingHours(effectiveDoctorId);
                    const found = Array.isArray(whList) ? whList.find((wh: any) => wh.dayOfWeek === dayIdx) : null;
                    if (found && found.startTime && found.endTime) {
                        whForDay = { start: String(found.startTime).slice(0,5), end: String(found.endTime).slice(0,5) };
                    }
                } catch {}
                setWorkingHoursForDay(whForDay);

                // Set data and apply timing filter when available
                const rawTimes = (combinedData?.avail?.availableTimes) || [];
                const filterByWH = (times: string[]) => {
                    if (!whForDay) return times;
                    const toMin = (t: string) => { const [hh, mm] = t.split(':').map(Number); return hh * 60 + mm; };
                    const whStart = toMin(whForDay.start);
                    const whEnd = toMin(whForDay.end);
                    return times.filter((t) => {
                        const m = toMin(t);
                        return m >= whStart && m < whEnd; // start inclusive, end exclusive
                    });
                };
                setAvailableTimes(filterByWH(rawTimes));
                // Filter hour availability to fit working hours window
                const filterHoursByWH = (hours: { hour: string; labelFrom: string; labelTo: string; capacity: number; bookedCount: number; isFull: boolean }[]) => {
                    if (!whForDay) return hours;
                    const toMin = (t: string) => { const [hh, mm] = t.split(':').map(Number); return hh * 60 + mm; };
                    const whStart = toMin(whForDay.start);
                    const whEnd = toMin(whForDay.end);
                    return hours.filter(h => {
                        const hourStartMin = Number(h.hour) * 60;
                        const hourEndMin = hourStartMin + 60;
                        return hourStartMin >= whStart && hourEndMin <= whEnd;
                    });
                };
                const av = availToUse as HourAvailabilityData | null;
                if (av) {
                  const filteredHours = filterHoursByWH(av.hours);
                  setHourAvailability({ periodMinutes: av.periodMinutes, hours: filteredHours });
                }
            } catch (e: any) {
                console.error('Failed to load slots/availability', e);
                if (mySeq === fetchSeqRef.current) {
                    // Show user-friendly error message and try to use cached data
                    if (e?.message === 'Request timeout') {
                        console.warn('Request timed out, showing cached data if available');
                        // Try to show any cached data we have
                        const cachedSlots = cacheRef.current.slots.get(key);
                        if (cachedSlots && cachedSlots.length > 0) {
                            const times = cachedSlots
                                .filter((s: any) => s.status === 'AVAILABLE')
                                .map((s: any) => String(s.time).slice(0,5));
                            setAvailableTimes(Array.from(new Set(times)).sort());
                        }
                        // Ensure we at least have a generic hour grid visible
                        if (!hourAvailability) {
                            const mkLabel = (h: number) => ({
                                hour: String(h).padStart(2, '0'),
                                capacity: -1,
                                bookedCount: 0,
                                isFull: false,
                                labelFrom: `${String(h).padStart(2, '0')}:00`,
                                labelTo: `${String(h + 1).padStart(2, '0')}:00`,
                            });
                            const fallbackHours = Array.from({ length: 8 }, (_, i) => mkLabel(10 + i));
                            setHourAvailability({ periodMinutes: 60, hours: fallbackHours });
                        }
                    } else {
                        setAvailableTimes([]);
                        // Provide generic fallback grid instead of spinner
                        const mkLabel = (h: number) => ({
                            hour: String(h).padStart(2, '0'),
                            capacity: -1,
                            bookedCount: 0,
                            isFull: false,
                            labelFrom: `${String(h).padStart(2, '0')}:00`,
                            labelTo: `${String(h + 1).padStart(2, '0')}:00`,
                        });
                        const fallbackHours = Array.from({ length: 8 }, (_, i) => mkLabel(10 + i));
                        setHourAvailability({ periodMinutes: 60, hours: fallbackHours });
                    }
                }
            } finally {
                if (mySeq === fetchSeqRef.current) {
                    setLoadingAvail(false);
                }
            }
        };
        run();
    }, [effectiveDoctorId, date]);

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
			<div className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-xl bg-white text-gray-900 shadow-xl">
				<div className="sticky top-0 bg-white px-6 py-4 border-b flex items-center justify-between">
					<h2 className="text-lg font-semibold">Book Appointment</h2>
					<button onClick={onClose} className="text-gray-400 hover:text-gray-600">
						<svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
							<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
						</svg>
					</button>
				</div>

				<div className="p-6">
					{/* Doctor Info Section */}
					<div className="flex items-center gap-4 mb-6 p-4 bg-blue-50 rounded-xl border border-blue-100">
						<div className="w-16 h-16 rounded-full bg-blue-100 flex items-center justify-center text-3xl overflow-hidden shrink-0 border-2 border-white shadow-sm">
							{profilePic ? (
								// eslint-disable-next-line @next/next/no-img-element
								<img src={profilePic} alt={doctorDisplayName} className="w-full h-full object-cover" />
							) : (
								"👨‍⚕️"
							)}
						</div>
						<div>
							<h3 className="text-lg font-bold text-gray-900">Dr. {doctorDisplayName}</h3>
							<p className="text-sm text-blue-700 font-medium">{doctor?.doctorProfile?.specialization || "Specialist"}</p>
							{effectiveDoctorName && (
								<p className="text-xs text-gray-500 mt-0.5">{effectiveDoctorName}</p>
							)}
						</div>
					</div>

					{!effectivePatientLoggedIn ? (
						<div className="text-center py-8 px-4">
							<div className="w-16 h-16 bg-yellow-100 text-yellow-600 rounded-full flex items-center justify-center mx-auto mb-4">
								<svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 15v2m0 0v2m0-2h2m-2 0H10m11 4a9 9 0 11-18 0 9 9 0 0118 0z" />
								</svg>
							</div>
							<h3 className="text-lg font-bold text-gray-900 mb-2">Sign in Required</h3>
							<p className="text-gray-600 mb-6">Please sign in as a patient to book an appointment with Dr. {doctorDisplayName}.</p>
							<div className="space-y-3">
								<Link
									href={`/login?redirect=${typeof window !== 'undefined' ? encodeURIComponent((() => {
										const url = new URL(window.location.href);
										if (effectiveDoctorId) url.searchParams.set('bookDoctorId', String(effectiveDoctorId));
										return url.toString();
									})()) : ''}`}
									className="block w-full py-3 px-4 bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl transition-colors shadow-md text-center"
								>
									Sign In / Register
								</Link>
								<button
									onClick={onClose}
									className="block w-full py-3 px-4 bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium rounded-xl transition-colors w-full"
								>
									Cancel
								</button>
							</div>
						</div>
					) : effectivePatientRole !== "PATIENT" ? (
						<div className="text-center py-8 px-4">
							<div className="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4">
								<svg className="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
									<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
								</svg>
							</div>
							<h3 className="text-lg font-bold text-gray-900 mb-2">Patient Account Needed</h3>
							<p className="text-gray-600 mb-6">You are currently logged in as a <strong>{effectivePatientRole}</strong>. Only patient accounts can book appointments.</p>
							<button
								onClick={onClose}
								className="block w-full py-3 px-4 bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium rounded-xl transition-colors"
							>
								Close
							</button>
						</div>
					) : (
						<form onSubmit={handleSubmit} className="space-y-4">
					<div>
					<label className="block text-sm font-medium mb-1">Date</label>
					<input
						type="date"
						value={date}
						onChange={(e) => setDate(e.target.value)}
						className="w-full rounded-lg border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
						required
					/>

                    <div className="mt-3">
                        <label className="block text-sm font-medium mb-1">Time (IST)</label>
                        {availableTimes.length ? (
                            <select
                                value={time}
                                onChange={(e) => setTime(e.target.value)}
                                className="w-full rounded-lg border border-gray-300 px-3 py-2 bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                required
                            >
                                <option value="" disabled>
                                    Select an available time
                                </option>
                                {availableTimes.map((t) => (
                                    <option key={t} value={t}>{t}</option>
                                ))}
                            </select>
                        ) : (
                            <HourAvailabilityGrid
                                availability={hourAvailability}
                                date={date}
                                selectedTime={time}
                                onSelect={(h) => {
                                    // Allow selecting hour from grid; if specific times are available, pick the first.
                                    const matchingTimes = availableTimes.filter((t) => t.startsWith(h));
                                    if (matchingTimes.length > 0) {
                                        setTime(matchingTimes[0]);
                                    } else {
                                        // No specific times list — default to hour start to enable booking
                                        setTime(`${h}:00`);
                                    }
                                }}
                            />
                        )}
                        <div className="text-xs text-gray-500 mt-1">
                            {loadingAvail
                                ? (
                                    <div className="space-y-1">
                                        <div className="flex items-center space-x-2">
                                            <div className="animate-spin rounded-full h-3 w-3 border-b border-blue-600"></div>
                                            <span>Loading available slots...</span>
                                        </div>
                                        <div className="text-xs text-gray-400">
                                            If this takes too long, we'll show cached data if available
                                        </div>
                                    </div>
                                )
                                : availableTimes.length
                                    ? 'Select from published availability. All times are shown in IST.'
                                    : 'Pick an hour — we will assign the next available sub‑slot inside that hour based on the doctor\'s slot period. All times are in IST.'}
                        </div>
                    </div>
					</div>
					{familyMembers.length > 0 && (
					<div>
						<label className="block text-sm font-medium mb-1" htmlFor="booking-for">Appointment for</label>
						<select
							id="booking-for"
							value={familyMemberId}
							onChange={(e) => setFamilyMemberId(e.target.value)}
							className="w-full rounded-lg border border-gray-300 px-3 py-2 bg-white text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
						>
							<option value="">Myself</option>
							{familyMembers.map((m: any) => (
								<option key={m.id} value={m.id}>{m.name} ({m.relation})</option>
							))}
						</select>
					</div>
					)}
					<div>
						<label className="block text-sm font-medium mb-1">Reason (optional)</label>
						<textarea
							className="w-full min-h-[90px] rounded-lg border border-gray-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
							placeholder="Describe your concern briefly"
							value={reason}
							onChange={(e) => setReason(e.target.value)}
						/>
					</div>

			{/* Debug info - remove in production */}
			{process.env.NODE_ENV === 'development' && (
				<div className="text-xs text-gray-500 bg-gray-100 p-2 rounded">
					Debug: Logged in: {effectivePatientLoggedIn ? 'Yes' : 'No'}, Role: {effectivePatientRole || 'None'}
				</div>
			)}

					{error && <div className="text-sm text-red-600">{error}</div>}
					{success && <div className="text-sm text-green-600">{success}</div>}

							<div className="flex justify-end gap-3 pt-2">
								<button
									type="button"
									onClick={onClose}
									className="px-4 py-2 rounded-lg border border-gray-300 hover:bg-gray-50"
								>
									Cancel
								</button>
								<button
									type="submit"
									disabled={submitting || !time || !date}
									className="px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
								>
									{submitting ? "Booking..." : "Book Appointment"}
								</button>
							</div>
						</form>
					)}
				</div>
			</div>
		</div>
	);
}

// Grid of hour cards showing availability and allowing selection
function HourAvailabilityGrid({ availability, date, selectedTime, onSelect }: { availability: { periodMinutes: number; hours: { hour: string; capacity: number; bookedCount: number; isFull: boolean; labelFrom: string; labelTo: string }[] } | null; date: string; selectedTime?: string | null; onSelect: (hour: string) => void }) {
    if (!date) {
        return <div className="text-sm text-gray-500">Select a date to see available slots.</div>;
    }
    if (!availability) {
        return (
            <div className="flex items-center justify-center py-8">
                <div className="flex items-center space-x-2 text-gray-500">
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-blue-600"></div>
                    <span className="text-sm">Loading availability...</span>
                </div>
                <div className="text-xs text-gray-400 mt-2">
                    This may take a few moments. Please wait...
                </div>
            </div>
        );
    }
    const { hours } = availability;
    if (!hours?.length) {
        return <div className="text-sm text-gray-500">No availability published for this date.</div>;
    }

    return (
        <div className="grid grid-cols-2 gap-3">
            {hours.map(h => {
                const disabled = h.isFull;
                const isSelected = selectedTime ? String(selectedTime).slice(0,2) === h.hour : false;
                const slotsLeft = Math.max(0, h.capacity - h.bookedCount);
                return (
                    <button
                        key={h.hour}
                        type="button"
                        disabled={disabled}
                        onClick={() => onSelect(h.hour)}
                        aria-pressed={isSelected}
                        className={`text-left px-3 py-2 rounded-lg border ${disabled ? 'bg-gray-100 text-gray-400 border-gray-200 cursor-not-allowed' : isSelected ? 'bg-blue-50 border-blue-600 ring-2 ring-blue-200' : 'hover:bg-blue-50 border-gray-300'}`}
                    >
                        <div className="font-semibold">{h.labelFrom} - {h.labelTo}</div>
                        <div className={`text-sm ${disabled ? 'text-gray-500' : isSelected ? 'text-blue-700' : 'text-green-700'}`}>
                            {disabled ? 'Unavailable' : isSelected ? 'Selected' : 'Available'}
                        </div>
                        <div className="mt-1 text-xs text-gray-600">
                            {h.bookedCount}/{h.capacity} booked{slotsLeft > 0 ? ` • ${slotsLeft} left` : ''}
                        </div>
                    </button>
                );
            })}
        </div>
    );
}


// removed stray duplicate realtime and overlay code
