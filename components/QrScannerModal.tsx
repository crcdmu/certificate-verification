'use client';

import type React from 'react';
import { useCallback, useEffect, useReducer, useRef } from 'react';
import {
  canSwitchCameraInState,
  INITIAL_QR_SCANNER_STATE,
  transitionQrScanner,
} from '@/lib/state-machines/qr-scanner';
import { parseScannedQrPayload } from '@/lib/verification';

interface QrScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDetected: (certId: string, toastMessage: string | null) => void;
  onToast: (message: string) => void;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

export function QrScannerModal({
  isOpen,
  onClose,
  onDetected,
  onToast,
}: QrScannerModalProps) {
  const [state, dispatch] = useReducer(transitionQrScanner, INITIAL_QR_SCANNER_STATE);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeStreamRef = useRef<MediaStream | null>(null);
  const rafIdRef = useRef(0);
  const barcodeDetectorRef = useRef<BarcodeDetectorLike | null>(null);
  const decodeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const decodeCtxRef = useRef<CanvasRenderingContext2D | null>(null);

  const stateRef = useRef(state);
  const onCloseRef = useRef(onClose);
  const onDetectedRef = useRef(onDetected);
  const onToastRef = useRef(onToast);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    onCloseRef.current = onClose;
    onDetectedRef.current = onDetected;
    onToastRef.current = onToast;
  }, [onClose, onDetected, onToast]);

  const stopCameraResources = useCallback(() => {
    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = 0;
    }
    if (activeStreamRef.current) {
      activeStreamRef.current.getTracks().forEach((track) => track.stop());
      activeStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const stopScanner = useCallback(() => {
    const wasOpen = stateRef.current.status !== 'closed';
    stopCameraResources();
    stateRef.current = transitionQrScanner(stateRef.current, { type: 'CLOSE' });
    dispatch({ type: 'CLOSE' });
    const dialog = dialogRef.current;
    if (dialog && dialog.open) {
      dialog.close();
    }
    if (wasOpen) {
      onCloseRef.current();
    }
  }, [stopCameraResources]);

  const decodeQrWithJsQr = useCallback(
    async (
      source: CanvasImageSource,
      srcWidth: number,
      srcHeight: number
    ): Promise<string | null> => {
      if (!srcWidth || !srcHeight) return null;

      const { default: jsQR } = await import('jsqr');
      const maxDim = 1200;
      const scale = Math.min(1, maxDim / Math.max(srcWidth, srcHeight));
      const targetWidth = Math.max(1, Math.round(srcWidth * scale));
      const targetHeight = Math.max(1, Math.round(srcHeight * scale));

      if (!decodeCanvasRef.current) {
        decodeCanvasRef.current = document.createElement('canvas');
        decodeCtxRef.current = decodeCanvasRef.current.getContext('2d', {
          willReadFrequently: true,
        });
      }
      const canvas = decodeCanvasRef.current;
      const ctx = decodeCtxRef.current;
      if (!ctx) return null;

      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(source, 0, 0, targetWidth, targetHeight);
      const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
      const result = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: 'attemptBoth',
      });
      return result && result.data ? result.data : null;
    },
    []
  );

  const processDetectedQr = useCallback(
    (rawValue: string) => {
      if (!rawValue) return;
      stopCameraResources();
      stateRef.current = transitionQrScanner(stateRef.current, { type: 'QR_DETECTED' });
      dispatch({ type: 'QR_DETECTED' });
      const dialog = dialogRef.current;
      if (dialog && dialog.open) {
        dialog.close();
      }
      onCloseRef.current();

      const { value, toastMessage } = parseScannedQrPayload(rawValue);
      onDetectedRef.current(value, toastMessage);
    },
    [stopCameraResources]
  );

  // Sync open/closed prop with scanner state machine
  useEffect(() => {
    if (isOpen) {
      if (stateRef.current.status === 'closed') {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          dispatch({ type: 'CAMERA_UNAVAILABLE' });
        } else {
          dispatch({ type: 'START_CAMERA' });
        }
      }
    } else if (stateRef.current.status !== 'closed') {
      stopCameraResources();
      dispatch({ type: 'CLOSE' });
    }
  }, [isOpen, stopCameraResources]);

  // Keep <dialog> open/closed synchronized with machine state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (state.status === 'closed') {
      stopCameraResources();
      if (dialog.open) {
        dialog.close();
      }
    } else if (!dialog.open) {
      dialog.showModal();
    }
  }, [state.status, stopCameraResources]);

  // Camera acquisition effect when entering `requesting_camera`
  useEffect(() => {
    if (state.status !== 'requesting_camera') return;
    const sessionId = state.sessionId;
    const facingMode = state.facingMode;
    let cancelled = false;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      dispatch({ type: 'CAMERA_UNAVAILABLE' });
      return;
    }

    if (!barcodeDetectorRef.current && typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        barcodeDetectorRef.current = new window.BarcodeDetector!({ formats: ['qr_code'] });
      } catch (e) {
        console.warn('Native BarcodeDetector initialization notice:', e);
      }
    }

    stopCameraResources();

    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingMode } },
        });

        if (cancelled || stateRef.current.sessionId !== sessionId) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        activeStreamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        if (cancelled || stateRef.current.sessionId !== sessionId) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        dispatch({ type: 'CAMERA_READY', sessionId });
      } catch (err) {
        if (!cancelled) {
          console.error('Camera access error:', err);
          dispatch({ type: 'CAMERA_DENIED', sessionId });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [state.status, state.sessionId, state.facingMode, stopCameraResources]);

  // Frame scanning loop active only in `scanning` state
  useEffect(() => {
    if (state.status !== 'scanning') return;
    const sessionId = state.sessionId;
    let lastJsQrScanTime = 0;
    let cancelled = false;

    const scanFrame = async (now: number) => {
      if (
        cancelled ||
        stateRef.current.status !== 'scanning' ||
        stateRef.current.sessionId !== sessionId
      ) {
        return;
      }

      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        rafIdRef.current = requestAnimationFrame(scanFrame);
        return;
      }

      if (barcodeDetectorRef.current) {
        try {
          const barcodes = await barcodeDetectorRef.current.detect(video);
          if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
            processDetectedQr(barcodes[0].rawValue);
            return;
          }
        } catch {
          barcodeDetectorRef.current = null;
        }
      }

      if (!barcodeDetectorRef.current && now - lastJsQrScanTime >= 150) {
        lastJsQrScanTime = now;
        try {
          const decoded = await decodeQrWithJsQr(video, video.videoWidth, video.videoHeight);
          if (
            cancelled ||
            stateRef.current.status !== 'scanning' ||
            stateRef.current.sessionId !== sessionId
          ) {
            return;
          }
          if (decoded) {
            processDetectedQr(decoded);
            return;
          }
        } catch {
          // Frame skip
        }
      }

      if (
        !cancelled &&
        stateRef.current.status === 'scanning' &&
        stateRef.current.sessionId === sessionId
      ) {
        rafIdRef.current = requestAnimationFrame(scanFrame);
      }
    };

    rafIdRef.current = requestAnimationFrame(scanFrame);

    return () => {
      cancelled = true;
      if (rafIdRef.current) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = 0;
      }
    };
  }, [state.status, state.sessionId, decodeQrWithJsQr, processDetectedQr]);

  useEffect(() => {
    return () => {
      stopCameraResources();
    };
  }, [stopCameraResources]);

  const handleDialogClick = (e: React.MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) {
      stopScanner();
    }
  };

  const handleSwitchCamera = () => {
    dispatch({ type: 'SWITCH_CAMERA' });
  };

  const loadImageFallback = (file: File) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(url);
        reject(err);
      };
      img.src = url;
    });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    let bitmap: ImageBitmap | null = null;
    try {
      dispatch({ type: 'START_IMAGE_DECODE' });
      let imageSource: (CanvasImageSource & ImageBitmapSource) | null = null;
      let srcWidth = 0;
      let srcHeight = 0;

      if (typeof createImageBitmap === 'function') {
        try {
          bitmap = await createImageBitmap(file);
          imageSource = bitmap;
          srcWidth = bitmap.width;
          srcHeight = bitmap.height;
        } catch {
          bitmap = null;
        }
      }

      if (!imageSource) {
        const img = await loadImageFallback(file);
        imageSource = img;
        srcWidth = img.naturalWidth || img.width;
        srcHeight = img.naturalHeight || img.height;
      }

      let detectedValue: string | null = null;

      if (barcodeDetectorRef.current) {
        try {
          const barcodes = await barcodeDetectorRef.current.detect(imageSource);
          if (barcodes && barcodes.length > 0 && barcodes[0].rawValue) {
            detectedValue = barcodes[0].rawValue;
          }
        } catch (err) {
          console.warn('Native BarcodeDetector image decode fallback:', err);
        }
      }

      if (!detectedValue) {
        detectedValue = await decodeQrWithJsQr(imageSource, srcWidth, srcHeight);
      }

      if (detectedValue) {
        processDetectedQr(detectedValue);
      } else {
        dispatch({ type: 'IMAGE_NO_QR' });
        onToastRef.current('No QR code detected in image.');
      }
    } catch (err) {
      console.error('File QR decode error:', err);
      dispatch({ type: 'IMAGE_DECODE_ERROR' });
      onToastRef.current('Could not process image.');
    } finally {
      if (bitmap && typeof bitmap.close === 'function') {
        bitmap.close();
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const showSwitchCamera = canSwitchCameraInState(state);

  return (
    <dialog
      ref={dialogRef}
      id="qr-modal"
      className="qr-modal"
      aria-labelledby="qr-modal-title"
      onClose={stopScanner}
      onClick={handleDialogClick}
    >
      <div className="qr-modal-content">
        <div className="qr-modal-header">
          <div className="qr-modal-title-wrap">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3 7V5a2 2 0 0 1 2-2h2" />
              <path d="M17 3h2a2 2 0 0 1 2 2v2" />
              <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
              <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
              <rect x="7" y="7" width="10" height="10" rx="1" />
            </svg>
            <h3 id="qr-modal-title">Scan Certificate QR</h3>
          </div>
          <button
            type="button"
            id="close-qr-modal-btn"
            className="qr-close-btn"
            aria-label="Close QR Scanner"
            onClick={stopScanner}
          >
            &times;
          </button>
        </div>

        <div className="qr-video-viewport">
          <video ref={videoRef} id="qr-video" playsInline muted autoPlay />
          <div className="qr-reticle">
            <div className="qr-corner top-left" />
            <div className="qr-corner top-right" />
            <div className="qr-corner bottom-left" />
            <div className="qr-corner bottom-right" />
            <div className="qr-laser-beam" />
          </div>
          <div id="qr-scan-feedback" className="qr-scan-feedback" aria-live="polite">
            {state.feedback}
          </div>
        </div>

        <div className="qr-modal-footer">
          <button
            type="button"
            id="switch-camera-btn"
            className="qr-btn qr-btn-switch"
            style={{ display: showSwitchCamera ? 'inline-flex' : 'none' }}
            onClick={handleSwitchCamera}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
            </svg>
            <span>Switch Camera</span>
          </button>
          <label className="qr-btn qr-btn-upload">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <span>Upload QR Image</span>
            <input
              ref={fileInputRef}
              type="file"
              id="qr-file-input"
              accept="image/*"
              className="sr-only"
              onChange={handleFileChange}
            />
          </label>
        </div>
      </div>
    </dialog>
  );
}
