"use client";

// 👨‍👩‍👧 Family members + 🗂️ medical records vault for the patient profile.
// Data is private to the logged-in patient; record files are downloaded
// through the authenticated API (never a public link).

import { useCallback, useEffect, useState } from "react";
import { apiClient } from "@/lib/api";

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const RELATIONS = ["Mother", "Father", "Spouse", "Son", "Daughter", "Brother", "Sister", "Grandparent", "Child", "Other"];
const RECORD_TYPES: Array<[string, string]> = [
  ["LAB_REPORT", "Lab report"],
  ["PRESCRIPTION", "Prescription"],
  ["SCAN", "Scan / X-ray"],
  ["DISCHARGE_SUMMARY", "Discharge summary"],
  ["VACCINATION", "Vaccination"],
  ["OTHER", "Other"],
];
const recordTypeLabel = (t: string) => RECORD_TYPES.find(([v]) => v === t)?.[1] || "Record";
const fmtSize = (n?: number | null) =>
  !n ? "" : n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

const inputCls = "w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500";
const labelCls = "block text-sm font-medium text-gray-700 mb-1";

export default function FamilyRecordsSection({ mode = "all" }: { mode?: "all" | "family" | "records" }) {
  const [family, setFamily] = useState<any[]>([]);
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"success"|"error"|"info">("info");
  const [uploading, setUploading] = useState(false);
  const [fileInputKey, setFileInputKey] = useState(0);
  const showMessage=(m:string,k:"success"|"error"|"info"="info")=>{setMessage(m);setMessageKind(k);};
  const [busy, setBusy] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [member, setMember] = useState({
    name: "", relation: "Mother", age: "", gender: "", bloodGroup: "",
    phone: "", allergies: "", conditions: "", isPrimary: false,
  });
  const [record, setRecord] = useState({
    title: "", recordType: "LAB_REPORT", familyMemberId: "", recordDate: "", notes: "",
  });
  const [file, setFile] = useState<File | null>(null);

  const load = useCallback(async () => {
    try {
      const [f, r] = await Promise.all([
        apiClient.getFamilyMembers().catch(() => []),
        apiClient.getMedicalRecords().catch(() => []),
      ]);
      setFamily(f);
      setRecords(r);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const setM = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setMember((m) => ({ ...m, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));
  const setR = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setRecord((r) => ({ ...r, [k]: e.target.value }));

  async function saveMember(e: React.FormEvent) {
    e.preventDefault();
    if (!member.name.trim()) { setMessage("Please enter the family member's name."); return; }
    setBusy(true); setMessage("");
    const payload = {
      name: member.name.trim(), relation: member.relation,
      age: member.age ? Number(member.age) : undefined,
      gender: member.gender || undefined, bloodGroup: member.bloodGroup || undefined,
      phone: member.phone.trim() || undefined, allergies: member.allergies.trim() || undefined,
      conditions: member.conditions.trim() || undefined, isPrimary: member.isPrimary,
    };
    try {
      if (editingId) await apiClient.updateFamilyMember(editingId, payload);
      else await apiClient.addFamilyMember(payload);
      setMember({ name: "", relation: "Mother", age: "", gender: "", bloodGroup: "", phone: "", allergies: "", conditions: "", isPrimary: false });
      setEditingId(null);
      setMessage(editingId ? "Family member updated." : "Family member added. You can now book appointments for them.");
      await load();
    } catch (err: any) {
      setMessage(err?.message || "Could not save family member.");
    } finally { setBusy(false); }
  }

  function editMember(m: any) {
    setEditingId(m.id);
    setMember({
      name: m.name || "", relation: m.relation || "Other", age: m.age ? String(m.age) : "",
      gender: m.gender || "", bloodGroup: m.bloodGroup || "", phone: m.phone || "",
      allergies: m.allergies || "", conditions: m.conditions || "", isPrimary: !!m.isPrimary,
    });
  }

  async function removeMember(m: any) {
    if (!window.confirm(`Remove ${m.name} from your family members? Past appointments stay in your history.`)) return;
    setBusy(true); setMessage("");
    try {
      await apiClient.deleteFamilyMember(m.id);
      setMessage("Family member removed.");
      await load();
    } catch (err: any) {
      setMessage(err?.message || "Could not remove family member.");
    } finally { setBusy(false); }
  }

  async function uploadRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!record.title.trim()) { showMessage("Please give the record a title, e.g. Blood test report.","error"); return; }
    if (!file) { showMessage("Please choose a PDF or image file (max 5 MB).","error"); return; }
    if (file.size > 5 * 1024 * 1024) { showMessage(`File is ${(file.size/1024/1024).toFixed(1)} MB — please choose a file 5 MB or smaller.`,"error"); return; }
    setBusy(true); setUploading(true); showMessage("Uploading your record securely…","info");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("title", record.title.trim());
      form.append("recordType", record.recordType);
      if (record.familyMemberId) form.append("familyMemberId", record.familyMemberId);
      if (record.recordDate) form.append("recordDate", record.recordDate);
      if (record.notes.trim()) form.append("notes", record.notes.trim());
      const saved = await apiClient.uploadMedicalRecord(form); if (saved) setRecords((prev:any[])=>[saved,...prev.filter((x:any)=>x.id!==saved.id)]);
      setRecord({ title: "", recordType: "LAB_REPORT", familyMemberId: "", recordDate: "", notes: "" });
      setFile(null); setFileInputKey(k=>k+1);
      showMessage("✅ Record saved privately in your vault. It is shown in your records list above.","success");
      await load();
      document.getElementById("medical-records-list")?.scrollIntoView({behavior:"smooth",block:"start"});
    } catch (err: any) {
      showMessage(err?.message || "Could not upload record. Please check your connection and try again.","error");
    } finally { setBusy(false); setUploading(false); }
  }

  async function removeRecord(r: any) {
    if (!window.confirm(`Delete "${r.title}" permanently?`)) return;
    setBusy(true); setMessage("");
    try {
      await apiClient.deleteMedicalRecord(r.id);
      setMessage("Record deleted.");
      await load();
    } catch (err: any) {
      setMessage(err?.message || "Could not delete record.");
    } finally { setBusy(false); }
  }

  if (loading) return <p className="p-6 text-gray-600">Loading family &amp; records…</p>;

  return (
    <div className="mx-auto max-w-2xl p-4 sm:p-6">
      {message && <p role="status" aria-live="polite" className={`sticky top-20 z-20 mb-4 rounded-lg border px-3 py-2.5 text-sm font-semibold shadow-sm ${messageKind==="success"?"border-emerald-200 bg-emerald-50 text-emerald-900":messageKind==="error"?"border-red-200 bg-red-50 text-red-900":"border-teal-200 bg-teal-50 text-teal-900"}`}>{message}</p>}

      {mode !== "records" && (<>
      {/* ---------- Family members ---------- */}
      <h2 className="text-xl font-bold text-gray-900">Family Members</h2>
      <p className="mt-1 text-sm text-gray-600">
        Add your family once, then book appointments for them in one tap. Their basic
        details help the doctor be prepared before the visit.
      </p>

      {family.length > 0 && (
        <ul className="mt-4 space-y-3">
          {family.map((m) => (
            <li key={m.id} className="flex items-start justify-between gap-3 rounded-xl border border-gray-200 p-4">
              <div>
                <p className="font-semibold text-gray-900">
                  {m.name} <span className="ml-1 rounded-full bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-700">{m.relation}</span>
                  {m.isPrimary && <span className="ml-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">Primary</span>}
                </p>
                <p className="mt-1 text-sm text-gray-600">
                  {[m.age ? `${m.age} yrs` : null, m.gender, m.bloodGroup ? `Blood ${m.bloodGroup}` : null, m.phone]
                    .filter(Boolean).join(" · ") || "No extra details yet"}
                </p>
                {(m.allergies || m.conditions) && (
                  <p className="mt-1 text-sm text-gray-600">
                    {m.allergies ? `Allergies: ${m.allergies}` : ""}{m.allergies && m.conditions ? " · " : ""}
                    {m.conditions ? `Conditions: ${m.conditions}` : ""}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                <button type="button" onClick={() => editMember(m)} disabled={busy}
                  className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60">Edit</button>
                <button type="button" onClick={() => removeMember(m)} disabled={busy}
                  className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-60">Remove</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={saveMember} className="mt-5 rounded-xl bg-teal-50/60 p-4">
        <h3 className="text-sm font-bold text-gray-900">{editingId ? "Edit family member" : "Add a family member"}</h3>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div><label className={labelCls} htmlFor="fm-name">Full name *</label>
            <input id="fm-name" className={inputCls} value={member.name} onChange={setM("name")} required /></div>
          <div><label className={labelCls} htmlFor="fm-relation">Relation *</label>
            <select id="fm-relation" className={inputCls} value={member.relation} onChange={setM("relation")}>
              {RELATIONS.map((r) => <option key={r}>{r}</option>)}
            </select></div>
          <div><label className={labelCls} htmlFor="fm-age">Age</label>
            <input id="fm-age" className={inputCls} value={member.age} onChange={setM("age")} inputMode="numeric" /></div>
          <div><label className={labelCls} htmlFor="fm-gender">Gender</label>
            <select id="fm-gender" className={inputCls} value={member.gender} onChange={setM("gender")}>
              <option value="">Select</option><option>Female</option><option>Male</option><option>Other</option>
            </select></div>
          <div><label className={labelCls} htmlFor="fm-blood">Blood group</label>
            <select id="fm-blood" className={inputCls} value={member.bloodGroup} onChange={setM("bloodGroup")}>
              <option value="">Select</option>{BLOOD_GROUPS.map((b) => <option key={b}>{b}</option>)}
            </select></div>
          <div><label className={labelCls} htmlFor="fm-phone">Phone</label>
            <input id="fm-phone" className={inputCls} value={member.phone} onChange={setM("phone")} inputMode="tel" placeholder="10-digit mobile number" /></div>
          <div className="sm:col-span-2"><label className={labelCls} htmlFor="fm-allergies">Allergies</label>
            <input id="fm-allergies" className={inputCls} value={member.allergies} onChange={setM("allergies")} placeholder="e.g. Penicillin" /></div>
          <div className="sm:col-span-2"><label className={labelCls} htmlFor="fm-conditions">Conditions / medical notes</label>
            <textarea id="fm-conditions" className={inputCls} value={member.conditions} onChange={setM("conditions")} rows={2} placeholder="e.g. Diabetes, BP, thyroid" /></div>
        </div>
        <label className="mt-4 flex items-center gap-2 text-sm text-gray-800">
          <input type="checkbox" className="h-4 w-4 accent-teal-600" checked={member.isPrimary} onChange={setM("isPrimary")} />
          Primary family member (shown first when booking)
        </label>
        <div className="mt-4 flex gap-3">
          <button type="submit" disabled={busy}
            className="rounded-xl bg-teal-600 px-6 py-2.5 font-semibold text-white hover:bg-teal-700 disabled:opacity-60">
            {busy ? "Saving…" : editingId ? "Save changes" : "Add family member"}
          </button>
          {editingId && (
            <button type="button" disabled={busy} onClick={() => setEditingId(null)}
              className="rounded-xl border border-gray-300 px-6 py-2.5 font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
          )}
        </div>
      </form>

      </>)}
      {mode !== "family" && (<>
      {/* ---------- Medical records vault ---------- */}
      <h2 className="mt-10 text-xl font-bold text-gray-900">Medical Records</h2>
      <p className="mt-1 text-sm text-gray-600">
        Your private vault for reports and prescriptions. Only you can see or download
        these files — they are never public.
      </p>

      {records.length > 0 ? (
        <ul id="medical-records-list" className="mt-4 space-y-3 scroll-mt-24">
          {records.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-3 rounded-xl border border-gray-200 p-4">
              <div>
                <p className="font-semibold text-gray-900">{r.title}</p>
                <p className="mt-1 text-sm text-gray-600">
                  {[recordTypeLabel(r.recordType), r.familyMemberName || "For me",
                    r.recordDate ? new Date(r.recordDate).toLocaleDateString("en-IN") : null,
                    fmtSize(r.fileSize)].filter(Boolean).join(" · ")}
                </p>
                {r.notes && <p className="mt-1 text-sm text-gray-600">{r.notes}</p>}
              </div>
              <div className="flex shrink-0 gap-2">
                {(r.hasFile || r.externalUrl) && (
                  <button type="button" disabled={busy}
                    onClick={() => apiClient.downloadMedicalRecord(r.id, r.fileName || undefined)
                      .catch((err: any) => setMessage(err?.message || "Download failed."))}
                    className="rounded-lg bg-teal-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-60">
                    Download
                  </button>
                )}
                <button type="button" onClick={() => removeRecord(r)} disabled={busy}
                  className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-60">Delete</button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p id="medical-records-list" className="mt-4 rounded-xl bg-gray-50 p-4 text-sm text-gray-600 scroll-mt-24">
          No records yet. Upload your first report below so it is handy at every visit.
        </p>
      )}

      <form onSubmit={uploadRecord} className="mt-5 rounded-xl bg-teal-50/60 p-4">
        <h3 className="text-sm font-bold text-gray-900">Upload a record</h3>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          <div><label className={labelCls} htmlFor="mr-title">Title *</label>
            <input id="mr-title" className={inputCls} value={record.title} onChange={setR("title")} required placeholder="e.g. Blood test report" /></div>
          <div><label className={labelCls} htmlFor="mr-type">Type</label>
            <select id="mr-type" className={inputCls} value={record.recordType} onChange={setR("recordType")}>
              {RECORD_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <div><label className={labelCls} htmlFor="mr-for">For</label>
            <select id="mr-for" className={inputCls} value={record.familyMemberId} onChange={setR("familyMemberId")}>
              <option value="">Me</option>
              {family.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.relation})</option>)}
            </select></div>
          <div><label className={labelCls} htmlFor="mr-date">Record date</label>
            <input id="mr-date" type="date" className={inputCls} value={record.recordDate} onChange={setR("recordDate")} /></div>
          <div className="sm:col-span-2"><label className={labelCls} htmlFor="mr-file">File (PDF or image, max 5 MB) *</label>
            <input key={fileInputKey} id="mr-file" type="file" accept=".pdf,image/png,image/jpeg,image/webp" className={inputCls}
              onChange={(e) => { const f=e.target.files?.[0]||null; setFile(f); if(f && f.size>5*1024*1024) showMessage(`File is ${(f.size/1024/1024).toFixed(1)} MB — please choose a file 5 MB or smaller.`,"error"); else if(f) showMessage(`Selected: ${f.name} (${fmtSize(f.size)}). Tap Save to my vault.`,"info"); }} required /></div>
          <div className="sm:col-span-2"><label className={labelCls} htmlFor="mr-notes">Notes</label>
            <textarea id="mr-notes" className={inputCls} value={record.notes} onChange={setR("notes")} rows={2} placeholder="Optional note for yourself" /></div>
        </div>
        <button type="submit" disabled={busy || uploading} aria-busy={uploading}
          className="mt-4 rounded-xl bg-teal-600 px-6 py-2.5 font-semibold text-white hover:bg-teal-700 disabled:opacity-60">
          {uploading ? "Uploading… please wait" : "Save to my vault"}
        </button>
        {message && <p role="status" aria-live="polite" className={`mt-3 rounded-lg border px-3 py-2.5 text-sm font-semibold ${messageKind==="success"?"border-emerald-200 bg-emerald-50 text-emerald-900":messageKind==="error"?"border-red-200 bg-red-50 text-red-900":"border-teal-200 bg-teal-50 text-teal-900"}`}>{message}</p>}
      </form>
      </>)}
    </div>
  );
}
