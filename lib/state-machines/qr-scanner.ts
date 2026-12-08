import { isTransitionAllowed, type TransitionMap } from './core.ts';

export type FacingMode = 'environment' | 'user';

export type QrScannerStatus =
  | 'closed'
  | 'requesting_camera'
  | 'scanning'
  | 'camera_unavailable'
  | 'permission_denied'
  | 'decoding_image'
  | 'image_not_found';

export type CameraBaseStatus =
  | 'requesting_camera'
  | 'scanning'
  | 'camera_unavailable'
  | 'permission_denied';

export type QrScannerState =
  | {
      status: 'closed';
      facingMode: FacingMode;
      sessionId: number;
      feedback: string;
    }
  | {
      status: CameraBaseStatus;
      facingMode: FacingMode;
      sessionId: number;
      feedback: string;
    }
  | {
      status: 'decoding_image' | 'image_not_found';
      facingMode: FacingMode;
      sessionId: number;
      previousStatus: CameraBaseStatus;
      previousFeedback: string;
      feedback: string;
    };

export type QrScannerEvent =
  | { type: 'START_CAMERA' }
  | { type: 'CAMERA_UNAVAILABLE' }
  | { type: 'CAMERA_READY'; sessionId: number }
  | { type: 'CAMERA_DENIED'; sessionId: number }
  | { type: 'SWITCH_CAMERA' }
  | { type: 'START_IMAGE_DECODE' }
  | { type: 'IMAGE_NO_QR' }
  | { type: 'IMAGE_DECODE_ERROR' }
  | { type: 'QR_DETECTED' }
  | { type: 'CLOSE' };

export const QR_SCANNER_TRANSITIONS: TransitionMap<
  QrScannerStatus,
  QrScannerEvent['type']
> = {
  closed: ['START_CAMERA', 'CAMERA_UNAVAILABLE'],
  requesting_camera: [
    'CAMERA_READY',
    'CAMERA_DENIED',
    'CAMERA_UNAVAILABLE',
    'START_IMAGE_DECODE',
    'SWITCH_CAMERA',
    'QR_DETECTED',
    'CLOSE',
  ],
  scanning: [
    'QR_DETECTED',
    'SWITCH_CAMERA',
    'START_IMAGE_DECODE',
    'CAMERA_DENIED',
    'CLOSE',
  ],
  camera_unavailable: ['START_IMAGE_DECODE', 'CLOSE'],
  permission_denied: ['START_IMAGE_DECODE', 'START_CAMERA', 'CLOSE'],
  decoding_image: ['QR_DETECTED', 'IMAGE_NO_QR', 'IMAGE_DECODE_ERROR', 'CLOSE'],
  image_not_found: ['START_IMAGE_DECODE', 'SWITCH_CAMERA', 'START_CAMERA', 'CLOSE'],
};

const DEFAULT_FEEDBACK = 'Align certificate QR code within the frame';

export const INITIAL_QR_SCANNER_STATE: QrScannerState = {
  status: 'closed',
  facingMode: 'environment',
  sessionId: 0,
  feedback: DEFAULT_FEEDBACK,
};

function resolveCameraBase(state: QrScannerState): {
  previousStatus: CameraBaseStatus;
  previousFeedback: string;
} {
  if (state.status === 'decoding_image' || state.status === 'image_not_found') {
    return {
      previousStatus: state.previousStatus,
      previousFeedback: state.previousFeedback,
    };
  }
  if (state.status === 'closed') {
    return {
      previousStatus: 'camera_unavailable',
      previousFeedback: DEFAULT_FEEDBACK,
    };
  }
  return {
    previousStatus: state.status,
    previousFeedback: state.feedback,
  };
}

/** Pure state transition for the QR camera & file scanner modal lifecycle. */
export function transitionQrScanner(
  state: QrScannerState,
  event: QrScannerEvent
): QrScannerState {
  if (!isTransitionAllowed(QR_SCANNER_TRANSITIONS, state.status, event.type)) {
    return state;
  }

  switch (event.type) {
    case 'START_CAMERA':
      return {
        status: 'requesting_camera',
        facingMode: state.facingMode,
        sessionId: state.sessionId + 1,
        feedback: 'Accessing camera...',
      };
    case 'CAMERA_UNAVAILABLE':
      return {
        status: 'camera_unavailable',
        facingMode: state.facingMode,
        sessionId: state.sessionId + 1,
        feedback: 'Camera not supported on this browser. Upload QR image below.',
      };
    case 'CAMERA_READY':
      if (event.sessionId !== state.sessionId) return state;
      return {
        status: 'scanning',
        facingMode: state.facingMode,
        sessionId: state.sessionId,
        feedback: 'Align certificate QR code within frame',
      };
    case 'CAMERA_DENIED':
      if (event.sessionId !== state.sessionId) return state;
      return {
        status: 'permission_denied',
        facingMode: state.facingMode,
        sessionId: state.sessionId,
        feedback: 'Camera permission denied. Use "Upload QR Image" below.',
      };
    case 'SWITCH_CAMERA':
      return {
        status: 'requesting_camera',
        facingMode: state.facingMode === 'environment' ? 'user' : 'environment',
        sessionId: state.sessionId + 1,
        feedback: 'Accessing camera...',
      };
    case 'START_IMAGE_DECODE': {
      const base = resolveCameraBase(state);
      return {
        status: 'decoding_image',
        facingMode: state.facingMode,
        sessionId: state.sessionId,
        previousStatus: base.previousStatus,
        previousFeedback: base.previousFeedback,
        feedback: 'Analyzing image...',
      };
    }
    case 'IMAGE_NO_QR': {
      const base = resolveCameraBase(state);
      return {
        status: 'image_not_found',
        facingMode: state.facingMode,
        sessionId: state.sessionId,
        previousStatus: base.previousStatus,
        previousFeedback: base.previousFeedback,
        feedback: 'No QR code found in image. Please try another image.',
      };
    }
    case 'IMAGE_DECODE_ERROR': {
      const base = resolveCameraBase(state);
      return {
        status: base.previousStatus,
        facingMode: state.facingMode,
        sessionId: state.sessionId,
        feedback: base.previousFeedback,
      };
    }
    case 'QR_DETECTED':
    case 'CLOSE':
      return {
        status: 'closed',
        facingMode: state.facingMode,
        sessionId: state.sessionId + 1,
        feedback: DEFAULT_FEEDBACK,
      };
  }
}

/** Whether the switch-camera control should be visible in the current scanner state. */
export function canSwitchCameraInState(state: QrScannerState): boolean {
  if (state.status === 'scanning') return true;
  if (
    (state.status === 'decoding_image' || state.status === 'image_not_found') &&
    state.previousStatus === 'scanning'
  ) {
    return true;
  }
  return false;
}
