import type { Metadata } from 'next';
import HospitalsClient from './HospitalsClient';
import { fetchJson } from '@/lib/server-api';

export const metadata: Metadata = {
  title: 'Find Hospitals — Doctors, Departments & Booking | HealTara',
  description:
    'Browse hospitals near you, view their doctors and departments, and book an appointment online with HealTara.',
  openGraph: {
    title: 'Find Hospitals | HealTara',
    description: 'Browse hospitals, doctors and departments, and book online.',
    type: 'website',
    siteName: 'HealTara',
  },
};

// ISR: server-render the hospital list (SEO + instant content),
// refreshed every minute; client refreshes in the background.
export const revalidate = 60;

export default async function HospitalsPage() {
  const res = await fetchJson<{ data: any[] }>('/api/hospitals?page=1&limit=50', {
    revalidate: 60,
    timeoutMs: 15000,
  });
  const initialHospitals = res.ok && Array.isArray(res.data.data) ? res.data.data : [];
  // Strip heavy profile blobs from the SSR payload; cards use summary fields.
  const slim = initialHospitals.map((h: any) => {
    const { profile, ...rest } = h || {};
    return { ...rest, profile: profile ? { general: profile.general, logoUrl: profile.logoUrl } : profile };
  });
  return <HospitalsClient initialHospitals={slim} />;
}
