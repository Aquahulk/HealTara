"use client";
import { useCallback, useEffect, useState } from "react";
import { X, Zap, Stethoscope, Star, RefreshCw } from "lucide-react";
import { API_BASE_URL } from "@/lib/api";

// API_BASE_URL is the API origin (no /api suffix); normalize so an env
// override that already includes /api does not double it.
const apiBase = API_BASE_URL.replace(/\/+$/, "").replace(/\/api$/, "") + "/api";

export default function HospitalInstantBook({ hospital, onClose, onPickDoctor }: {
  hospital: any; onClose: () => void; onPickDoctor: (doctor: any) => void;
}) {
  const [docs, setDocs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: { cancelled: boolean }) => {
    setLoading(true); setError("");
    try {
      const res = await fetch(`${apiBase}/hospitals/${hospital.id}/doctors`, { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
      const raw = data.doctors || data.data || [];
      const seen = new Set<any>();
      const list = raw
        .map((d: any) => ({ ...(d.doctor || d), department: d.department || null }))
        .filter((d: any) => d?.id && !seen.has(d.id) && seen.add(d.id));
      if (!signal?.cancelled) setDocs(list);
    } catch {
      if (!signal?.cancelled) setError("Could not load doctors. Please try again.");
    } finally { if (!signal?.cancelled) setLoading(false); }
  }, [hospital.id]);

  useEffect(() => {
    const signal = { cancelled: false };
    load(signal);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { signal.cancelled = true; window.removeEventListener("keydown", onKey); };
  }, [load, onClose]);

  return (
    <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center" role="dialog" aria-label={`Book instantly at ${hospital.name}`}>
      <div className="absolute inset-0 bg-black/55 backdrop-blur-[2px]" onClick={onClose} />
      <div className="relative w-full sm:max-w-lg max-h-[86vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] bg-white shadow-2xl">
        <div className="sticky top-0 bg-gradient-to-r from-emerald-500 to-blue-600 px-5 py-4 text-white rounded-t-[28px]">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-emerald-100"><Zap className="w-3.5 h-3.5" /> Book Instantly</p>
              <h3 className="text-lg font-extrabold leading-tight">{hospital.name}</h3>
              <p className="text-xs text-blue-100">Pick a doctor — live slots open next</p>
            </div>
            <button onClick={onClose} aria-label="Close" className="rounded-full bg-white/20 p-2 hover:bg-white/30"><X className="w-4 h-4" /></button>
          </div>
        </div>
        <div className="p-4 space-y-2">
          {loading && [1,2,3].map(i => <div key={i} className="h-16 rounded-2xl bg-gray-100 animate-pulse" />)}
          {!loading && error && (
            <div className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700">
              <p>{error}</p>
              <button onClick={() => load()} className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-3 py-1.5 text-xs font-bold text-white active:scale-95">
                <RefreshCw className="w-3.5 h-3.5" /> Retry
              </button>
            </div>
          )}
          {!loading && !error && docs.length === 0 && (
            <div className="py-8 text-center">
              <Stethoscope className="mx-auto mb-2 h-8 w-8 text-gray-300" />
              <p className="text-sm font-semibold text-gray-700">No doctors listed for instant booking yet</p>
              <p className="text-xs text-gray-500">Visit the hospital page or check back soon.</p>
            </div>
          )}
          {docs.map((d: any) => {
            const p = d.doctorProfile || {};
            const rawName = d.name || (d.email || "Doctor").split("@")[0].split("+")[0].replace(/[._-]/g, " ").replace(/\d{4,}/g, "").trim() || "Doctor";
            const name = rawName.replace(/^dr\.?\s+/i, "");
            return (
              <div key={d.id} className="flex items-center gap-3 rounded-2xl border border-gray-100 bg-white p-3 shadow-sm">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-blue-600 font-bold text-white">
                  {name.charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold capitalize text-gray-900">Dr. {name}</p>
                  <p className="truncate text-xs text-gray-500">{p.specialization || "General"}{p.qualifications ? ` · ${p.qualifications}` : ""}{d.department?.name ? ` · ${d.department.name}` : ""}</p>
                  <p className="mt-0.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
                    {p.consultationFee ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">₹{p.consultationFee}</span> : null}
                    {p.experience ? <span className="rounded-full bg-gray-100 px-2 py-0.5 text-gray-600">{p.experience} yrs</span> : null}
                    {d.rating ? <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-amber-700"><Star className="w-3 h-3" />{Number(d.rating).toFixed(1)}</span> : null}
                  </p>
                </div>
                <button onClick={() => onPickDoctor(d)}
                  className="shrink-0 rounded-xl bg-gradient-to-r from-emerald-500 to-blue-600 px-3.5 py-2.5 text-xs font-bold text-white shadow active:scale-95">
                  Book Slot
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
