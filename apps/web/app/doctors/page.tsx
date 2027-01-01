import type { Metadata } from 'next';
import DoctorsClient from './DoctorsClient';
import { fetchJson } from '@/lib/server-api';

export const metadata: Metadata = {
  title: 'Find Doctors — Book Appointments Online | HealTara',
  description:
    'Search verified doctors by specialty and city, check timings and consultation fees, and book an appointment online with HealTara.',
  openGraph: {
    title: 'Find Doctors | HealTara',
    description: 'Search verified doctors and book appointments online.',
    type: 'website',
    siteName: 'HealTara',
  },
};

// ISR: server-render the first page of doctors (SEO + instant content),
// refreshed every minute. The client component then takes over for
// search, filters and booking, refreshing in the background.
export const revalidate = 60;

export default async function DoctorsPage() {
  const res = await fetchJson<{ data: any[] }>('/api/doctors?page=1&pageSize=30&sort=trending', {
    revalidate: 60,
    timeoutMs: 15000,
  });
  const initialDoctors = res.ok && Array.isArray(res.data.data) ? res.data.data : [];
  return <DoctorsClient initialDoctors={initialDoctors} />;
}
