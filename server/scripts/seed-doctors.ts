/**
 * DEVELOPMENT-ONLY doctor seed script.
 *
 * Adds sample doctor accounts and profiles so the discovery page can be tested
 * locally. It refuses to run when NODE_ENV is production. Existing doctor
 * profiles are never duplicated or overwritten.
 *
 * Usage (from project root):
 *   npm run seed:doctors
 *   SEED_DOCTOR_PASSWORD="DoctorPass123" npm run seed:doctors
 */
import { connectToDatabase, disconnectFromDatabase } from '../src/config/database.js';
import { Doctor, User } from '../src/models/index.js';
import { hashPassword } from '../src/utils/password.js';
import type { IDoctorAvailability } from '../src/types/database.types.js';

if (process.env.NODE_ENV === 'production') {
  console.error('ERROR: The doctor seed script must not run in production.');
  process.exit(1);
}

const PASSWORD = process.env.SEED_DOCTOR_PASSWORD ?? 'DoctorPass123';

interface SeedAvailability {
  days: number[];
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
}

interface SeedDoctor {
  name: string;
  email: string;
  specialty: string;
  experience: number;
  fees: number;
  biography?: string;
  qualifications?: string[];
  languages?: string[];
  clinicLocation?: string;
  schedules: SeedAvailability[];
}

const SEED_DOCTORS: SeedDoctor[] = [
  {
    name: 'Dr. Rahul Mehta',
    email: 'rahul.mehta@mediconnect.example',
    specialty: 'Cardiology',
    experience: 15,
    fees: 900,
    biography: 'Consultant cardiologist with a focus on preventive heart care and long-term blood pressure management.',
    qualifications: ['MBBS', 'MD (Cardiology)', 'DM (Cardiology)'],
    languages: ['English', 'Hindi', 'Gujarati'],
    clinicLocation: 'Sunrise Heart Centre, Ahmedabad',
    schedules: [
      { days: [1, 2, 4, 5], startTime: '09:00', endTime: '13:00', slotDurationMinutes: 30 },
      { days: [2], startTime: '14:00', endTime: '18:00', slotDurationMinutes: 30 },
    ],
  },
  {
    name: 'Dr. Priya Sharma',
    email: 'priya.sharma@mediconnect.example',
    specialty: 'Dermatology',
    experience: 8,
    fees: 600,
    biography: 'Dermatologist treating skin allergies, acne and hair health for adults and teenagers.',
    qualifications: ['MBBS', 'MD (Dermatology)'],
    languages: ['English', 'Hindi'],
    clinicLocation: 'City Care Clinic, Pune',
    schedules: [
      { days: [1, 3, 5], startTime: '10:00', endTime: '14:00', slotDurationMinutes: 20 },
      { days: [6], startTime: '10:00', endTime: '13:00', slotDurationMinutes: 20 },
    ],
  },
  {
    name: 'Dr. Arjun Nair',
    email: 'arjun.nair@mediconnect.example',
    specialty: 'Neurology',
    experience: 20,
    fees: 1500,
    biography: 'Neurologist with two decades of experience in headache, stroke recovery and nerve disorders.',
    qualifications: ['MBBS', 'MD (Medicine)', 'DM (Neurology)'],
    languages: ['English', 'Malayalam', 'Hindi'],
    clinicLocation: 'Neuro Care Institute, Kochi',
    schedules: [
      { days: [2, 4], startTime: '09:00', endTime: '12:00', slotDurationMinutes: 30 },
      { days: [5], startTime: '14:00', endTime: '17:00', slotDurationMinutes: 20 },
    ],
  },
  {
    name: 'Dr. Sneha Patil',
    email: 'sneha.patil@mediconnect.example',
    specialty: 'Pediatrics',
    experience: 6,
    fees: 450,
    biography: 'Child specialist supporting newborn care, vaccinations and childhood growth checks.',
    qualifications: ['MBBS', 'MD (Pediatrics)'],
    languages: ['English', 'Marathi', 'Hindi'],
    clinicLocation: 'Little Steps Child Clinic, Nashik',
    schedules: [
      { days: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '12:30', slotDurationMinutes: 20 },
      { days: [6], startTime: '09:00', endTime: '12:00', slotDurationMinutes: 20 },
    ],
  },
  {
    name: 'Dr. Vikram Singh',
    email: 'vikram.singh@mediconnect.example',
    specialty: 'Orthopedics',
    experience: 18,
    fees: 1200,
    biography: 'Orthopedic surgeon treating joint pain, sports injuries and fracture recovery.',
    qualifications: ['MBBS', 'MS (Orthopedics)'],
    languages: ['English', 'Hindi', 'Punjabi'],
    clinicLocation: 'Bone and Joint Hospital, Chandigarh',
    schedules: [
      { days: [1, 3, 5], startTime: '08:00', endTime: '12:00', slotDurationMinutes: 30 },
      { days: [4], startTime: '15:00', endTime: '18:00', slotDurationMinutes: 30 },
    ],
  },
  {
    name: 'Dr. Ananya Iyer',
    email: 'ananya.iyer@mediconnect.example',
    specialty: 'General Medicine',
    experience: 10,
    fees: 350,
    biography: 'Family physician for fever, diabetes, thyroid and everyday health concerns.',
    qualifications: ['MBBS', 'MD (General Medicine)'],
    languages: ['English', 'Tamil', 'Hindi'],
    clinicLocation: 'Wellness Family Clinic, Chennai',
    schedules: [
      { days: [1, 2, 3, 4, 5], startTime: '08:30', endTime: '12:00', slotDurationMinutes: 15 },
      { days: [1, 3, 5], startTime: '17:00', endTime: '20:00', slotDurationMinutes: 20 },
    ],
  },
  {
    name: 'Dr. Kavita Desai',
    email: 'kavita.desai@mediconnect.example',
    specialty: 'Gynecology',
    experience: 12,
    fees: 800,
    languages: ['English', 'Hindi', 'Gujarati'],
    clinicLocation: 'Mother and Child Care Centre, Surat',
    schedules: [
      { days: [2, 4, 5], startTime: '10:00', endTime: '14:00', slotDurationMinutes: 30 },
      { days: [6], startTime: '10:00', endTime: '13:00', slotDurationMinutes: 30 },
    ],
  },
  {
    name: 'Dr. Rohan Kulkarni',
    email: 'rohan.kulkarni@mediconnect.example',
    specialty: 'Dentistry',
    experience: 4,
    fees: 300,
    schedules: [
      { days: [1, 2, 3, 4, 5, 6], startTime: '09:00', endTime: '13:00', slotDurationMinutes: 20 },
    ],
  },
  {
    name: 'Dr. Meera Joshi',
    email: 'meera.joshi@mediconnect.example',
    specialty: 'Ophthalmology',
    experience: 14,
    fees: 700,
    biography: 'Eye specialist for vision tests, cataract care and dry eye treatment.',
    qualifications: ['MBBS', 'MS (Ophthalmology)'],
    languages: ['English', 'Hindi', 'Marathi'],
    clinicLocation: 'Clear Vision Eye Clinic, Mumbai',
    schedules: [
      { days: [1, 4, 5], startTime: '09:00', endTime: '13:00', slotDurationMinutes: 20 },
    ],
  },
  {
    name: 'Dr. Sanjay Gupta',
    email: 'sanjay.gupta@mediconnect.example',
    specialty: 'Psychiatry',
    experience: 16,
    fees: 1100,
    biography: 'Psychiatrist supporting stress, sleep problems and mental health care with a calm, private approach.',
    qualifications: ['MBBS', 'MD (Psychiatry)'],
    languages: ['English', 'Hindi'],
    clinicLocation: 'Mind Care Centre, Delhi',
    schedules: [
      { days: [2, 3, 5], startTime: '11:00', endTime: '15:00', slotDurationMinutes: 30 },
    ],
  },
  {
    name: 'Dr. Neha Verma',
    email: 'neha.verma@mediconnect.example',
    specialty: 'ENT',
    experience: 7,
    fees: 550,
    biography: 'ENT specialist for ear infections, sinus problems and throat care.',
    qualifications: ['MBBS', 'MS (ENT)'],
    schedules: [
      { days: [1, 3, 5], startTime: '09:30', endTime: '13:30', slotDurationMinutes: 20 },
      { days: [2], startTime: '14:00', endTime: '17:00', slotDurationMinutes: 20 },
    ],
  },
  {
    name: 'Dr. Imran Khan',
    email: 'imran.khan@mediconnect.example',
    specialty: 'Endocrinology',
    experience: 11,
    fees: 950,
    biography: 'Diabetes and hormone specialist focused on practical daily routines and long-term care.',
    qualifications: ['MBBS', 'MD (Endocrinology)'],
    languages: ['English', 'Hindi', 'Urdu'],
    clinicLocation: 'Metro Diabetes Clinic, Hyderabad',
    schedules: [
      { days: [3, 4, 5], startTime: '08:00', endTime: '11:30', slotDurationMinutes: 30 },
      { days: [6], startTime: '09:00', endTime: '12:00', slotDurationMinutes: 20 },
    ],
  },
];

