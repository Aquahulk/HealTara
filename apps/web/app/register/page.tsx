import Link from "next/link";
export const metadata = { title: "Register | HealTara", description: "Create a HealTara account." };
export default function Page() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16 text-center">
      <img src="/logo.svg" alt="HealTara" className="h-16 w-auto mx-auto mb-5 object-contain" />
      <h1 className="text-4xl font-bold text-slate-900">Create your HealTara account</h1>
      <p className="mt-4 text-lg text-slate-700">Register as a patient to book appointments, or as a doctor/hospital to join HealTara.</p>
      <div className="mt-8 flex justify-center gap-4">
        <Link className="rounded-full bg-teal-600 px-6 py-3 font-semibold text-white" href="/login">Patient Register / Login</Link>
        <Link className="rounded-full border border-teal-600 px-6 py-3 font-semibold text-teal-700" href="/login/doctors?mode=register&role=doctor">Doctor / Hospital Register</Link>
      </div>
    </main>
  );
}
