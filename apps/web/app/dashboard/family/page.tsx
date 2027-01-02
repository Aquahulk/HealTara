"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import DesktopSidebar from "@/components/DesktopSidebar";
import FamilyRecordsSection from "@/components/FamilyRecordsSection";

function FamilyPageInner() {
  const { user } = useAuth();
  const params = useSearchParams();
  const tab = params?.get("tab") === "records" ? "records" : "family";

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-slate-900">Family Members & Medical Records</h1>
        <p className="mt-2 text-slate-600">Please log in as a patient to add family members and save records privately.</p>
        <Link href="/login?redirect=/dashboard/family" className="mt-6 inline-block rounded-xl bg-teal-600 px-6 py-3 font-bold text-white">Log in</Link>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
      {/* Global Header is rendered by AppShell — no duplicate header/logo here. */}
      <DesktopSidebar />
      <div className="px-4 py-8 sm:px-6 lg:px-8 md:ml-[var(--sidebar-width,14rem)]">
        <div className="mx-auto max-w-3xl rounded-2xl bg-white shadow-lg">
          <div className="border-b border-gray-100 p-5 pb-0">
            <h1 className="text-2xl font-bold text-slate-900">👨‍👩‍👧 Family & Records</h1>
            <p className="mt-1 text-sm text-slate-600">Saved in your HealTara account database — available after logout and re-login, only to you.</p>
            <nav aria-label="Family and records tabs" className="mt-4 flex flex-wrap gap-2">
              <Link href="/dashboard/profile" className="rounded-full border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700">My Profile</Link>
              <Link href="/dashboard/family" className={`rounded-full px-4 py-2 text-sm font-bold ${tab === "family" ? "bg-teal-600 text-white" : "border border-teal-200 bg-teal-50 text-teal-800"}`}>👨‍👩‍👧 Family Members</Link>
              <Link href="/dashboard/family?tab=records" className={`rounded-full px-4 py-2 text-sm font-bold ${tab === "records" ? "bg-teal-600 text-white" : "border border-teal-200 bg-teal-50 text-teal-800"}`}>🗂️ Medical Records</Link>
            </nav>
          </div>
          <FamilyRecordsSection mode={tab} />
        </div>
      </div>
    </div>
  );
}

export default function FamilyPage() {
  return (
    <Suspense fallback={<p className="p-6 text-slate-600">Loading family & records…</p>}>
      <FamilyPageInner />
    </Suspense>
  );
}