function toAvailability(schedules: SeedAvailability[]): IDoctorAvailability[] {
  const result: IDoctorAvailability[] = [];
  for (const schedule of schedules) {
    for (const day of schedule.days) {
      result.push({
        dayOfWeek: day as IDoctorAvailability['dayOfWeek'],
        startTime: schedule.startTime,
        endTime: schedule.endTime,
        slotDurationMinutes: schedule.slotDurationMinutes,
        isActive: true,
      });
    }
  }
  return result;
}

async function main(): Promise<void> {
  const connected = await connectToDatabase();
  if (!connected) {
    console.error('ERROR: Could not connect to MongoDB. Check MONGODB_URI in server/.env');
    process.exit(1);
  }

  let created = 0;
  let skipped = 0;

  try {
    for (const seed of SEED_DOCTORS) {
      const email = seed.email.toLowerCase();
      let user = await User.findOne({ email });

      if (user && user.role !== 'DOCTOR') {
        console.log(`Skipped ${email}: an account with another role already uses this email.`);
        skipped += 1;
        continue;
      }

      if (!user) {
        const passwordHash = await hashPassword(PASSWORD);
        user = await User.create({
          name: seed.name,
          email,
          role: 'DOCTOR',
          isActive: true,
          passwordHash,
          tokenVersion: 0,
        });
      }

      const existingProfile = await Doctor.findOne({ userId: user._id });
      if (existingProfile) {
        console.log(`Skipped ${email}: a doctor profile already exists.`);
        skipped += 1;
        continue;
      }

      await Doctor.create({
        userId: user._id,
        specialty: seed.specialty,
        experience: seed.experience,
        fees: seed.fees,
        biography: seed.biography,
        qualifications: seed.qualifications,
        languages: seed.languages,
        clinicLocation: seed.clinicLocation,
        availability: toAvailability(seed.schedules),
      });
      created += 1;
      console.log(`Created doctor profile: ${seed.name} (${seed.specialty})`);
    }
  } finally {
    await disconnectFromDatabase();
  }

  console.log(`Seed complete. Created: ${created}, skipped: ${skipped}.`);
}

void main();
