declare namespace Cloudflare {
  interface Env {
    APP_SERVICE_MODE?: 'setup' | 'live';
    BILLING_ENABLED?: string;
    BILLING_PRICES_JSON?: string;
    BILLING_RECHARGE_QR_URL?: string;
    BILLING_RECHARGE_INSTRUCTIONS?: string;
    DB?: D1Database;
    READING_QUEUE?: Queue<{jobId?:string;indexJobId?:string}>;
    BUCKET?: R2Bucket;
    READER_STORAGE?: 'd1' | 'r2';
    READER_SITE_TEXT_BYTES?: string;
    READER_USER_TEXT_BYTES?: string;
    RESEARCH_SITE_PDF_BYTES?: string;
    RESEARCH_USER_PDF_BYTES?: string;
    DEEPSEEK_API_KEY?: string;
    DEEPSEEK_MODEL?: string;
    EMBEDDING_API_URL?: string;
    EMBEDDING_API_KEY?: string;
    EMBEDDING_MODEL?: string;
    AUTH_MODE?: 'transight' | 'chatgpt';
    AI_LIMITS_ENABLED?: string;
    AI_USER_DAILY_LIMIT?: string;
    AI_SITE_DAILY_LIMIT?: string;
    AI_USER_MINUTE_LIMIT?: string;
    AUTH_SECRET?: string;
    AI_CONFIG_SECRET?: string;
    AI_PUBLIC_EGRESS_ONLY?: string;
    AUTH_ORIGIN?: string;
    AUTH_PROXY_ORIGIN?: string;
    AUTH_PROXY_SECRET?: string;
    AUTH_EMAIL_ACCOUNT_ID?: string;
    AUTH_EMAIL_TOKEN?: string;
    AUTH_EMAIL_FROM?: string;
  }
}

