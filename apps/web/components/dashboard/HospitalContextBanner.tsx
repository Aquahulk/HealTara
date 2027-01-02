'use client';

import { useState, useEffect } from 'react';
import { apiClient } from '@/lib/api';
import Link from 'next/link';
import { Building2, MapPin, Phone, ExternalLink, AlertCircle } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface HospitalContextBannerProps {
  userId: number;
}

export default function HospitalContextBanner({ userId }: HospitalContextBannerProps) {
  const [hospitalContext, setHospitalContext] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const fetchHospitalContext = async () => {
      try {
        const context = await apiClient.getDoctorHospitalContext();
        setHospitalContext(context);
      } catch (err: any) {
        console.error('Error fetching hospital context:', err);
        setError(err.message || 'Failed to load hospital context');
      } finally {
        setLoading(false);
      }
    };

    fetchHospitalContext();
  }, [userId]);

  if (loading) {
    return (
      <div className="bg-gradient-to-r from-purple-100 to-indigo-100 rounded-xl p-3 mb-3 animate-pulse">
        <div className="h-6 bg-purple-200 rounded w-1/3 mb-2"></div>
        <div className="h-4 bg-purple-200 rounded w-1/2"></div>
      </div>
    );
  }

  if (error || !hospitalContext?.linked) {
    return null; // Don't show anything if not linked or error
  }

  const { hospital, hospitals, department, permissions, sync } = hospitalContext;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -20 }}
        transition={{ duration: 0.5 }}
        className="relative overflow-hidden bg-gradient-to-r from-purple-500 via-purple-600 to-indigo-600 rounded-xl shadow mb-3 border border-purple-400"
      >
        {/* Background decoration */}
        <div className="absolute inset-0 opacity-10">
          <div className="absolute top-0 right-0 w-64 h-64 bg-white rounded-full -translate-y-1/2 translate-x-1/2"></div>
          <div className="absolute bottom-0 left-0 w-48 h-48 bg-white rounded-full translate-y-1/2 -translate-x-1/2"></div>
        </div>

        <div className="relative z-10 p-3 sm:p-5">
          <div className="flex flex-row items-center justify-between gap-3">
            {/* Left Section - Hospital Info */}
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 sm:w-14 sm:h-14 bg-white/20 backdrop-blur-sm rounded-xl flex items-center justify-center flex-shrink-0 shadow-lg border border-white/30">
                <Building2 className="w-5 h-5 sm:w-7 sm:h-7 text-white" />
              </div>
              
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <p className="text-white/90 text-[10px] sm:text-sm font-semibold uppercase tracking-wide">You're a doctor at</p>
                  {hospital.status === 'ACTIVE' ? (
                    <span className="bg-green-500/30 text-green-100 text-xs font-bold px-2 py-0.5 rounded-full border border-green-400/50">Active</span>
                  ) : (
                    <span className="bg-yellow-500/30 text-yellow-100 text-xs font-bold px-2 py-0.5 rounded-full border border-yellow-400/50">{hospital.status}</span>
                  )}
                </div>
                
                <h3 className="text-white text-base sm:text-2xl md:text-3xl font-black mb-0.5 truncate">{hospital.name}</h3>
                
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-3 text-white/80 text-[11px] sm:text-sm">
                  {department && (
                    <div className="flex items-center gap-1.5 bg-white/10 backdrop-blur-sm px-3 py-1 rounded-lg border border-white/20">
                      <span className="font-semibold">Department:</span>
                      <span className="text-white">{department.name}</span>
                    </div>
                  )}
                  
                  {hospital.city && (
                    <div className="flex items-center gap-1.5">
                      <MapPin className="w-4 h-4" />
                      <span>{hospital.city}{hospital.state ? `, ${hospital.state}` : ''}</span>
                    </div>
                  )}
                  
                  {Array.isArray(hospitals) && hospitals.length > 1 && (
                    <div className="flex items-center gap-1.5 bg-white/10 backdrop-blur-sm px-3 py-1 rounded-lg border border-white/20">
                      <span className="font-semibold">Also linked:</span>
                      <span className="text-white">{hospitals.slice(1).map((h: any) => h.name).join(', ')}</span>
                    </div>
                  )}
                  {sync && (
                    <div className="flex items-center gap-1.5 bg-white/10 backdrop-blur-sm px-3 py-1 rounded-lg border border-white/20">
                      <span className="text-white">Synced with hospital: {sync.todaysAppointments} today • {sync.totalAppointments} total appointments</span>
                    </div>
                  )}
                  {hospital.phone && (
                    <div className="flex items-center gap-1.5">
                      <Phone className="w-4 h-4" />
                      <span>{hospital.phone}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right Section - Actions */}
            <div className="flex flex-col gap-3">
              <Link href={`/hospital-site/${hospital.id}`} target="_blank">
                <button className="bg-white hover:bg-purple-50 text-purple-600 px-3 py-1.5 sm:px-6 sm:py-3 rounded-lg text-xs sm:text-base font-bold whitespace-nowrap shadow-lg transition-all hover:scale-105 active:scale-95 flex items-center gap-2 group">
                  <span className="hidden sm:inline">View Hospital Profile</span><span className="sm:hidden">View</span>
                  <ExternalLink className="w-4 h-4 group-hover:translate-x-1 group-hover:-translate-y-1 transition-transform" />
                </button>
              </Link>
              
              {permissions.hospitalCanOverride && (
                <div className="bg-white/10 backdrop-blur-sm px-4 py-2 rounded-lg border border-white/20">
                  <div className="flex items-center gap-2 text-white/90 text-xs">
                    <AlertCircle className="w-3.5 h-3.5" />
                    <span>Hospital admin can manage your slots</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Decorative border glow */}
        <div className="absolute inset-0 rounded-2xl bg-gradient-to-r from-purple-400 to-indigo-400 opacity-20 blur-xl"></div>
      </motion.div>
    </AnimatePresence>
  );
}
