"use client";

import { useState, useEffect } from 'react';
import { useAuth } from '@/context/AuthContext';
import { apiClient } from '@/lib/api';
import { useRouter } from 'next/navigation';
import LocationPicker from '@/components/LocationPicker';
import Header from '@/components/Header';
import DesktopSidebar from '@/components/DesktopSidebar';
import PatientProfileForm from '@/components/PatientProfileForm';
import FamilyRecordsSection from '@/components/FamilyRecordsSection';

export default function DoctorProfilePage() {
  const { user } = useAuth();
  const router = useRouter();

  // State for all the form fields
  const [formData, setFormData] = useState({
    specialization: '',
    qualifications: '',
    experience: 0,
    clinicName: '',
    clinicAddress: '',
    city: '',
    state: '',
    phone: '',
    consultationFee: 0,
  });
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [verification, setVerification] = useState({ registrationNumber: '', phone: '' });
  const [doctorProfile, setDoctorProfile] = useState<any>(null);

  // Load doctor profile to check verification status
  useEffect(() => {
    const loadProfile = async () => {
      if (user?.role === 'DOCTOR') {
        try {
          const profile = await apiClient.getDoctorProfile();
          setDoctorProfile(profile);
        } catch (error) {
          console.error('Failed to load doctor profile:', error);
        }
      }
    };
    loadProfile();
  }, [user]);

  // Redirect hospital admins to their dedicated profile page via effect
  useEffect(() => {
    if (user?.role === 'HOSPITAL_ADMIN') {
      router.replace('/hospital-admin/profile');
    }
  }, [user, router]);

  // While redirecting, render a lightweight placeholder
  if (user?.role === 'HOSPITAL_ADMIN') {
    return (
      <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center">
        <p>Redirecting to Hospital Admin Profile…</p>
      </div>
    );
  }

  // Handler to update state when user types in an input
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prevState => ({
      ...prevState,
      // Convert number fields from string to number
      [name]: name === 'experience' || name === 'consultationFee' ? parseInt(value) || 0 : value,
    }));
  };

  // Handler for form submission
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage('');
    setLoading(true);

    if (!user) {
      setMessage('Error: You are not authenticated.');
      setLoading(false);
      return;
    }

    try {
      // Submit form data; slug is auto-generated server-side
      await apiClient.createDoctorProfile(formData);
      setMessage('Success! Your profile has been saved.');
    } catch (error: any) {
      setMessage(`Error: ${error.message || 'Could not connect to the server.'}`);
    } finally {
      setLoading(false);
    }
  };
  
  // If PATIENT, render patient profile editor (stable component: no remount/focus loss)
  if (user?.role === 'PATIENT') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
        {/* <Header /> — duplicate: AppShell already renders global Header (double logo/overlap fix) */}
        <DesktopSidebar />
        <div className="py-8 px-4 sm:px-6 lg:px-8 md:ml-[var(--sidebar-width,14rem)]">
          <div className="max-w-3xl mx-auto rounded-2xl bg-white shadow-lg">
            <nav aria-label="Profile sections" className="flex flex-wrap gap-2 border-b border-gray-100 p-4">
              <a href="/dashboard/profile" className="rounded-full bg-teal-600 px-4 py-2 text-sm font-bold text-white">My Profile</a>
              <a href="/dashboard/family" className="rounded-full border border-teal-200 bg-teal-50 px-4 py-2 text-sm font-bold text-teal-800">👨‍👩‍👧 Family Members</a>
              <a href="/dashboard/family?tab=records" className="rounded-full border border-teal-200 bg-teal-50 px-4 py-2 text-sm font-bold text-teal-800">🗂️ Medical Records</a>
            </nav>
            <PatientProfileForm />
            <div className="border-t border-gray-100">
              <FamilyRecordsSection />
            </div>
          </div>
        </div>
      </div>
    );
  }

  // If user is not a doctor (and not a patient/hospital admin already handled), block access
  if (user?.role !== 'DOCTOR') {
    return (
      <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center">
        <p>Access Forbidden: This page is for doctors only.</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
      {/* <Header /> — duplicate global header removed */}
      <DesktopSidebar />
      <div className="py-8 px-4 sm:px-6 lg:px-8 md:ml-[var(--sidebar-width,14rem)]">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <div className="mb-8 rounded-2xl overflow-hidden bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 p-8 shadow-xl">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-full bg-white/20 flex items-center justify-center text-white text-2xl font-bold">
              👨‍⚕️
            </div>
            <div>
              <h1 className="text-3xl sm:text-4xl font-bold text-white">Doctor Profile</h1>
              <p className="mt-2 text-blue-100">Complete your professional profile to start accepting appointments</p>
            </div>
          </div>
        </div>

        {/* Verification Section - Only show if not approved */}
        {doctorProfile?.verificationStatus !== 'APPROVED' && (
        <div className="bg-white rounded-xl shadow-sm overflow-hidden mb-8">
          <div className="bg-gradient-to-r from-green-50 to-emerald-50 px-4 py-3 border-b border-gray-200">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <span className="text-base">✅</span>
              Verification
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">Submit required verification to enable services</p>
          </div>
          <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Registration Number</label>
              <input
                type="text"
                value={verification.registrationNumber}
                onChange={(e) => setVerification((v) => ({ ...v, registrationNumber: e.target.value }))}
                placeholder="e.g., MCI/STATE/12345"
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">Mobile</label>
              <input
                type="text"
                value={verification.phone}
                onChange={(e) => setVerification((v) => ({ ...v, phone: e.target.value }))}
                placeholder="+91..."
                className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
              />
            </div>
          </div>
          <div className="px-6 pb-6">
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                try {
                  setLoading(true);
                  setMessage('');
                  await apiClient.submitDoctorVerification(verification);
                  setMessage('Verification submitted. Waiting for admin confirmation.');
                } catch (e: any) {
                  setMessage(e?.message || 'Failed to submit verification');
                } finally {
                  setLoading(false);
                }
              }}
              className="bg-green-600 hover:bg-green-700 text-white font-bold py-2 px-6 rounded-lg transition-all duration-200"
            >
              {loading ? 'Submitting…' : 'Submit Verification'}
            </button>
          </div>
        </div>
        )}

        {message && (
          <div className={`mb-6 p-4 rounded-xl ${message.startsWith('Error') ? 'bg-red-50 border-2 border-red-200 text-red-800' : 'bg-green-50 border-2 border-green-200 text-green-800'}`}>
            <p className="font-medium">{message}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Professional Information Section */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-gradient-to-r from-blue-50 to-indigo-50 px-4 py-3 border-b border-gray-200">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <span className="text-base">🩺</span>
                Professional Information
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">Your medical expertise and qualifications</p>
            </div>
            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Specialization *
                </label>
                <input
                  type="text"
                  name="specialization"
                  value={formData.specialization}
                  onChange={handleChange}
                  required
                  placeholder="e.g., Cardiologist, Pediatrician"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Qualifications *
                </label>
                <input
                  type="text"
                  name="qualifications"
                  value={formData.qualifications}
                  onChange={handleChange}
                  required
                  placeholder="e.g., MBBS, MD"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Years of Experience *
                </label>
                <input
                  type="number"
                  name="experience"
                  value={formData.experience}
                  onChange={handleChange}
                  required
                  min="0"
                  placeholder="e.g., 10"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Consultation Fee (₹) *
                </label>
                <input
                  type="number"
                  name="consultationFee"
                  value={formData.consultationFee}
                  onChange={handleChange}
                  required
                  min="0"
                  placeholder="e.g., 500"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
                />
              </div>
            </div>
          </div>

          {/* Clinic Information Section */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-gradient-to-r from-green-50 to-emerald-50 px-4 py-3 border-b border-gray-200">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <span className="text-base">🏥</span>
                Clinic Information
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">Where you practice medicine</p>
            </div>
            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Clinic Name *
                </label>
                <input
                  type="text"
                  name="clinicName"
                  value={formData.clinicName}
                  onChange={handleChange}
                  required
                  placeholder="e.g., City Health Clinic"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Clinic Address *
                </label>
                <input
                  type="text"
                  name="clinicAddress"
                  value={formData.clinicAddress}
                  onChange={handleChange}
                  required
                  placeholder="e.g., 123 Main Street, Building A"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  City *
                </label>
                <input
                  type="text"
                  name="city"
                  value={formData.city}
                  onChange={handleChange}
                  required
                  placeholder="e.g., Mumbai"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  State *
                </label>
                <input
                  type="text"
                  name="state"
                  value={formData.state}
                  onChange={handleChange}
                  required
                  placeholder="e.g., Maharashtra"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
                />
              </div>
            </div>
          </div>

          {/* Contact Information Section */}
          <div className="bg-white rounded-xl shadow-sm overflow-hidden">
            <div className="bg-gradient-to-r from-purple-50 to-pink-50 px-4 py-3 border-b border-gray-200">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <span className="text-base">📞</span>
                Contact Information
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">How patients can reach you</p>
            </div>
            <div className="p-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Phone Number *
                </label>
                <input
                  type="tel"
                  name="phone"
                  value={formData.phone}
                  onChange={handleChange}
                  required
                  placeholder="e.g., +91 98765 43210"
                  className="w-full px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-200 focus:outline-none transition-all"
                />
              </div>
            </div>
          </div>

          {/* Location Section */}
          <LocationPicker
            latitude={null}
            longitude={null}
            label="Clinic Location"
            onAutoGeocode={async () => {
              const res = await apiClient.setDoctorLocation({ autoGeocode: true });
              return res;
            }}
            onSave={async (coords) => {
              await apiClient.setDoctorLocation(coords);
            }}
          />

          {/* Submit Button */}
          <div className="flex justify-end gap-4">
            <button 
              type="submit" 
              disabled={loading}
              className="px-6 py-3 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-sm shadow-lg hover:shadow-xl transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>
      </div>
      </div>
    </div>
  );
}
