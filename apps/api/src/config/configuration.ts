/**
 * 환경 기반 설정. 비밀값은 반드시 환경변수로 주입하며 코드에 하드코딩하지 않는다.
 * 운영(production)에서는 필수 값이 없으면 기동을 중단한다.
 */
export interface AppConfig {
  env: 'development' | 'test' | 'staging' | 'production';
  port: number;
  collabPort: number;
  databaseUrl: string;
  redisUrl: string;
  webOrigins: string[];
  cookie: { secure: boolean; domain?: string; sessionName: string; csrfName: string };
  session: { ttlHours: number; idleMinutes: number };
  login: { maxFailures: number; lockMinutes: number };
  storage: {
    driver: 's3' | 'local' | 'supabase';
    localDir: string;
    s3Endpoint?: string;
    s3Region: string;
    s3Bucket: string;
    s3AccessKey?: string;
    s3SecretKey?: string;
    s3ForcePathStyle: boolean;
    maxUploadMb: number;
    /** 13단계: 브라우저 직접 업로드(서명 URL) 최대 크기 */
    maxLargeUploadMb: number;
    /** 직접 업로드 완료 시 전체 내용을 읽어 검사하는 크기 상한. 넘으면 앞부분 서명 + 형식별 구조 검사 + 스트리밍 악성코드 검사 */
    largeInspectMb: number;
    /** 서명 다운로드 URL 수명(초) */
    signedUrlTtlSec: number;
    supabaseUrl?: string;
    supabaseKey?: string;
    supabaseBucket: string;
  };
  smtp: { enabled: boolean; host?: string; port: number; user?: string; pass?: string; from?: string };
  /** 웹 푸시(VAPID). 세 값이 모두 있을 때만 활성 */
  push: { enabled: boolean; publicKey?: string; privateKey?: string; subject: string };
  /** 구글 캘린더 양방향 연동 (OAuth 클라이언트). 둘 다 있을 때만 활성 */
  google: { enabled: boolean; clientId?: string; clientSecret?: string };
  /** Vercel Cron 호출 인증 (없으면 크론 엔드포인트 비활성) */
  cronSecret?: string;
  ipHashSalt: string;
  /** 비밀값 암호화 키 (32바이트, base64/hex). MFA 비밀키·큐 페이로드 암호화에 사용 */
  encryptionKey: string;
  mfa: { requiredRoles: string[]; issuer: string; maxAttempts: number };
  /** 이 배포에서 꺼 둔 기능의 권한 접두어 (예: 'finance.'). 세션 권한에서 제거되어 해당 기능 API·메뉴가 모두 막힌다 */
  disabledPermissionPrefixes: string[];
  upload: {
    /** off: 검사 안 함(개발) / clamav: 검사하되 엔진 장애 시 정책 적용 / required: 엔진 장애 시 업로드 거부 */
    malwareScan: 'off' | 'clamav' | 'required';
    clamavHost: string;
    clamavPort: number;
    clamavTimeoutMs: number;
  };
  swaggerEnabled: boolean;
  logLevel: string;
}

