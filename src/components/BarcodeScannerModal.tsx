import { useEffect, useRef, useState } from 'react';
import { Camera, ScanBarcode, X } from 'lucide-react';
import type { Product } from '../domain/types';
import { resolveProductFromScan } from '../domain/rules';

interface BarcodeScannerModalProps {
  products: Product[];
  onScanMatch: (product: Product) => void;
  onClose: () => void;
}

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]>;
}

export function BarcodeScannerModal({ products, onScanMatch, onClose }: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [manualCode, setManualCode] = useState('');
  const [cameraStatus, setCameraStatus] = useState<'starting' | 'active' | 'unsupported'>('starting');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let rafId = 0;

    async function startCamera() {
      const DetectorCtor = (
        window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike }
      ).BarcodeDetector;

      if (!navigator.mediaDevices?.getUserMedia || !DetectorCtor) {
        if (!cancelled) setCameraStatus('unsupported');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraStatus('active');

        const detector = new DetectorCtor({
          formats: ['ean_13', 'ean_8', 'code_128', 'upc_a', 'qr_code'],
        });

        let lastScanned = '';
        let lastTime = 0;

        const tick = async () => {
          if (cancelled) return;
          if (videoRef.current && videoRef.current.readyState >= 2) {
            try {
              const codes = await detector.detect(videoRef.current);
              const val = codes[0]?.rawValue?.trim();
              const now = Date.now();
              if (!val && now - lastTime > 700) {
                lastScanned = '';
              } else if (val && val !== lastScanned) {
                lastScanned = val;
                lastTime = now;
                const match = resolveProductFromScan(products, val);
                if (match) {
                  onScanMatch(match);
                  setFeedback({ type: 'ok', text: `Ajouté : ${match.name} (${match.sku})` });
                } else {
                  setFeedback({ type: 'err', text: `Code inconnu ou ambigu : ${val}` });
                }
              }
            } catch {
              // ignore single frame detection failure
            }
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        if (!cancelled) setCameraStatus('unsupported');
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [products, onScanMatch]);

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = manualCode.trim();
    if (!q) return;
    const match = resolveProductFromScan(products, q);
    if (match) {
      onScanMatch(match);
      setFeedback({ type: 'ok', text: `Ajouté au ticket : ${match.name} (${match.sku})` });
      setManualCode('');
    } else {
      setFeedback({ type: 'err', text: `Aucun article trouvé pour "${q}".` });
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Scanner code-barres caméra"
    >
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-[#D7D1C3] dark:border-[#2C3731] bg-white dark:bg-[#161C19] p-4 sm:p-5 space-y-4 shadow-xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold">
            <ScanBarcode className="h-5 w-5 text-[#2F684E]" />
            <span>Scanner code-barres / EAN</span>
          </div>
          <button
            type="button"
            aria-label="Fermer le scanner"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg p-1.5 hover:bg-[#F3EFE5] dark:hover:bg-[#1F2722]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative overflow-hidden rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#141816] aspect-video flex items-center justify-center">
          <video
            ref={videoRef}
            muted
            playsInline
            className={`h-full w-full object-cover ${cameraStatus === 'active' ? 'block' : 'hidden'}`}
          />
          {cameraStatus !== 'active' && (
            <div className="px-4 text-center text-xs text-[#DCE4DF] space-y-2">
              <Camera className="h-7 w-7 mx-auto text-[#7EC49E]" />
              <p>
                {cameraStatus === 'starting'
                  ? 'Initialisation de la caméra…'
                  : 'Caméra indisponible ou non autorisée sur cet appareil. Utilisez la saisie manuelle ou un lecteur USB ci-dessous.'}
              </p>
            </div>
          )}
        </div>

        <form onSubmit={handleManualSubmit} className="flex flex-col min-[380px]:flex-row gap-2">
          <label htmlFor="manual-barcode-input" className="sr-only">
            Code-barres ou SKU manuel
          </label>
          <input
            id="manual-barcode-input"
            autoFocus
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder="Code EAN (ex: 6130001000011) ou SKU…"
            className="min-h-[42px] flex-1 rounded-xl border border-[#D7D1C3] dark:border-[#2C3731] bg-[#F9F7F2] dark:bg-[#121714] px-3 py-2 font-mono-tabular text-xs"
          />
          <button
            type="submit"
            className="min-h-[42px] rounded-xl bg-[#2F684E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#25543E] whitespace-nowrap shrink-0"
          >
            Valider
          </button>
        </form>

        {feedback && (
          <div
            role="status"
            className={`rounded-xl px-3 py-2 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'bg-[#2F684E]/15 text-[#25543E] dark:text-[#7EC49E]'
                : 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>
    </div>
  );
}
