"use client";

// ============================================================================
// HealTara Doctor Card — hospital-card style (user 2027-01-02: "Give me the
// doctors card like hospital cards not this large one").
// Mirrors the homepage hospital card: white rounded-xl, p-4, 56px avatar,
// name + specialty chip + location, stat chips, rating row, footer actions.
// Keeps doctor details: reviews/rating, fee, experience, Book + WhatsApp.
// No popup/modal in this card: click opens ONLY the right-side panel on
// desktop / full-screen sheet on mobile (EntityInfoPopup in the page).
// Previous large detailed card preserved commented-out below; demo data
// untouched; fields render only when present (never fabricated).
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Doctor } from "@/lib/api";
import SaveButton from "@/components/SaveButton";
import { MapPin, Shield, Stethoscope, Calendar, MessageCircle, Clock, Users, Languages, CreditCard } from "lucide-react";

interface DoctorOyoCardProps {
  doctor: Doctor & { hospital?: { id: number; name: string; subdomain?: string } | null };
  onBookAppointment?: () => void;
  searchQuery?: string;
  /** @deprecated No popup anymore; click always goes to onCardClick (right
      panel / mobile sheet) or the profile page. Kept for call-site compat. */
  openRichOnTap?: boolean;
  onCardClick?: () => void;
}

