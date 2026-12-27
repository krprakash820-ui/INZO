import { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';

const failedLocalUploadUrls = new Set<string>();

interface SafeImageProps {
  src: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  priority?: boolean;
  compact?: boolean;
}

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackTitle,
  priority = false,
  compact = false,
}: SafeImageProps) {
  const isKnownMissingUpload = Boolean(src && failedLocalUploadUrls.has(src));
  const [failed, setFailed] = useState(isKnownMissingUpload);

  useEffect(() => {
    setFailed(Boolean(src && failedLocalUploadUrls.has(src)));
  }, [src]);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200 text-slate-500 text-center ${
          compact ? 'p-1' : 'p-6'
        } ${className}`}
        role="img"
        aria-label={alt}
      >
        <Building2 className={compact ? 'w-5 h-5 text-slate-400' : 'w-8 h-8 text-slate-400 mb-2'} />
        {!compact && (
          <span className="text-sm font-medium text-slate-600">
            {fallbackTitle || alt}
          </span>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'low'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => {
        if (src.startsWith('/uploads/')) {
          failedLocalUploadUrls.add(src);
        }
        setFailed(true);
      }}
      className={className}
    />
  );
}
