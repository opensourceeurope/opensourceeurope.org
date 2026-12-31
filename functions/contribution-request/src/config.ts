import { isIban } from './text';

export type Bank = { holder: string; iban: string; bic: string; name: string };

export type Config = {
  allowedOrigins: string[];
  siteUrl: string;
  /** The word after "RPM" in the legal details, for example the seat of the court. */
  rpmCourt: string;
  bank: Bank;
  sessionSecret: string;
  oc: { url: string; apiUrl: string; clientId: string; clientSecret: string; apiToken?: string };
};

/** A setting is missing or cannot be right. The function then answers 502 and issues nothing. */
export class ConfigError extends Error {}

type Env = Record<string, string | undefined>;

/** Reads the settings from the function's environment. There are no fallbacks for bank details or secrets. */
export function configFromEnv(env: Env): Config {
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new ConfigError(`${name} is not set`);
    return value;
  };
  const iban = need('BANK_IBAN').replace(/\s/g, '').toUpperCase();
  if (!isIban(iban)) throw new ConfigError('BANK_IBAN is not a valid IBAN');
  const bic = need('BANK_BIC').toUpperCase();
  if (!/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) throw new ConfigError('BANK_BIC is not a valid BIC');
  const sessionSecret = need('SESSION_SECRET');
  if (sessionSecret.length < 32) throw new ConfigError('SESSION_SECRET is shorter than 32 characters');
  // The QR code and the login address start with it.
  const siteUrl = need('SITE_URL').replace(/\/$/, '');
  if (!/^(https:\/\/[a-z0-9.-]+|http:\/\/localhost:\d+)$/.test(siteUrl)) throw new ConfigError('SITE_URL is not an https origin');
  return {
    allowedOrigins: need('ALLOWED_ORIGINS').split(',').map((s) => s.trim()).filter(Boolean),
    siteUrl,
    rpmCourt: need('RPM_COURT'),
    bank: { holder: need('BANK_HOLDER'), iban, bic, name: need('BANK_NAME') },
    sessionSecret,
    oc: {
      url: (env.OC_URL?.trim() || 'https://opencollective.com').replace(/\/$/, ''),
      apiUrl: env.OC_API_URL?.trim() || 'https://api.opencollective.com/graphql/v2',
      clientId: need('OC_CLIENT_ID'),
      clientSecret: need('OC_CLIENT_SECRET'),
      // Without a token, Open Collective allows 10 requests a minute.
      apiToken: env.OC_API_TOKEN?.trim() || undefined,
    },
  };
}

export type StorageEnv = { bucket: string; region: string; endpoint: string; accessKeyId: string; secretAccessKey: string };

export function storageFromEnv(env: Env): StorageEnv {
  const need = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new ConfigError(`${name} is not set`);
    return value;
  };
  const region = need('STORAGE_REGION');
  return {
    bucket: need('STORAGE_BUCKET'),
    region,
    endpoint: `https://s3.${region}.scw.cloud`,
    accessKeyId: need('STORAGE_ACCESS_KEY'),
    secretAccessKey: need('STORAGE_SECRET_KEY'),
  };
}
