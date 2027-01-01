"use client";

// ============================================================================
// HealTara Doctor Card — Compact (list/search) + Rich (on tap)
// Best pattern from demo comparison: compact for scanning, rich on tap.
// Previous OYO-style card code is preserved commented-out at the bottom of
// this file (do not delete — user instruction 2027-01-01).
// Demo/test data is untouched; fields like distance/queue/cashless/languages
// render only when present in API data (never fabricated).
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Doctor } from "@/lib/api";
import SaveButton from "@/components/SaveButton";
import { doctorMicrositeUrl, shouldUseSubdomainNav, customSubdomainUrl } from "@/lib/subdomain";

interface DoctorOyoCardProps {
  doctor: Doctor & { hospital?: { id: number; name: string; subdomain?: string } | null };
  onBookAppointment?: () => void;
  searchQuery?: string;
}

export default function DoctorOyoCard({ doctor, onBookAppointment, searchQuery }: DoctorOyoCardProps) {
  const [richOpen, setRichOpen] = useState(false);
  const [rating, setRating] = useState<{ averageRating: number; totalReviews: number } | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const profile: any = doctor.doctorProfile || {};
  const hospital = doctor.hospital;
  const emailName = (doctor?.email || "").split("@")[0];
  const toTitle = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();
  const displayName = (doctor as any).name || (profile.slug ? toTitle(profile.slug) : toTitle(emailName));
  const initials = displayName.replace(/^Dr\.?\s*/i, "").split(/\s+/).slice(0, 2).map((w: string) => w[0]).join("").toUpperCase() || "Dr";
  const verified = profile.verificationStatus === "APPROVED" || profile.isVerified === true;
  const fee = profile.consultationFee;
  const location = [profile.city, profile.state].filter(Boolean).join(", ");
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
      .then((d) => { if (alive && d && typeof d.averageRating === "number") setRating(d); })
      .catch(() => {});
    return () => { alive = false; };
  }, [doctor.id]);

  useEffect(() => {
    if (!richOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setRichOpen(false);
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [richOpen]);

  const book = () => {
    setRichOpen(false);
    onBookAppointment?.();
    import("@/lib/api").then(({ apiClient }) => {
      apiClient.trackDoctorClick(doctor.id, "book", searchQuery || undefined).catch(() => {});
      if (searchQuery) apiClient.trackSearch(searchQuery, { topDoctorIds: [doctor.id] }).catch(() => {});
    });
  };
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  const ratingText = rating && rating.totalReviews > 0 ? `★ ${rating.averageRating.toFixed(1)} (${rating.totalReviews})` : "New on HealTara";

  const actions = (
    <div className="flex gap-2" onClick={stop}>
      {onBookAppointment ? (
        <button onClick={book} className="flex-1 min-h-[44px] bg-teal-600 hover:bg-teal-700 text-white font-bold rounded-xl text-sm">Book</button>
      ) : (
        <span className="flex-1 min-h-[44px] grid place-items-center bg-gray-100 text-gray-400 font-bold rounded-xl text-sm">Book</span>
      )}
      {waHref ? (
        <a href={waHref} target="_blank" rel="noreferrer" aria-label={`Book Dr. ${displayName} on WhatsApp`}
           className="flex-1 min-h-[44px] grid place-items-center bg-[#25D366] hover:brightness-95 text-white font-bold rounded-xl text-sm">WhatsApp</a>
      ) : (
        <button onClick={() => setRichOpen(true)} aria-label="WhatsApp booking details"
           className="flex-1 min-h-[44px] bg-[#25D366]/15 text-green-800 font-bold rounded-xl text-sm border border-green-300">WhatsApp</button>
      )}
    </div>
  );

  return (
    <>
      {/* ---------- COMPACT CARD (search/list) ---------- */}
      <article ref={cardRef} onClick={() => setRichOpen(true)} role="button" tabIndex={0}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setRichOpen(true)}
        aria-label={`View Dr. ${displayName} details`}
        className="bg-white rounded-2xl border border-gray-200 shadow-sm hover:shadow-md transition p-3 relative max-w-4xl mx-auto cursor-pointer">
        <div className="absolute top-2 right-2 z-10" onClick={stop}><SaveButton entityType="doctor" entityId={doctor.id} /></div>
        <div className="flex gap-3">
          {profile.profileImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <Image src={profile.profileImage} alt={`Dr. ${displayName}`} width={64} height={64} className="w-16 h-16 rounded-2xl object-cover shrink-0" loading="lazy" />
          ) : (
            <div aria-hidden className="w-16 h-16 rounded-2xl shrink-0 grid place-items-center text-white font-black text-lg bg-gradient-to-br from-teal-500 to-blue-600">{initials}</div>
          )}
          <div className="flex-1 min-w-0 pr-8">
            <h3 className="font-bold text-gray-900 truncate">Dr. {displayName}
              {verified && <span className="ml-1.5 align-middle text-[10px] px-1.5 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200 font-bold">✓ Verified</span>}
            </h3>
            <p className="text-sm text-teal-700 font-semibold truncate">{profile.specialization || "Specialist"}{profile.experience ? ` · ${profile.experience} yrs exp` : ""}</p>
            <p className="text-xs text-gray-600 truncate">{hospital ? `🏥 ${hospital.name}` : profile.clinicName || "Clinic"}{location ? ` · ${location}` : ""}{typeof distance === "number" ? ` · ${distance.toFixed(1)} km` : ""}</p>
            <p className="text-xs mt-1 flex flex-wrap gap-x-2 gap-y-1">
              <span className="font-bold text-amber-600">{ratingText}</span>
              {typeof fee === "number" && <span className="font-black text-gray-900">₹{fee} fee</span>}
              {nextSlot && <span className="text-green-700 font-semibold">Next: {String(nextSlot)}</span>}
              {typeof queue === "number" && <span className="text-blue-700 font-semibold">{queue} in queue</span>}
              {cashless.length > 0 && <span className="text-purple-700 font-semibold">Cashless</span>}
            </p>
          </div>
        </div>
        <div className="mt-3">{actions}</div>
      </article>

      {/* ---------- RICH CARD (on tap) ---------- */}
      {richOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setRichOpen(false)} role="dialog" aria-modal="true" aria-label={`Dr. ${displayName} profile`}>
          <div className="bg-white w-full max-w-lg max-h-[92dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5" onClick={stop}>
            <div className="flex gap-4">
              {profile.profileImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <Image src={profile.profileImage} alt={`Dr. ${displayName}`} width={80} height={80} className="w-20 h-20 rounded-2xl object-cover" />
              ) : (
                <div aria-hidden className="w-20 h-20 rounded-2xl grid place-items-center text-white font-black text-2xl bg-gradient-to-br from-teal-500 to-blue-600">{initials}</div>
              )}
              <div className="flex-1 min-w-0">
                <h2 className="text-xl font-black text-gray-900">Dr. {displayName}</h2>
                {verified && <span className="text-[11px] px-2 py-0.5 rounded-full bg-green-50 text-green-700 border border-green-200 font-bold">✓ Verified doctor</span>}
                <p className="text-teal-700 font-semibold mt-1">{profile.specialization || "Specialist"}{profile.qualifications ? ` · ${profile.qualifications}` : ""}</p>
                <p className="text-sm text-amber-600 font-bold">{ratingText}{rating && rating.totalReviews > 0 ? " · patient reviews" : ""}</p>
              </div>
              <button onClick={() => setRichOpen(false)} aria-label="Close" className="self-start min-w-[44px] min-h-[44px] rounded-full bg-gray-100 font-bold">✕</button>
            </div>

            <dl className="grid grid-cols-2 gap-3 mt-5 text-sm">
              {typeof fee === "number" && <div className="bg-gray-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Consultation fee</dt><dd className="font-black">₹{fee}</dd></div>}
              {profile.experience ? <div className="bg-gray-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Experience</dt><dd className="font-black">{profile.experience} years</dd></div> : null}
              {nextSlot && <div className="bg-green-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Next slot</dt><dd className="font-black text-green-800">{String(nextSlot)}</dd></div>}
              {typeof queue === "number" && <div className="bg-blue-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Live queue</dt><dd className="font-black text-blue-800">{queue} waiting</dd></div>}
              {typeof distance === "number" && <div className="bg-gray-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Distance</dt><dd className="font-black">{distance.toFixed(1)} km</dd></div>}
              {languages.length > 0 && <div className="bg-gray-50 rounded-xl p-3"><dt className="text-gray-500 text-xs">Languages</dt><dd className="font-black">{languages.join(", ")}</dd></div>}
            </dl>

            <div className="mt-4 text-sm text-gray-700 space-y-1">
              <p><strong>{hospital ? hospital.name : profile.clinicName || "Clinic"}</strong>{location ? ` · ${location}` : ""}</p>
              {profile.clinicAddress && <p>{profile.clinicAddress}</p>}
              {cashless.length > 0 && <p className="text-purple-800"><strong>Cashless:</strong> {cashless.join(", ")}</p>}
              {!waHref && <p className="text-green-800 bg-green-50 rounded-xl p-3">WhatsApp booking will open here once HealTara’s business number is activated. You can book instantly with the Book button.</p>}
            </div>

            <div className="mt-5 space-y-2">
              {actions}
              <div className="flex gap-2" onClick={stop}>
                <SaveButton entityType="doctor" entityId={doctor.id} />
                {profileLink && (
                  <Link href={profileLink} className="flex-1 min-h-[44px] grid place-items-center bg-gray-50 border border-gray-200 rounded-xl font-bold text-sm"
                    onClick={(e) => { if (shouldUseSubdomainNav() && hospital?.subdomain) { e.preventDefault(); window.location.href = customSubdomainUrl(hospital.subdomain); }
                      else if (shouldUseSubdomainNav() && profile.slug) { e.preventDefault(); window.location.href = doctorMicrositeUrl(profile.slug); } }}>
                    Full profile
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}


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
// export default function DoctorOyoCard({ doctor, onBookAppointment, searchQuery }: DoctorOyoCardProps) {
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