function bool(v: string | undefined, d: boolean): boolean {
  if (v === undefined || v === '') return d;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

let cached: AppConfig | null = null;

export function loadConfig(): AppConfig {
  if (cached) return cached;
  const env = (process.env.NODE_ENV ?? 'development') as AppConfig['env'];
  const isProd = env === 'production' || env === 'staging';
  const required = (key: string, devDefault?: string): string => {
    const v = process.env[key];
    if (v && v.length > 0) return v;
    if (!isProd && devDefault !== undefined) return devDefault;
    throw new Error(`필수 환경변수 누락: ${key}`);
  };

  cached = {
    env,
    port: Number(process.env.API_PORT ?? 4000),
    collabPort: Number(process.env.COLLAB_PORT ?? 4001),
    databaseUrl: required('DATABASE_URL'),
    redisUrl: required('REDIS_URL', 'redis://localhost:6379'),
    webOrigins: (process.env.WEB_ORIGINS ?? 'http://localhost:3000').split(',').map((s) => s.trim()).filter(Boolean),
    cookie: {
      secure: bool(process.env.COOKIE_SECURE, isProd),
      domain: process.env.COOKIE_DOMAIN || undefined,
      sessionName: isProd && bool(process.env.COOKIE_SECURE, true) ? '__Host-oogam_session' : 'oogam_session',
      csrfName: 'oogam_csrf',
    },
    session: {
      ttlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
      idleMinutes: Number(process.env.SESSION_IDLE_MINUTES ?? 120),
    },
    login: {
      maxFailures: Number(process.env.LOGIN_MAX_FAILURES ?? 5),
      lockMinutes: Number(process.env.LOGIN_LOCK_MINUTES ?? 15),
    },
    storage: {
      driver: (process.env.STORAGE_DRIVER as 's3' | 'local' | 'supabase') ?? 'local',
      localDir: process.env.STORAGE_LOCAL_DIR ?? './storage',
      s3Endpoint: process.env.S3_ENDPOINT || undefined,
      s3Region: process.env.S3_REGION ?? 'ap-northeast-2',
      s3Bucket: process.env.S3_BUCKET ?? 'oogam',
      s3AccessKey: process.env.S3_ACCESS_KEY || undefined,
      s3SecretKey: process.env.S3_SECRET_KEY || undefined,
      s3ForcePathStyle: bool(process.env.S3_FORCE_PATH_STYLE, true),
      maxUploadMb: Number(process.env.MAX_UPLOAD_MB ?? 25),
      maxLargeUploadMb: Number(process.env.MAX_LARGE_UPLOAD_MB ?? 500),
      largeInspectMb: Number(process.env.LARGE_UPLOAD_INSPECT_MB ?? 50),
      signedUrlTtlSec: Number(process.env.FILE_SIGNED_URL_TTL_SEC ?? 300),
      supabaseUrl: process.env.SUPABASE_URL || undefined,
      supabaseKey: process.env.SUPABASE_SERVICE_ROLE_KEY || undefined,
      supabaseBucket: process.env.SUPABASE_FILES_BUCKET ?? 'oogam-files',
    },
    smtp: {
      enabled: bool(process.env.SMTP_ENABLED, false),
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 587),
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      from: process.env.SMTP_FROM,
    },
    push: {
      enabled: !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY),
      publicKey: process.env.VAPID_PUBLIC_KEY || undefined,
      privateKey: process.env.VAPID_PRIVATE_KEY || undefined,
      subject: process.env.VAPID_SUBJECT || 'mailto:admin@oogam.co.kr',
    },
    google: {
      enabled: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      clientId: process.env.GOOGLE_CLIENT_ID || undefined,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || undefined,
    },
    cronSecret: process.env.CRON_SECRET || undefined,
    ipHashSalt: required('IP_HASH_SALT', 'dev-only-ip-salt'),
    encryptionKey: required('APP_ENCRYPTION_KEY', 'ZGV2LW9ubHktZW5jcnlwdGlvbi1rZXktMzJieXRlcyE='),
    disabledPermissionPrefixes: (process.env.DISABLED_PERMISSION_PREFIXES ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    mfa: {
      // 운영 기본: OWNER, EXECUTIVE 는 MFA 등록 필수. 개발/테스트는 명시 설정 시에만 강제
      requiredRoles: (process.env.MFA_REQUIRED_ROLES ?? (isProd ? 'OWNER,EXECUTIVE' : ''))
        .split(',').map((s) => s.trim()).filter(Boolean),
      issuer: process.env.MFA_ISSUER ?? 'OOGAM',
      maxAttempts: Number(process.env.MFA_MAX_ATTEMPTS ?? 5),
    },
    upload: {
      malwareScan: ((process.env.MALWARE_SCAN_MODE as 'off' | 'clamav' | 'required') ?? (isProd ? 'required' : 'off')),
      clamavHost: process.env.CLAMAV_HOST ?? 'localhost',
      clamavPort: Number(process.env.CLAMAV_PORT ?? 3310),
      clamavTimeoutMs: Number(process.env.CLAMAV_TIMEOUT_MS ?? 15000),
    },
    swaggerEnabled: bool(process.env.SWAGGER_ENABLED, !isProd),
    logLevel: process.env.LOG_LEVEL ?? (isProd ? 'info' : 'debug'),
  };
  return cached;
}

/** 테스트에서 환경변수를 바꾼 뒤 설정을 다시 읽기 위해 사용 */
export function resetConfigCache(): void {
  cached = null;
}