export default function DoctorOyoCard({ doctor, onBookAppointment, searchQuery, onCardClick }: DoctorOyoCardProps) {
  const [rating, setRating] = useState<{ averageRating: number; totalReviews: number } | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const profile: any = doctor.doctorProfile || {};
  const hospital = doctor.hospital;
  const emailName = (doctor?.email || "").split("@")[0];
  const toTitle = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();
  const displayName = (doctor as any).name || (profile.slug ? toTitle(profile.slug) : toTitle(emailName));
  const initials = displayName.replace(/^Dr\.?\s*/i, "").split(/\s+/).slice(0, 2).map((w: string) => w[0]).join("").toUpperCase() || "Dr";
  const verified = profile.verificationStatus === "APPROVED" || profile.isVerified === true;
  const fee = profile.consultationFee;
  const location = [profile.city, profile.state].filter(Boolean).join(", ");
  const place = hospital ? hospital.name : profile.clinicName || "Clinic";
  const distance = (doctor as any).distanceKm ?? profile.distanceKm;
  const languages: string[] = profile.languages || (doctor as any).languages || [];
  const nextSlot = (doctor as any).nextSlot || profile.nextSlot;
  const queue = (doctor as any).queueCount ?? profile.queueCount;
  const cashless: string[] = profile.cashlessInsurers || (doctor as any).cashlessInsurers || [];
  const profileLink = profile.slug ? `/doctor-site/${profile.slug}` : hospital ? `/hospital-site/${hospital.id}` : null;
  const waNumber = process.env.NEXT_PUBLIC_HEALTARA_WHATSAPP_NUMBER;
  const waHref = waNumber
    ? `https://wa.me/${waNumber.replace(/\D/g, "")}?text=${encodeURIComponent(`Namaste, I want to book Dr. ${displayName} (${profile.specialization || "doctor"}) on HealTara`)}`
    : null;

  useEffect(() => {
    const el = cardRef.current; if (!el) return; let fired = false;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (!fired && e.isIntersecting) { fired = true;
        import("@/lib/api").then(({ apiClient }) => apiClient.trackDoctorView(doctor.id).catch(() => {}));
        observer.unobserve(el); } });
    }, { threshold: 0.5 });
    observer.observe(el); return () => observer.disconnect();
  }, [doctor.id]);

  useEffect(() => { // rating/reviews (real data only)
    let alive = true;
    fetch(`/api/ratings?entityType=doctor&entityId=${doctor.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { const data = d?.data ?? d; if (alive && data && typeof data.averageRating === "number") setRating(data); })
      .catch(() => {});
    return () => { alive = false; };
  }, [doctor.id]);

  const openDetails = () => {
    if (onCardClick) { onCardClick(); return; }
    if (profileLink) window.location.href = profileLink;
  };
  const book = () => {
    onBookAppointment?.();
    import("@/lib/api").then(({ apiClient }) => {
      apiClient.trackDoctorClick(doctor.id, "book", searchQuery || undefined).catch(() => {});
      if (searchQuery) apiClient.trackSearch(searchQuery, { topDoctorIds: [doctor.id] }).catch(() => {});
    });
  };
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const hasReviews = !!rating && rating.totalReviews > 0;
  const chip = "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border";

  return (
    <article ref={cardRef} role="button" tabIndex={0}
      onClick={(e) => { e.stopPropagation(); openDetails(); }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetails(); } }}
      aria-label={`View Dr. ${displayName} details`}
      className="group relative h-full w-full cursor-pointer overflow-hidden rounded-xl border border-gray-100 bg-white shadow-md transition-all duration-300 hover:shadow-xl">
      <div className="absolute top-2.5 right-2.5 z-20" onClick={stop}><SaveButton entityType="doctor" entityId={doctor.id} /></div>
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-teal-500/5 to-blue-500/5 opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      <div className="relative flex h-full flex-col p-4">
        {/* Doctor header — same as hospital card header */}
        <div className="mb-3 flex items-start gap-3">
          <div className="relative flex-shrink-0">
            <div className="h-14 w-14 overflow-hidden rounded-xl bg-gradient-to-br from-teal-400 to-blue-600 shadow-md ring-2 ring-white transition-all group-hover:ring-teal-300">
              {profile.profileImage ? (
                <Image src={profile.profileImage} alt={`Dr. ${displayName}`} width={56} height={56} loading="lazy" className="h-full w-full object-cover" />
              ) : (
                <div aria-hidden className="flex h-full w-full items-center justify-center text-base font-bold tracking-wide text-white">{initials}</div>
              )}
            </div>
            {verified && (
              <div className="absolute -bottom-1 -right-1 rounded-full border-2 border-white bg-teal-500 p-1 shadow" title="Verified doctor">
                <Shield className="h-2.5 w-2.5 text-white" />
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1 pt-0.5 pr-8">
            <h3 className="truncate text-sm font-bold text-gray-900 transition-colors group-hover:text-teal-700">Dr. {displayName}</h3>
            <div className="mt-1 inline-flex max-w-full items-center rounded-md border border-teal-100 bg-teal-50 px-2 py-0.5 text-teal-700">
              <Stethoscope className="mr-1 h-3 w-3 flex-shrink-0" />
              <span className="truncate text-[11px] font-semibold">{profile.specialization || "Specialist"}{profile.qualifications ? ` · ${profile.qualifications}` : ""}</span>
            </div>
            <div className="mt-1 flex items-center text-[11px] text-gray-500">
              <MapPin className="mr-1 h-3 w-3 flex-shrink-0 text-teal-400" />
              <span className="truncate">{place}{location ? ` · ${location}` : ""}{typeof distance === "number" ? ` · ${distance.toFixed(1)} km` : ""}</span>
            </div>
          </div>
        </div>

        {/* Stat chips — same as hospital card chips */}
        <div className="mb-3 flex flex-wrap gap-1.5">
          {typeof fee === "number"
            ? <span className={`${chip} border-emerald-100 bg-emerald-50 font-bold text-emerald-700`}>₹{fee} fee</span>
            : <span className={`${chip} border-gray-100 bg-gray-50 text-gray-500`}>Fee not set</span>}
          {profile.experience ? <span className={`${chip} border-blue-100 bg-blue-50 text-blue-700`}><Clock className="h-3 w-3" />{profile.experience} yrs exp</span> : null}
          {nextSlot && <span className={`${chip} border-green-100 bg-green-50 font-semibold text-green-700`}><Calendar className="h-3 w-3" />Next: {String(nextSlot)}</span>}
          {typeof queue === "number" && <span className={`${chip} border-indigo-100 bg-indigo-50 text-indigo-700`}><Users className="h-3 w-3" />{queue} in queue</span>}
          {cashless.length > 0 && <span className={`${chip} border-purple-100 bg-purple-50 text-purple-700`}><CreditCard className="h-3 w-3" />Cashless</span>}
          {languages.length > 0 && <span className={`${chip} border-slate-100 bg-slate-50 text-slate-600`}><Languages className="h-3 w-3" />{languages.join(", ")}</span>}
        </div>

        {/* Rating / reviews */}
        <div className="mb-3 flex items-center gap-1.5" aria-label={hasReviews ? `Rated ${rating!.averageRating.toFixed(1)} out of 5 from ${rating!.totalReviews} reviews` : "No ratings yet"}>
          <span className="text-sm leading-none tracking-[1px]">
            {[1,2,3,4,5].map((n) => <span key={n} className={hasReviews && n <= Math.round(rating!.averageRating) ? "text-amber-500" : "text-slate-300"}>★</span>)}
          </span>
          <span className="text-xs font-bold text-gray-900">{hasReviews ? rating!.averageRating.toFixed(1) : "New"}</span>
          <span className="truncate text-[11px] text-gray-500">{hasReviews ? `${rating!.totalReviews} patient review${rating!.totalReviews === 1 ? "" : "s"}` : "No patient reviews yet"}</span>
        </div>

        {/* Footer actions — hospital-card button style */}
        <div className="mt-auto flex gap-2" onClick={stop}>
          {onBookAppointment ? (
            <button onClick={book} className="flex min-h-[40px] flex-1 items-center justify-center rounded-lg bg-gradient-to-r from-emerald-600 to-blue-600 px-3 py-2 text-xs font-semibold text-white shadow transition-all hover:from-emerald-700 hover:to-blue-700">
              <Calendar className="mr-1.5 h-3.5 w-3.5" />Book
            </button>
          ) : (
            <button onClick={openDetails} className="flex min-h-[40px] flex-1 items-center justify-center rounded-lg bg-gradient-to-r from-emerald-600 to-blue-600 px-3 py-2 text-xs font-semibold text-white shadow transition-all hover:from-emerald-700 hover:to-blue-700">
              <Calendar className="mr-1.5 h-3.5 w-3.5" />Book
            </button>
          )}
          {waHref ? (
            <a href={waHref} target="_blank" rel="noreferrer" aria-label={`Book Dr. ${displayName} on WhatsApp`}
              className="flex min-h-[40px] flex-1 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition-all hover:bg-emerald-100">
              <MessageCircle className="mr-1.5 h-3.5 w-3.5" />WhatsApp
            </a>
          ) : (
            <button onClick={openDetails} aria-label="WhatsApp booking details"
              className="flex min-h-[40px] flex-1 items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 transition-all hover:bg-emerald-100">
              <MessageCircle className="mr-1.5 h-3.5 w-3.5" />WhatsApp
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

// ============================================================================
// PREVIOUS LARGE DETAILED CARD + RICH MODAL (preserved, commented out per
// user instruction — do not delete). Replaced 2027-01-02 by hospital-style
// card above; modal popup removed (right panel / mobile sheet only).
// ============================================================================
//   return (
//     <>
//       {/* ---------- DETAILED OLD-STYLE CARD (homepage + doctors) ---------- */}
//       <article ref={cardRef} role="button" tabIndex={0}
//         onClick={(e) => { e.stopPropagation(); if (openRichOnTap) setRichOpen(true); else onCardClick?.(); }}
//         onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (openRichOnTap) setRichOpen(true); else onCardClick?.(); } }}
//         aria-label={`View Dr. ${displayName} details`}
//         className="group relative mx-auto w-full max-w-4xl cursor-pointer overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm transition hover:border-teal-200 hover:shadow-md">
//         <div className="absolute right-3 top-3 z-10" onClick={stop}><SaveButton entityType="doctor" entityId={doctor.id} /></div>
//         <div className="flex flex-col gap-4 p-4 sm:p-5 md:flex-row">
//           {/* Photo / professional initials (no cartoon avatar) */}
//           <div className="relative shrink-0">
//             {profile.profileImage ? (
//               <Image src={profile.profileImage} alt={`Dr. ${displayName}`} width={112} height={128} loading="lazy"
//                 className="h-28 w-24 rounded-lg object-cover ring-1 ring-slate-200 sm:h-32 sm:w-28" />
//             ) : (
//               <div aria-hidden className="grid h-28 w-24 place-items-center rounded-lg bg-slate-800 text-2xl font-bold tracking-wide text-white ring-1 ring-slate-200 sm:h-32 sm:w-28">{initials}</div>
//             )}
//             {verified && <span className="absolute -bottom-2 left-2 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 shadow-sm">✓ Verified</span>}
//           </div>
//
//           {/* All details, as in the old card */}
//           <div className="min-w-0 flex-1 pr-8 md:pr-2">
//             <h3 className="truncate text-lg font-bold text-slate-900 group-hover:text-teal-700">Dr. {displayName}</h3>
//             <p className="mt-0.5 text-sm font-semibold text-teal-700">
//               {profile.specialization || "Specialist"}
//               {profile.qualifications ? <span className="font-medium text-slate-600"> · {profile.qualifications}</span> : null}
//             </p>
//
//             <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
//               {stars()}
//               <span className="text-sm font-bold text-slate-900">{hasReviews ? rating!.averageRating.toFixed(1) : "—"}</span>
//               <span className="text-xs font-medium text-slate-600">{hasReviews ? `${rating!.totalReviews} patient review${rating!.totalReviews === 1 ? "" : "s"}` : "No patient reviews yet"}</span>
//               {hasReviews && rating!.ratingDistribution && (
//                 <span className="text-[11px] text-slate-500">({rating!.ratingDistribution["5"] || 0} five-star)</span>
//               )}
//             </div>
//
//             <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 text-[13px] text-slate-700 sm:grid-cols-2">
//               {profile.experience ? <div><dt className="inline font-semibold text-slate-900">Experience: </dt><dd className="inline">{profile.experience} years</dd></div> : null}
//               <div className="truncate"><dt className="inline font-semibold text-slate-900">{hospital ? "Hospital: " : "Clinic: "}</dt><dd className="inline">{hospital ? hospital.name : profile.clinicName || "Clinic"}</dd></div>
//               {location && <div><dt className="inline font-semibold text-slate-900">Location: </dt><dd className="inline">{location}{typeof distance === "number" ? ` · ${distance.toFixed(1)} km away` : ""}</dd></div>}
//               {languages.length > 0 && <div><dt className="inline font-semibold text-slate-900">Languages: </dt><dd className="inline">{languages.join(", ")}</dd></div>}
//               {nextSlot && <div><dt className="inline font-semibold text-emerald-800">Next slot: </dt><dd className="inline font-semibold text-emerald-700">{String(nextSlot)}</dd></div>}
//               {typeof queue === "number" && <div><dt className="inline font-semibold text-slate-900">Live queue: </dt><dd className="inline">{queue} waiting</dd></div>}
//             </dl>
//             {profile.clinicAddress && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-500">{profile.clinicAddress}</p>}
//
//             <div className="mt-3 flex flex-wrap gap-1.5">
//               {profile.city && <span className="rounded-md border border-blue-100 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700">{profile.city}</span>}
//               {hospital && <span className="rounded-md border border-violet-100 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-700">Hospital Doctor</span>}
//               {cashless.length > 0 && <span className="rounded-md border border-emerald-100 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">Cashless available</span>}
//               {verified && <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">Identity verified</span>}
//             </div>
//           </div>
//
//           {/* Fee + actions panel (old right-side layout) */}
//           <div className="flex shrink-0 flex-col justify-between gap-3 border-t border-slate-100 pt-3 md:w-44 md:border-l md:border-t-0 md:pl-4 md:pt-0">
//             <div className="flex items-end justify-between md:block md:text-right">
//               <div>
//                 {typeof fee === "number" ? <p className="text-xl font-extrabold text-slate-900">₹{fee}</p> : <p className="text-sm font-semibold text-slate-500">Fee not set</p>}
//                 <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Consultation fee</p>
//               </div>
//               <p className="text-right text-xs font-semibold text-amber-700 md:mt-2">{hasReviews ? `★ ${rating!.averageRating.toFixed(1)} (${rating!.totalReviews})` : "New listing"}</p>
//             </div>
//             <div onClick={stop} className="space-y-2">
//               {onBookAppointment ? (
//                 <button onClick={book} className="min-h-[44px] w-full rounded-lg bg-teal-700 px-3 text-sm font-bold text-white shadow-sm transition hover:bg-teal-800">Book Appointment</button>
//               ) : (
//                 <span className="grid min-h-[44px] w-full place-items-center rounded-lg bg-slate-100 text-sm font-bold text-slate-400">Book Appointment</span>
//               )}
//               {waHref ? (
//                 <a href={waHref} target="_blank" rel="noreferrer" className="grid min-h-[44px] w-full place-items-center rounded-lg border border-emerald-600 bg-white px-3 text-sm font-bold text-emerald-700 transition hover:bg-emerald-50">Book on WhatsApp</a>
//               ) : (
//                 <button onClick={() => (openRichOnTap ? setRichOpen(true) : onCardClick?.())} className="min-h-[44px] w-full rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-sm font-bold text-emerald-800 transition hover:bg-emerald-100">Book on WhatsApp</button>
//               )}
//               {profileLink && (
//                 <Link href={profileLink} className="grid min-h-[40px] w-full place-items-center rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-100"
//                   onClick={(e) => { if (shouldUseSubdomainNav() && hospital?.subdomain) { e.preventDefault(); window.location.href = customSubdomainUrl(hospital.subdomain); }
//                     else if (shouldUseSubdomainNav() && profile.slug) { e.preventDefault(); window.location.href = doctorMicrositeUrl(profile.slug); } }}>
//                   {profileLabel}
//                 </Link>
//               )}
//             </div>
//           </div>
//         </div>
//       </article>
//
//       {/* ---------- RICH CARD (on tap) ---------- */}
//       {richOpen && (
//         <div className="fixed inset-0 z-50 bg-black/50 flex items-stretch sm:items-center justify-center p-0 sm:p-4" onClick={() => setRichOpen(false)} role="dialog" aria-modal="true" aria-label={`Dr. ${displayName} profile`}>
//           <div className="bg-white w-full max-w-lg h-[100dvh] sm:h-auto sm:max-h-[92dvh] overflow-y-auto rounded-none sm:rounded-3xl p-5" onClick={stop}>
//             <div className="flex gap-4">
//               {profile.profileImage ? (
//                 // eslint-disable-next-line @next/next/no-img-element
//                 <Image src={profile.profileImage} alt={`Dr. ${displayName}`} width={80} height={80} className="w-20 h-20 rounded-2xl object-cover" />
//               ) : (
//                 <div aria-hidden className="w-20 h-20 rounded-2xl grid place-items-center text-white font-black text-2xl bg-gradient-to-br from-teal-500 to-blue-600">{initials}</div>
//               )}
//               <div className="flex-1 min-w-0">
//                 <h2 className="text-xl font-black text-gray-900">Dr. {displayName}</h2>
//                 {verified && <span className="text-[11px] px-2 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200 font-bold">✓ Verified doctor</span>}
//                 <p className="text-teal-700 font-semibold mt-1">{profile.specialization || "Specialist"}{profile.qualifications ? ` · ${profile.qualifications}` : ""}</p>
//                 <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-slate-700">{stars()} {ratingText}</p>
//               </div>
//               <button onClick={() => setRichOpen(false)} aria-label="Close" className="self-start min-w-[44px] min-h-[44px] rounded-full bg-gray-100 font-bold">✕</button>
//             </div>
//
//             <dl className="grid grid-cols-2 gap-3 mt-5 text-sm">
//               {typeof fee === "number" && <div className="bg-gray-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Consultation fee</dt><dd className="font-black">₹{fee}</dd></div>}
//               {profile.experience ? <div className="bg-gray-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Experience</dt><dd className="font-black">{profile.experience} years</dd></div> : null}
//               {nextSlot && <div className="bg-green-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Next slot</dt><dd className="font-black text-green-800">{String(nextSlot)}</dd></div>}
//               {typeof queue === "number" && <div className="bg-blue-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Live queue</dt><dd className="font-black text-blue-800">{queue} waiting</dd></div>}
//               {typeof distance === "number" && <div className="bg-gray-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Distance</dt><dd className="font-black">{distance.toFixed(1)} km</dd></div>}
//               {languages.length > 0 && <div className="bg-gray-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Languages</dt><dd className="font-black">{languages.join(", ")}</dd></div>}
//             </dl>
//
//             <div className="mt-4 text-sm text-gray-700 space-y-1">
//               <p><strong>{hospital ? hospital.name : profile.clinicName || "Clinic"}</strong>{location ? ` · ${location}` : ""}</p>
//               {profile.clinicAddress && <p>{profile.clinicAddress}</p>}
//               {cashless.length > 0 && <p className="text-purple-800"><strong>Cashless:</strong> {cashless.join(", ")}</p>}
//               {!waHref && <p className="text-green-800 bg-green-50 rounded-xl p-3">WhatsApp booking will open here once HealTara’s business number is activated. You can book instantly with the Book button.</p>}
//             </div>
//
//             <div className="mt-5 space-y-2">
//               {actions}
//               <div className="flex gap-2" onClick={stop}>
//                 <SaveButton entityType="doctor" entityId={doctor.id} />
//                 {profileLink && (
//                   <Link href={profileLink} className="flex-1 min-h-[44px] grid place-items-center bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm"
//                     onClick={(e) => { if (shouldUseSubdomainNav() && hospital?.subdomain) { e.preventDefault(); window.location.href = customSubdomainUrl(hospital.subdomain); }
//                       else if (shouldUseSubdomainNav() && profile.slug) { e.preventDefault(); window.location.href = doctorMicrositeUrl(profile.slug); } }}>
//                     Full profile
//                   </Link>
//                 )}
//               </div>
//             </div>
//           </div>
//         </div>
//       )}
//     </>
//   );
// }
//


// ============================================================================
// COMPACT CARD CODE (preserved, commented out per user instruction — do not delete)
// User preferred the old detailed card above; compact version kept for reference.
// ============================================================================
//       {/* ---------- COMPACT CARD (search/list) ---------- */}
//       <article ref={cardRef} onClick={() => setRichOpen(true)} role="button" tabIndex={0}
//         onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setRichOpen(true)}
//         aria-label={`View Dr. ${displayName} details`}
//         className="bg-white rounded-2xl border border-gray-200 shadow-sm hover:shadow-md transition p-3 relative max-w-4xl mx-auto cursor-pointer">
//         <div className="absolute top-2 right-2 z-10" onClick={stop}><SaveButton entityType="doctor" entityId={doctor.id} /></div>
//         <div className="flex gap-3">
//           {profile.profileImage ? (
//             // eslint-disable-next-line @next/next/no-img-element
//             <Image src={profile.profileImage} alt={`Dr. ${displayName}`} width={64} height={64} className="w-16 h-16 rounded-2xl object-cover shrink-0" loading="lazy" />
//           ) : (
//             <div aria-hidden className="w-16 h-16 rounded-2xl shrink-0 grid place-items-center text-white font-black text-lg bg-gradient-to-br from-teal-500 to-blue-600">{initials}</div>
//           )}
//           <div className="flex-1 min-w-0 pr-8">
//             <h3 className="font-bold text-gray-900 truncate">Dr. {displayName}
//               {verified && <span className="ml-1.5 align-middle text-[10px] px-1.5 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200 font-bold">✓ Verified</span>}
//             </h3>
//             <p className="text-sm text-teal-700 font-semibold truncate">{profile.specialization || "Specialist"}{profile.experience ? ` · ${profile.experience} yrs exp` : ""}</p>
//             <p className="text-xs text-gray-600 truncate">{hospital ? `🏥 ${hospital.name}` : profile.clinicName || "Clinic"}{location ? ` · ${location}` : ""}{typeof distance === "number" ? ` · ${distance.toFixed(1)} km` : ""}</p>
//             <p className="text-xs mt-1 flex flex-wrap gap-x-2 gap-y-1">
//               <span className="font-bold text-amber-600">{ratingText}</span>
//               {typeof fee === "number" && <span className="font-black text-gray-900">₹{fee} fee</span>}
//               {nextSlot && <span className="text-green-700 font-semibold">Next: {String(nextSlot)}</span>}
//               {typeof queue === "number" && <span className="text-blue-700 font-semibold">{queue} in queue</span>}
//               {cashless.length > 0 && <span className="text-purple-700 font-semibold">Cashless</span>}
//             </p>
//           </div>
//         </div>
//         <div className="mt-3">{actions}</div>
//       </article>


// ============================================================================
// LEGACY CARD CODE (preserved, commented out per user instruction — do not delete)
// ============================================================================
// "use client";
//
// import React, { useEffect, useRef } from "react";
// import Link from "next/link";
// import Image from "next/image";
// import { Doctor, API_BASE_URL } from "@/lib/api";
// import { useRouter } from "next/navigation";
// import SaveButton from "@/components/SaveButton";
// // Subdomain helpers for name-only microsite URLs
// // eslint-disable-next-line @typescript-eslint/no-unused-vars
// import { hospitalMicrositeUrl, doctorMicrositeUrl, hospitalIdMicrositeUrl, shouldUseSubdomainNav, slugifyName, customSubdomainUrl } from "@/lib/subdomain";
//
// interface DoctorOyoCardProps {
//   doctor: Doctor & { hospital?: { id: number; name: string; subdomain?: string } | null };
//   onBookAppointment?: () => void;
//   // Optional: current search query to tie clicks to analytics
//   searchQuery?: string;
// }
//
// // OYO-style horizontal listing card: image left, details middle, price/actions right
// export default function DoctorOyoCard({ doctor, onBookAppointment, searchQuery, openRichOnTap = false, onCardClick }: DoctorOyoCardProps) {
//   const router = useRouter();
//   const profile = doctor.doctorProfile;
//   const emailName = (doctor?.email || "").split("@")[0];
//   const clinicName = profile?.clinicName || "Clinic";
//   const specialization = profile?.specialization || "Specialist";
//   const fee = profile?.consultationFee;
//   const city = profile?.city;
//   const state = profile?.state;
//   const slug = profile?.slug;
//   const hospital = doctor.hospital;
//
//   // Prefer a human-friendly name derived from slug; fall back to email handle
//   const toTitle = (s: string) => s.replace(/[-_]+/g, ' ')
//         .replace(/\b\w/g, (c) => c.toUpperCase()).trim();
//   const displayName = slug ? toTitle(slug) : emailName;
//
//   // Debug logging
//   useEffect(() => {
//     if (doctor.id === 105 || doctor.id === 104) {
//       console.log(`🔍 DoctorOyoCard Debug for Doctor ${doctor.id}:`, {
//         doctorId: doctor.id,
//         email: doctor.email,
//         hasHospital: !!doctor.hospital,
//         hospital: doctor.hospital,
//         clinicName,
//         displayName
//       });
//     }
//   }, [doctor.id, doctor.hospital, doctor.email, clinicName, displayName]);
//
//   const location = city && state ? `${city}, ${state}` : city || state || "";
//
//   const cardRef = useRef<HTMLDivElement | null>(null);
//
//   // Track a view when the card becomes visible
//   useEffect(() => {
//     const el = cardRef.current;
//     if (!el) return;
//     let fired = false;
//     const observer = new IntersectionObserver((entries) => {
//       entries.forEach((entry) => {
//         if (!fired && entry.isIntersecting) {
//           fired = true;
//           import("@/lib/api").then(({ apiClient }) => {
//             apiClient.trackDoctorView(doctor.id).catch(() => {});
//           });
//           observer.unobserve(el);
//         }
//       });
//     }, { threshold: 0.5 });
//     observer.observe(el);
//     return () => observer.disconnect();
//   }, [doctor.id]);
//
//   // Determine the profile link and label based on hospital association
//   const profileLink = hospital ? `/hospital-site/${hospital.id}` : (slug ? `/doctor-site/${slug}` : null);
//   const profileLabel = hospital ? hospital.name : clinicName;
//   const profileButtonText = hospital ? "Hospital" : "Profile";
//
//   return (
//     <div ref={cardRef} className="bg-white rounded-lg border border-gray-200 shadow-sm p-2 md:p-3 relative max-w-4xl mx-auto">
//       <div className="absolute top-1 right-1 z-10 scale-90">
//         <SaveButton entityType="doctor" entityId={doctor.id} />
//       </div>
//       <div className="flex flex-col md:flex-row gap-2 md:gap-3">
//         {/* Image / avatar - Smaller on mobile */}
//         <div className="w-full h-24 md:w-28 md:h-24 rounded-lg bg-gray-100 flex items-center justify-center text-2xl md:text-3xl shrink-0">
//           {/* eslint-disable-next-line @next/next/no-img-element */}
//           <div>👨‍⚕️</div>
//         </div>
//
//         {/* Middle details */}
//         <div className="flex-1 min-w-0">
//           <div className="flex items-start gap-1.5 flex-wrap">
//             <h3 className="text-sm md:text-base font-bold text-gray-900">Dr. {displayName}</h3>
//             <span className="inline-block text-[10px] px-1.5 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200 font-bold">Verified</span>
//           </div>
//           <div className="text-[10px] md:text-xs text-gray-700 mt-0.5 font-medium">
//             {hospital ? (
//               <span className="flex items-center gap-1">
//                 <span className="text-blue-600">🏥</span>
//                 {hospital.name}
//               </span>
//             ) : (
//               clinicName
//             )}
//           </div>
//           <div className="text-[10px] md:text-xs text-blue-600 mt-0.5 font-bold">{specialization}</div>
//           {location && <div className="text-[10px] md:text-xs text-gray-500 mt-0.5 flex items-center gap-1">
//             <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z"/><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 11a3 3 0 11-6 0 3 3 0 016 0z"/></svg>
//             {location}
//           </div>}
//
//           {/* facilities / tags - Compact on mobile */}
//           <div className="mt-1.5 md:mt-2 flex flex-wrap gap-1 md:gap-1.5">
//             {city && (
//               <span className="inline-block text-[9px] bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded border border-blue-100 font-bold uppercase tracking-tight">{city}</span>
//             )}
//             {hospital && (
//               <span className="inline-block text-[9px] bg-purple-50 text-purple-700 px-1.5 py-0.5 rounded border border-purple-100 font-bold uppercase tracking-tight">Hospital Doctor</span>
//             )}
//           </div>
//         </div>
//
//         {/* Right-side price and actions - Hidden on mobile, shown on desktop */}
//         <div className="hidden md:flex md:w-32 flex-col justify-between items-end border-l border-gray-100 pl-3">
//           <div className="text-right">
//             {typeof fee === "number" ? (
//               <div className="text-base font-black text-gray-900">₹{fee}</div>
//             ) : (
//               <div className="text-[10px] text-gray-500">Fee not set</div>
//             )}
//             <div className="text-[9px] text-gray-400 font-bold uppercase tracking-tighter">Consultation</div>
//           </div>
//           <div className="mt-2 flex flex-col gap-1.5 w-full">
//             {onBookAppointment ? (
//               <button
//                 onMouseEnter={() => {
//                   try {
//                     import('@/lib/slotsPrefetch').then(m => m.prefetchDoctorToday(doctor.id).catch(() => {}));
//                   } catch {}
//                 }}
//                 onClick={() => {
//                   onBookAppointment();
//                   import("@/lib/api").then(({ apiClient }) => {
//                       apiClient.trackDoctorClick(doctor.id, 'book', searchQuery || undefined).catch(() => {});
//                       if (searchQuery) {
//                         apiClient.trackSearch(searchQuery, { topDoctorIds: [doctor.id] }).catch(() => {});
//                       }
//                   });
//                 }}
//                 className="w-full bg-blue-600 hover:bg-blue-700 text-white font-black py-1.5 rounded-lg transition-colors text-xs uppercase shadow-sm"
//               >
//                 Book
//               </button>
//             ) : (
//               <div className="w-full text-center bg-gray-100 text-gray-400 font-bold py-1.5 rounded-lg text-xs">Book</div>
//             )}
//             {profileLink ? (
//               <Link
//                 href={profileLink}
//                 className="w-full text-center bg-gray-50 hover:bg-gray-100 text-gray-700 font-bold py-1.5 rounded-lg transition-colors text-[10px] uppercase border border-gray-200"
//                 onClick={(e) => {
//                   if (shouldUseSubdomainNav() && hospital?.subdomain) { 
//                     e.preventDefault(); 
//                     window.location.href = customSubdomainUrl(hospital.subdomain);
//                   } else if (shouldUseSubdomainNav() && slug) { 
//                     e.preventDefault(); 
//                     window.location.href = doctorMicrositeUrl(slug);
//                   }
//                   import("@/lib/api").then(({ apiClient }) => {
//                     apiClient.trackDoctorClick(doctor.id, 'site', searchQuery || undefined).catch(() => {});
//                   });
//                 }}
//               >
//                 {profileButtonText}
//               </Link>
//             ) : null}
//           </div>
//         </div>
//       </div>
//
//       {/* Mobile Actions - Compact grid at bottom */}
//       <div className="md:hidden mt-2 pt-2 border-t border-gray-100 flex items-center justify-between gap-2">
//         <div className="flex flex-col">
//           {typeof fee === "number" && (
//             <div className="flex items-baseline gap-1">
//               <span className="text-sm font-black text-gray-900">₹{fee}</span>
//               <span className="text-[8px] text-gray-400 font-bold uppercase">Fee</span>
//             </div>
//           )}
//         </div>
//         <div className="flex gap-1.5 flex-1 justify-end">
//           {profileLink && (
//             <Link
//               href={profileLink}
//               className="px-3 py-1.5 bg-gray-50 text-gray-700 font-bold rounded-lg text-[10px] uppercase border border-gray-200"
//               onClick={(e) => {
//                 if (shouldUseSubdomainNav() && hospital?.subdomain) { 
//                   e.preventDefault(); 
//                   window.location.href = customSubdomainUrl(hospital.subdomain);
//                 } else if (shouldUseSubdomainNav() && slug) { 
//                   e.preventDefault(); 
//                   window.location.href = doctorMicrositeUrl(slug);
//                 }
//               }}
//             >
//               {profileButtonText}
//             </Link>
//           )}
//           {onBookAppointment && (
//             <button
//               onClick={onBookAppointment}
//               className="px-5 py-1.5 bg-blue-600 text-white font-black rounded-lg text-[10px] uppercase shadow-sm"
//             >
//               Book Now
//             </button>
//           )}
//         </div>
//       </div>
//     </div>
//   );
// }
//
