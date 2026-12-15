import { AuthProvider } from "./auth-provider.js";
import { AutoLoginAuthProvider } from "./auto-login-auth-provider.js";
import { ManualSessionProvider } from "./manual-session-provider.js";
import { LmsConfig } from "../../config/env.js";

let cachedProvider: AutoLoginAuthProvider | undefined;

export function getAuthProvider(config: LmsConfig): AuthProvider {
  if (config.username && config.password) {
    const options = {
      baseUrl: config.baseUrl,
      username: config.username,
      password: config.password,
      timeoutMs: config.timeoutMs,
    };
    if (!cachedProvider?.matches(options)) {
      cachedProvider = new AutoLoginAuthProvider(options);
    }
    return cachedProvider;
  }

  clearAuthProviderCache();
  return ManualSessionProvider.fromConfig(config);
}

export function clearAuthProviderCache(): void {
  cachedProvider = undefined;
}
