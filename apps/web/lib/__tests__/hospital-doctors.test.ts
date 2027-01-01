import { mergeHospitalDoctors } from '../hospital-doctors';
import { hospitalMicrositeUrl, doctorMicrositeUrl, customSubdomainUrl } from '../subdomain';

describe('mergeHospitalDoctors', () => {
  const link = (id: number, profile: any = { specialization: 'General' }, dept: any = null) => ({
    doctor: { id, email: `doc${id}@example.com`, doctorProfile: profile },
    department: dept,
  });

  it('merges endpoint and details doctors without duplicates', () => {
    const merged = mergeHospitalDoctors([link(1), link(2)], [link(2), link(3)], []);
    expect(merged.map((d) => d.doctor.id).sort()).toEqual([1, 2, 3]);
  });

  it('falls back to details doctors when the endpoint fails (no 0 doctors)', () => {
    const merged = mergeHospitalDoctors([], [link(5)], []);
    expect(merged).toHaveLength(1);
    expect(merged[0].doctor.id).toBe(5);
  });

  it('surfaces profile-editor doctors as display-only entries', () => {
    const merged = mergeHospitalDoctors([], [], [
      { name: 'Asha Verma', primarySpecialty: 'Cardiology', departments: ['Heart'] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].doctor.id).toBeLessThan(0);
    expect(merged[0].doctor.doctorProfile?.clinicName).toBe('Asha Verma');
    expect(merged[0].department?.name).toBe('Heart');
  });

  it('does not duplicate a profile doctor already linked by doctorId', () => {
    const merged = mergeHospitalDoctors([link(7)], [], [
      { name: 'Linked Doc', doctorId: 7, departments: ['Ortho'] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].department?.name).toBe('Ortho');
  });

  it('synthesises a profile for profile-less doctors so they render', () => {
    const merged = mergeHospitalDoctors([{ doctor: { id: 9, email: 'x@y.z', doctorProfile: null }, department: null }], [], []);
    expect(merged[0].doctor.doctorProfile?.specialization).toBe('General');
  });
});

describe('microsite URLs never carry auth tokens', () => {
  beforeEach(() => {
    localStorage.setItem('authToken', 'secret-token-value');
    document.cookie = 'authToken=secret-token-value; Path=/';
  });
  afterEach(() => {
    localStorage.clear();
  });

  it('hospital/doctor/custom URLs contain no token', () => {
    for (const url of [
      hospitalMicrositeUrl('Birla Hospital'),
      doctorMicrositeUrl('dr-asha'),
      customSubdomainUrl('birla'),
      customSubdomainUrl('birla.example.com'),
    ]) {
      expect(url).not.toContain('authToken');
      expect(url).not.toContain('secret-token-value');
      expect(url).not.toContain('#');
    }
  });
});
