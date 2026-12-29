const PLACEHOLDERS = ["replace-with-", "changeme", "example"];

export function assertSecret(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`${name} is missing`);
  }
  if (value.length < 32) {
    throw new Error(`${name} must be at least 32 characters`);
  }
  const lower = value.toLowerCase();
  if (PLACEHOLDERS.some((token) => lower.includes(token))) {
    throw new Error(`${name} contains a placeholder value`);
  }
  return value;
}

export type SecretConfig = {
  adminToken: string;
  postgresPassword: string | null;
  webhookSecret: string | null;
  webhooksEnabled: boolean;
};

export function loadSecrets(env: NodeJS.ProcessEnv = process.env): SecretConfig {
  const adminToken = assertSecret("ADMIN_TOKEN", env.ADMIN_TOKEN);
  const databaseUrl = env.DATABASE_URL?.trim();
  const postgresPassword = databaseUrl
    ? env.POSTGRES_PASSWORD
      ? assertSecret("POSTGRES_PASSWORD", env.POSTGRES_PASSWORD)
      : null
    : assertSecret("POSTGRES_PASSWORD", env.POSTGRES_PASSWORD);

  const webhookUrl = env.WEBHOOK_URL?.trim() ?? "";
  const webhooksEnabled = webhookUrl.length > 0;
  let webhookSecret: string | null = null;
  if (webhooksEnabled) {
    webhookSecret = assertSecret("WEBHOOK_SECRET", env.WEBHOOK_SECRET);
    if (webhookSecret === adminToken) {
      throw new Error("ADMIN_TOKEN and WEBHOOK_SECRET must differ");
    }
  }

  return { adminToken, postgresPassword, webhookSecret, webhooksEnabled };
}
