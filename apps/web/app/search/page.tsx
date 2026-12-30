import Link from "next/link";
export const metadata = { title: "Search Doctors | HealTara", description: "Search doctors and hospitals on HealTara." };
export default function Page() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16 text-center">
      <h1 className="text-4xl font-bold text-slate-900">Search HealTara</h1>
      <p className="mt-4 text-lg text-slate-700">Find doctors by specialty, city, or hospital.</p>
      <div className="mt-8 flex justify-center gap-4">
        <Link className="rounded-full bg-teal-600 px-6 py-3 font-semibold text-white" href="/doctors">Search Doctors</Link>
        <Link className="rounded-full border border-teal-600 px-6 py-3 font-semibold text-teal-700" href="/hospitals">Search Hospitals</Link>
      </div>
    </main>
  );
}
