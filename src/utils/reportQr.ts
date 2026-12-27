export type ParsedReportQrPayload =
  | {
      kind: 'VALID_TOKEN';
      token: string;
      tokenType: 'STUDENT_CREDENTIAL' | 'DOCUMENT_HASH' | 'SERIAL_NO';
    }
  | { kind: 'ATTENDANCE_QR' }
  | { kind: 'INVALID_LENGTH' }
  | { kind: 'UNRECOGNIZED' };

const SAFE_SERIAL_RE = /^(GRAD|ENR|TRN|CRS|DOC|IDQR)-[A-Z0-9]{4,12}-[A-Z0-9]{4,16}$/i;
const SAFE_HEX_HASH_RE = /^[a-fA-F0-9]{64}$/;
const STU_QR_EXTRACT_RE = /STUQR1\.[A-Za-z0-9_-]{20,700}\.[A-Za-z0-9_-]{43}/;
const ATD_QR_CHECK_RE = /ATDQR1\.[A-Za-z0-9_-]{3,80}\.\d{1,12}\.[A-Za-z0-9_-]{20,64}/;

function stripControlChars(input: string): string {
  return input.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

export function extractVerificationToken(rawInput: string): string {
  const parsed = parseReportQrPayload(rawInput);
  return parsed.kind === 'VALID_TOKEN' ? parsed.token : '';
}

export function parseReportQrPayload(rawInput: string): ParsedReportQrPayload {
  const trimmed = stripControlChars(rawInput);
  if (!trimmed) return { kind: 'UNRECOGNIZED' };
  if (trimmed.length > 1024) return { kind: 'INVALID_LENGTH' };

  if (ATD_QR_CHECK_RE.test(trimmed) || trimmed.startsWith('ATDQR1.')) {
    return { kind: 'ATTENDANCE_QR' };
  }

  // Embedded or direct signed student credential QR token (STUQR1.<payload>.<sig>)
  const stuMatch = STU_QR_EXTRACT_RE.exec(trimmed);
  if (stuMatch) {
    return {
      kind: 'VALID_TOKEN',
      token: stuMatch[0],
      tokenType: 'STUDENT_CREDENTIAL',
    };
  }

  let candidate = trimmed;

  // Extract token safely from http/https verification URLs or relative query strings
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.includes('?verify=') ||
    trimmed.includes('&verify=') ||
    trimmed.includes('/verify-doc/')
  ) {
    try {
      const url = new URL(
        trimmed.startsWith('http://') || trimmed.startsWith('https://')
          ? trimmed
          : `https://local.invalid/${trimmed.replace(/^\/+/, '')}`
      );
      const qVerify = url.searchParams.get('verify');
      if (qVerify && qVerify.trim()) {
        candidate = stripControlChars(qVerify);
      } else {
        const parts = url.pathname.split('/').filter(Boolean);
        const verifyIdx = parts.lastIndexOf('verify-doc');
        if (verifyIdx !== -1 && parts[verifyIdx + 1]) {
          candidate = stripControlChars(decodeURIComponent(parts[verifyIdx + 1]));
        } else if (parts.length > 0 && trimmed.startsWith('http')) {
          candidate = stripControlChars(decodeURIComponent(parts[parts.length - 1]));
        }
      }
    } catch {
      const verifyMatch = trimmed.match(/[?&]verify=([^&#]+)/i);
      if (verifyMatch?.[1]) {
        try {
          candidate = stripControlChars(decodeURIComponent(verifyMatch[1]));
        } catch {
          candidate = stripControlChars(verifyMatch[1]);
        }
      }
    }
  }

  if (!candidate || candidate.length > 1024) {
    return candidate.length > 1024 ? { kind: 'INVALID_LENGTH' } : { kind: 'UNRECOGNIZED' };
  }

  if (ATD_QR_CHECK_RE.test(candidate) || candidate.startsWith('ATDQR1.')) {
    return { kind: 'ATTENDANCE_QR' };
  }

  const nestedStuMatch = STU_QR_EXTRACT_RE.exec(candidate);
  if (nestedStuMatch) {
    return {
      kind: 'VALID_TOKEN',
      token: nestedStuMatch[0],
      tokenType: 'STUDENT_CREDENTIAL',
    };
  }

  if (SAFE_HEX_HASH_RE.test(candidate)) {
    return {
      kind: 'VALID_TOKEN',
      token: candidate.toLowerCase(),
      tokenType: 'DOCUMENT_HASH',
    };
  }

  if (SAFE_SERIAL_RE.test(candidate)) {
    return {
      kind: 'VALID_TOKEN',
      token: candidate.toUpperCase(),
      tokenType: 'SERIAL_NO',
    };
  }

  // Allow general alphanumeric verification serial/hash tokens without whitespace or URL delimiters
  if (/^[A-Za-z0-9_-]{6,128}$/.test(candidate)) {
    return {
      kind: 'VALID_TOKEN',
      token: candidate,
      tokenType: 'SERIAL_NO',
    };
  }

  return { kind: 'UNRECOGNIZED' };
}
