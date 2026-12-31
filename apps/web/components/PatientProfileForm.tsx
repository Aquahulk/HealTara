"use client";

import { useEffect, useMemo, useState } from "react";
import { apiClient } from "@/lib/api";

const FIELDS = ["name", "age", "gender", "phone", "city", "state", "bloodGroup", "allergies"] as const;
const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

export default function PatientProfileForm() {
  const [form, setForm] = useState<Record<string, string>>({
    name: "", age: "", gender: "", phone: "", address: "", city: "", state: "", bloodGroup: "", allergies: "",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [whatsappOptIn, setWhatsappOptIn] = useState(false);

  useEffect(() => {
    apiClient.getPatientProfile()
      .then((p: any) => {
        if (p && typeof p === "object") {
          setForm((f) => ({
            ...f,
            name: p.name || "", age: p.age ? String(p.age) : "", gender: p.gender || "",
            phone: p.phone || "", address: p.address || "", city: p.city || "",
            state: p.state || "", bloodGroup: p.bloodGroup || "", allergies: p.allergies || "",
          }));
        }
      })
      .catch(() => setMessage("Could not load your profile. Please refresh."))
      .finally(() => setLoading(false));
  }, []);

  const completeness = useMemo(() => {
    const filled = FIELDS.filter((k) => String(form[k] || "").trim()).length;
    return Math.round((filled / FIELDS.length) * 100);
  }, [form]);

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const phoneDigits = form.phone.replace(/\D/g, "");
    if (form.phone && phoneDigits.length < 10) { setMessage("Please enter a valid 10-digit phone number."); return; }
    const age = form.age ? Number(form.age) : undefined;
    if (age !== undefined && (!Number.isFinite(age) || age < 0 || age > 120)) { setMessage("Please enter a valid age."); return; }
    setSaving(true); setMessage("");
    try {
      await apiClient.savePatientProfile({
        name: form.name.trim(), age, gender: form.gender, phone: form.phone.trim(),
        address: form.address.trim(), city: form.city.trim(), state: form.state.trim(),
        bloodGroup: form.bloodGroup, allergies: form.allergies.trim(), whatsappOptIn,
      });
      setMessage("Profile saved. Doctors can now see your basic details before your visit.");
    } catch {
      setMessage("Could not save. Please try again.");
    } finally { setSaving(false); }
  }

  const inputCls = "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500";
  const labelCls = "block text-sm font-medium text-gray-700 mb-1";

  if (loading) return <p className="p-6 text-gray-600">Loading your profile…</p>;

  return (
    <form onSubmit={save} className="mx-auto max-w-2xl p-4 sm:p-6">
      <h1 className="text-2xl font-bold text-gray-900">My Profile</h1>
      <p className="mt-1 text-sm text-gray-600">Keep this updated so booking is faster and your doctor is prepared before you arrive.</p>

      <div className="mt-5 rounded-xl bg-teal-50 p-4" aria-label={`Profile ${completeness}% complete`}>
        <div className="flex justify-between text-sm font-medium text-teal-900">
          <span>Profile completeness</span><span>{completeness}%</span>
        </div>
        <div className="mt-2 h-2.5 rounded-full bg-teal-100">
          <div className="h-2.5 rounded-full bg-teal-600 transition-all" style={{ width: `${completeness}%` }} />
        </div>
        {completeness < 100 && <p className="mt-2 text-xs text-teal-800">Add phone, city, blood group and allergies for a complete profile.</p>}
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <div><label className={labelCls} htmlFor="pp-name">Full name</label><input id="pp-name" className={inputCls} value={form.name} onChange={set("name")} autoComplete="name" /></div>
        <div><label className={labelCls} htmlFor="pp-phone">Phone</label><input id="pp-phone" className={inputCls} value={form.phone} onChange={set("phone")} inputMode="tel" autoComplete="tel" placeholder="10-digit mobile number" /></div>
        <div><label className={labelCls} htmlFor="pp-age">Age</label><input id="pp-age" className={inputCls} value={form.age} onChange={set("age")} inputMode="numeric" /></div>
        <div><label className={labelCls} htmlFor="pp-gender">Gender</label>
          <select id="pp-gender" className={inputCls} value={form.gender} onChange={set("gender")}>
            <option value="">Select</option><option>Female</option><option>Male</option><option>Other</option><option>Prefer not to say</option>
          </select></div>
        <div><label className={labelCls} htmlFor="pp-city">City</label><input id="pp-city" className={inputCls} value={form.city} onChange={set("city")} autoComplete="address-level2" /></div>
        <div><label className={labelCls} htmlFor="pp-state">State</label><input id="pp-state" className={inputCls} value={form.state} onChange={set("state")} autoComplete="address-level1" /></div>
        <div><label className={labelCls} htmlFor="pp-blood">Blood group</label>
          <select id="pp-blood" className={inputCls} value={form.bloodGroup} onChange={set("bloodGroup")}>
            <option value="">Select</option>{BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}
          </select></div>
        <div><label className={labelCls} htmlFor="pp-address">Address</label><input id="pp-address" className={inputCls} value={form.address} onChange={set("address")} autoComplete="street-address" /></div>
        <div className="sm:col-span-2"><label className={labelCls} htmlFor="pp-allergies">Allergies / important medical notes</label>
          <textarea id="pp-allergies" className={inputCls} value={form.allergies} onChange={set("allergies")} rows={3} placeholder="e.g. Penicillin allergy, diabetes, BP" /></div>
      </div>

      <label className="mt-6 flex items-start gap-3 rounded-xl bg-green-50 p-4 text-sm text-gray-800">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-green-600" checked={whatsappOptIn} onChange={(e) => setWhatsappOptIn(e.target.checked)} />
        <span><strong>WhatsApp appointment updates</strong><br />Send my appointment confirmation and reminder on WhatsApp to the phone number above. Utility messages only, no offers or spam. You can turn this off anytime.</span>
      </label>

      {message && <p role="status" className="mt-4 rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-800">{message}</p>}
      <button type="submit" disabled={saving} className="mt-6 w-full rounded-xl bg-teal-600 py-3 font-semibold text-white hover:bg-teal-700 disabled:opacity-60 sm:w-auto sm:px-8">
        {saving ? "Saving…" : "Save profile"}
      </button>
    </form>
  );
}
