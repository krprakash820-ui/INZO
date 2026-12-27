import { useEffect, useState } from 'react';
import { Loader2, Lock, ZoomIn, X } from 'lucide-react';
import { auth } from '../lib/firebase';
import { isSafeKycFileUrl } from '../lib/partnerKyc';

interface KycProtectedImageProps {
  url: string;
  alt: string;
  className?: string;
}

export function KycProtectedImage({ url, alt, className = '' }: KycProtectedImageProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (!zoomed) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomed]);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    async function loadImage() {
      if (!isSafeKycFileUrl(url)) {
        setError('Invalid KYC document reference.');
        setLoading(false);
        return;
      }

      const currentUser = auth.currentUser;
      if (!currentUser) {
        setError('Sign in to view this protected verification photo.');
        setLoading(false);
        return;
      }

      setLoading(true);
      setError('');
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
        });
        if (!res.ok) {
          throw new Error(
            res.status === 403
              ? 'Access restricted to applicant, Admin, or authorized Staff.'
              : res.status === 404
              ? 'Document file not found.'
              : 'Could not load protected photo.'
          );
        }
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (active) {
          setBlobUrl(objectUrl);
        } else {
          URL.revokeObjectURL(objectUrl);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load protected photo.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadImage();

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [url]);

  if (loading) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-2 bg-slate-100 border border-slate-200 rounded-xl text-slate-500 text-xs p-6 ${className}`}
      >
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>Loading protected photo...</span>
      </div>
    );
  }

  if (error || !blobUrl) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 bg-slate-50 border border-dashed border-slate-300 rounded-xl text-slate-500 text-xs p-5 text-center ${className}`}
      >
        <Lock className="w-4 h-4 text-slate-400" />
        <span>{error || 'Photo unavailable'}</span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        className={`group relative block w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-900/5 text-left ${className}`}
      >
        <img
          src={blobUrl}
          alt={alt}
          className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
        />
        <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-950/75 text-white text-[10px] font-semibold">
          <ZoomIn className="w-3 h-3" />
          Zoom
        </span>
      </button>

      {zoomed && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={alt}
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setZoomed(false)}
        >
          <div
            className="relative max-w-4xl max-h-[90vh] bg-white rounded-2xl p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomed(false)}
              aria-label="Close zoom view"
              className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-slate-900 text-white flex items-center justify-center shadow-lg hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={blobUrl}
              alt={alt}
              className="max-h-[84vh] w-auto rounded-xl object-contain"
            />
            <p className="text-center text-[11px] font-medium text-slate-600 py-1.5">{alt}</p>
          </div>
        </div>
      )}
    </>
  );
}
