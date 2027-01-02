"use client";

// Right-side detail panel (desktop) / full-screen detail sheet (mobile).
// This is the ONLY detail surface opened from a homepage doctor/hospital
// card click — no modal/popup. No spring/opacity animation loop: it mounts
// once per selected entity and stays stable (flicker fix 2027-01-01).

import React, { useEffect } from "react";
import {
  X, MapPin, Stethoscope, Building2, Calendar, Clock, Shield,
  ExternalLink, Navigation, Phone, Languages, CreditCard, Users,
} from "lucide-react";
import Link from "next/link";
import { EnhancedRatingDisplay } from "./SimpleRatingDisplay";
import { doctorMicrositeUrl, customSubdomainUrl, shouldUseSubdomainNav } from "@/lib/subdomain";
import SaveButton from "./SaveButton";

interface EntityInfoPopupProps {
  entity: any;
  type: "doctor" | "hospital" | null;
  onClose: () => void;
  onBook?: (doctor: any) => void;
  top?: number;
}

const toList = (v: any): string[] =>
  Array.isArray(v) ? v.filter(Boolean).map(String)
  : typeof v === "string" && v.trim() ? v.split(",").map((x) => x.trim()).filter(Boolean)
  : [];

export default function EntityInfoPopup({ entity, type, onClose, onBook, top = 64 }: EntityInfoPopupProps) {
  useEffect(() => {
    if (!entity || !type) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [entity, type, onClose]);

  if (!entity || !type) return null;

  const isDoctor = type === "doctor";
  const profile = isDoctor ? (entity.doctorProfile || {}) : (entity.profile?.general || {});

  const toTitle = (s: string) =>
    s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();
  // Doctor name: real name -> slug -> email handle. Never clinicName.
  const name = isDoctor
    ? (entity.name || (profile.slug ? toTitle(profile.slug) : toTitle(String(entity.email || "Doctor").split("@")[0])))
    : (entity.name || "Hospital");
  const initials = name.replace(/^Dr\.?\s*/i, "").split(/\s+/).slice(0, 2)
    .map((w: string) => w[0]).join("").toUpperCase() || "HT";

  const image = isDoctor ? profile.profileImage : (profile.logoUrl || entity.logoUrl);
  const specialization = isDoctor ? (profile.specialization || "Specialist") : "Multi-Specialty Hospital";
  const qualifications = isDoctor ? profile.qualifications : null;
  const verified = isDoctor
    ? (profile.verificationStatus === "APPROVED" || profile.isVerified === true)
    : true;
  const experience = isDoctor ? profile.experience : null;
  const fee = isDoctor ? profile.consultationFee : null;
  const hospital = isDoctor ? entity.hospital : null;
  const clinicName = isDoctor ? profile.clinicName : null;
  const location = isDoctor
    ? [profile.city, profile.state].filter(Boolean).join(", ")
    : [entity.city, entity.state].filter(Boolean).join(", ");
  const address = isDoctor ? profile.clinicAddress : entity.address;
  const phone = isDoctor ? profile.phone : entity.phone;
  const languages = toList(profile.languages ?? entity.languages);
  const cashless = toList(profile.cashlessInsurers ?? entity.cashlessInsurers);
  const nextSlot = entity.nextSlot ?? profile.nextSlot;
  const queue = entity.queueCount ?? profile.queueCount;
  const about = isDoctor ? profile.about : (profile.description || entity.description);
  const services: string[] = isDoctor ? toList(profile.services) : [];
  const slug = isDoctor ? profile.slug : entity.subdomain;
  const lat = isDoctor ? profile.latitude : entity.latitude;
  const lon = isDoctor ? profile.longitude : entity.longitude;
  const deptCount = !isDoctor ? (entity._count?.departments || 0) : 0;
  const docCount = !isDoctor ? (entity._count?.doctors ?? entity.doctors?.length ?? 0) : 0;

  const profileHref = isDoctor
    ? (slug ? (shouldUseSubdomainNav() ? doctorMicrositeUrl(slug) : `/doctor-site/${slug}`)
        : hospital ? `/hospital-site/${hospital.id}` : null)
    : (slug && shouldUseSubdomainNav() ? customSubdomainUrl(slug) : `/hospital-site/${entity.id}`);

  const row = (icon: React.ReactNode, label: string, value: React.ReactNode) => (
    <div className="flex items-start gap-2.5 text-sm">
      <span className="mt-0.5 shrink-0 text-teal-700">{icon}</span>
      <p className="min-w-0 text-slate-700">
        <span className="font-semibold text-slate-900">{label}: </span>{value}
      </p>
    </div>
  );
  const notListed = <span className="text-slate-500">Not listed yet</span>;

  return (
    <aside
      key={`${type}-${entity.id}`}
      role="dialog" aria-modal="false"
      aria-label={`${isDoctor ? "Dr. " : ""}${name} details`}
      className="fixed inset-0 z-[70] flex h-[100dvh] w-full flex-col overflow-hidden border-l border-slate-200 bg-white text-slate-900 shadow-2xl sm:left-auto sm:w-[380px] lg:top-16 lg:h-[calc(100dvh-64px)] lg:w-[340px] xl:w-[360px]"
    >
      {/* Header */}
      <div className="relative shrink-0 bg-slate-900 px-4 pb-4 pt-4 text-white">
        <div className="absolute right-3 top-3 flex items-center gap-2">
          <SaveButton entityType={isDoctor ? "doctor" : "hospital"} entityId={entity.id} />
          <button onClick={onClose} aria-label="Close details"
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-full bg-white/15 font-semibold text-white transition hover:bg-white/25">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex items-start gap-4 pr-24">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt={name} className="h-16 w-16 shrink-0 rounded-xl object-cover ring-2 ring-white/40" />
          ) : (
            <div aria-hidden className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-teal-700 text-xl font-bold tracking-wide text-white ring-2 ring-white/40">
              {initials}
            </div>
          )}
          <div className="min-w-0 pt-1">
            <h2 className="text-xl font-bold leading-tight text-white">{isDoctor ? `Dr. ${name}` : name}</h2>
            <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-teal-200">
              {isDoctor ? <Stethoscope className="h-4 w-4 shrink-0" /> : <Building2 className="h-4 w-4 shrink-0" />}
              {specialization}
            </p>
            {qualifications && <p className="mt-0.5 text-sm text-slate-200">{qualifications}</p>}
            {verified && (
              <span className="mt-2 inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                <Shield className="h-3 w-3" /> Verified
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable details — everything visible, labelled, high contrast */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5">
          <EnhancedRatingDisplay entityType={isDoctor ? "doctor" : "hospital"} entityId={String(entity.id)} size="md" showDistribution />
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          {isDoctor ? (
            <>
              <div className="rounded-lg border border-blue-100 bg-blue-50 p-2.5">
                <p className="text-base font-extrabold text-blue-800">{experience ? `${experience} yrs` : "—"}</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-blue-700">Experience</p>
              </div>
              <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-2.5">
                <p className="text-base font-extrabold text-emerald-800">{typeof fee === "number" ? `₹${fee}` : "—"}</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">Consultation fee</p>
              </div>
              <div className="rounded-lg border border-violet-100 bg-violet-50 p-2.5">
                <p className="truncate text-sm font-extrabold text-violet-800">{nextSlot ? String(nextSlot) : "Check slots"}</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-violet-700">Availability</p>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-lg border border-blue-100 bg-blue-50 p-2.5">
                <p className="text-base font-extrabold text-blue-800">{deptCount}</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-blue-700">Departments</p>
              </div>
              <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-2.5">
                <p className="text-base font-extrabold text-emerald-800">{docCount}</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">Doctors</p>
              </div>
              <div className="rounded-lg border border-violet-100 bg-violet-50 p-2.5">
                <p className="text-base font-extrabold text-violet-800">24/7</p>
                <p className="text-[10px] font-bold uppercase tracking-wide text-violet-700">Emergency</p>
              </div>
            </>
          )}
        </div>

        <div className="mt-5 space-y-3">
          {isDoctor && row(<Building2 className="h-4 w-4" />, hospital ? "Hospital" : "Clinic",
            hospital?.name || clinicName || notListed)}
          {row(<MapPin className="h-4 w-4" />, "Location", location || notListed)}
          {row(<Navigation className="h-4 w-4" />, "Address", address || notListed)}
          {isDoctor && row(<Clock className="h-4 w-4" />, "Next slot",
            nextSlot ? String(nextSlot) : "Tap Book Now to see live slots")}
          {isDoctor && typeof queue === "number" &&
            row(<Users className="h-4 w-4" />, "Live queue", `${queue} waiting`)}
          {row(<Languages className="h-4 w-4" />, "Languages",
            languages.length ? languages.join(", ") : notListed)}
          {row(<CreditCard className="h-4 w-4" />, "Cashless / insurance",
            cashless.length ? cashless.join(", ") : notListed)}
          {phone && row(<Phone className="h-4 w-4" />, "Phone",
            <a href={`tel:${phone}`} className="font-semibold text-teal-700 underline">{phone}</a>)}
        </div>

        {about && typeof about === "string" && (
          <div className="mt-5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">About</h3>
            <p className="mt-1 text-sm leading-relaxed text-slate-700">{about.slice(0, 400)}{about.length > 400 ? "…" : ""}</p>
          </div>
        )}

        {services.length > 0 && (
          <div className="mt-5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-900">Services</h3>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {services.slice(0, 10).map((s, i) => (
                <span key={i} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-800">{s}</span>
              ))}
            </div>
          </div>
        )}

        {Number.isFinite(lat) && Number.isFinite(lon) && (
          <a href={`https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`} target="_blank" rel="noopener noreferrer"
            className="mt-5 flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-blue-200 bg-blue-50 text-sm font-bold text-blue-800 transition hover:bg-blue-100">
            <Navigation className="h-4 w-4" /> Get Directions
          </a>
        )}
      </div>

      {/* Fixed actions */}
      <div className="shrink-0 border-t border-slate-200 bg-white px-5 py-3">
        <div className="flex gap-2">
          <button onClick={onClose}
            className="min-h-[48px] rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 transition hover:bg-slate-50">
            Back
          </button>
          {profileHref && (
            <Link href={profileHref}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-sm font-bold text-slate-800 transition hover:bg-slate-50">
              <ExternalLink className="h-4 w-4" /> Full Profile
            </Link>
          )}
          {isDoctor && (
            <button onClick={() => onBook?.(entity)}
              className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800">
              <Calendar className="h-4 w-4" /> Book Now
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
