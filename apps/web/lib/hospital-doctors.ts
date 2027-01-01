// Merge every source of a hospital's doctors into one renderable list.
// Sources: /api/hospitals/:id/doctors, the doctors embedded in the
// hospital details payload, and profile.doctors entries a hospital
// admin typed into the microsite editor (name/specialty only).
// Previously only one source was used, so a failed fetch or
// profile-only doctors rendered "0 Doctors" on the microsite.

export interface HospitalDoctorLink {
  doctor: {
    id: number;
    email: string;
    doctorProfile?: {
      slug?: string;
      specialization?: string;
      clinicName?: string;
      profileImage?: string;
      qualifications?: string;
      experience?: number;
      consultationFee?: number;
      about?: string;
      services?: string[];
      workingHours?: string;
    } | null;
  };
  department?: { id: number; name: string } | null;
}

export function mergeHospitalDoctors(
  endpointDoctors: any[] | null | undefined,
  detailsDoctors: any[] | null | undefined,
  profileDoctors: any[] | null | undefined,
): HospitalDoctorLink[] {
  const byId = new Map<number, HospitalDoctorLink>();

  const addLink = (link: any) => {
    const doctor = link?.doctor;
    const id = Number(doctor?.id);
    if (!doctor || !Number.isFinite(id) || id <= 0) return;
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, {
        doctor: { id, email: doctor.email || '', doctorProfile: doctor.doctorProfile || null },
        department: link.department || null,
      });
      return;
    }
    // Prefer whichever copy carries a fuller profile / department.
    if (!existing.doctor.doctorProfile && doctor.doctorProfile) {
      existing.doctor.doctorProfile = doctor.doctorProfile;
    }
    if (!existing.department && link.department) existing.department = link.department;
    if (!existing.doctor.email && doctor.email) existing.doctor.email = doctor.email;
  };

  (endpointDoctors || []).forEach(addLink);
  (detailsDoctors || []).forEach(addLink);

  // Profile-editor doctors: link by doctorId when present, otherwise
  // surface as display-only entries so they are not invisible.
  const profileOnly: HospitalDoctorLink[] = [];
  for (const entry of profileDoctors || []) {
    if (!entry || typeof entry !== 'object') continue;
    const doctorId = Number(entry.doctorId);
    const deptName = Array.isArray(entry.departments) && entry.departments[0]
      ? String(entry.departments[0]).trim()
      : '';
    if (Number.isFinite(doctorId) && doctorId > 0 && byId.has(doctorId)) {
      const link = byId.get(doctorId)!;
      if (!link.department && deptName) link.department = { id: 0, name: deptName };
      if (link.doctor.doctorProfile && !link.doctor.doctorProfile.clinicName && entry.name) {
        link.doctor.doctorProfile.clinicName = String(entry.name);
      }
      continue;
    }
    const name = String(entry.name || '').trim();
    if (!name) continue;
    // Negative synthetic id: display-only, never bookable.
    profileOnly.push({
      doctor: {
        id: -(profileOnly.length + 1),
        email: '',
        doctorProfile: {
          clinicName: name,
          specialization: entry.primarySpecialty || entry.subSpecialty || 'General',
          qualifications: Array.isArray(entry.credentials)
            ? entry.credentials.map((c: any) => c?.degree).filter(Boolean).join(', ')
            : undefined,
          experience: typeof entry.experienceYears === 'number' ? entry.experienceYears : undefined,
          about: entry.bio || undefined,
        },
      },
      department: deptName ? { id: 0, name: deptName } : null,
    });
  }

  // Doctors without a profile row still render (synthesise a minimal one).
  const linked = Array.from(byId.values()).map((link) => {
    if (!link.doctor.doctorProfile) {
      link.doctor.doctorProfile = { specialization: 'General' };
    }
    return link;
  });

  // Dedupe profile-only entries already represented by a linked doctor name.
  const linkedNames = new Set(
    linked.map((l) => String(l.doctor.doctorProfile?.clinicName || '').trim().toLowerCase()).filter(Boolean),
  );
  const extra = profileOnly.filter(
    (l) => !linkedNames.has(String(l.doctor.doctorProfile?.clinicName || '').trim().toLowerCase()),
  );

  return [...linked, ...extra];
}
