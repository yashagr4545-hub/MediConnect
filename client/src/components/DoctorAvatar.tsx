import { useEffect, useState } from 'react';

interface DoctorAvatarProps {
  name: string;
  imageUrl?: string | null;
  size?: 'md' | 'lg';
}

/** Initials from a doctor's name, ignoring a leading "Dr." title. */
export function doctorInitials(name: string): string {
  const cleaned = name.replace(/^\s*dr\.?\s+/i, '').trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'DR';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Doctor photo with a professional initials fallback. When the image is
 * missing or fails to load, the initials avatar is shown instead.
 */
export default function DoctorAvatar({ name, imageUrl, size = 'md' }: DoctorAvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [imageUrl]);

  const className = `doctor-avatar doctor-avatar-${size}`;

  if (imageUrl && !failed) {
    return (
      <img
        className={`${className} doctor-avatar-image`}
        src={imageUrl}
        alt={`Portrait of ${name}`}
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <span className={`${className} doctor-avatar-fallback`} role="img" aria-label={`Avatar placeholder for ${name}`}>
      <span aria-hidden="true">{doctorInitials(name)}</span>
    </span>
  );
}
